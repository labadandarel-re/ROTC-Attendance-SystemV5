import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFacebookUrl } from '../src/facebookProfile.js';

test('normalizes a Facebook username into a secure profile URL', () => {
  assert.equal(normalizeFacebookUrl('darel.labadan'), 'https://www.facebook.com/darel.labadan');
});

test('normalizes an accepted Facebook profile URL and drops tracking parameters', () => {
  assert.equal(normalizeFacebookUrl('https://m.facebook.com/example?ref=share&__tn__=x'), 'https://www.facebook.com/example');
});

test('preserves a numeric profile.php id but discards unrelated query parameters', () => {
  assert.equal(normalizeFacebookUrl('https://www.facebook.com/profile.php?id=12345678&ref=abc'), 'https://www.facebook.com/profile.php?id=12345678');
});

test('rejects spaces and non-Facebook hosts', () => {
  assert.equal(normalizeFacebookUrl('Mary Jane'), '');
  assert.equal(normalizeFacebookUrl('https://example.com/user'), '');
});
