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

// Test helper: explicit synthetic review, never an automated production approval.
// All older positive approval tests now exercise the mandatory V5 boundary.
function reviewedSingleProductQuote(productId, qty, customer = '') {
  const text = `${qty} ${productId === 'P001' ? 'safety helmets' : 'safety boots'}`;
  const q = calculateQuote([mkLine(productId, qty)], DEFAULT_CATALOG, {requestText:text, customer});
  const review = {reviewer:'Sarah Johnson', reviewedEntireRequest:true, decisions:[
    {start:0,end:text.length,text,status:'INCLUDED',productId,quantity:qty,reason:''}
  ]};
  return {q, authorization:{catalog:DEFAULT_CATALOG,review,
    currentRequestText:text,currentCustomerName:customer}};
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
  const {q,authorization} = reviewedSingleProductQuote('P001',5);
  const a = approveQuote(q, 'Sarah Johnson',authorization);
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
  const {q,authorization} = reviewedSingleProductQuote('P001',5);
  const approved = approveQuote(q, 'Sarah Johnson',authorization);
  assert.ok(approved.auditHash?.startsWith('QTF-AUDIT-'));
  assert.throws(() => approveQuote(approved, 'Other Person'), /already approved/i);
  assert.throws(() => rejectQuote(approved, 'Changed mind'), /already approved/i);
});

