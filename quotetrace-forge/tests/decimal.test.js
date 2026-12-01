/**
 * Tests: decimal-safe arithmetic
 * Uses Node.js built-in test runner (node:test + node:assert)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { add, subtract, multiply, divide, round2, toCents, fromCents } from '../src/js/decimal.js';

describe('Decimal arithmetic', () => {

  it('toCents converts correctly', () => {
    assert.equal(toCents(1.99), 199);
    assert.equal(toCents(100.00), 10000);
    assert.equal(toCents(0.1), 10);
    assert.equal(toCents(0.005), 1); // rounds half-up
  });

  it('fromCents converts correctly', () => {
    assert.equal(fromCents(199), 1.99);
    assert.equal(fromCents(10000), 100);
  });

  it('add avoids IEEE 754 rounding error', () => {
    // 0.1 + 0.2 = 0.30000000000000004 in raw JS
    assert.equal(add(0.1, 0.2), 0.3);
    assert.equal(add(1.99, 2.01), 4.0);
    assert.equal(add(24.99, 18.50), 43.49);
  });

  it('subtract works correctly', () => {
    assert.equal(subtract(10.00, 3.33), 6.67);
    assert.equal(subtract(100, 0.01), 99.99);
  });

  it('multiply works with tax rates', () => {
    // 24.99 * 8% = 1.9992 → rounds to 2.00
    assert.equal(multiply(24.99, 0.08), 2.0);
    // 18.50 * 8% = 1.48
    assert.equal(multiply(18.50, 0.08), 1.48);
    // 89.00 * 8% = 7.12
    assert.equal(multiply(89.00, 0.08), 7.12);
  });

  it('multiply quantity × price', () => {
    assert.equal(multiply(24.99, 25), 624.75);
    assert.equal(multiply(89.00, 25), 2225.00);
    assert.equal(multiply(12.75, 10), 127.50);
  });

  it('divide works correctly', () => {
    assert.equal(divide(10.00, 4), 2.50);
    assert.equal(divide(100, 3), 33.33); // rounds to 2dp
  });

  it('divide throws on zero divisor', () => {
    assert.throws(() => divide(10, 0), /Division by zero/);
  });

  it('round2 normalises extra precision', () => {
    assert.equal(round2(1.005), 1.01);
    assert.equal(round2(2.994), 2.99);
    assert.equal(round2(0), 0);
  });

  it('accumulation: sum of 25 items matches manual calc', () => {
    // 25 × $24.99 = $624.75
    let total = 0;
    for (let i = 0; i < 25; i++) total = add(total, 24.99);
    assert.equal(total, 624.75);
  });
});
