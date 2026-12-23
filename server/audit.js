import { isIP } from 'node:net';
import { query } from './db.js';

function requestIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const candidate = forwarded || String(req.headers['x-real-ip'] || req.socket?.remoteAddress || '').trim();
  return candidate && candidate.length <= 45 && isIP(candidate) ? candidate : null;
}

const blockedKeys = new Set(['password', 'password_hash', 'temporary_password', 'qr_code', 'qr_token', 'token', 'secret', 'database_url']);

function safeDetails(input, depth = 0) {
  if (depth > 4 || input === null || input === undefined) return input ?? null;
  if (Array.isArray(input)) return input.slice(0, 30).map(value => safeDetails(value, depth + 1));
  if (typeof input === 'object') {
    const output = {};
    for (const [key, value] of Object.entries(input).slice(0, 30)) {
      const normalized = String(key).toLowerCase();
      if (blockedKeys.has(normalized) || normalized.includes('password') ||
          normalized.includes('token') || normalized.includes('secret') ||
          normalized.includes('credential') || normalized.includes('database_url')) continue;
      output[key.slice(0, 80)] = safeDetails(value, depth + 1);
    }
    return output;
  }
  if (typeof input === 'string') return input.slice(0, 1000);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  return String(input).slice(0, 1000);
}

export async function auditEvent(req, user, action, entityType, entityId = null, details = {}) {
  await query(
    `INSERT INTO audit_logs (actor_id,action,entity_type,entity_id,details,ip_address)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
    [user?.user_id ?? null, String(action).slice(0, 100), String(entityType).slice(0, 80),
      entityId === null ? null : Number(entityId), JSON.stringify(safeDetails(details)), requestIp(req)],
  );
}
