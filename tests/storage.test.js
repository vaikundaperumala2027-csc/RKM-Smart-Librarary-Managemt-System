'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { createDatabase } = require('../database');
const { createApp } = require('../server');

test('Supabase Storage keeps uploaded images outside the Render filesystem', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rkm-storage-'));
  const oldUploadDirectory = process.env.RKM_UPLOAD_DIR;
  const oldSupabaseUrl = process.env.SUPABASE_URL;
  const oldServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const oldFetch = global.fetch;
  const requests = [];
  process.env.RKM_UPLOAD_DIR = directory;
  process.env.SUPABASE_URL = 'https://library-test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-secret';
  global.fetch = async (url, options) => {
    if (String(url).startsWith('https://library-test.supabase.co/')) {
      requests.push({ url: String(url), options });
      return new Response('{}', { status: 200 });
    }
    return oldFetch(url, options);
  };

  const db = createDatabase(path.join(directory, 'test.sqlite'));
  const user = db.prepare(`
    INSERT INTO users (username, email, password_hash, role, display_name)
    VALUES (?, ?, ?, 'admin', ?)
  `).run('admin', 'admin@example.test', await bcrypt.hash('LibraryAdmin!2026', 4), 'Library Admin');
  const book = db.prepare('INSERT INTO books (title, author) VALUES (?, ?)')
    .run('Storage Test Book', 'A. Reader');
  const server = createApp(db, {
    sessionSecret: 'test-secret-with-more-than-32-characters',
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
    if (oldUploadDirectory === undefined) delete process.env.RKM_UPLOAD_DIR;
    else process.env.RKM_UPLOAD_DIR = oldUploadDirectory;
    if (oldSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = oldSupabaseUrl;
    if (oldServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = oldServiceKey;
    global.fetch = oldFetch;
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: 'admin', password: 'LibraryAdmin!2026' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];

  async function uploadCover() {
    const form = new FormData();
    form.append('image', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'cover.png');
    return fetch(`${baseUrl}/api/books/${book.lastInsertRowid}/cover`, {
      method: 'POST',
      headers: { cookie },
      body: form,
    });
  }

  const firstUpload = await uploadCover();
  assert.equal(firstUpload.status, 200);
  const firstPath = (await firstUpload.json()).coverPath;
  assert.match(firstPath, /^https:\/\/library-test\.supabase\.co\/storage\/v1\/object\/public\/rkm-library\/books\//);

  const secondUpload = await uploadCover();
  assert.equal(secondUpload.status, 200);
  const secondPath = (await secondUpload.json()).coverPath;
  assert.notEqual(secondPath, firstPath);
  assert.equal(requests.filter((request) => request.options.method === 'POST').length, 2);
  const deletion = requests.find((request) => request.options.method === 'DELETE');
  assert.ok(deletion);
  assert.deepEqual(JSON.parse(deletion.options.body), {
    prefixes: [firstPath.split('/rkm-library/')[1]],
  });
  assert.ok(requests.every((request) => request.options.headers.Authorization === 'Bearer test-service-role-secret'));
  assert.equal(db.prepare('SELECT cover_path FROM books WHERE id = ?').get(book.lastInsertRowid).cover_path, secondPath);
  assert.ok(!fs.existsSync(path.join(directory, 'books')));
});
