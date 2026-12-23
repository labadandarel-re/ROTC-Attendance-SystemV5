export class ApiError extends Error {
  constructor(message, status = 400, details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (Array.isArray(req.body)) throw new ApiError('Request body must be a JSON object.', 400);
    return req.body;
  }
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) throw new ApiError('Request body is too large.', 413);
    try {
      const value = JSON.parse(req.body.toString('utf8') || '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new ApiError('Request body must be a JSON object.', 400);
      }
      return value;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError('Request body must contain valid JSON.', 400);
    }
  }

  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > maxBytes) throw new ApiError('Request body is too large.', 413);
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) throw new ApiError('Request body is too large.', 413);
    chunks.push(buffer);
  }
  if (!total) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new ApiError('Request body must be a JSON object.', 400);
    }
    return value;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('Request body must contain valid JSON.', 400);
  }
}

export function normalizeStatus(value) {
  return String(value || '').trim().toLowerCase();
}
export function statusLabel(value) {
  const s = normalizeStatus(value);
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}
export function safeInteger(value, label = 'ID', min = 1) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min) throw new ApiError(`Choose a valid ${label.toLowerCase()}.`, 400);
  return parsed;
}
export function fail(message, status = 400) {
  throw new ApiError(message, status);
}
