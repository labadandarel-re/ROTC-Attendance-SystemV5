import test from 'node:test';
import assert from 'node:assert/strict';
import { readJsonBody, ApiError, statusLabel, normalizeStatus, safeInteger } from '../http.js';

test('accepts a JSON object supplied by a parsed request adapter', async () => {
  const value = await readJsonBody({ body: { cadet_id: 7 } });
  assert.deepEqual(value, { cadet_id: 7 });
});

test('rejects pre-parsed array bodies', async () => {
  await assert.rejects(() => readJsonBody({ body: [1, 2] }), ApiError);
});

test('parses a raw JSON buffer', async () => {
  const value = await readJsonBody({ body: Buffer.from('{"ok":true}') });
  assert.deepEqual(value, { ok: true });
});

test('rejects malformed JSON and arrays', async () => {
  await assert.rejects(() => readJsonBody({ body: Buffer.from('{bad') }), ApiError);
  await assert.rejects(() => readJsonBody({ body: Buffer.from('[1,2]') }), ApiError);
});

test('enforces body-size limits', async () => {
  await assert.rejects(() => readJsonBody({ body: Buffer.from('123456') }, 5), error => error.status === 413);
});

test('normalizes attendance status labels safely', () => {
  assert.equal(normalizeStatus('  Present '), 'present');
  assert.equal(statusLabel('late'), 'Late');
  assert.equal(statusLabel(''), '');
});

test('validates positive numeric identifiers', () => {
  assert.equal(safeInteger('12', 'cadet ID'), 12);
  assert.throws(() => safeInteger('1x', 'cadet ID'), ApiError);
  assert.throws(() => safeInteger(0, 'cadet ID'), ApiError);
});
