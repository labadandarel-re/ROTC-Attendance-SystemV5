import { createHash, createHmac } from 'node:crypto';
import { query } from './db.js';
import { requireSessionSecret } from './security.js';
import { ApiError } from './http.js';

function qrKey() {
  const configured = process.env.CADET_QR_SECRET_V2_BASE64;
  if (configured) {
    const key = Buffer.from(configured, 'base64');
    if (key.length >= 32) return key;
    throw new Error('CADET_QR_SECRET_V2_BASE64 must decode to at least 32 bytes.');
  }
  // Production must never fall back to the legacy V1 QR secret. Use a dedicated
  // V2 key there; Preview/dev may derive a domain-separated key from its own
  // environment-specific SESSION_SECRET until a dedicated V2 key is configured.
  if (process.env.VERCEL_ENV === 'production') {
    throw new Error('CADET_QR_SECRET_V2_BASE64 must be configured before V2 QR tokens can be issued in Production.');
  }
  return createHmac('sha256', requireSessionSecret())
    .update('ADSSU-ROTC-QR-KEY-V2')
    .digest();
}

export function hashQrToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function permanentQrToken(cadetId) {
  const id = String(Number(cadetId));
  const signature = createHmac('sha256', qrKey()).update(`ADSSU-ROTC-V2:${id}`).digest('base64url');
  return `ADSSU-ROTC-V2.${id}.${signature}`;
}

export async function ensurePermanentQr(cadetId) {
  const token = permanentQrToken(cadetId);
  const hash = hashQrToken(token);
  await query(
    'UPDATE cadets SET qr_token_hash=$1,qr_token_version=2,updated_at=NOW() WHERE id=$2 AND (qr_token_hash IS DISTINCT FROM $1 OR qr_token_version<>2)',
    [hash, cadetId],
  );
  return token;
}

export async function findCadetByQr(token) {
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) {
    throw new ApiError('No valid QR token was received.', 400);
  }
  const hash = hashQrToken(token);
  const result = await query(
    `SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
            c.platoon_id,c.photo_path,c.qr_token_hash,p.name AS platoon_name,p.formation_id,
            f.name AS formation_name
       FROM cadets c
       LEFT JOIN platoons p ON p.id=c.platoon_id
       LEFT JOIN formations f ON f.id=p.formation_id
      WHERE c.qr_token_hash=$1 AND c.is_active=TRUE AND c.archived_at IS NULL
      LIMIT 1`,
    [hash],
  );
  if (!result.rows[0]) throw new ApiError('QR code not recognized. Use the assigned permanent ROTC QR code.', 404);
  return result.rows[0];
}

export function scanCadetIdentity(cadet) {
  return {
    cadet_id: Number(cadet.cadet_id),
    name: [cadet.first_name, cadet.middle_name, cadet.last_name].filter(Boolean).join(' '),
    student_id: cadet.student_id,
    first_name: cadet.first_name,
    middle_name: cadet.middle_name,
    last_name: cadet.last_name,
    platoon_name: cadet.platoon_name,
    formation_name: cadet.formation_name,
    photo_path: cadet.photo_path,
  };
}
