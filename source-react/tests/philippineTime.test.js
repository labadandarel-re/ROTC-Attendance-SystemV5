import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPhilippineClock } from '../src/philippineTime.ts';

test('formats the clock in Philippine Standard Time regardless of host timezone', () => {
  const result = formatPhilippineClock(new Date('2026-12-22T00:00:00.000Z'));
  assert.equal(result.time, '08:00:00 AM');
  assert.equal(result.date, 'Tuesday, December 22, 2026');
  assert.equal(result.timeZone, 'Asia/Manila');
});

test('accepts date strings and rejects invalid dates', () => {
  assert.equal(formatPhilippineClock('2026-12-22T00:00:00.000Z').time, '08:00:00 AM');
  assert.throws(() => formatPhilippineClock('not-a-date'), RangeError);
});
