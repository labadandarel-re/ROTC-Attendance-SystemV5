import { randomUUID } from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { hashPassword, generateTemporaryPassword } from '../passwords.js';
import { ensurePermanentQr, permanentQrToken, hashQrToken } from '../qr.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail, safeInteger } from '../http.js';
import { requireRole } from '../sessions.js';
import { saveCadetPhoto } from '../photos.js';

function text(value, max = 255) {
  const result = String(value ?? '').trim();
  if (result.length > max) fail(`A field is longer than the allowed ${max} characters.`);
  return result;
}

function validateCadet(input, creating) {
  const f = {
    student_id: text(input.student_id || input.cadet_number, 40),
    first_name: text(input.first_name, 80),
    middle_name: text(input.middle_initial || input.middle_name, 80),
    last_name: text(input.last_name, 80),
    suffix: text(input.suffix, 20),
    course: text(input.course, 120),
    year_level: input.year_level === '' || input.year_level === null || input.year_level === undefined ? null : Number(input.year_level),
    platoon_id: input.platoon_id === '' || input.platoon_id === null || input.platoon_id === undefined ? null : safeInteger(input.platoon_id, 'platoon ID'),
    contact_no: text(input.contact_no, 20),
    address: text(input.address, 255),
    email: text(input.email, 120),
    facebook: text(input.facebook || input.facebook_url, 255),
  };
  if (!f.first_name || !f.last_name || !f.course) fail('Please fill in all required fields.');
  if (creating && !/^[A-Za-z0-9._-]{3,40}$/.test(f.student_id)) {
    fail('Cadet number may only contain letters, numbers, dots, underscores, and dashes (3 to 40 characters).');
  }
  if (f.student_id && !/^[A-Za-z0-9._-]{3,40}$/.test(f.student_id)) fail('Cadet number format is invalid.');
  if (f.year_level !== null && (!Number.isInteger(f.year_level) || f.year_level < 1 || f.year_level > 4)) fail('Year level must be from 1 to 4.');
  if (f.contact_no && !/^[0-9+\-\s]{7,20}$/.test(f.contact_no)) fail('Contact number is not valid.');
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) fail('Email address is not valid.');
  if (f.platoon_id !== null) {
    // Existence is checked in the transaction by the caller.
  }
  for (const key of ['middle_name','suffix','contact_no','address','email','facebook']) if (!f[key]) f[key] = null;
  return f;
}

async function ensurePlatoon(tx, id) {
  if (id === null) return;
  const result = await tx.query('SELECT id FROM platoons WHERE id=$1 AND is_active=TRUE', [id]);
  if (!result.rows[0]) fail('Selected platoon does not exist or is inactive.');
}

async function writeCadet(tx, fields, actorId, photoData = '') {
  await ensurePlatoon(tx, fields.platoon_id);
  const number = await tx.query(
    `INSERT INTO cadets (cadet_number,first_name,middle_name,last_name,suffix,course,year_level,
                         contact_no,address,email,facebook_url,platoon_id,qr_token_hash,qr_token_version,is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,2,TRUE)
     RETURNING id`,
    [
      fields.student_id, fields.first_name, fields.middle_name, fields.last_name, fields.suffix,
      fields.course, fields.year_level, fields.contact_no, fields.address, fields.email, fields.facebook,
      fields.platoon_id, `pending-${randomUUID()}`,
    ],
  );
  const id = Number(number.rows[0].id);
  const token = permanentQrToken(id);
  await tx.query('UPDATE cadets SET qr_token_hash=$1 WHERE id=$2', [hashQrToken(token), id]);
  if (photoData) await saveCadetPhoto(tx, id, photoData);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const displayName = [fields.first_name, fields.middle_name, fields.last_name, fields.suffix].filter(Boolean).join(' ');
  const user = await tx.query(
    `INSERT INTO users (username,display_name,password_hash,role,cadet_id,is_active,must_change_password,created_by)
     VALUES ($1,$2,$3,'cadet',$4,TRUE,TRUE,$5) RETURNING id`,
    [fields.student_id, displayName, passwordHash, id, actorId],
  );
  if (fields.platoon_id !== null) {
    await tx.query(
      `INSERT INTO cadet_formation_history (cadet_id,from_platoon_id,to_platoon_id,changed_by,reason)
       VALUES ($1,NULL,$2,$3,'Initial platoon assignment during registration.')`,
      [id, fields.platoon_id, actorId],
    );
  }
  return { id, userId: Number(user.rows[0].id), temporaryPassword };
}

