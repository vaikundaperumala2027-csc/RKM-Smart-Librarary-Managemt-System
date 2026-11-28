'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createPostgresAdapter, createRuntimeDatabase, postgresSchema } = require('../database');

test('PostgreSQL schema and translated catalogue queries work', async () => {
  const postgres = new PGlite();
  await postgres.exec(postgresSchema);
  const db = createPostgresAdapter(postgres);
  try {
    const user = await db.prepare(`
      INSERT INTO users (username, email, role, display_name)
      VALUES (?, ?, 'student', ?)
    `).run('RKM-001', 'Reader@Example.test', 'Sample Reader');
    await db.prepare('INSERT INTO students (user_id, library_id) VALUES (?, ?)')
      .run(user.lastInsertRowid, 'RKM-001');
    const [rack] = await db.prepare('INSERT INTO racks (code, name) VALUES (?, ?), (?, ?) RETURNING id, code')
      .all('A', 'Humanities', 'B', 'Science');
    const shelf = await db.prepare('INSERT INTO shelves (rack_id, code, name) VALUES (?, ?, ?)')
      .run(rack.id, 'A-01', 'Literature');
    const book = await db.prepare(`
      INSERT INTO books (title, author, category)
      VALUES (?, ?, ?)
    `).run('Sample Computer Engineering', 'A. Reader', 'Computer Engineering');
    await db.prepare(`
      INSERT INTO copies (book_id, barcode, shelf_id)
      VALUES (?, ?, ?)
    `).run(book.lastInsertRowid, 'RKM-0001', shelf.lastInsertRowid);

    const matchingUser = await db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
      .get('reader@example.test');
    assert.equal(matchingUser.id, user.lastInsertRowid);

    const rows = await db.prepare(`
      SELECT b.id, COUNT(c.id) AS totalCopies,
             GROUP_CONCAT(DISTINCT CASE WHEN c.status = 'available' THEN c.barcode END) AS availableBarcodes,
             GROUP_CONCAT(DISTINCT r.code || ' / ' || sh.code) AS locations
      FROM books b
      LEFT JOIN copies c ON c.book_id = b.id
      LEFT JOIN shelves sh ON sh.id = c.shelf_id
      LEFT JOIN racks r ON r.id = sh.rack_id
      WHERE b.title LIKE ?
      GROUP BY b.id
      ORDER BY totalCopies DESC, b.title COLLATE NOCASE
      LIMIT ? OFFSET ?
    `).all('%COMPUTER%', 24, 0);
    assert.deepEqual(rows, [{
      id: book.lastInsertRowid,
      totalCopies: 1,
      availableBarcodes: 'RKM-0001',
      locations: 'A / A-01',
    }]);
  } finally {
    await postgres.close();
  }
});

test('PostgreSQL adapter commits and rolls back transactions', async () => {
  const postgres = new PGlite();
  await postgres.exec(postgresSchema);
  const pool = {
    query: (...args) => postgres.query(...args),
    connect: async () => ({
      query: (...args) => postgres.query(...args),
      release() {},
    }),
    end: () => postgres.close(),
  };
  const db = createPostgresAdapter(pool, true);
  try {
    await assert.rejects(db.transaction(async (tx) => {
      await tx.prepare(`
        INSERT INTO users (username, role, display_name)
        VALUES (?, 'student', ?)
      `).run('rolled-back', 'Temporary');
      throw new Error('force rollback');
    }), /force rollback/);
    assert.equal(await db.prepare('SELECT id FROM users WHERE username = ?').get('rolled-back'), undefined);

    await db.transaction(async (tx) => {
      await tx.prepare(`
        INSERT INTO users (username, role, display_name)
        VALUES (?, 'student', ?)
      `).run('committed', 'Persistent');
    });
    assert.ok(await db.prepare('SELECT id FROM users WHERE username = ?').get('committed'));
  } finally {
    await db.close();
  }
});

test('production startup refuses ephemeral SQLite storage', async () => {
  const oldDatabaseUrl = process.env.DATABASE_URL;
  const oldNodeEnv = process.env.NODE_ENV;
  delete process.env.DATABASE_URL;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(createRuntimeDatabase(), /DATABASE_URL is required in production/);
  } finally {
    if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDatabaseUrl;
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = oldNodeEnv;
  }
});
