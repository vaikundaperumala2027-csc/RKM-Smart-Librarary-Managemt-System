'use strict';

const ExcelJS = require('exceljs');
const { createRuntimeDatabase } = require('../database');

function cellValue(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if (value.text) return String(value.text).trim();
    if (value.result !== undefined) return cellValue(value.result);
    if (Array.isArray(value.richText)) return value.richText.map((item) => item.text || '').join('').trim();
    return '';
  }
  return typeof value === 'string' ? value.trim() : value;
}

function barcodeText(value) {
  const barcode = cellValue(value);
  if (typeof barcode === 'number' && Number.isFinite(barcode)) {
    return Number.isInteger(barcode) ? String(barcode) : String(barcode).replace(/\.0+$/, '');
  }
  return String(barcode || '').trim();
}

function dateText(value) {
  const date = cellValue(value);
  if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  if (typeof date === 'number' && Number.isFinite(date)) {
    return new Date(Date.UTC(1899, 11, 30) + date * 86400000).toISOString().slice(0, 10);
  }
  const parsed = Date.parse(date);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString().slice(0, 10);
}

function priceNumber(value) {
  const price = cellValue(value);
  if (price === '') return null;
  const parsed = typeof price === 'number'
    ? price
    : Number(String(price).replace(/[,\s₹$]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRackCode(value) {
  const code = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return code || 'UNASSIGNED';
}

function bookKey(title, author, category) {
  return JSON.stringify([title, author, category].map((value) => value.trim().toLocaleLowerCase()));
}

async function insertRows(tx, table, columns, rows, returning) {
  const inserted = [];
  for (let offset = 0; offset < rows.length; offset += 250) {
    const batch = rows.slice(offset, offset + 250);
    const placeholders = batch
      .map(() => `(${columns.map(() => '?').join(', ')})`)
      .join(', ');
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders} RETURNING ${returning}`;
    inserted.push(...await tx.prepare(sql).all(...batch.flat()));
  }
  return inserted;
}

async function readWorkbook(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const rackByBarcode = new Map();
  const locationSheet = workbook.getWorksheet('Sheet2');
  if (locationSheet) {
    locationSheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const barcode = barcodeText(row.getCell(1).value);
      const rack = cellValue(row.getCell(2).value);
      if (barcode && rack && !rackByBarcode.has(barcode)) rackByBarcode.set(barcode, String(rack));
    });
  }

  const entries = [];
  const stats = { rowsRead: 0, missingBarcode: 0, missingTitle: 0, missingAuthor: 0 };
  for (const sheet of workbook.worksheets) {
    if (sheet.name === 'Sheet2') continue;
    const headerRow = sheet.getRow(1);
    const columns = new Map();
    headerRow.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
      columns.set(String(cellValue(cell.value)).toLocaleLowerCase(), columnNumber);
    });
    const column = (name) => columns.get(name.toLocaleLowerCase());
    const barcodeColumn = column('barcode');
    const titleColumn = column('title');
    const authorColumn = column('author name');
    if (!barcodeColumn || !titleColumn || !authorColumn) {
      throw new Error(`Sheet "${sheet.name}" must contain BARCODE, TITLE, and AUTHOR NAME columns.`);
    }

    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const barcode = barcodeText(row.getCell(barcodeColumn).value);
      const title = String(cellValue(row.getCell(titleColumn).value) || '').trim();
      const author = String(cellValue(row.getCell(authorColumn).value) || '').trim();
      if (!barcode) stats.missingBarcode += 1;
      if (!title) stats.missingTitle += 1;
      if (title && !author) stats.missingAuthor += 1;
      if (!barcode || !title) return;
      stats.rowsRead += 1;

      const field = (name) => {
        const index = column(name);
        return index ? cellValue(row.getCell(index).value) : '';
      };
      const sheetRack = String(field('rack number') || '').trim();
      const mappedRack = sheetRack ? '' : rackByBarcode.get(barcode) || '';
      const rawRack = sheetRack || mappedRack || 'UNASSIGNED';
      const source = String(field('source') || '').trim();
      const department = String(field('department') || '').trim();
      const category = department || source || 'General';
      entries.push({
        barcode,
        title,
        author: author || 'Unknown author',
        category,
        source,
        department,
        rackSource: sheetRack ? 'sheet' : mappedRack ? 'barcode-mapping' : 'unassigned',
        rackCode: normalizeRackCode(rawRack),
        rackName: rawRack === 'UNASSIGNED' ? 'Unassigned location' : `Rack ${String(rawRack).trim()}`,
        purchaseDate: dateText(field('date')),
        price: priceNumber(field('price')),
      });
    });
  }
  return { entries, stats, rackMappings: rackByBarcode.size };
}

async function main() {
  const filePath = process.argv.slice(2).find((argument) => argument !== '--dry-run');
  const dryRun = process.argv.includes('--dry-run');
  if (!filePath) {
    throw new Error('Usage: npm run import-books -- <workbook.xlsx> [--dry-run]');
  }

  const { entries, stats, rackMappings } = await readWorkbook(filePath);
  if (dryRun) {
    const barcodes = new Set();
    const uniqueEntries = [];
    let duplicateBarcodes = 0;
    for (const entry of entries) {
      if (barcodes.has(entry.barcode)) {
        duplicateBarcodes += 1;
      } else {
        barcodes.add(entry.barcode);
        uniqueEntries.push(entry);
      }
    }
    console.log(JSON.stringify({
      mode: 'dry-run (no database changes)',
      ...stats,
      uniqueRacks: new Set(uniqueEntries.map((entry) => entry.rackCode)).size,
      duplicateBarcodes,
      rackMappingsApplied: uniqueEntries.filter((entry) => entry.rackSource === 'barcode-mapping').length,
      copiesWithUnassignedRack: uniqueEntries.filter((entry) => entry.rackSource === 'unassigned').length,
      rackMappings,
    }, null, 2));
    return;
  }

  const db = await createRuntimeDatabase();
  try {
    const existingCopies = new Set((await db.prepare('SELECT barcode FROM copies').all())
      .map((row) => row.barcode.toLocaleLowerCase()));
    const books = new Map();
    for (const book of await db.prepare('SELECT id, title, author, category FROM books').all()) {
      books.set(bookKey(book.title, book.author, book.category), book.id);
    }
    const racks = new Map((await db.prepare('SELECT id, code FROM racks').all()).map((rack) => [rack.code.toLocaleUpperCase(), rack.id]));
    const shelves = new Map((await db.prepare('SELECT id, rack_id, code FROM shelves').all())
      .map((shelf) => [`${shelf.rack_id}:${shelf.code.toLocaleUpperCase()}`, shelf.id]));
    const report = {
      rowsRead: stats.rowsRead,
      booksCreated: 0,
      copiesImported: 0,
      duplicateBarcodesSkipped: 0,
      missingBarcode: stats.missingBarcode,
      missingTitle: stats.missingTitle,
      unknownAuthors: stats.missingAuthor,
      rackMappingsUsed: 0,
      copiesWithUnassignedRack: 0,
    };

    await db.transaction(async (tx) => {
      const importEntries = [];
      for (const entry of entries) {
        const barcodeKey = entry.barcode.toLocaleLowerCase();
        if (existingCopies.has(barcodeKey)) {
          report.duplicateBarcodesSkipped += 1;
          continue;
        }
        existingCopies.add(barcodeKey);
        importEntries.push(entry);
      }

      const newRackEntries = new Map();
      for (const entry of importEntries) {
        if (!racks.has(entry.rackCode) && !newRackEntries.has(entry.rackCode)) {
          newRackEntries.set(entry.rackCode, entry.rackName);
        }
      }
      const insertedRacks = await insertRows(
        tx,
        'racks',
        ['code', 'name'],
        [...newRackEntries].map(([code, name]) => [code, name]),
        'id, code',
      );
      for (const rack of insertedRacks) racks.set(rack.code.toLocaleUpperCase(), rack.id);

      const newShelves = new Map();
      for (const entry of importEntries) {
        const rackId = racks.get(entry.rackCode);
        const shelfKey = `${rackId}:UNSPECIFIED`;
        if (!shelves.has(shelfKey)) newShelves.set(rackId, 'UNSPECIFIED');
      }
      const insertedShelves = await insertRows(
        tx,
        'shelves',
        ['rack_id', 'code', 'name'],
        [...newShelves.keys()].map((rackId) => [rackId, 'UNSPECIFIED', 'Shelf not specified']),
        'id, rack_id, code',
      );
      for (const shelf of insertedShelves) {
        shelves.set(`${shelf.rack_id}:${shelf.code.toLocaleUpperCase()}`, shelf.id);
      }

      const newBooks = new Map();
      for (const entry of importEntries) {
        const key = bookKey(entry.title, entry.author, entry.category);
        if (!books.has(key) && !newBooks.has(key)) newBooks.set(key, entry);
      }
      const insertedBooks = await insertRows(
        tx,
        'books',
        ['title', 'author', 'category', 'source', 'department'],
        [...newBooks.values()].map((entry) => [
          entry.title,
          entry.author,
          entry.category,
          entry.source,
          entry.department,
        ]),
        'id, title, author, category',
      );
      for (const book of insertedBooks) {
        books.set(bookKey(book.title, book.author, book.category), book.id);
      }
      report.booksCreated = insertedBooks.length;

      const copyRows = importEntries.map((entry) => {
        if (entry.rackSource === 'barcode-mapping') report.rackMappingsUsed += 1;
        if (entry.rackSource === 'unassigned') report.copiesWithUnassignedRack += 1;
        return [
          books.get(bookKey(entry.title, entry.author, entry.category)),
          entry.barcode,
          shelves.get(`${racks.get(entry.rackCode)}:UNSPECIFIED`),
          entry.source,
          entry.purchaseDate,
          entry.price,
        ];
      });
      await insertRows(
        tx,
        'copies',
        ['book_id', 'barcode', 'shelf_id', 'source', 'purchase_date', 'price'],
        copyRows,
        'id',
      );
      report.copiesImported = copyRows.length;
    });
    console.log(JSON.stringify({ mode: 'imported', ...report }, null, 2));
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
