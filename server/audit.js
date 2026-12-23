import { isIP } from 'node:net';
import { query } from './db.js';

function requestIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const candidate = forwarded || String(req.headers['x-real-ip'] || req.socket?.remoteAddress || '').trim();
  return candidate && candidate.length <= 45 && isIP(candidate) ? candidate : null;
}

const blockedKeys = new Set(['password', 'password_hash', 'temporary_password', 'qr_code', 'qr_token', 'token', 'secret', 'database_url']);

function safeDetails(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([key]) => !blockedKeys.has(String(key).toLowerCase())).slice(0, 30));
}

export async function auditEvent(req, user, action, entityType, entityId = null, details = {}) {
  await query(
    `INSERT INTO audit_logs (actor_id,action,entity_type,entity_id,details,ip_address)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
    [user?.user_id ?? null, String(action).slice(0, 100), String(entityType).slice(0, 80),
      entityId === null ? null : Number(entityId), JSON.stringify(safeDetails(details)), requestIp(req)],
  );
}
