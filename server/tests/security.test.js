import test from 'node:test';
import assert from 'node:assert/strict';
import {
  csrfTokenForSession,
  parseCookies,
  requireSessionSecret,
  verifyCsrfToken,
} from '../security.js';

test('parses cookie values without losing embedded equals signs', () => {
  assert.deepEqual(
    { ...parseCookies('sid=abc%3D123; theme=dark; broken=%E0%A4%A') },
    { sid: 'abc=123', theme: 'dark', broken: '%E0%A4%A' },
  );
});

test('creates a stable session-bound CSRF token', () => {
  const token = csrfTokenForSession('session-1', 'a'.repeat(48));
  assert.equal(token, csrfTokenForSession('session-1', 'a'.repeat(48)));
  assert.equal(verifyCsrfToken('session-1', 'a'.repeat(48), token), true);
  assert.equal(verifyCsrfToken('session-2', 'a'.repeat(48), token), false);
  assert.equal(verifyCsrfToken('session-1', 'b'.repeat(48), token), false);
});

test('rejects missing or short session secrets', () => {
  assert.throws(() => requireSessionSecret({}), /at least 32 bytes/);
  assert.equal(requireSessionSecret({ SESSION_SECRET: 's'.repeat(32) }).length, 32);
});
