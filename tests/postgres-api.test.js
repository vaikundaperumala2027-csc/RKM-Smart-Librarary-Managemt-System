'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { PGlite } = require('@electric-sql/pglite');
const { createPostgresAdapter, postgresSchema } = require('../database');
const { createApp } = require('../server');

test('library API runs against PostgreSQL-compatible storage', async (t) => {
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
  const adminPassword = 'LibraryAdmin!2026';
  await db.prepare(`
    INSERT INTO users (username, email, password_hash, role, display_name)
    VALUES (?, ?, ?, 'admin', ?)
  `).run('admin', 'admin@example.test', await bcrypt.hash(adminPassword, 4), 'Library Admin');
  const student = await db.prepare(`
    INSERT INTO users (username, email, password_hash, role, display_name)
    VALUES (?, ?, ?, 'student', ?)
  `).run('RKM-001', 'reader@example.test', await bcrypt.hash('StudentReader!2026', 4), 'Sample Reader');
  await db.prepare('INSERT INTO students (user_id, library_id) VALUES (?, ?)')
    .run(student.lastInsertRowid, 'RKM-001');
  const rack = await db.prepare('INSERT INTO racks (code, name) VALUES (?, ?)')
    .run('A', 'Engineering');
  const shelf = await db.prepare('INSERT INTO shelves (rack_id, code, name) VALUES (?, ?, ?)')
    .run(rack.lastInsertRowid, 'A-01', 'Computer Engineering');
  const book = await db.prepare(`
    INSERT INTO books (title, author, category)
    VALUES (?, ?, ?)
  `).run('Computer Engineering Sample', 'A. Reader', 'Computer Engineering');
  await db.prepare(`
    INSERT INTO copies (book_id, barcode, shelf_id)
    VALUES (?, ?, ?)
  `).run(book.lastInsertRowid, 'RKM-COPY-001', shelf.lastInsertRowid);

  const server = createApp(db, {
    sessionSecret: 'test-secret-with-more-than-32-characters',
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await db.close();
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function request(url, method = 'GET', body) {
    const response = await fetch(`${baseUrl}${url}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, body: await response.json() };
  }

  assert.equal((await request('/api/auth/login', 'POST', {
    identifier: 'admin@example.test',
    password: adminPassword,
  })).status, 200);
  const sections = await request('/api/book-sections');
  assert.equal(sections.status, 200);
  assert.equal(sections.body.sections.find((section) => section.id === 'diploma-computer').count, 1);

  const books = await request('/api/books?section=diploma-computer&sort=availability');
  assert.equal(books.status, 200);
  assert.equal(books.body.books[0].availableCopies, 1);
  assert.equal(books.body.books[0].availableBarcodes, 'RKM-COPY-001');
  assert.equal(books.body.books[0].locations, 'A / A-01');
  assert.equal((await request('/api/locations')).body.locations[0].rackCode, 'A');

  const librarian = await request('/api/librarians', 'POST', {
    name: 'New Librarian',
    email: 'librarian@example.test',
    password: 'LibrarianLogin!2026',
  });
  assert.equal(librarian.status, 201);
  assert.equal((await request('/api/librarians')).body.librarians[0].googleLinked, false);

  const issue = await request('/api/loans', 'POST', {
    libraryId: 'RKM-001',
    barcode: 'RKM-COPY-001',
  });
  assert.equal(issue.status, 201);
  assert.equal((await request('/api/loans')).body.loans.length, 1);
  assert.equal((await request(`/api/loans/${issue.body.loanId}/return`, 'POST', {})).status, 200);

  const dashboard = await request('/api/dashboard');
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.stats.activeLoans, 0);
});
