import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { query } from '../db.js';
import { databaseSchema } from '../db-config.js';
import { verifyPassword, hashPassword } from '../passwords.js';
import { verifyLegacyBcrypt } from '../legacy-password.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail } from '../http.js';
import { createSession, destroySession, loadSession, requireCsrf } from '../sessions.js';

function clientIp(req) {
  const value = String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.socket?.remoteAddress || '')
    .split(',')[0].trim().replace(/^::ffff:/, '');
  return value && value.length <= 45 && isIP(value) ? value : null;
}

function publicUser(row) {
  return {
    user_id:Number(row.user_id),
    username:row.username,
    role:row.role,
    cadet_id:row.cadet_id===null?null:Number(row.cadet_id),
    name:row.role==='admin'?'Admin / S1 Personnel':(row.display_name||[row.first_name,row.middle_name,row.last_name].filter(Boolean).join(' ')||row.username),
    station_id:row.station_id===null?null:Number(row.station_id),
    station_name:row.station_name||'',
    platoon_id:row.platoon_id===null||row.platoon_id===undefined?null:Number(row.platoon_id),
    platoon_name:row.platoon_name||'',
    platoon_is_active:row.platoon_id===null||row.platoon_id===undefined?false:row.platoon_is_active===true,
    must_change_password:Boolean(row.must_change_password),
    session_version:Number(row.session_version),
  };
}

let activeCountCache = { value: null, expiresAt: 0, lastQueryAt: 0 };

async function readPublicActiveCount(res) {
  const now = Date.now();
  if (activeCountCache.value !== null && now < activeCountCache.expiresAt) {
    res?.setHeader?.('Cache-Control', 'public, max-age=10, stale-while-revalidate=5');
    return { success:true, active_count:activeCountCache.value, window_minutes:5, cached:true };
  }
  if (activeCountCache.value !== null && now - activeCountCache.lastQueryAt < 10000) {
    res?.setHeader?.('Cache-Control', 'public, max-age=5');
    return { success:true, active_count:activeCountCache.value, window_minutes:5, cached:true };
  }
  activeCountCache.lastQueryAt = now;
  const result = await query(
    `SELECT COUNT(DISTINCT s.user_id)::int AS active_count
       FROM user_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.expires_at>NOW() AND s.last_seen_at>=NOW()-INTERVAL '5 minutes'
        AND u.is_active=TRUE`,
  );
  const count = Math.max(0, Number(result.rows[0]?.active_count || 0));
  activeCountCache = { value:count, expiresAt:now+15000, lastQueryAt:now };
  res?.setHeader?.('Cache-Control', 'public, max-age=10, stale-while-revalidate=5');
  return { success:true, active_count:count, window_minutes:5, cached:false };
}

