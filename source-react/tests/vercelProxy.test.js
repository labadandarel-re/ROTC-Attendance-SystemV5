import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { proxyPhpApi } from '../../vercel-lib/proxy.js';

function responseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(value) { this.body = value?.toString(); this.ended = true; },
  };
}

function request({ method = 'GET', path = ['auth.php'], url = '/api/auth.php?action=health', headers = {}, body = '' } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.method = method;
  req.query = { path };
  req.url = url;
  req.headers = headers;
  return req;
}

test('Vercel proxy rejects unknown PHP endpoints before forwarding', async () => {
  const oldOrigin = process.env.ROTC_PHP_APP_ORIGIN;
  process.env.ROTC_PHP_APP_ORIGIN = 'https://rotc.example.edu/rotc';
  const oldFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error('fetch should not run'); };
  try {
    const res = responseRecorder();
    await proxyPhpApi(request({ path: ['../../config.php'] }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldOrigin === undefined) delete process.env.ROTC_PHP_APP_ORIGIN;
    else process.env.ROTC_PHP_APP_ORIGIN = oldOrigin;
  }
});

test('Vercel proxy rejects unsupported methods', async () => {
  const res = responseRecorder();
  await proxyPhpApi(request({ method: 'TRACE' }), res);
  assert.equal(res.statusCode, 405);
  assert.match(res.body, /Method not allowed/);
});

test('Vercel proxy forwards PHP path, query, cookies, CSRF token, and response cookies', async () => {
  const oldOrigin = process.env.ROTC_PHP_APP_ORIGIN;
  const oldFetch = globalThis.fetch;
  process.env.ROTC_PHP_APP_ORIGIN = 'https://rotc.example.edu/rotc/';
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response('{"success":true}', {
      status: 200,
      headers: [
        ['content-type', 'application/json; charset=utf-8'],
        ['cache-control', 'no-store'],
        ['set-cookie', 'PHPSESSID=abc; Path=/; HttpOnly; SameSite=Lax'],
      ],
    });
  };
  try {
    const res = responseRecorder();
    await proxyPhpApi(request({
      method: 'POST',
      path: ['auth.php'],
      url: '/api/auth.php?action=login',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        cookie: 'PHPSESSID=existing',
        'x-csrf-token': 'csrf-example',
      },
      body: '{"username":"officer"}',
    }), res);
    assert.equal(captured.url, 'https://rotc.example.edu/rotc/api/auth.php?action=login');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.headers.get('cookie'), 'PHPSESSID=existing');
    assert.equal(captured.options.headers.get('x-csrf-token'), 'csrf-example');
    assert.equal((await new Response(captured.options.body).text()), '{"username":"officer"}');
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.ok((Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'] : [res.headers['set-cookie']]).some((value) => /PHPSESSID=abc/.test(value)));
    assert.equal(res.body, '{"success":true}');
  } finally {
    globalThis.fetch = oldFetch;
    if (oldOrigin === undefined) delete process.env.ROTC_PHP_APP_ORIGIN;
    else process.env.ROTC_PHP_APP_ORIGIN = oldOrigin;
  }
});
