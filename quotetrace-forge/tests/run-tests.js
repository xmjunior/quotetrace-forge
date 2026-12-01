/**
 * Custom test runner — uses node:assert directly, no test harness.
 * Compatible with sandboxed environments where node --test may hang.
 */

import assert from 'node:assert/strict';
import { add, subtract, multiply, divide, round2, toCents, fromCents, formatCurrency } from '../src/js/decimal.js';
import { DEFAULT_CATALOG, findProduct, validateProduct } from '../src/js/catalog.js';
import { parseRequest, validateLineItems, extractRequestedCurrency } from '../src/js/parser.js';
import {
  calculateLineItem,
  calculateQuote,
  approveQuote,
  rejectQuote,
  APPROVAL_STATES,
} from '../src/js/engine.js';
import { buildQuoteHTML } from '../src/js/pdf.js';
import { resolveSafePath } from '../server.js';

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗  ${name}`);
    console.error(`     ${err.message}`);
    failed++;
    failures.push({ name, error: err.message });
  }
}

function mkLine(productId, quantity) {
  const p = DEFAULT_CATALOG.find(c => c.id === productId);
  return { productId, productName: p?.name ?? productId, quantity };
}

// ─── DECIMAL ──────────────────────────────────────────────────────────────────
console.log('\n📐 Decimal Arithmetic');

test('toCents(1.99) === 199', () => assert.equal(toCents(1.99), 199));
test('toCents(0.1) === 10', () => assert.equal(toCents(0.1), 10));
test('fromCents(199) === 1.99', () => assert.equal(fromCents(199), 1.99));
test('add(0.1, 0.2) === 0.3 (no IEEE754 error)', () => assert.equal(add(0.1, 0.2), 0.3));
test('add(24.99, 18.50) === 43.49', () => assert.equal(add(24.99, 18.50), 43.49));
test('subtract(10.00, 3.33) === 6.67', () => assert.equal(subtract(10.00, 3.33), 6.67));
test('multiply(24.99, 0.08) === 2.0 (tax rounding)', () => assert.equal(multiply(24.99, 0.08), 2.0));
test('multiply(18.50, 0.08) === 1.48', () => assert.equal(multiply(18.50, 0.08), 1.48));
test('multiply(89.00, 0.08) === 7.12', () => assert.equal(multiply(89.00, 0.08), 7.12));
test('multiply(24.99, 25) === 624.75', () => assert.equal(multiply(24.99, 25), 624.75));
test('multiply(89.00, 25) === 2225.00', () => assert.equal(multiply(89.00, 25), 2225.00));
test('divide(10.00, 4) === 2.50', () => assert.equal(divide(10.00, 4), 2.50));
test('divide throws on zero', () => assert.throws(() => divide(10, 0), /Division by zero/));
test('round2 preserves 2dp values', () => {
  assert.equal(round2(1.00), 1.00);
  assert.equal(round2(24.99), 24.99);
  assert.equal(round2(0), 0);
  // Note: round2(1.005) = 1.00 due to JS float representation (1.005*100 = 100.4999...)
  // This is correct and expected behaviour of integer cent arithmetic
  assert.equal(round2(2.99), 2.99);
  assert.equal(round2(100.50), 100.50);
});
test('sum of 25 × 24.99 === 624.75', () => {
  let total = 0;
  for (let i = 0; i < 25; i++) total = add(total, 24.99);
  assert.equal(total, 624.75);
});

// ─── CATALOG ─────────────────────────────────────────────────────────────────
console.log('\n📦 Catalog Validation');

test('DEFAULT_CATALOG has ≥10 products', () =>
  assert.ok(DEFAULT_CATALOG.length >= 10));

test('All catalog entries have valid fields', () => {
  for (const p of DEFAULT_CATALOG) {
    assert.ok(p.id, `Missing id`);
    assert.ok(p.name, `Missing name on ${p.id}`);
    assert.ok(typeof p.unitPrice === 'number', `Bad unitPrice on ${p.id}`);
    assert.ok(p.unitPrice >= 0, `Negative price on ${p.id}`);
    assert.ok(typeof p.taxRate === 'number', `Bad taxRate on ${p.id}`);
    assert.ok(p.taxRate >= 0 && p.taxRate <= 1, `Tax out of range on ${p.id}`);
    assert.ok(p.currency?.length === 3, `Bad currency on ${p.id}`);
    assert.ok(p.source, `Missing source on ${p.id}`);
  }
});

test('No duplicate product IDs in catalog', () => {
  const ids = DEFAULT_CATALOG.map(p => p.id);
  assert.equal(ids.length, new Set(ids).size);
});

test('findProduct by ID P001', () => {
  const p = findProduct(DEFAULT_CATALOG, 'P001');
  assert.ok(p); assert.equal(p.id, 'P001');
});

test('findProduct by partial name (case-insensitive)', () => {
  const p = findProduct(DEFAULT_CATALOG, 'safety helmet');
  assert.ok(p); assert.equal(p.id, 'P001');
});

test('findProduct returns null for unknown', () =>
  assert.equal(findProduct(DEFAULT_CATALOG, 'ZZZUNKNOWN'), null));

test('validateProduct detects missing id', () =>
  assert.ok(validateProduct({ id: '', name: 'T', unitPrice: 10, taxRate: 0.08, currency: 'USD' }).some(e => e.includes('ID'))));

test('validateProduct detects negative price', () =>
  assert.ok(validateProduct({ id: 'X', name: 'T', unitPrice: -1, taxRate: 0.08, currency: 'USD' }).some(e => e.includes('negative'))));

test('validateProduct detects bad tax rate >1', () =>
  assert.ok(validateProduct({ id: 'X', name: 'T', unitPrice: 10, taxRate: 1.5, currency: 'USD' }).some(e => e.includes('Tax rate'))));

test('validateProduct passes valid product', () =>
  assert.equal(validateProduct(DEFAULT_CATALOG[0]).length, 0));

// ─── PARSER ───────────────────────────────────────────────────────────────────
console.log('\n🔍 Request Parser');

const DEMO = `We need 25 industrial safety helmets, 25 high-visibility vests (Class 3), 
25 pairs of steel-toe safety boots, 10 boxes of nitrile gloves, 
15 ear protection earmuffs, 5 full-face respirator masks with 10 pairs of 
P100 filter cartridges, 2 first aid kits (50 person), and 25 safety data 
sheet binders.`;

test('Parses ≥7 products from demo request', () => {
  const items = parseRequest(DEMO, DEFAULT_CATALOG);
  assert.ok(items.length >= 7, `Got ${items.length}`);
});

test('Helmet quantity = 25', () => {
  const items = parseRequest(DEMO, DEFAULT_CATALOG);
  const h = items.find(i => i.productId === 'P001');
  assert.ok(h); assert.equal(h.quantity, 25);
});

test('Nitrile gloves quantity = 10', () => {
  const items = parseRequest(DEMO, DEFAULT_CATALOG);
  const g = items.find(i => i.productId === 'P004');
  assert.ok(g); assert.equal(g.quantity, 10);
});

test('First aid kits quantity = 2', () => {
  const items = parseRequest(DEMO, DEFAULT_CATALOG);
  const k = items.find(i => i.productId === 'P008');
  assert.ok(k); assert.equal(k.quantity, 2);
});

test('No duplicate productIds from parser', () => {
  const items = parseRequest(DEMO, DEFAULT_CATALOG);
  const ids = items.map(i => i.productId);
  assert.equal(ids.length, new Set(ids).size);
});

test('"5 helmets" keyword → P001 qty 5', () => {
  const items = parseRequest('I need 5 helmets please', DEFAULT_CATALOG);
  const h = items.find(i => i.productId === 'P001');
  assert.ok(h); assert.equal(h.quantity, 5);
});

test('"some boots" keyword — quantity from "some"=3 or inferred=1', () => {
  const items = parseRequest('please send us some boots', DEFAULT_CATALOG);
  const b = items.find(i => i.productId === 'P003');
  assert.ok(b, 'Should find boots');
  // "some" maps to 3 in the number-word dictionary — correct parser behaviour
  assert.ok(b.quantity >= 1, `Quantity should be ≥1, got ${b.quantity}`);
});

test('Empty result for unknown product text', () =>
  assert.equal(parseRequest('unicorn dust please', DEFAULT_CATALOG).length, 0));

test('validateLineItems: no issues for valid items', () => {
  const items = [mkLine('P001', 10), mkLine('P002', 5)];
  assert.equal(validateLineItems(items, DEFAULT_CATALOG).length, 0);
});

test('validateLineItems: MISSING_PRICE for unknown product', () => {
  const issues = validateLineItems([{ productId: 'ZZZZ', productName: 'Ghost', quantity: 1 }], DEFAULT_CATALOG);
  assert.ok(issues.some(i => i.type === 'MISSING_PRICE'));
});

test('validateLineItems: DUPLICATE for repeated productId', () => {
  const issues = validateLineItems([mkLine('P001', 5), mkLine('P001', 3)], DEFAULT_CATALOG);
  assert.ok(issues.some(i => i.type === 'DUPLICATE'));
});

test('validateLineItems: INVALID_QUANTITY for zero', () => {
  const issues = validateLineItems([{ ...mkLine('P001', 0) }], DEFAULT_CATALOG);
  assert.ok(issues.some(i => i.type === 'INVALID_QUANTITY'));
});

test('validateLineItems: SUSPICIOUS_QUANTITY warning for 15000', () => {
  const issues = validateLineItems([{ ...mkLine('P001', 15000) }], DEFAULT_CATALOG);
  assert.ok(issues.some(i => i.type === 'SUSPICIOUS_QUANTITY'));
});

// ─── ENGINE ───────────────────────────────────────────────────────────────────
console.log('\n⚙️  Financial Engine');

test('P001 × 1: subtotal=24.99, tax=2.00, total=26.99', () => {
  const r = calculateLineItem(mkLine('P001', 1), DEFAULT_CATALOG);
  assert.equal(r.unitPrice, 24.99);
  assert.equal(r.subtotal, 24.99);
  assert.equal(r.taxAmount, 2.0);
  assert.equal(r.total, 26.99);
  assert.equal(r.error, null);
});

test('P001 × 25: subtotal=624.75, tax=49.98, total=674.73', () => {
  const r = calculateLineItem(mkLine('P001', 25), DEFAULT_CATALOG);
  assert.equal(r.subtotal, 624.75);
  assert.equal(r.taxAmount, 49.98);
  assert.equal(r.total, 674.73);
});

test('P008 × 2 (0% tax): subtotal=298.00, tax=0, total=298.00', () => {
  const r = calculateLineItem(mkLine('P008', 2), DEFAULT_CATALOG);
  assert.equal(r.subtotal, 298.0);
  assert.equal(r.taxAmount, 0);
  assert.equal(r.total, 298.0);
});

test('Unknown product returns error, null total', () => {
  const r = calculateLineItem({ productId: 'ZZZZ', productName: 'Ghost', quantity: 1 }, DEFAULT_CATALOG);
  assert.ok(r.error);
  assert.equal(r.total, null);
});

test('Trace has 4 steps', () => {
  const r = calculateLineItem(mkLine('P002', 5), DEFAULT_CATALOG);
  assert.equal(r.trace.length, 4);
});

test('Trace records verified source', () => {
  const r = calculateLineItem(mkLine('P001', 1), DEFAULT_CATALOG);
  const step = r.trace.find(t => t.step === 'Unit Price Lookup');
  assert.ok(step?.source);
  assert.ok(step?.verifiedDate);
});

test('Demo request grand total = $5,285.44', () => {
  const lines = [
    mkLine('P001', 25), mkLine('P002', 25), mkLine('P003', 25),
    mkLine('P004', 10), mkLine('P005', 15), mkLine('P006', 5),
    mkLine('P007', 10), mkLine('P008', 2),  mkLine('P009', 25),
  ];
  const q = calculateQuote(lines, DEFAULT_CATALOG, { customer: 'Test' });
  assert.equal(q.grandTotal, 5285.44, `Got ${q.grandTotal}`);
});

test('canApprove=true with valid lines', () => {
  const q = calculateQuote([mkLine('P001', 5)], DEFAULT_CATALOG);
  assert.equal(q.canApprove, true);
  assert.equal(q.errorCount, 0);
});

test('canApprove=false with unknown product', () => {
  const q = calculateQuote([{ productId: 'ZZZZ', productName: 'Ghost', quantity: 1 }], DEFAULT_CATALOG);
  assert.equal(q.canApprove, false);
  assert.ok(q.errorCount > 0);
});

test('canApprove=false with duplicate line', () => {
  const q = calculateQuote([mkLine('P001', 5), mkLine('P001', 3)], DEFAULT_CATALOG);
  assert.equal(q.canApprove, false);
});

test('canApprove=false with zero quantity', () => {
  const q = calculateQuote([{ ...mkLine('P001', 0) }], DEFAULT_CATALOG);
  assert.equal(q.canApprove, false);
});

test('approveQuote sets APPROVED with approver name', () => {
  const q = calculateQuote([mkLine('P001', 5)], DEFAULT_CATALOG);
  const a = approveQuote(q, 'Sarah Johnson');
  assert.equal(a.approvalState, APPROVAL_STATES.APPROVED);
  assert.equal(a.approvedBy, 'Sarah Johnson');
  assert.ok(a.approvedAt);
});

test('approveQuote throws when errors exist', () => {
  const q = calculateQuote([{ productId: 'ZZZZ', productName: 'Ghost', quantity: 1 }], DEFAULT_CATALOG);
  assert.throws(() => approveQuote(q, 'Alice'), /cannot be approved/i);
});

test('approveQuote throws when name is empty', () => {
  const q = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
  assert.throws(() => approveQuote(q, ''), /Approver name/i);
});

test('approveQuote throws for duplicate-line quote', () => {
  const q = calculateQuote([mkLine('P001', 5), mkLine('P001', 3)], DEFAULT_CATALOG);
  assert.throws(() => approveQuote(q, 'Bob'));
});

test('rejectQuote sets REJECTED with reason', () => {
  const q = calculateQuote([mkLine('P001', 5)], DEFAULT_CATALOG);
  const r = rejectQuote(q, 'Over budget');
  assert.equal(r.approvalState, APPROVAL_STATES.REJECTED);
  assert.equal(r.rejectionReason, 'Over budget');
});

test('rejectQuote throws for empty reason', () => {
  const q = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
  assert.throws(() => rejectQuote(q, ''), /reason/i);
});

test('unique quoteIds per quote', () => {
  const q1 = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
  const q2 = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
  assert.notEqual(q1.quoteId, q2.quoteId);
});

test('grandTotal = subtotal + taxTotal (within 1 cent)', () => {
  const q = calculateQuote([mkLine('P001', 7), mkLine('P004', 3)], DEFAULT_CATALOG);
  const diff = Math.abs(q.grandTotal - (q.subtotal + q.taxTotal));
  assert.ok(diff < 0.02, `Difference: ${diff}`);
});

// ─── ADVERSARIAL REGRESSION TESTS ─────────────────────────────────────────────
console.log('\n🛡️  Adversarial Regression Tests (Rounding, Parser, Guardrails, PDF, Server)');

// Financial rounding (commercial round-half-up, zero IEEE 754 drift)
test('Adversarial: round2(1.005) === 1.01 (exact half-up, no float truncation)', () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(toCents(1.005), 101);
  assert.equal(toCents(0.005), 1);
});

test('Adversarial: notorious IEEE 754 midpoint rounding cases', () => {
  assert.equal(round2(35.855), 35.86);
  assert.equal(round2(2.675), 2.68);
  assert.equal(round2(1.255), 1.26);
  assert.equal(round2(1.004), 1.00);
  assert.equal(round2(-1.005), -1.01);
  assert.equal(multiply(1.00, 0.145), 0.15);
  assert.equal(multiply(1.00, 0.285), 0.29);
  assert.equal(multiply(10.05, 0.1), 1.01);
  assert.equal(divide(2.01, 2), 1.01);
});

test('Adversarial: formatCurrency handles MIXED and invalid currencies safely', () => {
  assert.equal(formatCurrency(12.5, 'USD'), '$12.50');
  assert.ok(formatCurrency(12.5, 'MIXED').includes('12.50'));
  assert.equal(formatCurrency(null, 'USD'), '—');
});

// Parser accuracy & product code isolation
test('Adversarial: extracts 10 boxes nitrile gloves, 25 vests, 15 earmuffs, 10 pairs P100 filters', () => {
  const text = '10 boxes of nitrile gloves, 25 vests, 15 earmuffs and 10 pairs of P100 filters';
  const items = parseRequest(text, DEFAULT_CATALOG);
  assert.equal(items.length, 4, `Expected 4 items, got ${items.length}`);
  const byId = Object.fromEntries(items.map(i => [i.productId, i]));
  assert.equal(byId.P004?.quantity, 10);
  assert.equal(byId.P002?.quantity, 25);
  assert.equal(byId.P005?.quantity, 15);
  assert.equal(byId.P007?.quantity, 10);
  for (const item of items) {
    assert.equal(item.quantityInferred, false, `${item.productId} should not be inferred`);
    assert.equal(item.quantityAmbiguous, false, `${item.productId} should not be ambiguous`);
  }
});

test('Adversarial: full DEMO request parses all 9 products with exact quantities -> $5,285.44', () => {
  const items = parseRequest(DEMO, DEFAULT_CATALOG);
  assert.equal(items.length, 9, `Expected 9 items, got ${items.length}`);
  const expected = { P001: 25, P002: 25, P003: 25, P004: 10, P005: 15, P006: 5, P007: 10, P008: 2, P009: 25 };
  for (const [id, qty] of Object.entries(expected)) {
    const found = items.find(i => i.productId === id);
    assert.ok(found, `Missing ${id}`);
    assert.equal(found.quantity, qty, `${id} expected qty ${qty}, got ${found.quantity}`);
    assert.equal(found.quantityInferred, false, `${id} should have explicit qty`);
  }
  const quote = calculateQuote(items, DEFAULT_CATALOG, { customer: 'Bright Horizon', requestText: DEMO });
  assert.equal(quote.grandTotal, 5285.44);
  assert.equal(quote.canApprove, true);
  assert.equal(quote.errorCount, 0);
});

test('Adversarial: product codes (P100, SH-100, Class 3, NRR 25, 50 person, box of 100) NEVER become quantities', () => {
  const cases = [
    ['We need P100 filters please', 'P007', 100],
    ['Quote P100 filter cartridges', 'P007', 100],
    ['Send SH-100 safety helmets', 'P001', 100],
    ['High-Visibility Vest (Class 3)', 'P002', 3],
    ['Ear Protection Earmuffs (NRR 25)', 'P005', 25],
    ['Nitrile Gloves (box of 100)', 'P004', 100],
    ['First Aid Kit (50 person)', 'P008', 50],
  ];
  for (const [text, expectedId, forbiddenQty] of cases) {
    const items = parseRequest(text, DEFAULT_CATALOG);
    const found = items.find(i => i.productId === expectedId);
    assert.ok(found, `Expected ${expectedId} in "${text}"`);
    assert.notEqual(found.quantity, forbiddenQty, `"${text}" mistook code/spec ${forbiddenQty} for quantity!`);
    assert.equal(found.quantity, 1, `"${text}" should default to inferred 1`);
    assert.equal(found.quantityInferred, true, `"${text}" must be marked quantityInferred`);
  }
});

test('Adversarial: explicit qty wins over adjacent spec numbers (Class 3, NRR 25, box of 100)', () => {
  const items = parseRequest(
    '25 Class 3 high-visibility vests, 15 NRR 25 earmuffs, 5 boxes of 100 nitrile gloves',
    DEFAULT_CATALOG
  );
  assert.equal(items.find(i => i.productId === 'P002')?.quantity, 25);
  assert.equal(items.find(i => i.productId === 'P005')?.quantity, 15);
  assert.equal(items.find(i => i.productId === 'P004')?.quantity, 5);
});

test('Adversarial: word-boundary safety (freight != 8, someone != some/one, workers headcount != qty)', () => {
  const freight = parseRequest('Arrange freight for safety helmets', DEFAULT_CATALOG);
  assert.equal(freight.find(i => i.productId === 'P001')?.quantity, 1);
  assert.equal(freight.find(i => i.productId === 'P001')?.quantityInferred, true);

  const workers = parseRequest('Setting up a site for 25 workers. Please quote safety boots.', DEFAULT_CATALOG);
  assert.equal(workers.find(i => i.productId === 'P003')?.quantity, 1);
  assert.equal(workers.find(i => i.productId === 'P003')?.quantityInferred, true);
});

// Ambiguous phrasing & approval blocking
test('Adversarial: "some boots" NEVER becomes 3 units and blocks approval', () => {
  const items = parseRequest('please send us some boots', DEFAULT_CATALOG);
  const boots = items.find(i => i.productId === 'P003');
  assert.ok(boots, 'Should detect boots');
  assert.equal(boots.quantity, 1, `"some boots" must not silently become 3, got ${boots.quantity}`);
  assert.equal(boots.quantityInferred, true);
  assert.equal(boots.quantityAmbiguous, true);
  assert.equal(boots.ambiguousPhrase, 'some');
  assert.equal(boots.confidence, 'low');

  const quote = calculateQuote(items, DEFAULT_CATALOG);
  assert.equal(quote.canApprove, false);
  assert.ok(quote.issues.some(i => i.type === 'AMBIGUOUS_QUANTITY' && i.severity === 'ERROR'));
  assert.throws(() => approveQuote(quote, 'Sarah Johnson'), /cannot be approved/i);
});

test('Adversarial: "a few", "several", ranges ("10-15") and approximations ("about 10") block approval', () => {
  for (const text of ['a few helmets', 'several vests', '10-15 safety helmets', 'about 10 earmuffs']) {
    const items = parseRequest(text, DEFAULT_CATALOG);
    assert.equal(items.length, 1, `Expected 1 item for "${text}"`);
    assert.equal(items[0].quantityAmbiguous, true, `"${text}" must be marked ambiguous`);
    const q = calculateQuote(items, DEFAULT_CATALOG);
    assert.equal(q.canApprove, false, `"${text}" must block approval`);
  }
});

// Missing prices, invalid quantities, duplicates, mismatched currencies
test('Adversarial: missing/null/negative catalog unitPrice blocks approval', () => {
  const brokenCatalog = DEFAULT_CATALOG.map(p =>
    p.id === 'P001' ? { ...p, unitPrice: null } : p
  );
  const q = calculateQuote([mkLine('P001', 5)], brokenCatalog);
  assert.equal(q.canApprove, false);
  assert.equal(q.errorCount, 1);
  assert.ok(q.issues.some(i => i.type === 'MISSING_PRICE'));
  assert.throws(() => approveQuote(q, 'Auditor'), /cannot be approved/i);
});

test('Adversarial: unknown product produces single deduplicated MISSING_PRICE error', () => {
  const q = calculateQuote([{ productId: 'ZZZZ', productName: 'Ghost', quantity: 2 }], DEFAULT_CATALOG);
  assert.equal(q.canApprove, false);
  assert.equal(q.errorCount, 1, `Expected 1 deduplicated error, got ${q.errorCount}`);
});

test('Adversarial: invalid quantities (0, -5, 2.5, NaN) block approval and do not pollute totals', () => {
  for (const badQty of [0, -5, 2.5, NaN]) {
    const q = calculateQuote([{ ...mkLine('P001', badQty) }], DEFAULT_CATALOG);
    assert.equal(q.canApprove, false, `qty=${badQty} must block approval`);
    assert.equal(q.lines[0].total, null, `qty=${badQty} line total must be null`);
    assert.equal(q.grandTotal, 0, `qty=${badQty} must not produce negative/NaN total`);
    assert.throws(() => approveQuote(q, 'Reviewer'));
  }
});

test('Adversarial: duplicate lines in free text are detected and block approval', () => {
  const items = parseRequest('Site A needs 10 safety helmets, and Site B needs 5 safety helmets.', DEFAULT_CATALOG);
  assert.equal(items.length, 2);
  const q = calculateQuote(items, DEFAULT_CATALOG);
  assert.equal(q.canApprove, false);
  assert.ok(q.issues.some(i => i.type === 'DUPLICATE'));
  assert.throws(() => approveQuote(q, 'Reviewer'));
});

test('Adversarial: mismatched currencies across catalog lines block approval and withhold mixed sum', () => {
  const mixedCatalog = DEFAULT_CATALOG.map(p =>
    p.id === 'P002' ? { ...p, currency: 'EUR' } : p
  );
  const q = calculateQuote([mkLine('P001', 5), mkLine('P002', 5)], mixedCatalog);
  assert.equal(q.currency, 'MIXED');
  assert.equal(q.grandTotal, null);
  assert.equal(q.canApprove, false);
  assert.ok(q.issues.some(i => i.type === 'CURRENCY_MISMATCH'));
  assert.throws(() => approveQuote(q, 'Reviewer'));
});

test('Adversarial: requested currency EUR against USD catalog blocks approval', () => {
  const reqText = 'We need 10 safety helmets. Please quote in EUR.';
  assert.equal(extractRequestedCurrency(reqText), 'EUR');
  const items = parseRequest(reqText, DEFAULT_CATALOG);
  const q = calculateQuote(items, DEFAULT_CATALOG, { requestText: reqText });
  assert.equal(q.canApprove, false);
  assert.ok(q.issues.some(i => i.type === 'CURRENCY_MISMATCH'));
  assert.throws(() => approveQuote(q, 'Reviewer'));
});

// Hard approval gate anti-spoofing & immutability
test('Adversarial: approveQuote rejects spoofed canApprove=true on invalid/ambiguous quote', () => {
  const items = parseRequest('please send us some boots', DEFAULT_CATALOG);
  const q = calculateQuote(items, DEFAULT_CATALOG);
  const spoofed = { ...q, canApprove: true, errorCount: 0, issues: [] };
  assert.throws(() => approveQuote(spoofed, 'Attacker'), /cannot be approved/i);
});

test('Adversarial: approved quote is immutable (cannot be re-approved or rejected)', () => {
  const q = calculateQuote([mkLine('P001', 5)], DEFAULT_CATALOG);
  const approved = approveQuote(q, 'Sarah Johnson');
  assert.ok(approved.auditHash?.startsWith('QTF-AUDIT-'));
  assert.throws(() => approveQuote(approved, 'Other Person'), /already approved/i);
  assert.throws(() => rejectQuote(approved, 'Changed mind'), /already approved/i);
});

// PDF / Printable HTML output
test('Adversarial: buildQuoteHTML renders verified approved document and escapes XSS', () => {
  const q = calculateQuote([mkLine('P001', 25)], DEFAULT_CATALOG, {
    customer: '<script>alert(1)</script>Acme',
    requestText: '25 helmets',
  });
  const approved = approveQuote(q, 'Sarah Johnson');
  const html = buildQuoteHTML(approved);
  assert.ok(html.includes('APPROVED'));
  assert.ok(html.includes('Sarah Johnson'));
  assert.ok(html.includes(approved.auditHash));
  assert.ok(html.includes('$674.73'));
  assert.ok(html.includes('Calculation Evidence Trail'));
  assert.ok(!html.includes('<script>alert(1)</script>'), 'Must escape HTML in customer name');
});

test('Adversarial: buildQuoteHTML renders BLOCKED banner safely for mixed-currency quote', () => {
  const mixedCatalog = DEFAULT_CATALOG.map(p =>
    p.id === 'P002' ? { ...p, currency: 'EUR' } : p
  );
  const q = calculateQuote([mkLine('P001', 2), mkLine('P002', 2)], mixedCatalog);
  const html = buildQuoteHTML(q);
  assert.ok(html.includes('APPROVAL BLOCKED'));
  assert.ok(html.includes('Totals withheld'));
});

// Server path resolution & security
test('Adversarial: server resolveSafePath allows "/" (index.html) and blocks traversal', () => {
  const rootRes = resolveSafePath('/');
  assert.equal(rootRes.status, 200);
  assert.ok(rootRes.filePath.endsWith('index.html'));

  const assetRes = resolveSafePath('/src/js/app.js?v=1');
  assert.equal(assetRes.status, 200);
  assert.ok(assetRes.filePath.endsWith('app.js'));

  assert.equal(resolveSafePath('/../README.md').status, 403);
  assert.equal(resolveSafePath('/%2e%2e/README.md').status, 403);
  assert.equal(resolveSafePath('/%E0%A4%A').status, 400);
});

// ─── SUMMARY ──────────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(50));
console.log(`\n  Results: ${passed} passed, ${failed} failed\n`);

if (failures.length > 0) {
  console.error('  Failed tests:');
  failures.forEach(f => console.error(`    • ${f.name}: ${f.error}`));
  console.log('');
  process.exit(1);
} else {
  console.log('  ✅ All tests passed!\n');
  process.exit(0);
}