export async function handleAuth(req, res, url, session, body) {
  const method = req.method || 'GET';
  const action = url.searchParams.get('action') || '';

  if (method === 'GET' && action === 'active-count') return readPublicActiveCount(res);
  if (method === 'GET' && action === 'activity') return { success:true, active:true };

  if (method === 'GET' && action === 'health') {
    const schema = databaseSchema();
    const result = await query(
      `SELECT current_database() AS database, current_schema() AS schema,
              to_regclass($1) IS NOT NULL AS users_ready,
              to_regclass($2) IS NOT NULL AS cadets_ready`,
      [`${schema}.users`, `${schema}.cadets`],
    );
    const row = result.rows[0];
    if (!row.users_ready || !row.cadets_ready) throw new ApiError('The ROTC database schema is not ready.', 503);
    return { success: true, message: 'Database connection is healthy.', database: 'connected', schema };
  }

  if (method === 'GET' && action === 'me') {
    const current = session || await loadSession(req, res);
    return { success: true, user: current?.user ?? null, csrf_token: current?.csrfToken ?? null };
  }

  if (method === 'POST' && action === 'login') {
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const expectedRole = String(body.expected_role || '').trim().toLowerCase();
    if (!username || !password) fail('Enter your username and password.');
    if (Buffer.byteLength(username) > 120 || Buffer.byteLength(password) > 72) fail('Incorrect username or password.', 401);
    if (expectedRole && !['admin', 'cadet'].includes(expectedRole)) fail('Choose a valid sign-in portal.');

    const ip = clientIp(req);
    const recent = await query(
      `SELECT COUNT(*)::int AS n FROM login_attempts
        WHERE username=$1 AND ip_address IS NOT DISTINCT FROM $2::inet
          AND succeeded=FALSE AND attempted_at >= NOW()-INTERVAL '15 minutes'`,
      [username, ip],
    );
    const recentIp = await query(
      `SELECT COUNT(*)::int AS n FROM login_attempts
        WHERE ip_address IS NOT DISTINCT FROM $1::inet
          AND succeeded=FALSE AND attempted_at >= NOW()-INTERVAL '15 minutes'`,
      [ip],
    );
    if (recent.rows[0].n >= 5 || recentIp.rows[0].n >= 20) {
      throw new ApiError('Too many failed sign-in attempts. Please wait 15 minutes before trying again.', 429);
    }

    const result = await query(
      `SELECT u.id AS user_id,u.username,u.password_hash,u.role,u.cadet_id,u.station_id,
              u.is_active,u.must_change_password,u.session_version,u.locked_until,u.failed_login_count,
              u.display_name,c.first_name,c.middle_name,c.last_name,st.name AS station_name,u.platoon_id,pl.name AS platoon_name,pl.is_active AS platoon_is_active
         FROM users u
         LEFT JOIN cadets c ON c.id=u.cadet_id
         LEFT JOIN stations st ON st.id=u.station_id
         LEFT JOIN platoons pl ON pl.id=u.platoon_id
        WHERE LOWER(u.username)=LOWER($1)
        LIMIT 1`,
      [username],
    );
    const row = result.rows[0];
    const eligible = Boolean(row && row.is_active && (!row.locked_until || new Date(row.locked_until) <= new Date()));
    const scryptValid = eligible ? await verifyPassword(password, row.password_hash) : false;
    const legacyValid = eligible && !scryptValid
      ? await verifyLegacyBcrypt(password, row.password_hash, query)
      : false;
    const valid = scryptValid || legacyValid;

    await query(
      'INSERT INTO login_attempts (username,ip_address,succeeded) VALUES ($1,$2::inet,$3)',
      [username.slice(0, 120), ip, Boolean(valid)],
    );
    if (!valid) {
      if (row) {
        await query(
          `UPDATE users SET failed_login_count=failed_login_count+1,
                  locked_until=CASE WHEN failed_login_count+1>=10 THEN NOW()+INTERVAL '15 minutes' ELSE locked_until END
            WHERE id=$1`,
          [row.user_id],
        );
      }
      throw new ApiError('Incorrect username or password.', 401);
    }

    if (expectedRole === 'admin' && !['admin', 'attendance_officer'].includes(row.role)) {
      throw new ApiError('This account belongs to the Cadet portal. Switch to Cadet / User sign in.', 403);
    }
    if (expectedRole === 'cadet' && row.role !== 'cadet') {
      throw new ApiError('This account belongs to the personnel portal. Switch to Admin / S1 sign in.', 403);
    }

    if (legacyValid) {
      const upgradedHash = await hashPassword(password);
      const upgraded = await query(
        'UPDATE users SET password_hash=$1,updated_at=NOW() WHERE id=$2 AND password_hash=$3 RETURNING id',
        [upgradedHash, row.user_id, row.password_hash],
      );
      if (!upgraded.rows[0]) {
        throw new ApiError('Your account changed during sign-in. Please try again.', 409);
      }
    }

    await query('UPDATE users SET failed_login_count=0,locked_until=NULL WHERE id=$1', [row.user_id]);
    const csrfToken = await createSession(req, res, row.user_id);
    await auditEvent(req, { user_id: Number(row.user_id) }, 'login_success', 'user', row.user_id);
    return { success: true, user: publicUser(row), csrf_token: csrfToken };
  }

  if (method === 'POST' && action === 'logout') {
    if (session) requireCsrf(req, session);
    await destroySession(req, res, session);
    activeCountCache = { value:null, expiresAt:0, lastQueryAt:0 };
    return { success: true, message: 'You have signed out.' };
  }

  if (method === 'POST' && action === 'change-password') {
    if (!session) throw new ApiError('Please sign in to continue.', 401);
    requireCsrf(req, session);
    const currentPassword = String(body.current_password || '');
    const newPassword = String(body.new_password || '');
    const confirmPassword = String(body.confirm_password || '');
    if (!currentPassword || !newPassword || !confirmPassword) fail('Enter your current password, new password, and confirmation.');
    if (Buffer.byteLength(newPassword) < 8 || Buffer.byteLength(newPassword) > 72) fail('Your new password must be between 8 and 72 bytes.');
    if (newPassword !== confirmPassword) fail('The new password and confirmation do not match.');
    if (newPassword.toLowerCase() === session.user.username.toLowerCase()) fail('Choose a password that is not your username.');

    const account = await query('SELECT password_hash FROM users WHERE id=$1 LIMIT 1', [session.user.user_id]);
    if (!account.rows[0] || !(await verifyPassword(currentPassword, account.rows[0].password_hash))) {
      throw new ApiError('Your current password is incorrect.', 403);
    }
    if (await verifyPassword(newPassword, account.rows[0].password_hash)) {
      fail('Your new password must be different from your current password.');
    }
    const encoded = await hashPassword(newPassword);
    await query(
      `UPDATE users SET password_hash=$1,must_change_password=FALSE,
              session_version=session_version+1,failed_login_count=0,locked_until=NULL,updated_at=NOW()
        WHERE id=$2`,
      [encoded, session.user.user_id],
    );
    await query('DELETE FROM user_sessions WHERE user_id=$1 AND id<>$2', [session.user.user_id, session.id]);
    await auditEvent(req, session.user, 'password_changed', 'user', session.user.user_id);
    return { success: true, message: 'Your password was changed successfully.' };
  }

  throw new ApiError('Unknown authentication request.', 404);
}
