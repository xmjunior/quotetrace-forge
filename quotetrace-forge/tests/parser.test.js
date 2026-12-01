/**
 * Tests: natural-language request parser
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CATALOG } from '../src/js/catalog.js';
import { parseRequest, validateLineItems } from '../src/js/parser.js';

const DEMO_REQUEST = `We need 25 industrial safety helmets, 25 high-visibility vests (Class 3), 
25 pairs of steel-toe safety boots, 10 boxes of nitrile gloves, 
15 ear protection earmuffs, 5 full-face respirator masks with 10 pairs of 
P100 filter cartridges, 2 first aid kits (50 person), and 25 safety data 
sheet binders.`;

describe('Parser – parseRequest', () => {

  it('extracts multiple products from demo request', () => {
    const items = parseRequest(DEMO_REQUEST, DEFAULT_CATALOG);
    assert.ok(items.length >= 7, `Expected ≥7 items, got ${items.length}`);
  });

  it('extracts correct quantity for helmets (25)', () => {
    const items = parseRequest(DEMO_REQUEST, DEFAULT_CATALOG);
    const helmets = items.find(i => i.productId === 'P001');
    assert.ok(helmets, 'Helmets not found');
    assert.equal(helmets.quantity, 25);
  });

  it('extracts correct quantity for nitrile gloves (10)', () => {
    const items = parseRequest(DEMO_REQUEST, DEFAULT_CATALOG);
    const gloves = items.find(i => i.productId === 'P004');
    assert.ok(gloves, 'Gloves not found');
    assert.equal(gloves.quantity, 10);
  });

  it('extracts first aid kits (2)', () => {
    const items = parseRequest(DEMO_REQUEST, DEFAULT_CATALOG);
    const kits = items.find(i => i.productId === 'P008');
    assert.ok(kits, 'First aid kit not found');
    assert.equal(kits.quantity, 2);
  });

  it('no duplicate product IDs in result', () => {
    const items = parseRequest(DEMO_REQUEST, DEFAULT_CATALOG);
    const ids = items.map(i => i.productId);
    const unique = new Set(ids);
    assert.equal(ids.length, unique.size, 'Parser returned duplicate productIds');
  });

  it('recognises keyword "helmet" for P001', () => {
    const items = parseRequest('I need 5 helmets please', DEFAULT_CATALOG);
    const h = items.find(i => i.productId === 'P001');
    assert.ok(h, 'Should match helmet keyword');
    assert.equal(h.quantity, 5);
  });

  it('defaults to quantity 1 when no number found', () => {
    const items = parseRequest('please send us some boots', DEFAULT_CATALOG);
    const boots = items.find(i => i.productId === 'P003');
    assert.ok(boots, 'Should find boots');
    assert.equal(boots.quantity, 1);
    assert.equal(boots.quantityInferred, true);
  });

  it('returns empty array for unrecognised text', () => {
    const items = parseRequest('Please quote for some unicorn dust', DEFAULT_CATALOG);
    assert.equal(items.length, 0);
  });
});

describe('Parser – validateLineItems', () => {

  it('passes valid items without errors', () => {
    const items = [
      { productId: 'P001', productName: 'Safety Helmet', quantity: 10 },
      { productId: 'P002', productName: 'Vest', quantity: 5 },
    ];
    const issues = validateLineItems(items, DEFAULT_CATALOG);
    assert.equal(issues.length, 0, `Expected 0 issues, got ${issues.map(i=>i.message).join(', ')}`);
  });

  it('detects missing product (MISSING_PRICE)', () => {
    const items = [{ productId: 'ZZZZ', productName: 'Unknown', quantity: 1 }];
    const issues = validateLineItems(items, DEFAULT_CATALOG);
    assert.ok(issues.some(i => i.type === 'MISSING_PRICE'), 'Expected MISSING_PRICE issue');
  });

  it('detects duplicate product ID', () => {
    const items = [
      { productId: 'P001', productName: 'Helmet', quantity: 5 },
      { productId: 'P001', productName: 'Helmet', quantity: 3 },
    ];
    const issues = validateLineItems(items, DEFAULT_CATALOG);
    assert.ok(issues.some(i => i.type === 'DUPLICATE'), 'Expected DUPLICATE issue');
  });

  it('detects invalid quantity (zero)', () => {
    const items = [{ productId: 'P001', productName: 'Helmet', quantity: 0 }];
    const issues = validateLineItems(items, DEFAULT_CATALOG);
    assert.ok(issues.some(i => i.type === 'INVALID_QUANTITY'), 'Expected INVALID_QUANTITY');
  });

  it('detects invalid quantity (negative)', () => {
    const items = [{ productId: 'P001', productName: 'Helmet', quantity: -1 }];
    const issues = validateLineItems(items, DEFAULT_CATALOG);
    assert.ok(issues.some(i => i.type === 'INVALID_QUANTITY'), 'Expected INVALID_QUANTITY');
  });

  it('detects suspiciously large quantity as WARNING', () => {
    const items = [{ productId: 'P001', productName: 'Helmet', quantity: 15000 }];
    const issues = validateLineItems(items, DEFAULT_CATALOG);
    assert.ok(issues.some(i => i.type === 'SUSPICIOUS_QUANTITY'), 'Expected SUSPICIOUS_QUANTITY');
  });
});
