import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyLegacyBcrypt } from '../legacy-password.js';

test('verifies PHP $2y$ bcrypt hashes using parameterized pgcrypto SQL', async () => {
  const hash = '$2y$10$1234567890123456789012abcdefghijklmnopqrstuvwxyABCDEF';
  let captured;
  const valid = await verifyLegacyBcrypt('Legacy-password-123', hash, async (sql, values) => {
    captured = { sql, values };
    return { rows: [{ valid: true }] };
  });
  assert.equal(valid, true);
  assert.match(captured.sql, /extensions\.crypt\(\$1/);
  assert.deepEqual(captured.values, ['Legacy-password-123', hash]);
});

test('rejects non-bcrypt and malformed legacy hashes without querying', async () => {
  let called = false;
  const query = async () => { called = true; return { rows: [{ valid: true }] }; };
  assert.equal(await verifyLegacyBcrypt('password', 'scrypt$16384$8$1', query), false);
  assert.equal(await verifyLegacyBcrypt('password', '$2y$10$short', query), false);
  assert.equal(called, false);
});

test('returns false when pgcrypto reports a mismatched password', async () => {
  const hash = '$2y$10$1234567890123456789012abcdefghijklmnopqrstuvwxyABCDEF';
  const valid = await verifyLegacyBcrypt('wrong-password', hash, async () => ({ rows: [{ valid: false }] }));
  assert.equal(valid, false);
});
