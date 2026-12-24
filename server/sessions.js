import { randomUUID, createHash } from 'node:crypto';
import { query } from './db.js';
import { csrfTokenForSession, parseCookies, verifyCsrfToken, requireSessionSecret } from './security.js';

const COOKIE = 'rotc_session';
const SESSION_HOURS = 12;

function cookieOptions(req, maxAge) {
  const secure = process.env.VERCEL === '1' || req.headers['x-forwarded-proto'] === 'https';
  return [
    `${COOKIE}=`,
    'Path=/api',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function setSessionCookie(req, res, sessionId) {
  const secure = process.env.VERCEL === '1' || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${COOKIE}=${encodeURIComponent(sessionId)}`,
    'Path=/api',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_HOURS * 60 * 60}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req, res) {
  const secure = process.env.VERCEL === '1' || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${COOKIE}=`, 'Path=/api', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function hashToken(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function createSession(req, res, userId) {
  const id = randomUUID();
  const secret = requireSessionSecret();
  const csrfToken = csrfTokenForSession(id, secret);
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000).toISOString();
  await query(
    'INSERT INTO user_sessions (id,user_id,expires_at,csrf_token_hash) VALUES ($1,$2,$3,$4)',
    [id, userId, expiresAt, hashToken(csrfToken)],
  );
  setSessionCookie(req, res, id);
  return csrfToken;
}

export function sessionNotExpired(sessionRow,now=Date.now()) {
  const expiresAt=new Date(sessionRow?.expires_at).getTime();
  return Number.isFinite(expiresAt)&&expiresAt>now;
}
export async function loadSession(req, res) {
  const cookies = parseCookies(req.headers.cookie || '');
  const sessionId = cookies[COOKIE];
  if (!sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) return null;

  const result = await query(
    `SELECT s.id AS session_id,s.csrf_token_hash,s.expires_at,
            u.id AS user_id,u.username,u.display_name,u.role,u.cadet_id,u.station_id,u.platoon_id,
            u.is_active,u.must_change_password,u.session_version,
            c.first_name,c.middle_name,c.last_name,c.cadet_number AS student_id,
            st.name AS station_name,pl.name AS platoon_name,pl.is_active AS platoon_is_active
       FROM user_sessions s
       JOIN users u ON u.id=s.user_id
       LEFT JOIN cadets c ON c.id=u.cadet_id
       LEFT JOIN stations st ON st.id=u.station_id
       LEFT JOIN platoons pl ON pl.id=u.platoon_id
      WHERE s.id=$1 AND s.expires_at>NOW() AND s.last_seen_at>NOW()-INTERVAL '30 minutes' AND u.is_active=TRUE
      LIMIT 1`,
    [sessionId],
  );
  const row = result.rows[0];
  if (!row || !sessionNotExpired(row)) {
    clearSessionCookie(req, res);
    return null;
  }

  const csrfToken = csrfTokenForSession(row.session_id, requireSessionSecret());
  if (hashToken(csrfToken) !== row.csrf_token_hash) {
    await query('DELETE FROM user_sessions WHERE id=$1', [sessionId]);
    clearSessionCookie(req, res);
    return null;
  }

  await query('UPDATE user_sessions SET last_seen_at=NOW() WHERE id=$1', [sessionId]);
  const name = [row.first_name, row.middle_name, row.last_name].filter(Boolean).join(' ').trim();
  const user = {
    user_id: Number(row.user_id),
    username: row.username,
    role: row.role,
    cadet_id: row.cadet_id === null ? null : Number(row.cadet_id),
    name: row.role === 'admin' ? 'Admin / S1 Personnel' : (row.display_name || name || row.username),
    station_id: row.station_id === null ? null : Number(row.station_id),
    station_name: row.station_name || '',
    platoon_id: row.platoon_id === null || row.platoon_id === undefined ? null : Number(row.platoon_id),
    platoon_name: row.platoon_name || '',
    platoon_is_active: row.platoon_id === null || row.platoon_id === undefined ? false : row.platoon_is_active === true,
    must_change_password: Boolean(row.must_change_password),
    session_version: Number(row.session_version),
  };
  return { id: sessionId, csrfToken, user, row };
}

export function requireCsrf(req, session) {
  const supplied = req.headers['x-csrf-token'];
  if (!session || !verifyCsrfToken(session.id, requireSessionSecret(), String(supplied || ''))) {
    const error = new Error('Your security session token expired. Refresh the page and try again.');
    error.status = 403;
    throw error;
  }
}

export function requireLogin(session) {
  if (!session) {
    const error = new Error('Please sign in to continue.');
    error.status = 401;
    throw error;
  }
  if (session.user.must_change_password) {
    const error = new Error('Change your temporary password before using the system.');
    error.status = 403;
    throw error;
  }
  return session.user;
}

export function requireRole(user, roles) {
  if (!roles.includes(user.role)) {
    const error = new Error('You do not have permission to access this resource.');
    error.status = 403;
    throw error;
  }
}

export async function destroySession(req, res, session) {
  if (session?.id) await query('DELETE FROM user_sessions WHERE id=$1', [session.id]);
  clearSessionCookie(req, res);
}