// PDF / Printable HTML output
test('Adversarial: buildQuoteHTML renders verified approved document and escapes XSS', () => {
  const {q,authorization} = reviewedSingleProductQuote('P001',25,'<script>alert(1)</script>Acme');
  const approved = approveQuote(q, 'Sarah Johnson',authorization);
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

// ─── P0 REQUEST RECONCILIATION REGRESSION GATES (LAB 2, NOT KIRO) ────────────
console.log('\n🛡 P0 Request Reconciliation');
const verifyRequest = (text) => {
  const lines = parseRequest(text, DEFAULT_CATALOG);
  return calculateQuote(lines, DEFAULT_CATALOG, {requestText:text});
};
test('P0: unknown hydraulic pumps are visible and block approval', () => {
  const q=verifyRequest('Please quote 10 industrial safety helmets and 20 hydraulic pumps.');
  assert.equal(q.canApprove,false);
  assert.ok(q.requestReconciliation.some(r=>r.status==='UNKNOWN' && /hydraulic pumps/i.test(r.rawText)));
  assert.ok(q.issues.some(r=>r.type==='UNRESOLVED_REQUEST'));
});
test('P0: excluded boots remain documented but never billed', () => {
  const q=verifyRequest('Please quote 10 industrial safety helmets and do not include 5 steel-toe safety boots.');
  assert.ok(q.requestReconciliation.some(r=>r.status==='EXCLUDED' && r.productId==='P003'));
  assert.ok(!q.lines.some(r=>r.productId==='P003'));
});
test('P0: European and dot decimal amounts cannot become whole-unit orders', () => {
  for (const text of ['Please quote 1.5 industrial safety helmets.', 'We need 1,5 industrial safety helmets.']) {
    const q=verifyRequest(text);
    assert.equal(q.canApprove,false,text);
    assert.ok(q.issues.some(i=>i.type==='AMBIGUOUS_QUANTITY'),text);
  }
});
test('P0: grouped thousands are intact', () => {
  for (const [quantity,s] of [[1000,'1,000'],[12345,'12,345']]) {
    const q=verifyRequest(`We need ${s} industrial safety helmets.`);
    assert.equal(q.lines.find(l=>l.productId==='P001')?.quantity,quantity);
    assert.ok(q.lines[0].total>0);
  }
});
test('P0: manual deletion of requested item prevents approval', () => {
  const text='Please quote 10 industrial safety helmets and 5 high-visibility vests.';
  const parsed=parseRequest(text,DEFAULT_CATALOG);
  const withoutVest=parsed.filter(l=>l.productId!=='P002');
  const q=calculateQuote(withoutVest,DEFAULT_CATALOG,{requestText:text});
  assert.equal(q.canApprove,false);
  assert.ok(q.issues.some(i=>i.type==='UNRESOLVED_REQUEST'));
});
test('P0: unknown-only requested goods produce an explicit blocking issue', () => {
  const q=verifyRequest('Please quote 20 hydraulic pumps.');
  assert.equal(q.canApprove,false);
  assert.ok(q.requestReconciliation.some(r=>r.status==='UNKNOWN'));
});
test('P0: multiline known catalog item is not flagged as unknown', () => {
  const q=verifyRequest('We need 25 safety data\nsheet binders.');
  assert.equal(q.canApprove,true);
  assert.ok(!q.issues.some(i=>i.type==='UNRESOLVED_REQUEST'));
});
test('P0: ordinary multi-product order remains approvable', () => {
  const q=verifyRequest('We need 10 safety helmets, 5 high-visibility vests and 3 ear protection earmuffs.');
  assert.equal(q.canApprove,true);
  assert.equal(q.errorCount,0);
});
test('P0: P100 product code is not mistaken for unknown goods', () => {
  const q=verifyRequest('We need 10 pairs of P100 filter cartridges.');
  assert.equal(q.canApprove,true);
  assert.equal(q.lines.find(l=>l.productId==='P007').quantity,10);
});
test('P0: nonnumeric written quantity for unknown item blocks approval', () => {
  const q=verifyRequest('We need ten safety helmets and twenty hydraulic pumps.');
  assert.equal(q.canApprove,false);
  assert.ok(q.issues.some(i=>i.type==='UNRESOLVED_REQUEST'));
});
test('P0: explicitly excluded unknown goods must not be billed', () => {
  const q=verifyRequest('Please quote 10 safety helmets and do not include 20 hydraulic pumps.');
  assert.equal(q.canApprove,true);
  assert.ok(!q.lines.some(l=>l.productName?.toLowerCase().includes('hydraulic')));
});

test('P0: a quotation with missing supplier source/date cannot be approved', () => {
  const catalog = DEFAULT_CATALOG.map(p => p.id === 'P001' ? { ...p, source: '', lastVerified: '' } : p);
  const q=calculateQuote([mkLine('P001',10)],catalog);
  assert.equal(q.canApprove,false);
  assert.ok(q.issues.some(i=>i.type==='UNVERIFIED_PRICE_SOURCE'));
  assert.throws(()=>approveQuote({...q, canApprove:true, errorCount:0, issues:[]},'Synthetic reviewer'),/cannot be approved/i);
});

// ─── CSV IMPORTER ──────────────────────────────────────────────────────────────
console.log('\n📂 CSV Catalog Importer — Adversarial & Boundary Tests');

// parseCSV
test('CSV: empty string returns empty headers/rows', () => {
  const r = parseCSV(''); assert.deepEqual(r.headers, []); assert.deepEqual(r.rows, []);
});
test('CSV: header-only CSV has zero data rows', () => {
  assert.equal(parseCSV('id,name,price\n').rows.length, 0);
});
test('CSV: handles \\r\\n endings', () => {
  assert.equal(parseCSV('id,name\r\nP001,Helmet\r\nP002,Vest').rows.length, 2);
});
test('CSV: handles \\r endings', () => {
  assert.equal(parseCSV('id,name\rP001,Helmet\rP002,Vest').rows.length, 2);
});
test('CSV: trims whitespace from fields', () => {
  const r = parseCSV('id , name \n P001 , Helmet ');
  assert.equal(r.headers[0], 'id'); assert.equal(r.rows[0][0], 'P001');
});
test('CSV: skips blank rows', () => {
  assert.equal(parseCSV('id,name\n\nP001,Helmet\n\nP002,Vest\n').rows.length, 2);
});
test('CSV: RFC 4180 quoted fields with commas', () => {
  assert.equal(parseCSV('id,name\nP001,"Helmet, Industrial"').rows[0][1], 'Helmet, Industrial');
});
test('CSV: RFC 4180 escaped double-quotes', () => {
  assert.equal(parseCSV('id,name\nP001,"He said ""hello"""').rows[0][1], 'He said "hello"');
});

// normaliseHeader
test('CSV: normaliseHeader lowercases and strips non-alphanumeric', () => {
  assert.equal(normaliseHeader('Unit Price'), 'unitprice');
  assert.equal(normaliseHeader('Tax-Rate'), 'taxrate');
  assert.equal(normaliseHeader(''), '');
});

// ALIAS_TABLE
test('CSV: ALIAS_TABLE — price → unitPrice', () => assert.equal(ALIAS_TABLE.get('price'), 'unitPrice'));
test('CSV: ALIAS_TABLE — sku → id', () => assert.equal(ALIAS_TABLE.get('sku'), 'id'));
test('CSV: ALIAS_TABLE — vat → taxRate', () => assert.equal(ALIAS_TABLE.get('vat'), 'taxRate'));
test('CSV: ALIAS_TABLE — supplier → source', () => assert.equal(ALIAS_TABLE.get('supplier'), 'source'));
test('CSV: ALIAS_TABLE — lastverified → lastVerified', () => assert.equal(ALIAS_TABLE.get('lastverified'), 'lastVerified'));

// buildMapping
test('CSV: buildMapping maps known headers', () => {
  const m = buildMapping(['sku', 'product_name', 'unit_price', 'vat']);
  assert.equal(m[0].canonical, 'id'); assert.equal(m[1].canonical, 'name');
  assert.equal(m[2].canonical, 'unitPrice'); assert.equal(m[3].canonical, 'taxRate');
});
test('CSV: buildMapping maps unknown to (ignore)', () => {
  assert.equal(buildMapping(['unknown_col'])[0].canonical, '(ignore)');
});

// validateRow — negative price
test('CSV: negative unitPrice → Error status', () => {
  const r = validateRow({ id: 'T001', name: 'P', unit: 'u', unitPrice: '-5', currency: 'USD', taxRate: '0.08' }, [], ['T001']);
  assert.equal(r.status, 'Error');
  assert.ok(r.errors.some(e => e.includes('negative')));
});

// validateRow — zero price
test('CSV: zero unitPrice → Warning (not Error)', () => {
  const r = validateRow({ id: 'T002', name: 'P', unit: 'u', unitPrice: '0', currency: 'USD', taxRate: '0.08' }, [], ['T002']);
  assert.equal(r.status, 'Warning');
});

// validateRow — duplicate IDs within batch
test('CSV: duplicate id in batch → Error on both rows', () => {
  const rec = { id: 'DUP', name: 'P', unit: 'u', unitPrice: '10', currency: 'USD', taxRate: '0.08' };
  const r = validateRow(rec, [], ['DUP', 'DUP']);
  assert.equal(r.status, 'Error');
  assert.ok(r.errors.some(e => e.includes('Duplicate')));
});

// validateRow — existing catalog id → Warning
test('CSV: existing catalog id → Warning status', () => {
  const rec = { id: 'P001', name: 'Helmet', unit: 'unit', unitPrice: '25', currency: 'USD', taxRate: '0.08' };
  const r = validateRow(rec, DEFAULT_CATALOG, ['P001']);
  assert.equal(r.status, 'Warning');
});

// id allowlist
test('CSV: id with spaces/special chars → Error', () => {
  const r = validateRow({ id: 'BAD ID!', name: 'P', unit: 'u', unitPrice: '10', currency: 'USD', taxRate: '0' }, [], ['BAD ID!']);
  assert.equal(r.status, 'Error');
  assert.ok(r.errors.some(e => e.includes('invalid characters')));
});
test('CSV: XSS in id → Error', () => {
  const r = validateRow({ id: '<script>', name: 'P', unit: 'u', unitPrice: '10', currency: 'USD', taxRate: '0' }, [], ['<script>']);
  assert.equal(r.status, 'Error');
});

// currency pattern
test('CSV: currency "US" (too short) → Error', () => {
  const r = validateRow({ id: 'C1', name: 'P', unit: 'u', unitPrice: '10', currency: 'US', taxRate: '0' }, [], ['C1']);
  assert.equal(r.status, 'Error');
});
test('CSV: currency "USDD" (too long) → Error', () => {
  const r = validateRow({ id: 'C2', name: 'P', unit: 'u', unitPrice: '10', currency: 'USDD', taxRate: '0' }, [], ['C2']);
  assert.equal(r.status, 'Error');
});

// taxRate percent coercion
test('CSV: taxRate=8 coerced to 0.08 (percent → fraction)', () => {
  const r = validateRow({ id: 'TR1', name: 'P', unit: 'u', unitPrice: '10', currency: 'USD', taxRate: '8' }, [], ['TR1']);
  assert.equal(r.product.taxRate, 0.08);
});

// Mixed currencies
test('CSV: mixed currencies → warning on minority currency rows', () => {
  const records = [
    { id: 'MC1', name: 'P1', unit: 'u', unitPrice: '10', currency: 'USD', taxRate: '0.08' },
    { id: 'MC2', name: 'P2', unit: 'u', unitPrice: '10', currency: 'USD', taxRate: '0.08' },
    { id: 'MC3', name: 'P3', unit: 'u', unitPrice: '10', currency: 'EUR', taxRate: '0.08' },
  ];
  const v = validateBatch(records, []);
  assert.ok(v[2].warnings.some(w => w.includes('Mixed')));
  assert.equal(v[2].status, 'Warning');
  assert.ok(!v[0].warnings.some(w => w.includes('Mixed')));
});

// Header alias recognition (SKU, VAT, unit_price)
test('CSV: header alias SKU → id', () => { assert.equal(buildMapping(['SKU'])[0].canonical, 'id'); });
test('CSV: header alias VAT → taxRate', () => { assert.equal(buildMapping(['VAT'])[0].canonical, 'taxRate'); });
test('CSV: header alias unit_price → unitPrice', () => { assert.equal(buildMapping(['unit_price'])[0].canonical, 'unitPrice'); });
test('CSV: header alias product_name → name', () => { assert.equal(buildMapping(['product_name'])[0].canonical, 'name'); });

// executeMerge — merge-without-clobbering
test('CSV: merge appends new products, keeps existing untouched', () => {
  const existing = DEFAULT_CATALOG.slice(0, 3);
  const batch = [{ id: 'ZTEST', name: 'Z Item', unit: 'unit', unitPrice: 5, currency: 'USD', taxRate: 0, source: '', lastVerified: '' }];
  const merged = executeMerge(batch, existing, 'test.csv');
  assert.equal(merged.length, 4);
  assert.equal(merged.find(p => p.id === 'P001').unitPrice, DEFAULT_CATALOG[0].unitPrice);
});

// Source Tag
test('CSV: Source Tag contains filename and import date', () => {
  const batch = [{ id: 'ST1', name: 'P', unit: 'u', unitPrice: 10, currency: 'USD', taxRate: 0, source: '', lastVerified: '' }];
  const m = executeMerge(batch, [], 'suppliers-q4.csv');
  const today = new Date().toISOString().slice(0, 10);
  assert.ok(m[0].source.includes('Imported from suppliers-q4.csv'));
  assert.ok(m[0].source.includes(today));
});

// lastVerified fallback
test('CSV: import date does not verify price', () => {
  const today = new Date().toISOString().slice(0, 10);
  const batch = [{ id: 'LV1', name: 'P', unit: 'u', unitPrice: 10, currency: 'USD', taxRate: 0, source: '', lastVerified: '' }];
  const p=executeMerge(batch, [], 'test.csv')[0]; assert.equal(p.lastVerified,''); assert.equal(p.importedAt,today); assert.equal(p.provenanceStatus,'IMPORTED_UNVERIFIED');
});

// DEFAULT_CATALOG immutability
test('CSV: DEFAULT_CATALOG is unmodified after merge operations', () => {
  const originalLen = DEFAULT_CATALOG.length;
  const originalFirst = DEFAULT_CATALOG[0].unitPrice;
  const batch = [
    { id: 'P001', name: 'Hacked', unit: 'u', unitPrice: 999, currency: 'USD', taxRate: 0, source: '', lastVerified: '' },
    { id: 'ZZZZ', name: 'New', unit: 'u', unitPrice: 1, currency: 'USD', taxRate: 0, source: '', lastVerified: '' },
  ];
  executeMerge(batch, DEFAULT_CATALOG, 'hack.csv');
  assert.equal(DEFAULT_CATALOG.length, originalLen);
  assert.equal(DEFAULT_CATALOG[0].unitPrice, originalFirst);
});

// toCents/fromCents round-trip
test('CSV: toCents/fromCents round-trip 10.99', () => { assert.equal(fromCents(toCents(10.99)), 10.99); });
test('CSV: toCents/fromCents round-trip 0.01', () => { assert.equal(fromCents(toCents(0.01)), 0.01); });
test('CSV: toCents/fromCents round-trip 1234.56', () => { assert.equal(fromCents(toCents(1234.56)), 1234.56); });

// Full pipeline
test('CSV: full pipeline — valid CSV → mapping → validation → merge', () => {
  const csvText = 'sku,product_name,price,currency,vat,unit\nNEW-A,Test Widget,25.00,USD,0.08,each\nNEW-B,Another Widget,15.50,USD,0.05,box';
  const { headers, rows } = parseCSV(csvText);
  const mapping = buildMapping(headers);
  const records = applyMapping(rows, mapping);
  const validated = validateBatch(records, DEFAULT_CATALOG);
  assert.equal(validated.length, 2);
  assert.equal(validated[0].status, 'Valid');
  const merged = executeMerge(validated.map(r => r.product), DEFAULT_CATALOG, 'full.csv');
  assert.equal(merged.length, DEFAULT_CATALOG.length + 2);
  assert.ok(merged.find(p => p.id === 'NEW-A'));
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
