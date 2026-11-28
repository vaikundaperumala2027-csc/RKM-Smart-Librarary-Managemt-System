'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const test = require('node:test');
const ExcelJS = require('exceljs');
const { createDatabase } = require('../database');

const execFileAsync = promisify(execFile);

test('workbook importer batches books and copies through the runtime database adapter', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rkm-import-'));
  const workbookPath = path.join(directory, 'catalogue.xlsx');
  const databasePath = path.join(directory, 'library.sqlite');
  const workbook = new ExcelJS.Workbook();
  const books = workbook.addWorksheet('Books');
  books.addRow(['BARCODE', 'TITLE', 'AUTHOR NAME', 'RACK NUMBER', 'SOURCE', 'DEPARTMENT', 'DATE', 'PRICE']);
  books.addRow(['1001', 'Book Alpha', 'Writer A', 'A', 'Donation', 'Mechanical', '2026-01-10', 100]);
  books.addRow(['1002', 'Book Alpha', 'Writer A', 'A', 'Donation', 'Mechanical', '2026-01-10', 100]);
  books.addRow(['1003', 'Book Beta', '', '', 'Purchase', 'Computer', '', '']);
  books.addRow(['1001', 'Book Alpha', 'Writer A', 'A', 'Donation', 'Mechanical', '2026-01-10', 100]);
  const locationSheet = workbook.addWorksheet('Sheet2');
  locationSheet.addRow(['BARCODE', 'RACK NUMBER']);
  locationSheet.addRow(['1003', 'B']);
  await workbook.xlsx.writeFile(workbookPath);

  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const env = {
    ...process.env,
    DATABASE_URL: '',
    NODE_ENV: 'test',
    RKM_DB_PATH: databasePath,
    SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
  };
  const { stdout } = await execFileAsync(process.execPath, [
    path.join(__dirname, '..', 'scripts', 'import-books.js'),
    workbookPath,
  ], { env });
  const report = JSON.parse(stdout);
  assert.equal(report.rowsRead, 4);
  assert.equal(report.booksCreated, 2);
  assert.equal(report.copiesImported, 3);
  assert.equal(report.duplicateBarcodesSkipped, 1);
  assert.equal(report.rackMappingsUsed, 1);
  assert.equal(report.copiesWithUnassignedRack, 0);

  const db = createDatabase(databasePath);
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM books').get().count, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM copies').get().count, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM racks').get().count, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM shelves').get().count, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM books WHERE author = 'Unknown author'").get().count, 1);
  } finally {
    db.close();
  }
});
