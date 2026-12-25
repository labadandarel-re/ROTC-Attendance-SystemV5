import test from 'node:test';
import assert from 'node:assert/strict';
import { permanentQrToken, hashQrToken } from '../qr.js';

const keys = ['VERCEL_ENV','VERCEL','SESSION_SECRET','CADET_QR_SECRET_BASE64','CADET_QR_SECRET_V2_BASE64'];
function withEnv(values, callback) {
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) {
    if (Object.hasOwn(values,key)) process.env[key] = values[key];
    else delete process.env[key];
  }
  try { return callback(); }
  finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test('V2 QR tokens are stable per cadet and unique across cadets', () => {
  withEnv({ VERCEL_ENV:'preview', SESSION_SECRET:'preview-session-secret-that-is-at-least-32-bytes' }, () => {
    const first = permanentQrToken(15);
    assert.equal(first, permanentQrToken(15));
    assert.notEqual(first, permanentQrToken(16));
    assert.match(first, /^ADSSU-ROTC-V2\.15\.[A-Za-z0-9_-]+$/);
    assert.equal(hashQrToken(first).length, 64);
  });
});

test('production V2 QR signing never falls back to the original V1 key', () => {
  withEnv({
    VERCEL:'1',
    VERCEL_ENV:'production',
    CADET_QR_SECRET_BASE64:Buffer.alloc(32,7).toString('base64'),
  }, () => {
    assert.throws(() => permanentQrToken(15), /CADET_QR_SECRET_V2_BASE64/);
  });
});

test('production V2 QR signing accepts a dedicated V2 secret', () => {
  withEnv({
    VERCEL:'1',
    VERCEL_ENV:'production',
    CADET_QR_SECRET_BASE64:Buffer.alloc(32,7).toString('base64'),
    CADET_QR_SECRET_V2_BASE64:Buffer.alloc(32,9).toString('base64'),
  }, () => {
    assert.match(permanentQrToken(15), /^ADSSU-ROTC-V2\.15\.[A-Za-z0-9_-]+$/);
  });
});
