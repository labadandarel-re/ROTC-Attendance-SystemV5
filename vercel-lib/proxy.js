const SAFE_HEADERS = ['content-type', 'content-disposition', 'cache-control'];

function sendJson(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ success: false, message }));
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function appBase() {
  const raw = process.env.ROTC_PHP_APP_ORIGIN;
  if (!raw) throw new Error('ROTC_PHP_APP_ORIGIN is not configured.');
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new Error('ROTC_PHP_APP_ORIGIN must use HTTPS outside localhost.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  url.search = '';
  url.hash = '';
  return url;
}

function forwardedHeaders(req) {
  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'cookie', 'x-csrf-token']) {
    const value = req.headers[name];
    if (typeof value === 'string' && value) headers.set(name, value);
  }
  return headers;
}

async function relay(req, res, target) {
  const method = String(req.method || 'GET').toUpperCase();
  const body = ['GET', 'HEAD'].includes(method) ? undefined : await readRequestBody(req);
  let upstream;
  try {
    upstream = await fetch(target, {
      method,
      headers: forwardedHeaders(req),
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(60000),
    });
  } catch (error) {
    return sendJson(res, 502, `The ROTC PHP service could not be reached: ${error.message}`);
  }
  res.statusCode = upstream.status;
  for (const name of SAFE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) res.setHeader(name, value);
  }
  const cookie = upstream.headers.getSetCookie?.();
  if (cookie?.length) res.setHeader('Set-Cookie', cookie);
  const location = upstream.headers.get('location');
  if (location) res.setHeader('Location', location);
  if (method === 'HEAD' || upstream.status === 204 || upstream.status === 304) return res.end();
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

export async function proxyPhpApi(req, res) {
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(String(req.method || '').toUpperCase())) {
    return sendJson(res, 405, 'Method not allowed.');
  }
 const rawParts = req.query?.path ?? req.query?.['...path'];
  const parts = Array.isArray(rawParts) ? rawParts : typeof rawParts === 'string' ? [rawParts] : [];
  if (parts.length !== 1 || !/^[a-z0-9-]+\.php$/i.test(parts[0])) return sendJson(res, 404, 'Unknown ROTC API endpoint.');
  let base;
  try { base = appBase(); } catch (error) { return sendJson(res, 503, error.message); }
  const target = new URL(`${base.pathname}/api/${parts[0]}`, base.origin);
  const requestUrl = new URL(req.url, 'https://vercel.invalid');
  target.search = requestUrl.search;
  return relay(req, res, target);
}