export async function handleCadets(req, res, url, user, body) {
  requireRole(user, ['admin']);
  const method = req.method || 'GET';
  const id = url.searchParams.get('id') ? safeInteger(url.searchParams.get('id'), 'cadet ID') : null;
  const action = url.searchParams.get('action') || '';

  if (method === 'GET' && action === 'qr') {
    if (!id) fail('Missing cadet ID.');
    const token = await ensurePermanentQr(id);
    await auditEvent(req, user, 'cadet_qr_token_issued', 'cadet', id);
    return { success: true, qr_code: token, permanent: true, message: 'This cadet QR code is permanent and unique.' };
  }

  if (method === 'GET' && action === 'history') {
    if (!id) fail('Missing cadet ID.');
    const result = await query(
      `SELECT h.id,h.from_platoon_id,h.to_platoon_id,pf.name AS from_platoon_name,
              pt.name AS to_platoon_name,COALESCE(u.display_name,u.username,'System') AS changed_by_name,
              h.reason,h.effective_at
         FROM cadet_formation_history h
         LEFT JOIN platoons pf ON pf.id=h.from_platoon_id
         LEFT JOIN platoons pt ON pt.id=h.to_platoon_id
         LEFT JOIN users u ON u.id=h.changed_by
        WHERE h.cadet_id=$1 ORDER BY h.effective_at DESC,h.id DESC`,
      [id],
    );
    return { success: true, data: result.rows };
  }

  if (method === 'GET') {
    const includeArchived = url.searchParams.get('include_archived') === '1';
    const platoonId = url.searchParams.get('platoon_id');
    const search = String(url.searchParams.get('q') || '').trim().slice(0, 160);
    const params = [];
    const where = [];
    if (!includeArchived) where.push('c.archived_at IS NULL AND c.is_active=TRUE');
    if (platoonId) {
      params.push(safeInteger(platoonId, 'platoon ID'));
      where.push(`c.platoon_id=$${params.length}`);
    }
    for (const token of search.split(/[\s,;]+/).filter(Boolean).slice(0, 8)) {
      params.push(`%${token.replace(/[\\%_]/g, '\\$&')}%`);
      const n = params.length;
      where.push(`(c.cadet_number ILIKE $${n} OR c.first_name ILIKE $${n} OR c.middle_name ILIKE $${n} OR c.last_name ILIKE $${n} OR concat_ws(' ',c.first_name,c.middle_name,c.last_name) ILIKE $${n})`);
    }
    const result = await query(
      `SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,c.suffix,
              c.course,c.year_level,c.platoon_id,c.is_active AS cadet_is_active,
              (c.archived_at IS NOT NULL) AS is_archived,c.archived_at,
              p.name AS platoon_name,p.formation_id,f.name AS formation_name,
              COALESCE(u.is_active,FALSE) AS is_active,NULL::text AS qr_code,
              c.photo_path,c.contact_no,c.address,c.email,c.facebook_url AS facebook
         FROM cadets c
         LEFT JOIN platoons p ON p.id=c.platoon_id
         LEFT JOIN formations f ON f.id=p.formation_id
         LEFT JOIN users u ON u.cadet_id=c.id AND u.role='cadet'
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY c.last_name,c.first_name,c.cadet_number
        LIMIT 1000`,
      params,
    );
    return { success: true, data: result.rows };
  }

  if (method === 'POST' && action === 'bulk-import') {
    const rows = body.rows;
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) fail('Choose between 1 and 500 cadet rows.');
    const prepared = rows.map(row => validateCadet(row || {}, true));
    const seen = new Set();
    for (const row of prepared) {
      const key = row.student_id.toLowerCase();
      if (seen.has(key)) fail(`Cadet number ${row.student_id} appears more than once in the import file. No rows were imported.`);
      seen.add(key);
    }
    const credentials = [];
    const created = await withTransaction(async tx => {
      const ids = [];
      for (const row of prepared) {
        const existing = await tx.query(
          'SELECT 1 FROM cadets WHERE LOWER(cadet_number)=LOWER($1) UNION ALL SELECT 1 FROM users WHERE LOWER(username)=LOWER($1) LIMIT 1',
          [row.student_id],
        );
        if (existing.rows.length) throw new ApiError(`Student ID ${row.student_id} already exists. No rows were imported.`, 409);
      }
      for (const row of prepared) {
        const result = await writeCadet(tx, row, user.user_id);
        ids.push(result.id);
        credentials.push({ student_id: row.student_id, username: row.student_id, temporary_password: result.temporaryPassword });
      }
      return ids;
    });
    await auditEvent(req, user, 'cadets_bulk_imported', 'cadet', null, { count: created.length });
    return { success: true, created: created.length, credentials };
  }

  if (method === 'POST' && action === 'reset-login') {
    if (!id) fail('Missing cadet ID.');
    const found = await query(
      `SELECT c.cadet_number,u.id AS user_id,u.username
         FROM cadets c JOIN users u ON u.cadet_id=c.id AND u.role='cadet'
        WHERE c.id=$1 LIMIT 1`,
      [id],
    );
    const row = found.rows[0];
    if (!row) throw new ApiError('Cadet account not found.', 404);
    const password = generateTemporaryPassword();
    const hash = await hashPassword(password);
    await withTransaction(async tx => {
      await tx.query(
        'UPDATE users SET username=$1,password_hash=$2,must_change_password=TRUE,is_active=TRUE,session_version=session_version+1,failed_login_count=0,locked_until=NULL,updated_at=NOW() WHERE id=$3',
        [row.cadet_number, hash, row.user_id],
      );
      await tx.query('DELETE FROM user_sessions WHERE user_id=$1', [row.user_id]);
    });
    await auditEvent(req, user, 'cadet_login_reset', 'user', row.user_id, { cadet_id: id });
    return { success: true, message: 'Cadet login reset. The temporary password must be changed after sign-in.', username: row.cadet_number, temporary_password: password };
  }

  if (method === 'POST' && action === 'restore') {
    if (!id) fail('Missing cadet ID.');
    const result = await withTransaction(async tx => {
      const updated = await tx.query(
        'UPDATE cadets SET is_active=TRUE,archived_at=NULL,archive_reason=NULL,updated_at=NOW() WHERE id=$1 AND (is_active=FALSE OR archived_at IS NOT NULL) RETURNING id',
        [id],
      );
      if (!updated.rows[0]) throw new ApiError('Cadet not found or already restored.', 404);
      await tx.query(`UPDATE users SET is_active=TRUE,updated_at=NOW() WHERE cadet_id=$1 AND role='cadet'`, [id]);
      return updated.rows[0].id;
    });
    await auditEvent(req, user, 'cadet_restored', 'cadet', result);
    return { success: true, message: 'Cadet restored and linked login reactivated.' };
  }

  if (method === 'POST' && action === 'account-status') {
    if (!id) fail('Missing cadet ID.');
    const active = Boolean(body.is_active);
    const updated = await query(
      `UPDATE users SET is_active=$1,session_version=session_version+1,updated_at=NOW()
        WHERE cadet_id=$2 AND role='cadet' RETURNING id`,
      [active, id],
    );
    if (!updated.rows[0]) throw new ApiError('Linked cadet login was not found.', 404);
    if (!active) await query('DELETE FROM user_sessions WHERE user_id=$1', [updated.rows[0].id]);
    await auditEvent(req, user, active ? 'cadet_account_activated' : 'cadet_account_deactivated', 'cadet', id);
    return { success: true, message: active ? 'Cadet login activated.' : 'Cadet login deactivated.' };
  }

  if (method === 'POST' || method === 'PUT') {
    if (method === 'POST') {
      const fields = validateCadet(body, true);
      const saved = await withTransaction(tx => writeCadet(tx, fields, user.user_id, body.photo_data || ''));
      await auditEvent(req, user, 'cadet_created', 'cadet', saved.id, { student_id: fields.student_id });
      return {
        success: true, message: 'Cadet registered and linked login created.',
        cadet_id: saved.id, username: fields.student_id, temporary_password: saved.temporaryPassword,
      };
    }

    if (!id) fail('Missing cadet ID.');
    const fields = validateCadet(body, false);
    await withTransaction(async tx => {
      await ensurePlatoon(tx, fields.platoon_id);
      const previous = await tx.query('SELECT platoon_id FROM cadets WHERE id=$1 FOR UPDATE', [id]);
      if (!previous.rows[0]) throw new ApiError('Cadet record not found.', 404);
      await tx.query(
        `UPDATE cadets SET cadet_number=$1,first_name=$2,middle_name=$3,last_name=$4,suffix=$5,course=$6,
                year_level=$7,platoon_id=$8,contact_no=$9,address=$10,email=$11,facebook_url=$12,updated_at=NOW()
          WHERE id=$13`,
        [fields.student_id, fields.first_name, fields.middle_name, fields.last_name, fields.suffix, fields.course,
          fields.year_level, fields.platoon_id, fields.contact_no, fields.address, fields.email, fields.facebook, id],
      );
      const previousPlatoonId = previous.rows[0].platoon_id === null ? null : Number(previous.rows[0].platoon_id);
      if (previousPlatoonId !== null && previousPlatoonId !== fields.platoon_id) {
        throw new ApiError('Platoon transfers are disabled. An assigned cadet cannot be moved to another platoon.', 409);
      }
      if (previousPlatoonId === null && fields.platoon_id !== null) {
        await tx.query(
          `INSERT INTO cadet_formation_history (cadet_id,from_platoon_id,to_platoon_id,changed_by,reason)
           VALUES ($1,NULL,$2,$3,'Initial platoon assignment during registration update.')`,
          [id, fields.platoon_id, user.user_id],
        );
      }
      if (body.photo_data) await saveCadetPhoto(tx, id, body.photo_data);
      await tx.query(
        `UPDATE users SET username=$1,display_name=$2,updated_at=NOW()
          WHERE cadet_id=$3 AND role='cadet'`,
        [fields.student_id, [fields.first_name, fields.middle_name, fields.last_name, fields.suffix].filter(Boolean).join(' '), id],
      );
    });
    await auditEvent(req, user, 'cadet_updated', 'cadet', id, { student_id: fields.student_id });
    return { success: true, message: 'Cadet record updated successfully.' };
  }

  if (method === 'DELETE') {
    if (!id) fail('Missing cadet ID.');
    const reason = text(body.reason, 500);
    await withTransaction(async tx => {
      const updated = await tx.query(
        'UPDATE cadets SET is_active=FALSE,archived_at=NOW(),archive_reason=$1,updated_at=NOW() WHERE id=$2 AND is_active=TRUE RETURNING id',
        [reason || null, id],
      );
      if (!updated.rows[0]) throw new ApiError('Cadet not found or already archived.', 404);
      const users = await tx.query(
        `UPDATE users SET is_active=FALSE,session_version=session_version+1,updated_at=NOW()
          WHERE cadet_id=$1 AND role='cadet' RETURNING id`,
        [id],
      );
      for (const row of users.rows) await tx.query('DELETE FROM user_sessions WHERE user_id=$1', [row.id]);
    });
    await auditEvent(req, user, 'cadet_archived', 'cadet', id, { reason });
    return { success: true, message: 'Cadet archived. Attendance history was preserved.' };
  }

  throw new ApiError('Unsupported cadet request.', 405);
}
