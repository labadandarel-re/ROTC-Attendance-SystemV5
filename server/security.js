import { createHmac, timingSafeEqual } from 'node:crypto';

export function parseCookies(header = '') {
  const cookies = Object.create(null);
  for (const part of String(header).split(';')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name || Object.hasOwn(cookies, name)) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export function csrfTokenForSession(sessionId, secret) {
  if (!sessionId || !secret) throw new Error('A session ID and SESSION_SECRET are required.');
  return createHmac('sha256', secret)
    .update('ADSSU-ROTC-CSRF-V1:')
    .update(String(sessionId))
    .digest('base64url');
}

export function verifyCsrfToken(sessionId, secret, suppliedToken) {
  if (!sessionId || !secret || typeof suppliedToken !== 'string') return false;
  const expected = Buffer.from(csrfTokenForSession(sessionId, secret));
  const supplied = Buffer.from(suppliedToken);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function requireSessionSecret(env = process.env) {
  const secret = env.SESSION_SECRET;
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 bytes.');
  }
  return secret;
}
