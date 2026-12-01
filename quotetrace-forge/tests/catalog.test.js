/**
 * Tests: product catalog validation
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CATALOG, findProduct, validateProduct } from '../src/js/catalog.js';

describe('Catalog', () => {

  it('DEFAULT_CATALOG has at least 10 products', () => {
    assert.ok(DEFAULT_CATALOG.length >= 10, `Expected ≥10 products, got ${DEFAULT_CATALOG.length}`);
  });

  it('every catalog entry has required fields', () => {
    for (const p of DEFAULT_CATALOG) {
      assert.ok(p.id, `Missing id on product`);
      assert.ok(p.name, `Missing name on ${p.id}`);
      assert.ok(typeof p.unitPrice === 'number', `unitPrice not a number on ${p.id}`);
      assert.ok(p.unitPrice >= 0, `Negative price on ${p.id}`);
      assert.ok(typeof p.taxRate === 'number', `taxRate not a number on ${p.id}`);
      assert.ok(p.taxRate >= 0 && p.taxRate <= 1, `Tax rate out of range on ${p.id}`);
      assert.ok(p.currency && p.currency.length === 3, `Bad currency on ${p.id}`);
      assert.ok(p.source, `Missing source on ${p.id}`);
    }
  });

  it('no duplicate product IDs', () => {
    const ids = DEFAULT_CATALOG.map(p => p.id);
    const unique = new Set(ids);
    assert.equal(ids.length, unique.size, 'Duplicate product IDs found');
  });

  it('findProduct matches by exact ID', () => {
    const p = findProduct(DEFAULT_CATALOG, 'P001');
    assert.ok(p, 'Should find P001');
    assert.equal(p.id, 'P001');
  });

  it('findProduct matches by partial name (case-insensitive)', () => {
    const p = findProduct(DEFAULT_CATALOG, 'safety helmet');
    assert.ok(p, 'Should find by partial name');
    assert.equal(p.id, 'P001');
  });

  it('findProduct returns null for unknown product', () => {
    const p = findProduct(DEFAULT_CATALOG, 'ZZZUNKNOWN');
    assert.equal(p, null);
  });

  it('validateProduct detects missing id', () => {
    const errors = validateProduct({ id: '', name: 'Test', unitPrice: 10, taxRate: 0.08, currency: 'USD' });
    assert.ok(errors.some(e => e.includes('Missing product ID')));
  });

  it('validateProduct detects negative price', () => {
    const errors = validateProduct({ id: 'X1', name: 'Test', unitPrice: -5, taxRate: 0.08, currency: 'USD' });
    assert.ok(errors.some(e => e.includes('negative')));
  });

  it('validateProduct detects bad tax rate', () => {
    const errors = validateProduct({ id: 'X1', name: 'Test', unitPrice: 10, taxRate: 1.5, currency: 'USD' });
    assert.ok(errors.some(e => e.includes('Tax rate')));
  });

  it('validateProduct detects bad currency', () => {
    const errors = validateProduct({ id: 'X1', name: 'Test', unitPrice: 10, taxRate: 0.08, currency: 'US' });
    assert.ok(errors.some(e => e.includes('currency')));
  });

  it('validateProduct passes a valid product', () => {
    const errors = validateProduct(DEFAULT_CATALOG[0]);
    assert.equal(errors.length, 0, `Expected no errors, got: ${errors.join(', ')}`);
  });
});
