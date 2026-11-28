'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { createDatabase } = require('../database');

const originalUploadDirectory = process.env.RKM_UPLOAD_DIR;
const testUploadDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'rkm-library-uploads-'));
process.env.RKM_UPLOAD_DIR = testUploadDirectory;
const { createApp } = require('../server');

test('librarian manages circulation and students have read-only access', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rkm-library-'));
  const db = createDatabase(path.join(directory, 'test.sqlite'));
  const administratorPassword = 'LibraryRoot!2026';
  const librarianPassword = 'LibraryAdmin!2026';
  const studentPassword = 'StudentReader!2026';
  const insertUser = db.prepare(`
    INSERT INTO users (username, email, password_hash, role, display_name)
    VALUES (?, ?, ?, ?, ?)
  `);
  insertUser.run(
    'administrator',
    'admin@example.test',
    await bcrypt.hash(administratorPassword, 4),
    'admin',
    'Library Administrator',
  );
  const librarian = insertUser.run(
    'librarian',
    null,
    await bcrypt.hash(librarianPassword, 4),
    'librarian',
    'Library Admin',
  );
  const student = insertUser.run(
    'RKM2026001',
    'reader@example.test',
    await bcrypt.hash(studentPassword, 4),
    'student',
    'Sample Reader',
  );
  db.prepare('INSERT INTO students (user_id, library_id, course) VALUES (?, ?, ?)')
    .run(student.lastInsertRowid, 'RKM2026001', 'Information Science');

  const server = createApp(db, {
    sessionSecret: 'test-secret-with-more-than-32-characters',
    secureCookies: true,
    trustProxy: 1,
  })
    .listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(testUploadDirectory, { recursive: true, force: true });
    if (originalUploadDirectory === undefined) delete process.env.RKM_UPLOAD_DIR;
    else process.env.RKM_UPLOAD_DIR = originalUploadDirectory;
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const botAsset = await fetch(`${baseUrl}/assets/rkm-library-bot.svg`);
  assert.equal(botAsset.status, 200);
  assert.match(botAsset.headers.get('content-type'), /image\/svg\+xml/);
  let cookie = '';
  let lastSetCookie = '';
  async function request(url, method = 'GET', body) {
    const response = await fetch(`${baseUrl}${url}`, {
      method,
      headers: {
        'x-forwarded-proto': 'https',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    lastSetCookie = response.headers.get('set-cookie') || '';
    if (lastSetCookie) cookie = lastSetCookie.split(';', 1)[0];
    return { status: response.status, body: await response.json() };
  }

  assert.equal((await request('/api/students')).status, 401);
  assert.equal((await request('/api/book-sections')).status, 401);
  assert.equal((await request('/api/auth/login', 'POST', {
    identifier: 'librarian',
    password: 'wrong-password',
  })).status, 401);
  assert.equal((await request('/api/auth/login', 'POST', {
    identifier: 'librarian',
    password: librarianPassword,
  })).status, 200);
  assert.match(cookie, /^rkm\.sid=/);
  assert.match(lastSetCookie, /;\s*secure(?:;|$)/i);
  const createdStudent = await request('/api/students', 'POST', {
    libraryId: 'RKM2026002',
    name: 'New Reader',
    email: 'new-reader@example.test',
    course: 'Literature',
    password: 'StudentAccount!2026',
  });
  assert.equal(createdStudent.status, 201);
  assert.equal(createdStudent.body.student.libraryId, 'RKM2026002');

  const rackResponse = await request('/api/racks', 'POST', { code: 'A', name: 'Humanities' });
  assert.equal(rackResponse.status, 201);
  const shelfResponse = await request('/api/shelves', 'POST', {
    rackId: rackResponse.body.rack.id,
    code: 'A-01',
    name: 'Modern literature',
  });
  assert.equal(shelfResponse.status, 201);

  const bookResponse = await request('/api/books', 'POST', {
    title: 'The Sample Book',
    author: 'A. Reader',
    isbn: '9781234567890',
    category: 'Computer Engineering',
    shelfId: shelfResponse.body.shelf.id,
    totalCopies: 1,
  });
  assert.equal(bookResponse.status, 201);
  const sectionsResponse = await request('/api/book-sections');
  assert.equal(sectionsResponse.status, 200);
  assert.equal(sectionsResponse.body.totalBooks, 1);
  assert.equal(sectionsResponse.body.sections.find((section) => section.id === 'diploma-computer').count, 1);
  assert.equal(sectionsResponse.body.sections.find((section) => section.id === 'magazines').count, 0);
  const computerBooks = await request('/api/books?section=diploma-computer');
  assert.deepEqual(computerBooks.body.books.map((book) => book.title), ['The Sample Book']);
  assert.equal((await request('/api/books?section=not-a-section')).status, 400);
  const availableBook = (await request('/api/books')).body.books[0];
  assert.equal(availableBook.availableCopies, 1);
  assert.equal(availableBook.availableBarcodes, 'RKM-000001-001');
  assert.equal(availableBook.locations, 'A / A-01');
  const imageForm = new FormData();
  imageForm.append('image', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'cover.png');
  const coverUpload = await fetch(`${baseUrl}/api/books/${availableBook.id}/cover`, {
    method: 'POST',
    headers: { cookie, 'x-forwarded-proto': 'https' },
    body: imageForm,
  });
  assert.equal(coverUpload.status, 200);
  const { coverPath } = await coverUpload.json();
  assert.ok(fs.existsSync(path.join(testUploadDirectory, coverPath)));
  const uploadedCover = await fetch(`${baseUrl}/uploads/${coverPath}`);
  assert.equal(uploadedCover.status, 200);

  const secondBook = await request('/api/books', 'POST', {
    title: 'ZZZ Pagination Sample',
    author: 'B. Reader',
    category: 'General',
    shelfId: shelfResponse.body.shelf.id,
    totalCopies: 1,
  });
  assert.equal(secondBook.status, 201);
  const secondPage = await request('/api/books?page=2&pageSize=1');
  assert.equal(secondPage.body.total, 2);
  assert.equal(secondPage.body.totalPages, 2);
  assert.equal(secondPage.body.books[0].title, 'ZZZ Pagination Sample');
  assert.equal((await request('/api/books?page=2&pageSize=1&sort=author')).body.books[0].title, 'ZZZ Pagination Sample');
  assert.equal((await request('/api/books?page=0')).status, 400);
  assert.equal((await request('/api/books?pageSize=101')).status, 400);
  assert.equal((await request('/api/books?sort=__proto__')).status, 400);

  const issueResponse = await request('/api/loans', 'POST', {
    libraryId: 'RKM2026001',
    barcode: 'RKM-000001-001',
  });
  assert.equal(issueResponse.status, 201);
  const availableBooks = await request('/api/books?availableOnly=true');
  assert.equal(availableBooks.body.total, 1);
  assert.equal(availableBooks.body.books[0].title, 'ZZZ Pagination Sample');
  assert.equal((await request('/api/books?sort=availability&pageSize=1')).body.books[0].title, 'ZZZ Pagination Sample');
  assert.equal((await request('/api/loans', 'POST', {
    libraryId: 'RKM2026001',
    barcode: 'RKM-000001-001',
  })).status, 409);

  const returnResponse = await request(`/api/loans/${issueResponse.body.loanId}/return`, 'POST', {});
  assert.equal(returnResponse.status, 200);
  const returnedBook = (await request('/api/books')).body.books[0];
  assert.equal(returnedBook.availableCopies, 1);
  assert.equal(returnedBook.availableBarcodes, 'RKM-000001-001');

  assert.equal((await request('/api/auth/login', 'POST', {
    identifier: 'reader@example.test',
    password: studentPassword,
  })).status, 200);
  assert.equal((await request('/api/locations')).status, 403);
  assert.equal((await request('/api/librarians')).status, 403);
  const dashboard = await request('/api/dashboard');
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.stats.students, null);

  assert.equal((await request('/api/auth/login', 'POST', {
    identifier: 'admin@example.test',
    password: administratorPassword,
  })).status, 200);
  const administratorDashboard = await request('/api/dashboard');
  assert.equal(administratorDashboard.body.stats.students, 2);
  assert.equal(administratorDashboard.body.stats.activeLoans, 0);
  const createdLibrarian = await request('/api/librarians', 'POST', {
    name: 'New Librarian',
    email: 'librarian@example.test',
    password: 'LibrarianLogin!2026',
  });
  assert.equal(createdLibrarian.status, 201);
  assert.equal((await request('/api/librarians')).body.librarians[0].googleLinked, 0);

  const previousFetch = global.fetch;
  const previousApiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const missingKeyChat = await request('/api/chat', 'POST', { message: 'Find me a book' });
  assert.equal(missingKeyChat.status, 503);
  assert.match(missingKeyChat.body.error, /GEMINI_API_KEY/);
  process.env.GEMINI_API_KEY = 'test-key';
  let geminiRequestBody;
  global.fetch = async (url, options) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      geminiRequestBody = JSON.parse(options.body);
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                reply: 'Here is a book that matches your topic.',
                recommendations: [{ bookId: availableBook.id, reason: 'Matches the requested topic.' }],
              }),
            }],
          },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return previousFetch(url, options);
  };
  try {
    const chat = await request('/api/chat', 'POST', {
      message: 'sample topic',
      history: [
        { role: 'user', text: 'I like science.' },
        { role: 'assistant', text: 'I can help with that.' },
      ],
    });
    assert.equal(chat.status, 200);
    assert.equal(chat.body.reply, 'Here is a book that matches your topic.');
    assert.equal(chat.body.recommendations[0].locations, 'A / A-01');
    assert.equal(chat.body.recommendations[0].availableCopies, 1);
    assert.equal(geminiRequestBody.contents[0].role, 'user');
    assert.equal(geminiRequestBody.contents[1].role, 'model');

    const legacyRecommendation = await request('/api/recommendations', 'POST', { query: 'sample topic' });
    assert.equal(legacyRecommendation.status, 200);
    assert.equal(legacyRecommendation.body.recommendations.length, 1);
    assert.equal((await request('/api/chat', 'POST', {
      message: 'follow up',
      history: [{ role: 'unknown', text: 'invalid' }],
    })).status, 400);
  } finally {
    global.fetch = previousFetch;
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
  }
});
