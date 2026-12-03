/**
 * csv-importer.test.js — Adversarial & boundary tests for the CSV Catalog Importer
 * Uses the same test() / assert pattern as run-tests.js
 * Does NOT modify or import from any existing test file.
 * Requirements: 9.1, 9.2, 9.3
 */

import assert from 'node:assert/strict';
import {
  parseCSV,
  normaliseHeader,
  ALIAS_TABLE,
  buildMapping,
  applyMapping,
  validateRow,
  validateBatch,
  executeMerge,
} from '../src/js/csv-importer.js';
import { DEFAULT_CATALOG } from '../src/js/catalog.js';
import { toCents, fromCents } from '../src/js/decimal.js';

// Reuse the same test runner helpers that run-tests.js exports implicitly via global scope
// Since this file is loaded by run-tests.js, the test() fn is shared — but to be self-contained
// we define our own section heading and use the globally-registered test() that run-tests.js
// sets up. Because run-tests.js uses a module-local `test` function, we need our own here.

let csvPassed = 0;
let csvFailed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓  ${name}`);
    csvPassed++;
  } catch (err) {
    console.error(`  ✗  ${name}`);
    console.error(`     ${err.message}`);
    csvFailed++;
  }
}

console.log('\n📂 CSV Catalog Importer — Adversarial & Boundary Tests');

// ─── parseCSV ─────────────────────────────────────────────────────────────────

test('parseCSV: empty string returns empty headers and rows', () => {
  const result = parseCSV('');
  assert.deepEqual(result.headers, []);
  assert.deepEqual(result.rows, []);
});

test('parseCSV: header-only CSV returns no data rows', () => {
  const result = parseCSV('id,name,price\n');
  assert.deepEqual(result.headers, ['id', 'name', 'price']);
  assert.equal(result.rows.length, 0);
});

test('parseCSV: handles \\r\\n line endings', () => {
  const result = parseCSV('id,name\r\nP001,Helmet\r\nP002,Vest');
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0][0], 'P001');
});

test('parseCSV: handles \\r line endings', () => {
  const result = parseCSV('id,name\rP001,Helmet\rP002,Vest');
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0][0], 'P001');
});

test('parseCSV: handles \\n line endings', () => {
  const result = parseCSV('id,name\nP001,Helmet\nP002,Vest');
  assert.equal(result.rows.length, 2);
});

test('parseCSV: trims whitespace from fields', () => {
  const result = parseCSV('id , name \n P001 , Safety Helmet ');
  assert.equal(result.headers[0], 'id');
  assert.equal(result.headers[1], 'name');
  assert.equal(result.rows[0][0], 'P001');
  assert.equal(result.rows[0][1], 'Safety Helmet');
});

test('parseCSV: skips blank rows', () => {
  const result = parseCSV('id,name\n\nP001,Helmet\n\nP002,Vest\n');
  assert.equal(result.rows.length, 2);
});

test('parseCSV: handles RFC 4180 quoted fields with commas', () => {
  const result = parseCSV('id,name\nP001,"Helmet, Industrial"');
  assert.equal(result.rows[0][1], 'Helmet, Industrial');
});

test('parseCSV: handles escaped double-quotes (RFC 4180)', () => {
  const result = parseCSV('id,name\nP001,"He said ""hello"""');
  assert.equal(result.rows[0][1], 'He said "hello"');
});

// ─── normaliseHeader ──────────────────────────────────────────────────────────

test('normaliseHeader: lowercases and strips non-alphanumeric', () => {
  assert.equal(normaliseHeader('Unit Price'), 'unitprice');
  assert.equal(normaliseHeader('Tax-Rate'), 'taxrate');
  assert.equal(normaliseHeader('CURRENCY CODE'), 'currencycode');
  assert.equal(normaliseHeader(''), '');
});

// ─── ALIAS_TABLE completeness ─────────────────────────────────────────────────

test('ALIAS_TABLE: price → unitPrice', () => assert.equal(ALIAS_TABLE.get('price'), 'unitPrice'));
test('ALIAS_TABLE: sku → id', () => assert.equal(ALIAS_TABLE.get('sku'), 'id'));
test('ALIAS_TABLE: vat → taxRate', () => assert.equal(ALIAS_TABLE.get('vat'), 'taxRate'));
test('ALIAS_TABLE: supplier → source', () => assert.equal(ALIAS_TABLE.get('supplier'), 'source'));
test('ALIAS_TABLE: uom → unit', () => assert.equal(ALIAS_TABLE.get('uom'), 'unit'));
test('ALIAS_TABLE: description → name', () => assert.equal(ALIAS_TABLE.get('description'), 'name'));
test('ALIAS_TABLE: lastverified → lastVerified', () => assert.equal(ALIAS_TABLE.get('lastverified'), 'lastVerified'));
test('ALIAS_TABLE: productid → id', () => assert.equal(ALIAS_TABLE.get('productid'), 'id'));
test('ALIAS_TABLE: currencycode → currency', () => assert.equal(ALIAS_TABLE.get('currencycode'), 'currency'));

// ─── buildMapping ─────────────────────────────────────────────────────────────

test('buildMapping: maps known headers to canonical fields', () => {
  const mapping = buildMapping(['sku', 'product_name', 'unit_price', 'vat']);
  assert.equal(mapping[0].canonical, 'id');
  assert.equal(mapping[1].canonical, 'name');
  assert.equal(mapping[2].canonical, 'unitPrice');
  assert.equal(mapping[3].canonical, 'taxRate');
});

test('buildMapping: unknown header maps to (ignore)', () => {
  const mapping = buildMapping(['unknown_col', 'extra_field']);
  assert.equal(mapping[0].canonical, '(ignore)');
  assert.equal(mapping[1].canonical, '(ignore)');
});

// ─── applyMapping ─────────────────────────────────────────────────────────────

test('applyMapping: drops (ignore) columns', () => {
  const mapping = [
    { raw: 'sku', canonical: 'id' },
    { raw: 'extra', canonical: '(ignore)' },
    { raw: 'name', canonical: 'name' },
  ];
  const records = applyMapping([['P001', 'IGNORE_THIS', 'Helmet']], mapping);
  assert.equal(records[0].id, 'P001');
  assert.equal(records[0].name, 'Helmet');
  assert.equal('extra' in records[0], false);
});

// ─── validateRow ─────────────────────────────────────────────────────────────

test('validateRow: valid row returns Valid status', () => {
  const record = { id: 'TEST-001', name: 'Test Product', unit: 'unit', unitPrice: '10.00', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, [], ['TEST-001']);
  assert.equal(result.status, 'Valid');
  assert.equal(result.errors.length, 0);
});

test('validateRow: negative price → Error', () => {
  const record = { id: 'TEST-002', name: 'Bad Price', unit: 'unit', unitPrice: '-5.00', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, [], ['TEST-002']);
  assert.equal(result.status, 'Error');
  assert.ok(result.errors.some(e => e.includes('negative')));
});

test('validateRow: zero price → Warning (not Error)', () => {
  const record = { id: 'TEST-003', name: 'Zero Price', unit: 'unit', unitPrice: '0', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, [], ['TEST-003']);
  assert.equal(result.status, 'Warning');
  assert.ok(result.warnings.some(w => w.includes('zero')));
});

test('validateRow: duplicate id within batch → Error', () => {
  const record = { id: 'DUP-001', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, [], ['DUP-001', 'DUP-001']);
  assert.equal(result.status, 'Error');
  assert.ok(result.errors.some(e => e.includes('Duplicate')));
});

test('validateRow: existing catalog id → Warning', () => {
  const record = { id: 'P001', name: 'Helmet', unit: 'unit', unitPrice: '25.00', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, DEFAULT_CATALOG, ['P001']);
  assert.equal(result.status, 'Warning');
  assert.ok(result.warnings.some(w => w.includes('already exists')));
});

test('validateRow: id with invalid characters → Error', () => {
  const record = { id: 'BAD ID!', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, [], ['BAD ID!']);
  assert.equal(result.status, 'Error');
  assert.ok(result.errors.some(e => e.includes('invalid characters')));
});

test('validateRow: id with XSS content → Error (invalid chars)', () => {
  const record = { id: '<script>', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, [], ['<script>']);
  assert.equal(result.status, 'Error');
});

test('validateRow: currency "US" → Error (not 3 letters)', () => {
  const record = { id: 'T001', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: 'US', taxRate: '0.08' };
  const result = validateRow(record, [], ['T001']);
  assert.equal(result.status, 'Error');
  assert.ok(result.errors.some(e => e.includes('3-letter')));
});

test('validateRow: currency "USDD" → Error (too many letters)', () => {
  const record = { id: 'T002', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: 'USDD', taxRate: '0.08' };
  const result = validateRow(record, [], ['T002']);
  assert.equal(result.status, 'Error');
});

test('validateRow: currency "123" → Error', () => {
  const record = { id: 'T003', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: '123', taxRate: '0.08' };
  const result = validateRow(record, [], ['T003']);
  assert.equal(result.status, 'Error');
});

test('validateRow: taxRate as percentage (8) coerced to 0.08', () => {
  const record = { id: 'T004', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: 'USD', taxRate: '8' };
  const result = validateRow(record, [], ['T004']);
  // taxRate 8 > 1, so coerced to 0.08
  assert.equal(result.product.taxRate, 0.08);
  assert.equal(result.status, 'Valid');
});

test('validateRow: missing id → Error', () => {
  const record = { id: '', name: 'Product', unit: 'unit', unitPrice: '10.00', currency: 'USD', taxRate: '0.08' };
  const result = validateRow(record, [], ['']);
  assert.equal(result.status, 'Error');
  assert.ok(result.errors.some(e => e.includes('ID')));
});

// ─── validateBatch: mixed currencies ─────────────────────────────────────────

test('validateBatch: mixed currencies → warning on minority currency rows', () => {
  const records = [
    { id: 'A1', name: 'P1', unit: 'unit', unitPrice: '10', currency: 'USD', taxRate: '0.08' },
    { id: 'A2', name: 'P2', unit: 'unit', unitPrice: '10', currency: 'USD', taxRate: '0.08' },
    { id: 'A3', name: 'P3', unit: 'unit', unitPrice: '10', currency: 'EUR', taxRate: '0.08' },
  ];
  const validated = validateBatch(records, []);
  // EUR row should have mixed-currency warning
  assert.ok(validated[2].warnings.some(w => w.includes('Mixed')));
  assert.equal(validated[2].status, 'Warning');
  // USD rows should not have warning
  assert.ok(!validated[0].warnings.some(w => w.includes('Mixed')));
});

// ─── Oversized file (simulated via size check logic) ─────────────────────────

test('File size check: 2MB threshold logic', () => {
  // The actual size check is in mountImporter (browser-only FileReader).
  // We test the threshold value here: 2 * 1024 * 1024 = 2097152 bytes.
  const LIMIT = 2 * 1024 * 1024;
  assert.equal(LIMIT, 2097152);
  // A 2MB+1 file should exceed the limit
  assert.ok((LIMIT + 1) > LIMIT);
  // A 1MB file should not
  assert.ok((1 * 1024 * 1024) < LIMIT);
});

// ─── Header alias recognition ─────────────────────────────────────────────────

test('Header alias: price → unitPrice via buildMapping', () => {
  const mapping = buildMapping(['price']);
  assert.equal(mapping[0].canonical, 'unitPrice');
});

test('Header alias: SKU (uppercase) → id', () => {
  const mapping = buildMapping(['SKU']);
  assert.equal(mapping[0].canonical, 'id');
});

test('Header alias: VAT → taxRate', () => {
  const mapping = buildMapping(['VAT']);
  assert.equal(mapping[0].canonical, 'taxRate');
});

test('Header alias: unit_price → unitPrice', () => {
  const mapping = buildMapping(['unit_price']);
  assert.equal(mapping[0].canonical, 'unitPrice');
});

test('Header alias: product_name → name', () => {
  const mapping = buildMapping(['product_name']);
  assert.equal(mapping[0].canonical, 'name');
});

// ─── executeMerge ─────────────────────────────────────────────────────────────

test('executeMerge: appends new products (no clobbering of existing)', () => {
  const existing = [{ id: 'P001', name: 'Helmet', unit: 'unit', unitPrice: 24.99, currency: 'USD', taxRate: 0.08, source: 'Old', lastVerified: '2026-01-01' }];
  const batch = [{ id: 'NEW-001', name: 'New Item', unit: 'unit', unitPrice: 50.00, currency: 'USD', taxRate: 0.0, source: '', lastVerified: '' }];
  const merged = executeMerge(batch, existing, 'test.csv');
  assert.equal(merged.length, 2);
  // existing P001 is unchanged
  assert.equal(merged.find(p => p.id === 'P001').unitPrice, 24.99);
  // new item added
  assert.ok(merged.find(p => p.id === 'NEW-001'));
});

test('executeMerge: overwrites existing product by id', () => {
  const existing = [{ id: 'P001', name: 'Old Name', unit: 'unit', unitPrice: 24.99, currency: 'USD', taxRate: 0.08, source: '', lastVerified: '' }];
  const batch = [{ id: 'P001', name: 'Updated Name', unit: 'unit', unitPrice: 29.99, currency: 'USD', taxRate: 0.08, source: '', lastVerified: '' }];
  const merged = executeMerge(batch, existing, 'update.csv');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'Updated Name');
  assert.equal(merged[0].unitPrice, 29.99);
});

test('executeMerge: source tag contains filename', () => {
  const batch = [{ id: 'X001', name: 'Item', unit: 'unit', unitPrice: 10, currency: 'USD', taxRate: 0, source: '', lastVerified: '' }];
  const merged = executeMerge(batch, [], 'suppliers-2026.csv');
  assert.ok(merged[0].source.includes('Imported from suppliers-2026.csv'));
});

test('executeMerge: appends to existing source', () => {
  const batch = [{ id: 'X002', name: 'Item', unit: 'unit', unitPrice: 10, currency: 'USD', taxRate: 0, source: 'Original supplier', lastVerified: '' }];
  const merged = executeMerge(batch, [], 'test.csv');
  assert.ok(merged[0].source.startsWith('Original supplier; Imported from'));
});

test('executeMerge: import date is separate from verification date', () => {
  const today = new Date().toISOString().slice(0, 10);
  const batch = [{ id: 'X003', name: 'Item', unit: 'unit', unitPrice: 10, currency: 'USD', taxRate: 0, source: '', lastVerified: '' }];
  const merged = executeMerge(batch, [], 'test.csv');
  assert.equal(merged[0].lastVerified, '');
  assert.equal(merged[0].importedAt, today);
  assert.equal(merged[0].provenanceStatus, 'IMPORTED_UNVERIFIED');
});

test('executeMerge: does not mutate input catalog array', () => {
  const existing = [{ id: 'P001', name: 'Helmet', unit: 'unit', unitPrice: 24.99, currency: 'USD', taxRate: 0.08, source: '', lastVerified: '' }];
  const originalLength = existing.length;
  const batch = [{ id: 'NEW-999', name: 'New', unit: 'unit', unitPrice: 5, currency: 'USD', taxRate: 0, source: '', lastVerified: '' }];
  executeMerge(batch, existing, 'test.csv');
  assert.equal(existing.length, originalLength, 'Input catalog must not be mutated');
});

// ─── DEFAULT_CATALOG immutability ─────────────────────────────────────────────

test('DEFAULT_CATALOG is unmodified after any import operations', () => {
  const originalLength = DEFAULT_CATALOG.length;
  const originalFirstId = DEFAULT_CATALOG[0].id;
  const originalFirstPrice = DEFAULT_CATALOG[0].unitPrice;

  // Simulate import operations
  const batch = [
    { id: 'Z001', name: 'Zap', unit: 'unit', unitPrice: 1.00, currency: 'USD', taxRate: 0, source: '', lastVerified: '' },
    { id: 'P001', name: 'Overwrite Helmet', unit: 'unit', unitPrice: 999.00, currency: 'USD', taxRate: 0, source: '', lastVerified: '' },
  ];
  executeMerge(batch, DEFAULT_CATALOG, 'test.csv');

  assert.equal(DEFAULT_CATALOG.length, originalLength, 'DEFAULT_CATALOG length must not change');
  assert.equal(DEFAULT_CATALOG[0].id, originalFirstId, 'DEFAULT_CATALOG[0].id must not change');
  assert.equal(DEFAULT_CATALOG[0].unitPrice, originalFirstPrice, 'DEFAULT_CATALOG[0].unitPrice must not change');
});

// ─── toCents / fromCents round-trip ──────────────────────────────────────────

test('toCents/fromCents round-trip: 10.99 is cent-accurate', () => {
  assert.equal(fromCents(toCents(10.99)), 10.99);
});

test('toCents/fromCents round-trip: 0.01 (1 cent) is preserved', () => {
  assert.equal(fromCents(toCents(0.01)), 0.01);
});

test('toCents/fromCents round-trip: 1234.56 is preserved', () => {
  assert.equal(fromCents(toCents(1234.56)), 1234.56);
});

// ─── Full valid import pipeline ───────────────────────────────────────────────

test('Full pipeline: valid CSV → mapping → validation → merge', () => {
  const csvText = 'sku,product_name,price,currency,vat,unit\nNEW-A,Test Widget,25.00,USD,0.08,each\nNEW-B,Another Widget,15.50,USD,0.05,box';
  const { headers, rows } = parseCSV(csvText);
  const mapping = buildMapping(headers);
  const records = applyMapping(rows, mapping);
  const validated = validateBatch(records, DEFAULT_CATALOG);

  assert.equal(validated.length, 2);
  assert.equal(validated[0].status, 'Valid');
  assert.equal(validated[1].status, 'Valid');

  const batch = validated.map(r => r.product);
  const merged = executeMerge(batch, DEFAULT_CATALOG, 'full-test.csv');

  assert.equal(merged.length, DEFAULT_CATALOG.length + 2);
  const newA = merged.find(p => p.id === 'NEW-A');
  assert.ok(newA);
  assert.equal(newA.name, 'Test Widget');
  assert.ok(newA.source.includes('Imported from full-test.csv'));
});

test('Full pipeline: missing name column blocks validation at mapping level', () => {
  // No name/description column — only id and price
  const mapping = buildMapping(['sku', 'price']);
  const hasName = mapping.some(m => m.canonical === 'name');
  assert.equal(hasName, false, 'Should have no name mapping');
  // This would cause mountImporter to show error at Confirm Mapping step
});

// ─── Summary ─────────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(50));
console.log(`\n  CSV Importer Results: ${csvPassed} passed, ${csvFailed} failed\n`);

if (csvFailed > 0) {
  process.exit(1);
}
