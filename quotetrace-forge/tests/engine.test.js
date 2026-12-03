/**
 * Tests: financial rules engine
 * Critical tests for calculations, approval logic, and error detection.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CATALOG } from '../src/js/catalog.js';
import {
  calculateLineItem,
  calculateQuote,
  approveQuote,
  rejectQuote,
  APPROVAL_STATES,
  ISSUE_SEVERITY,
} from '../src/js/engine.js';

// Helper: build a minimal line item
function mkLine(productId, quantity) {
  const p = DEFAULT_CATALOG.find(c => c.id === productId);
  return { productId, productName: p?.name ?? productId, quantity };
}

describe('Engine – calculateLineItem', () => {

  it('calculates P001 helmet correctly', () => {
    const result = calculateLineItem(mkLine('P001', 1), DEFAULT_CATALOG);
    // unitPrice=24.99, taxRate=0.08
    // subtotal = 24.99, tax = round(24.99*0.08) = round(1.9992) = 2.00, total = 26.99
    assert.equal(result.unitPrice, 24.99);
    assert.equal(result.subtotal, 24.99);
    assert.equal(result.taxAmount, 2.0);
    assert.equal(result.total, 26.99);
    assert.equal(result.error, null);
  });

  it('calculates P001 × 25 helmets correctly', () => {
    const result = calculateLineItem(mkLine('P001', 25), DEFAULT_CATALOG);
    // 24.99 × 25 = 624.75, tax = 624.75 × 0.08 = 49.98, total = 674.73
    assert.equal(result.subtotal, 624.75);
    assert.equal(result.taxAmount, 49.98);
    assert.equal(result.total, 674.73);
  });

  it('calculates P008 first aid kit with 0% tax', () => {
    const result = calculateLineItem(mkLine('P008', 2), DEFAULT_CATALOG);
    // 149.00 × 2 = 298.00, tax = 0, total = 298.00
    assert.equal(result.subtotal, 298.0);
    assert.equal(result.taxAmount, 0);
    assert.equal(result.total, 298.0);
  });

  it('returns error for unknown product', () => {
    const result = calculateLineItem({ productId: 'ZZZZ', productName: 'Unknown', quantity: 1 }, DEFAULT_CATALOG);
    assert.ok(result.error, 'Expected an error');
    assert.equal(result.total, null);
  });

  it('trace array contains 4 steps', () => {
    const result = calculateLineItem(mkLine('P002', 5), DEFAULT_CATALOG);
    assert.equal(result.trace.length, 4);
  });

  it('trace records source from catalog', () => {
    const result = calculateLineItem(mkLine('P001', 1), DEFAULT_CATALOG);
    const priceLookup = result.trace.find(t => t.step === 'Unit Price Lookup');
    assert.ok(priceLookup, 'Should have Unit Price Lookup step');
    assert.ok(priceLookup.source, 'Source should be populated');
    assert.ok(priceLookup.verifiedDate, 'Verified date should be present');
  });
});

describe('Engine – calculateQuote', () => {

  it('calculates grand total for demo request', () => {
    const lines = [
      mkLine('P001', 25),  // helmet × 25
      mkLine('P002', 25),  // vest × 25
      mkLine('P003', 25),  // boots × 25
      mkLine('P004', 10),  // gloves × 10
      mkLine('P005', 15),  // earmuffs × 15
      mkLine('P006', 5),   // respirator × 5
      mkLine('P007', 10),  // cartridges × 10
      mkLine('P008', 2),   // first aid × 2
      mkLine('P009', 25),  // binders × 25
    ];
    const quote = calculateQuote(lines, DEFAULT_CATALOG, { customer: 'Test Corp' });
    assert.ok(quote.grandTotal > 0, 'Grand total should be positive');
    assert.ok(quote.taxTotal > 0, 'Tax should be positive');
    assert.ok(quote.subtotal < quote.grandTotal, 'Subtotal < grand total');
    // Verify specific total: manual calculation
    // P001: 624.75 + 49.98 = 674.73
    // P002: 25×18.50=462.50, tax=37.00, total=499.50
    // P003: 25×89.00=2225.00, tax=178.00, total=2403.00
    // P004: 10×12.75=127.50, tax=10.20, total=137.70
    // P005: 15×31.20=468.00, tax=37.44, total=505.44
    // P006: 5×74.50=372.50, tax=29.80, total=402.30
    // P007: 10×11.40=114.00, tax=9.12, total=123.12
    // P008: 2×149.00=298.00, tax=0, total=298.00
    // P009: 25×8.95=223.75, tax=17.90, total=241.65
    // grand = 674.73+499.50+2403.00+137.70+505.44+402.30+123.12+298.00+241.65 = 5285.44
    assert.equal(quote.grandTotal, 5285.44, `Grand total mismatch: ${quote.grandTotal}`);
  });

  it('sets canApprove=true when no errors', () => {
    const lines = [mkLine('P001', 5)];
    const quote = calculateQuote(lines, DEFAULT_CATALOG);
    assert.equal(quote.canApprove, true);
    assert.equal(quote.errorCount, 0);
  });

  it('sets canApprove=false for missing product', () => {
    const lines = [{ productId: 'ZZZZ', productName: 'Ghost', quantity: 1 }];
    const quote = calculateQuote(lines, DEFAULT_CATALOG);
    assert.equal(quote.canApprove, false);
    assert.ok(quote.errorCount > 0);
  });

  it('sets canApprove=false for duplicate product', () => {
    const lines = [mkLine('P001', 5), mkLine('P001', 3)];
    const quote = calculateQuote(lines, DEFAULT_CATALOG);
    assert.equal(quote.canApprove, false);
    assert.ok(quote.issues.some(i => i.type === 'DUPLICATE'));
  });

  it('sets canApprove=false for invalid quantity', () => {
    const lines = [{ ...mkLine('P001', 0) }];
    const quote = calculateQuote(lines, DEFAULT_CATALOG);
    assert.equal(quote.canApprove, false);
  });

  it('starts with PENDING approval state', () => {
    const quote = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
    assert.equal(quote.approvalState, APPROVAL_STATES.PENDING);
  });

  it('assigns unique quoteId', () => {
    const q1 = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
    const q2 = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
    assert.notEqual(q1.quoteId, q2.quoteId);
  });

  it('grand total equals subtotal + taxTotal', async () => {
    const lines = [mkLine('P001', 7), mkLine('P004', 3)];
    const quote = calculateQuote(lines, DEFAULT_CATALOG);
    const { add } = await import('../src/js/decimal.js');
    assert.equal(quote.grandTotal, add(quote.subtotal, quote.taxTotal));
  });
});

describe('Engine – approveQuote', () => {

  it('approves a valid quote', () => {
    const raw='5 safety helmets';
    const quote = calculateQuote([mkLine('P001', 5)], DEFAULT_CATALOG,{requestText:raw});
    const review={reviewer:'Sarah Johnson',reviewedEntireRequest:true,decisions:[
      {start:0,end:raw.length,text:raw,status:'INCLUDED',productId:'P001',quantity:5,reason:''}
    ]};
    const approved = approveQuote(quote, 'Sarah Johnson',{
      catalog:DEFAULT_CATALOG,review,currentRequestText:raw,currentCustomerName:''
    });
    assert.equal(approved.approvalState, APPROVAL_STATES.APPROVED);
    assert.equal(approved.approvedBy, 'Sarah Johnson');
    assert.ok(approved.approvedAt);
  });

  it('throws when approving a quote with errors', () => {
    const quote = calculateQuote([{ productId: 'ZZZZ', productName: 'Ghost', quantity: 1 }], DEFAULT_CATALOG);
    assert.throws(() => approveQuote(quote, 'Sarah'), /cannot be approved/i);
  });

  it('throws when approver name is empty', () => {
    const quote = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
    assert.throws(() => approveQuote(quote, ''), /Approver name/i);
    assert.throws(() => approveQuote(quote, '   '), /Approver name/i);
  });

  it('throws when approving duplicate-line quote', () => {
    const quote = calculateQuote([mkLine('P001', 5), mkLine('P001', 3)], DEFAULT_CATALOG);
    assert.equal(quote.canApprove, false);
    assert.throws(() => approveQuote(quote, 'Bob'));
  });
});

describe('Engine – rejectQuote', () => {

  it('rejects with reason', () => {
    const quote = calculateQuote([mkLine('P001', 5)], DEFAULT_CATALOG);
    const rejected = rejectQuote(quote, 'Price exceeds budget');
    assert.equal(rejected.approvalState, APPROVAL_STATES.REJECTED);
    assert.equal(rejected.rejectionReason, 'Price exceeds budget');
  });

  it('throws when reason is empty', () => {
    const quote = calculateQuote([mkLine('P001', 1)], DEFAULT_CATALOG);
    assert.throws(() => rejectQuote(quote, ''), /reason/i);
  });
});
