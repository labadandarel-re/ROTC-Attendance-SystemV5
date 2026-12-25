import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTemporaryPassword, hashPassword, verifyPassword } from '../passwords.js';

test('scrypt password hashes verify only the matching password', async () => {
  const encoded = await hashPassword('A-strong-test-password-123');
  assert.match(encoded, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword('A-strong-test-password-123', encoded), true);
  assert.equal(await verifyPassword('wrong-password', encoded), false);
});

test('legacy bcrypt hashes fail closed and require a reset', async () => {
  assert.equal(await verifyPassword('not-used', '$2y$10$abcdefghijklmnopqrstuvwxyz012345678901234567890123456789012'), false);
});

test('temporary passwords use URL-safe random characters', () => {
  const password = generateTemporaryPassword();
  assert.match(password, /^[A-HJ-NP-Z2-9]{10}$/);
  assert.notEqual(password, generateTemporaryPassword());
});
