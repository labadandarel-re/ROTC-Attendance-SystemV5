import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDirection } from '../attendance-sequence.js';

test('first valid scan is IN', () => {
  assert.equal(resolveDirection(null, 'AUTO', { inCount: 0, outCount: 0 }), 'IN');
  assert.equal(resolveDirection(null, 'IN', { inCount: 0, outCount: 0 }), 'IN');
});

test('one IN can be followed by one OUT', () => {
  assert.equal(resolveDirection('IN', 'AUTO', { inCount: 1, outCount: 0 }), 'OUT');
  assert.equal(resolveDirection('IN', 'OUT', { inCount: 1, outCount: 0 }), 'OUT');
});

test('rejects OUT before IN and duplicate IN', () => {
  assert.throws(() => resolveDirection(null, 'OUT', { inCount: 0, outCount: 0 }), /Time In/);
  assert.throws(() => resolveDirection('IN', 'IN', { inCount: 1, outCount: 0 }), /already recorded/);
});

test('rejects all scans after OUT has been recorded', () => {
  for (const direction of ['AUTO', 'IN', 'OUT']) {
    assert.throws(() => resolveDirection('OUT', direction, { inCount: 1, outCount: 1 }), /already complete/);
  }
});

test('rejects corrupted or repeated historical event sequences', () => {
  assert.throws(() => resolveDirection('OUT', 'AUTO', { inCount: 2, outCount: 1 }), /history/);
  assert.throws(() => resolveDirection('IN', 'OUT', { inCount: 1, outCount: 1 }), /history/);
  assert.throws(() => resolveDirection('OUT', 'AUTO', { inCount: 1, outCount: 0 }), /history/);
});

test('accepts legacy Present/Late direction aliases only for first check-in', () => {
  assert.equal(resolveDirection(null, 'Present', { inCount: 0, outCount: 0 }), 'IN');
  assert.equal(resolveDirection(null, 'Late', { inCount: 0, outCount: 0 }), 'IN');
});
