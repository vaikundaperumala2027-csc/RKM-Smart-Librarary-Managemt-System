'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const schema = `
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    email TEXT COLLATE NOCASE UNIQUE,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'librarian', 'student')),
    display_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS students (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    library_id TEXT NOT NULL COLLATE NOCASE UNIQUE,
    course TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS racks (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_path TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS shelves (
    id INTEGER PRIMARY KEY,
    rack_id INTEGER NOT NULL REFERENCES racks(id) ON DELETE RESTRICT,
    code TEXT NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL,
    UNIQUE (rack_id, code)
  );

  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    isbn TEXT COLLATE NOCASE UNIQUE,
    category TEXT NOT NULL DEFAULT 'General',
    source TEXT NOT NULL DEFAULT '',
    department TEXT NOT NULL DEFAULT '',
    purchase_date TEXT,
    price REAL,
    cover_url TEXT,
    cover_path TEXT,
    cover_checked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS copies (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
    barcode TEXT NOT NULL COLLATE NOCASE UNIQUE,
    shelf_id INTEGER NOT NULL REFERENCES shelves(id) ON DELETE RESTRICT,
    source TEXT NOT NULL DEFAULT '',
    purchase_date TEXT,
    price REAL,
    status TEXT NOT NULL DEFAULT 'available'
      CHECK (status IN ('available', 'loaned')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS loans (
    id INTEGER PRIMARY KEY,
    student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE RESTRICT,
    issued_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    issued_at TEXT NOT NULL,
    due_at TEXT NOT NULL,
    returned_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    session_json TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
  CREATE INDEX IF NOT EXISTS idx_copies_status ON copies(status);
  CREATE INDEX IF NOT EXISTS idx_loans_student ON loans(student_user_id, returned_at);
  CREATE INDEX IF NOT EXISTS idx_loans_due ON loans(due_at, returned_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_loans_active_copy ON loans(copy_id) WHERE returned_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

function createDatabase(databasePath = process.env.RKM_DB_PATH || path.join(__dirname, 'data', 'library.sqlite')) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new Database(databasePath);
  db.pragma('journal_mode = WAL');
  db.exec(schema);
  migrateExistingTables(db);
  return db;
}

function migrateExistingTables(db) {
  const users = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (users && (!users.sql.includes("'admin'") || !users.sql.includes('google_sub'))) {
    db.pragma('foreign_keys = OFF');
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE users_rebuilt (
          id INTEGER PRIMARY KEY,
          username TEXT NOT NULL COLLATE NOCASE UNIQUE,
          email TEXT COLLATE NOCASE UNIQUE,
          password_hash TEXT,
          google_sub TEXT UNIQUE,
          role TEXT NOT NULL CHECK (role IN ('admin', 'librarian', 'student')),
          display_name TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO users_rebuilt (id, username, email, password_hash, role, display_name, created_at)
          SELECT id, username, email, password_hash, role, display_name, created_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_rebuilt RENAME TO users;
        COMMIT;
      `);
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  const migrations = [
    ['racks', 'image_path', 'TEXT'],
    ['books', 'source', "TEXT NOT NULL DEFAULT ''"],
    ['books', 'department', "TEXT NOT NULL DEFAULT ''"],
    ['books', 'purchase_date', 'TEXT'],
    ['books', 'price', 'REAL'],
    ['books', 'cover_url', 'TEXT'],
    ['books', 'cover_path', 'TEXT'],
    ['books', 'cover_checked_at', 'TEXT'],
    ['copies', 'source', "TEXT NOT NULL DEFAULT ''"],
    ['copies', 'purchase_date', 'TEXT'],
    ['copies', 'price', 'REAL'],
  ];
  for (const [table, column, definition] of migrations) {
    const columns = db.pragma(`table_info(${table})`);
    if (!columns.some((entry) => entry.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
}

module.exports = { createDatabase };
