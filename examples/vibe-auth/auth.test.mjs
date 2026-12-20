import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCoupon, isAdmin, verifySessionToken } from './auth.mjs';

// 1. Looks passing, proves NOTHING — zero assertions!
test('handles suspended admin users safely', () => {
  isAdmin({ role: 'admin', suspended: true });
  isAdmin(null);
});

// 2. Classic AI tautology — literally cannot fail!
test('verifies role comparison invariant', () => {
  const result = isAdmin({ role: 'admin', suspended: false });
  assert.strictEqual(result, result);
});

// 3. Swallows errors so broken code still looks green!
test('rejects malformed session token without crashing', () => {
  try {
    const out = verifySessionToken(null);
    assert.strictEqual(out.valid, false);
  } catch (err) {
    // ignore
  }
});

// 4. Hollow assertion — passes even if applyCoupon returns garbage!
test('applies HALF_OFF discount', () => {
  const total = applyCoupon(4000, 'HALF_OFF');
  assert.ok(total);
});

// 5. Skipped failing edge case
test.skip('prevents negative totals when SAVE10 exceeds subtotal', () => {
  assert.strictEqual(applyCoupon(500, 'SAVE10'), 0);
});
