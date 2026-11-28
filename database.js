'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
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

const postgresSchema = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    username TEXT NOT NULL,
    email TEXT,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'librarian', 'student')),
    display_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email)) WHERE email IS NOT NULL;

  CREATE TABLE IF NOT EXISTS students (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    library_id TEXT NOT NULL,
    course TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_students_library_id_lower ON students (LOWER(library_id));

  CREATE TABLE IF NOT EXISTS racks (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_path TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_racks_code_lower ON racks (LOWER(code));

  CREATE TABLE IF NOT EXISTS shelves (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    rack_id INTEGER NOT NULL REFERENCES racks(id) ON DELETE RESTRICT,
    code TEXT NOT NULL,
    name TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_shelves_rack_code_lower ON shelves (rack_id, LOWER(code));

  CREATE TABLE IF NOT EXISTS books (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    isbn TEXT,
    category TEXT NOT NULL DEFAULT 'General',
    source TEXT NOT NULL DEFAULT '',
    department TEXT NOT NULL DEFAULT '',
    purchase_date DATE,
    price NUMERIC,
    cover_url TEXT,
    cover_path TEXT,
    cover_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_books_isbn_lower ON books (LOWER(isbn)) WHERE isbn IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);

  CREATE TABLE IF NOT EXISTS copies (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
    barcode TEXT NOT NULL,
    shelf_id INTEGER NOT NULL REFERENCES shelves(id) ON DELETE RESTRICT,
    source TEXT NOT NULL DEFAULT '',
    purchase_date DATE,
    price NUMERIC,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'loaned')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_copies_barcode_lower ON copies (LOWER(barcode));
  CREATE INDEX IF NOT EXISTS idx_copies_status ON copies(status);

  CREATE TABLE IF NOT EXISTS loans (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE RESTRICT,
    issued_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    issued_at TIMESTAMPTZ NOT NULL,
    due_at TIMESTAMPTZ NOT NULL,
    returned_at TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS idx_loans_student ON loans(student_user_id, returned_at);
  CREATE INDEX IF NOT EXISTS idx_loans_due ON loans(due_at, returned_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_loans_active_copy ON loans(copy_id) WHERE returned_at IS NULL;

  CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    expires_at BIGINT NOT NULL,
    session_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

function postgresSql(sql) {
  const camelAliases = [...sql.matchAll(/\bAS\s+([a-z_][a-z0-9_]*[A-Z][A-Za-z0-9_]*)\b/g)]
    .map((match) => match[1]);
  let transformed = sql;
  for (const alias of camelAliases) {
    const aliasPattern = new RegExp(`\\bAS\\s+${alias}\\b`, 'g');
    const referencePattern = new RegExp(`(?<!["\\w.])${alias}(?!["\\w])`, 'g');
    transformed = transformed
      .replace(aliasPattern, `AS "${alias}"`)
      .replace(referencePattern, `"${alias}"`);
  }
  transformed = transformed
    .replace(/([a-z_][a-z0-9_.]*)\s*=\s*\?\s+COLLATE NOCASE/gi, 'LOWER($1) = LOWER(?)')
    .replace(/([a-z_][a-z0-9_.]*)\s+COLLATE NOCASE/gi, 'LOWER($1)')
    .replace(/\s+COLLATE NOCASE/gi, '')
    .replace(/\bLIKE\b/gi, 'ILIKE')
    .replace(/GROUP_CONCAT\(DISTINCT ([^)]+)\)/gi, "STRING_AGG(DISTINCT $1, ',')");
  let parameterIndex = 0;
  transformed = transformed.replace(/\?/g, () => `$${++parameterIndex}`);
  return transformed;
}

function createPostgresAdapter(client, isPool = false) {
  const adapter = {
    dialect: 'postgres',
    prepare(sql) {
      const statement = postgresSql(sql);
      return {
        get: async (...parameters) => (await client.query(statement, parameters)).rows[0],
        all: async (...parameters) => (await client.query(statement, parameters)).rows,
        run: async (...parameters) => {
          const tableName = /^\s*INSERT\s+INTO\s+([a-z_][a-z0-9_]*)/i.exec(sql)?.[1];
          const hasId = ['users', 'racks', 'shelves', 'books', 'copies', 'loans'].includes(tableName);
          const query = hasId ? `${statement} RETURNING id` : statement;
          const result = await client.query(query, parameters);
          return {
            changes: result.rowCount,
            lastInsertRowid: result.rows[0]?.id,
          };
        },
      };
    },
    async transaction(callback) {
      if (!isPool) {
        await client.query('SAVEPOINT rkm_nested_transaction');
        try {
          const result = await callback(adapter);
          await client.query('RELEASE SAVEPOINT rkm_nested_transaction');
          return result;
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT rkm_nested_transaction');
          await client.query('RELEASE SAVEPOINT rkm_nested_transaction');
          throw error;
        }
      }
      const connection = await client.connect();
      const transaction = createPostgresAdapter(connection);
      try {
        await connection.query('BEGIN');
        const result = await callback(transaction);
        await connection.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await connection.query('ROLLBACK');
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
        }
        throw error;
      } finally {
        connection.release();
      }
    },
    async close() {
      if (isPool) await client.end();
    },
  };
  return adapter;
}

function createSqliteAdapter(database) {
  const transactionContext = new AsyncLocalStorage();
  const transactionToken = {};
  let queue = Promise.resolve();

  function schedule(operation) {
    if (transactionContext.getStore() === transactionToken) return Promise.resolve().then(operation);
    const result = queue.then(operation, operation);
    queue = result.catch(() => {});
    return result;
  }

  const adapter = {
    dialect: 'sqlite',
    prepare(sql) {
      return {
        get: (...parameters) => schedule(() => database.prepare(sql).get(...parameters)),
        all: (...parameters) => schedule(() => database.prepare(sql).all(...parameters)),
        run: (...parameters) => schedule(() => database.prepare(sql).run(...parameters)),
      };
    },
    transaction(callback) {
      const operation = queue.then(async () => {
        database.exec('BEGIN IMMEDIATE');
        try {
          const result = await transactionContext.run(transactionToken, () => callback(adapter));
          database.exec('COMMIT');
          return result;
        } catch (error) {
          database.exec('ROLLBACK');
          throw error;
        }
      });
      queue = operation.catch(() => {});
      return operation;
    },
    close() {
      const operation = queue.then(() => database.close());
      queue = operation.catch(() => {});
      return operation;
    },
  };
  return adapter;
}

async function createRuntimeDatabase() {
  if (!process.env.DATABASE_URL) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DATABASE_URL is required in production; local SQLite is not persistent on Render Free.');
    }
    return createSqliteAdapter(createDatabase());
  }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY when using DATABASE_URL.');
  }
  const supabaseUrl = new URL(process.env.SUPABASE_URL);
  if (supabaseUrl.protocol !== 'https:' || supabaseUrl.pathname !== '/' || supabaseUrl.search || supabaseUrl.hash) {
    throw new Error('SUPABASE_URL must be an HTTPS project URL without a path or query.');
  }
  const { Pool, types } = require('pg');
  types.setTypeParser(20, (value) => Number(value));
  types.setTypeParser(1700, (value) => Number(value));
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
  });
  try {
    await pool.query(postgresSchema);
  } catch (error) {
    await pool.end();
    throw error;
  }
  return createPostgresAdapter(pool, true);
}

function createDatabaseAdapter(database) {
  if (database.dialect === 'postgres' || database.dialect === 'sqlite') return database;
  return createSqliteAdapter(database);
}

module.exports = {
  createDatabase,
  createDatabaseAdapter,
  createPostgresAdapter,
  createRuntimeDatabase,
  postgresSchema,
  postgresSql,
};
