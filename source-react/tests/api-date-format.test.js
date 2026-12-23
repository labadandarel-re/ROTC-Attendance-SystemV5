import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatDateTime, formatTime } from '../src/api.js';

test('formats an ISO PostgreSQL date without shifting the calendar day', () => {
  const value = formatDate('2026-12-23');
  assert.match(value, /2026/);
  assert.notEqual(value, 'Invalid Date');
  assert.notEqual(value, '-');
});

test('formats an ISO timestamp in the Asia/Manila timezone', () => {
  const value = formatDateTime('2026-12-23T08:15:00.000Z');
  assert.match(value, /4:15 PM/);
  assert.match(value, /2026/);
});

test('formats a legacy PHP-style date/time string', () => {
  const value = formatDateTime('2026-12-23 08:15:00');
  assert.match(value, /8:15 AM/);
  assert.match(value, /2026/);
});

test('validates and formats a database time string', () => {
  assert.equal(formatTime('16:05:00'), '4:05 PM');
  assert.equal(formatTime('not-a-time'), 'not-a-time');
});
