import { query, withTransaction } from '../db.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail, safeInteger, statusLabel } from '../http.js';
import { requireRole } from '../sessions.js';
import { requireOfficerPlatoon } from '../officer-scope.js';

function dateValue(value) {
  const raw = String(value || '').trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw + 'T00:00:00Z') : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) fail('Enter a valid training date.');
  return raw;
}
function timeValue(value, field) {
  const raw = String(value || '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(raw)) fail(`Enter a valid ${field}.`);
  return raw.length === 5 ? `${raw}:00` : raw;
}
function fields(body) {
  const title = String(body.activity_name || body.title || '').trim();
  const type = String(body.activity_type || 'Regular ROTC Training').trim();
  const date = dateValue(body.training_date || body.session_date);
  const start = timeValue(body.start_time || body.starts_at, 'start time');
  const end = timeValue(body.end_time || body.ends_at, 'end time');
  const open = timeValue(body.attendance_open_time || body.start_time, 'attendance opening time');
  const close = timeValue(body.attendance_close_time || body.end_time, 'attendance closing time');
  const grace = Number(body.grace_minutes ?? 15);
  const location = String(body.location || '').trim();
  const rawPlatoonIds = Array.isArray(body.platoon_ids) ? body.platoon_ids : [];
  const normalizedPlatoonIds = rawPlatoonIds.map(value => Number(value));
  if (normalizedPlatoonIds.some(value => !Number.isSafeInteger(value) || value <= 0)) {
    fail('The eligible platoon selection contains an invalid ID. No roster scope was changed.');
  }
  const platoonIds = [...new Set(normalizedPlatoonIds)];
  if (!title || title.length > 160) fail('Enter an activity name up to 160 characters.');
  if (!type || type.length > 80) fail('Enter a valid activity type.');
  if (end <= start) fail('The end time must be later than the start time.');
  if (close <= open) fail('Attendance closing time must be later than opening time.');
  if (!Number.isInteger(grace) || grace < 0 || grace > 120) fail('Grace minutes must be from 0 to 120.');
  if (location.length > 150) fail('Location is too long.');
  return { title, type, date, start, end, open, close, grace, location: location || null, platoonIds };
}
function localTimestamptz(date, time) {
  return `${date}T${time}+08:00`;
}

async function saveRoster(tx, sessionId, platoonIds) {
  await tx.query(
    `UPDATE training_sessions SET roster_scope=$1,updated_at=NOW() WHERE id=$2`,
    [platoonIds.length ? 'selected' : 'all', sessionId],
  );
  await tx.query('DELETE FROM training_session_platoons WHERE session_id=$1', [sessionId]);
  for (const platoonId of platoonIds) {
    await tx.query('INSERT INTO training_session_platoons (session_id,platoon_id) VALUES ($1,$2)', [sessionId, platoonId]);
  }
  await tx.query(`UPDATE session_roster SET eligibility='excluded' WHERE session_id=$1`, [sessionId]);
  const params = [sessionId];
  let filter = 'c.is_active=TRUE AND c.archived_at IS NULL';
  if (platoonIds.length) {
    params.push(platoonIds);
    filter += ' AND c.platoon_id=ANY($2::bigint[])';
  }
  await tx.query(
    `INSERT INTO session_roster (session_id,cadet_id,formation_id_at_session,platoon_id_at_session,eligibility)
     SELECT $1,c.id,p.formation_id,c.platoon_id,'eligible'
       FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id
      WHERE ${filter}
     ON CONFLICT (session_id,cadet_id)
     DO UPDATE SET formation_id_at_session=EXCLUDED.formation_id_at_session,
                   platoon_id_at_session=EXCLUDED.platoon_id_at_session,eligibility='eligible'`,
    params,
  );
}

async function platoonList(tx, sessionId) {
  const result = await tx.query(
    'SELECT platoon_id FROM training_session_platoons WHERE session_id=$1 ORDER BY platoon_id',
    [sessionId],
  );
  return result.rows.map(row => Number(row.platoon_id));
}

export async function handleSchedules(req, res, url, user, body) {
  requireRole(user, ['admin','attendance_officer']);
  const method = req.method || 'GET';
  const action = url.searchParams.get('action') || '';
  const id = url.searchParams.get('id') ? safeInteger(url.searchParams.get('id'), 'training session ID') : null;

  if (method === 'GET') {
    const search = String(url.searchParams.get('q') || '').trim().slice(0, 120);
    const params = [user.role === 'attendance_officer' ? requireOfficerPlatoon(user) : null];
    const conditions = [];
    if (search) {
      params.push(`%${search}%`);
      const searchParam = `$${params.length}`;
      conditions.push(`(s.title ILIKE ${searchParam} OR s.location ILIKE ${searchParam} OR s.activity_type ILIKE ${searchParam})`);
    }
    if (user.role === 'attendance_officer') {
      conditions.push("s.status='open'");
      conditions.push("EXISTS (SELECT 1 FROM session_roster officer_sr WHERE officer_sr.session_id=s.id AND officer_sr.eligibility='eligible' AND officer_sr.platoon_id_at_session=$1)");
    }
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

    const result = await query(
      `SELECT s.id AS schedule_id,s.title AS activity_name,s.activity_type,s.session_date AS training_date,
              TO_CHAR(s.starts_at AT TIME ZONE 'Asia/Manila','HH24:MI') AS start_time,
              TO_CHAR(s.ends_at AT TIME ZONE 'Asia/Manila','HH24:MI') AS end_time,
              TO_CHAR(s.attendance_opens_at AT TIME ZONE 'Asia/Manila','HH24:MI') AS attendance_open_time,
              TO_CHAR(s.attendance_closes_at AT TIME ZONE 'Asia/Manila','HH24:MI') AS attendance_close_time,
              s.grace_minutes,s.location,s.status AS session_status,s.roster_scope,
              COALESCE(ARRAY_AGG(DISTINCT sp.platoon_id) FILTER (WHERE sp.platoon_id IS NOT NULL),'{}') AS platoon_ids,
              COALESCE(STRING_AGG(DISTINCT p.name,', ' ORDER BY p.name),'') AS platoon_names,
              CASE WHEN $1::bigint IS NOT NULL THEN COALESCE(MAX(p.name),'Assigned platoon')
                   WHEN COUNT(DISTINCT sp.platoon_id)=0 THEN 'All active cadets'
                   ELSE COALESCE(STRING_AGG(DISTINCT p.name,', ' ORDER BY p.name),'') END AS platoon_label,
              COUNT(DISTINCT a.id)::int AS recorded,COUNT(DISTINCT sr.cadet_id) FILTER (WHERE sr.eligibility='eligible')::int AS roster_count,
              TRUE AS roster_is_complete
         FROM training_sessions s
         LEFT JOIN session_roster sr ON sr.session_id=s.id AND ($1::bigint IS NULL OR sr.platoon_id_at_session=$1)
         LEFT JOIN training_session_platoons sp ON sp.session_id=s.id AND ($1::bigint IS NULL OR sp.platoon_id=$1)
                  LEFT JOIN platoons p ON p.id=COALESCE(sp.platoon_id,sr.platoon_id_at_session)
         LEFT JOIN attendance a ON a.session_id=s.id AND a.cadet_id=sr.cadet_id
        ${where}
        GROUP BY s.id
        ORDER BY s.session_date DESC,s.starts_at DESC
        LIMIT 500`,
      params,
    );
    return { success: true, data: result.rows.map(row => ({ ...row, session_status: statusLabel(row.session_status) })) };
  }

  if (user.role === 'attendance_officer') throw new ApiError('Attendance Officers may only view open sessions.',403);

  if (method === 'POST' && ['open','close','cancel'].includes(action)) {
    if (!id) fail('Missing training session ID.');
    await withTransaction(async tx => {
      const result = await tx.query('SELECT id,status,roster_scope FROM training_sessions WHERE id=$1 FOR UPDATE', [id]);
      const session = result.rows[0];
      if (!session) throw new ApiError('Training session not found.', 404);
      if (action === 'open') {
        if (session.status === 'cancelled') throw new ApiError('A cancelled session cannot be reopened.', 409);
        if (['all','selected'].includes(session.roster_scope)) {
          await saveRoster(tx, id, session.roster_scope === 'selected' ? await platoonList(tx, id) : []);
        }
        await tx.query("UPDATE training_sessions SET status='open',updated_at=NOW() WHERE id=$1", [id]);
      } else if (action === 'close') {
        if (session.status !== 'open') throw new ApiError('Only an open session can be closed.', 409);
        await tx.query(
          `INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by)
           SELECT sr.session_id,sr.cadet_id,sr.formation_id_at_session,sr.platoon_id_at_session,'absent','manual',$1
             FROM session_roster sr
             JOIN cadets c ON c.id=sr.cadet_id AND c.is_active=TRUE AND c.archived_at IS NULL
             LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
            WHERE sr.session_id=$2 AND sr.eligibility='eligible' AND a.id IS NULL`,
          [user.user_id, id],
        );
        await tx.query("UPDATE training_sessions SET status='closed',updated_at=NOW() WHERE id=$1", [id]);
      } else {
        if (!['scheduled','open'].includes(session.status)) throw new ApiError('Only a scheduled or open session can be cancelled. Attendance history is preserved.', 409);
        await tx.query("UPDATE training_sessions SET status='cancelled',updated_at=NOW() WHERE id=$1", [id]);
      }
    });
    await auditEvent(req, user, `training_session_${action}`, 'training_session', id);
    const message = action === 'open' ? 'Attendance is now open.' : action === 'close'
      ? 'Session closed. Missing roster records were finalized as Absent.'
      : 'Training session cancelled. Existing records were preserved.';
    return { success: true, message };
  }

  if (method === 'POST' || method === 'PUT') {
    const f = fields(body);
    if (f.platoonIds.length) {
      const result = await query('SELECT COUNT(*)::int AS n FROM platoons WHERE is_active=TRUE AND id=ANY($1::bigint[])', [f.platoonIds]);
      if (result.rows[0].n !== f.platoonIds.length) fail('One or more selected platoons are unavailable.');
    }
    const savedId = await withTransaction(async tx => {
      let sessionId = id;
      const values = [
        f.title,f.type,f.date,localTimestamptz(f.date,f.start),localTimestamptz(f.date,f.end),
        localTimestamptz(f.date,f.open),localTimestamptz(f.date,f.close),f.grace,f.location,
      ];
      if (method === 'POST') {
        const result = await tx.query(
          `INSERT INTO training_sessions (title,activity_type,session_date,starts_at,ends_at,
              attendance_opens_at,attendance_closes_at,grace_minutes,location,status,created_by,roster_scope)
           VALUES ($1,$2,$3,$4::timestamptz,$5::timestamptz,$6::timestamptz,$7::timestamptz,$8,$9,'scheduled',$10,'all')
           RETURNING id`,
          [...values,user.user_id],
        );
        sessionId = Number(result.rows[0].id);
      } else {
        if (!sessionId) fail('Missing training session ID.');
        const result = await tx.query('SELECT status FROM training_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
        if (!result.rows[0]) throw new ApiError('Training session not found.', 404);
        if (result.rows[0].status !== 'scheduled') throw new ApiError('Only a scheduled session can be edited. Opened or completed session history is locked.', 409);
        const activity = await tx.query(
          'SELECT (SELECT COUNT(*) FROM attendance_events WHERE session_id=$1)+(SELECT COUNT(*) FROM attendance WHERE session_id=$1) AS n',
          [sessionId],
        );
        if (Number(activity.rows[0].n) > 0) throw new ApiError('This session already has attendance history and cannot be reconfigured. Cancel it and create a new session.', 409);
        await tx.query(
          `UPDATE training_sessions SET title=$1,activity_type=$2,session_date=$3,starts_at=$4::timestamptz,
                  ends_at=$5::timestamptz,attendance_opens_at=$6::timestamptz,attendance_closes_at=$7::timestamptz,
                  grace_minutes=$8,location=$9,updated_at=NOW() WHERE id=$10`,
          [...values,sessionId],
        );
      }
      await saveRoster(tx, sessionId, f.platoonIds);
      return sessionId;
    });
    await auditEvent(req, user, method === 'POST' ? 'training_session_created' : 'training_session_updated',
      'training_session', savedId, { activity_name: f.title, platoon_ids: f.platoonIds });
    return { success: true, message: method === 'POST' ? 'Training session created with a saved roster.' : 'Training session updated.', schedule_id: savedId };
  }

  if (method === 'DELETE') throw new ApiError('Training sessions cannot be deleted because attendance history must be preserved. Cancel a scheduled session instead.', 405);
  throw new ApiError('Unsupported schedule request.', 405);
}
 + officerPlatoonParam : 'TRUE') + ")
         LEFT JOIN training_session_platoons sp ON sp.session_id=s.id
         LEFT JOIN platoons p ON p.id=sp.platoon_id
         LEFT JOIN attendance a ON a.session_id=s.id AND a.cadet_id=sr.cadet_id
        ${where}
        GROUP BY s.id
        ORDER BY s.session_date DESC,s.starts_at DESC
        LIMIT 500`,
      params,
    );
    return { success: true, data: result.rows.map(row => ({ ...row, session_status: statusLabel(row.session_status) })) };
  }

  if (user.role === 'attendance_officer') throw new ApiError('Attendance Officers may only view open sessions.',403);

  if (method === 'POST' && ['open','close','cancel'].includes(action)) {
    if (!id) fail('Missing training session ID.');
    await withTransaction(async tx => {
      const result = await tx.query('SELECT id,status,roster_scope FROM training_sessions WHERE id=$1 FOR UPDATE', [id]);
      const session = result.rows[0];
      if (!session) throw new ApiError('Training session not found.', 404);
      if (action === 'open') {
        if (session.status === 'cancelled') throw new ApiError('A cancelled session cannot be reopened.', 409);
        if (['all','selected'].includes(session.roster_scope)) {
          await saveRoster(tx, id, session.roster_scope === 'selected' ? await platoonList(tx, id) : []);
        }
        await tx.query("UPDATE training_sessions SET status='open',updated_at=NOW() WHERE id=$1", [id]);
      } else if (action === 'close') {
        if (session.status !== 'open') throw new ApiError('Only an open session can be closed.', 409);
        await tx.query(
          `INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by)
           SELECT sr.session_id,sr.cadet_id,sr.formation_id_at_session,sr.platoon_id_at_session,'absent','manual',$1
             FROM session_roster sr
             JOIN cadets c ON c.id=sr.cadet_id AND c.is_active=TRUE AND c.archived_at IS NULL
             LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
            WHERE sr.session_id=$2 AND sr.eligibility='eligible' AND a.id IS NULL`,
          [user.user_id, id],
        );
        await tx.query("UPDATE training_sessions SET status='closed',updated_at=NOW() WHERE id=$1", [id]);
      } else {
        if (!['scheduled','open'].includes(session.status)) throw new ApiError('Only a scheduled or open session can be cancelled. Attendance history is preserved.', 409);
        await tx.query("UPDATE training_sessions SET status='cancelled',updated_at=NOW() WHERE id=$1", [id]);
      }
    });
    await auditEvent(req, user, `training_session_${action}`, 'training_session', id);
    const message = action === 'open' ? 'Attendance is now open.' : action === 'close'
      ? 'Session closed. Missing roster records were finalized as Absent.'
      : 'Training session cancelled. Existing records were preserved.';
    return { success: true, message };
  }

  if (method === 'POST' || method === 'PUT') {
    const f = fields(body);
    if (f.platoonIds.length) {
      const result = await query('SELECT COUNT(*)::int AS n FROM platoons WHERE is_active=TRUE AND id=ANY($1::bigint[])', [f.platoonIds]);
      if (result.rows[0].n !== f.platoonIds.length) fail('One or more selected platoons are unavailable.');
    }
    const savedId = await withTransaction(async tx => {
      let sessionId = id;
      const values = [
        f.title,f.type,f.date,localTimestamptz(f.date,f.start),localTimestamptz(f.date,f.end),
        localTimestamptz(f.date,f.open),localTimestamptz(f.date,f.close),f.grace,f.location,
      ];
      if (method === 'POST') {
        const result = await tx.query(
          `INSERT INTO training_sessions (title,activity_type,session_date,starts_at,ends_at,
              attendance_opens_at,attendance_closes_at,grace_minutes,location,status,created_by,roster_scope)
           VALUES ($1,$2,$3,$4::timestamptz,$5::timestamptz,$6::timestamptz,$7::timestamptz,$8,$9,'scheduled',$10,'all')
           RETURNING id`,
          [...values,user.user_id],
        );
        sessionId = Number(result.rows[0].id);
      } else {
        if (!sessionId) fail('Missing training session ID.');
        const result = await tx.query('SELECT status FROM training_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
        if (!result.rows[0]) throw new ApiError('Training session not found.', 404);
        if (result.rows[0].status !== 'scheduled') throw new ApiError('Only a scheduled session can be edited. Opened or completed session history is locked.', 409);
        const activity = await tx.query(
          'SELECT (SELECT COUNT(*) FROM attendance_events WHERE session_id=$1)+(SELECT COUNT(*) FROM attendance WHERE session_id=$1) AS n',
          [sessionId],
        );
        if (Number(activity.rows[0].n) > 0) throw new ApiError('This session already has attendance history and cannot be reconfigured. Cancel it and create a new session.', 409);
        await tx.query(
          `UPDATE training_sessions SET title=$1,activity_type=$2,session_date=$3,starts_at=$4::timestamptz,
                  ends_at=$5::timestamptz,attendance_opens_at=$6::timestamptz,attendance_closes_at=$7::timestamptz,
                  grace_minutes=$8,location=$9,updated_at=NOW() WHERE id=$10`,
          [...values,sessionId],
        );
      }
      await saveRoster(tx, sessionId, f.platoonIds);
      return sessionId;
    });
    await auditEvent(req, user, method === 'POST' ? 'training_session_created' : 'training_session_updated',
      'training_session', savedId, { activity_name: f.title, platoon_ids: f.platoonIds });
    return { success: true, message: method === 'POST' ? 'Training session created with a saved roster.' : 'Training session updated.', schedule_id: savedId };
  }

  if (method === 'DELETE') throw new ApiError('Training sessions cannot be deleted because attendance history must be preserved. Cancel a scheduled session instead.', 405);
  throw new ApiError('Unsupported schedule request.', 405);
}
 + officerPlatoonParam : 'TRUE') + ")
         LEFT JOIN platoons p ON p.id=sp.platoon_id
         LEFT JOIN attendance a ON a.session_id=s.id AND a.cadet_id=sr.cadet_id
        ${where}
        GROUP BY s.id
        ORDER BY s.session_date DESC,s.starts_at DESC
        LIMIT 500`,
      params,
    );
    return { success: true, data: result.rows.map(row => ({ ...row, session_status: statusLabel(row.session_status) })) };
  }

  if (user.role === 'attendance_officer') throw new ApiError('Attendance Officers may only view open sessions.',403);

  if (method === 'POST' && ['open','close','cancel'].includes(action)) {
    if (!id) fail('Missing training session ID.');
    await withTransaction(async tx => {
      const result = await tx.query('SELECT id,status,roster_scope FROM training_sessions WHERE id=$1 FOR UPDATE', [id]);
      const session = result.rows[0];
      if (!session) throw new ApiError('Training session not found.', 404);
      if (action === 'open') {
        if (session.status === 'cancelled') throw new ApiError('A cancelled session cannot be reopened.', 409);
        if (['all','selected'].includes(session.roster_scope)) {
          await saveRoster(tx, id, session.roster_scope === 'selected' ? await platoonList(tx, id) : []);
        }
        await tx.query("UPDATE training_sessions SET status='open',updated_at=NOW() WHERE id=$1", [id]);
      } else if (action === 'close') {
        if (session.status !== 'open') throw new ApiError('Only an open session can be closed.', 409);
        await tx.query(
          `INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by)
           SELECT sr.session_id,sr.cadet_id,sr.formation_id_at_session,sr.platoon_id_at_session,'absent','manual',$1
             FROM session_roster sr
             JOIN cadets c ON c.id=sr.cadet_id AND c.is_active=TRUE AND c.archived_at IS NULL
             LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
            WHERE sr.session_id=$2 AND sr.eligibility='eligible' AND a.id IS NULL`,
          [user.user_id, id],
        );
        await tx.query("UPDATE training_sessions SET status='closed',updated_at=NOW() WHERE id=$1", [id]);
      } else {
        if (!['scheduled','open'].includes(session.status)) throw new ApiError('Only a scheduled or open session can be cancelled. Attendance history is preserved.', 409);
        await tx.query("UPDATE training_sessions SET status='cancelled',updated_at=NOW() WHERE id=$1", [id]);
      }
    });
    await auditEvent(req, user, `training_session_${action}`, 'training_session', id);
    const message = action === 'open' ? 'Attendance is now open.' : action === 'close'
      ? 'Session closed. Missing roster records were finalized as Absent.'
      : 'Training session cancelled. Existing records were preserved.';
    return { success: true, message };
  }

  if (method === 'POST' || method === 'PUT') {
    const f = fields(body);
    if (f.platoonIds.length) {
      const result = await query('SELECT COUNT(*)::int AS n FROM platoons WHERE is_active=TRUE AND id=ANY($1::bigint[])', [f.platoonIds]);
      if (result.rows[0].n !== f.platoonIds.length) fail('One or more selected platoons are unavailable.');
    }
    const savedId = await withTransaction(async tx => {
      let sessionId = id;
      const values = [
        f.title,f.type,f.date,localTimestamptz(f.date,f.start),localTimestamptz(f.date,f.end),
        localTimestamptz(f.date,f.open),localTimestamptz(f.date,f.close),f.grace,f.location,
      ];
      if (method === 'POST') {
        const result = await tx.query(
          `INSERT INTO training_sessions (title,activity_type,session_date,starts_at,ends_at,
              attendance_opens_at,attendance_closes_at,grace_minutes,location,status,created_by,roster_scope)
           VALUES ($1,$2,$3,$4::timestamptz,$5::timestamptz,$6::timestamptz,$7::timestamptz,$8,$9,'scheduled',$10,'all')
           RETURNING id`,
          [...values,user.user_id],
        );
        sessionId = Number(result.rows[0].id);
      } else {
        if (!sessionId) fail('Missing training session ID.');
        const result = await tx.query('SELECT status FROM training_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
        if (!result.rows[0]) throw new ApiError('Training session not found.', 404);
        if (result.rows[0].status !== 'scheduled') throw new ApiError('Only a scheduled session can be edited. Opened or completed session history is locked.', 409);
        const activity = await tx.query(
          'SELECT (SELECT COUNT(*) FROM attendance_events WHERE session_id=$1)+(SELECT COUNT(*) FROM attendance WHERE session_id=$1) AS n',
          [sessionId],
        );
        if (Number(activity.rows[0].n) > 0) throw new ApiError('This session already has attendance history and cannot be reconfigured. Cancel it and create a new session.', 409);
        await tx.query(
          `UPDATE training_sessions SET title=$1,activity_type=$2,session_date=$3,starts_at=$4::timestamptz,
                  ends_at=$5::timestamptz,attendance_opens_at=$6::timestamptz,attendance_closes_at=$7::timestamptz,
                  grace_minutes=$8,location=$9,updated_at=NOW() WHERE id=$10`,
          [...values,sessionId],
        );
      }
      await saveRoster(tx, sessionId, f.platoonIds);
      return sessionId;
    });
    await auditEvent(req, user, method === 'POST' ? 'training_session_created' : 'training_session_updated',
      'training_session', savedId, { activity_name: f.title, platoon_ids: f.platoonIds });
    return { success: true, message: method === 'POST' ? 'Training session created with a saved roster.' : 'Training session updated.', schedule_id: savedId };
  }

  if (method === 'DELETE') throw new ApiError('Training sessions cannot be deleted because attendance history must be preserved. Cancel a scheduled session instead.', 405);
  throw new ApiError('Unsupported schedule request.', 405);
}
 + officerPlatoonParam : 'TRUE') + ")
         LEFT JOIN training_session_platoons sp ON sp.session_id=s.id
         LEFT JOIN platoons p ON p.id=sp.platoon_id
         LEFT JOIN attendance a ON a.session_id=s.id AND a.cadet_id=sr.cadet_id
        ${where}
        GROUP BY s.id
        ORDER BY s.session_date DESC,s.starts_at DESC
        LIMIT 500`,
      params,
    );
    return { success: true, data: result.rows.map(row => ({ ...row, session_status: statusLabel(row.session_status) })) };
  }

  if (user.role === 'attendance_officer') throw new ApiError('Attendance Officers may only view open sessions.',403);

  if (method === 'POST' && ['open','close','cancel'].includes(action)) {
    if (!id) fail('Missing training session ID.');
    await withTransaction(async tx => {
      const result = await tx.query('SELECT id,status,roster_scope FROM training_sessions WHERE id=$1 FOR UPDATE', [id]);
      const session = result.rows[0];
      if (!session) throw new ApiError('Training session not found.', 404);
      if (action === 'open') {
        if (session.status === 'cancelled') throw new ApiError('A cancelled session cannot be reopened.', 409);
        if (['all','selected'].includes(session.roster_scope)) {
          await saveRoster(tx, id, session.roster_scope === 'selected' ? await platoonList(tx, id) : []);
        }
        await tx.query("UPDATE training_sessions SET status='open',updated_at=NOW() WHERE id=$1", [id]);
      } else if (action === 'close') {
        if (session.status !== 'open') throw new ApiError('Only an open session can be closed.', 409);
        await tx.query(
          `INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by)
           SELECT sr.session_id,sr.cadet_id,sr.formation_id_at_session,sr.platoon_id_at_session,'absent','manual',$1
             FROM session_roster sr
             JOIN cadets c ON c.id=sr.cadet_id AND c.is_active=TRUE AND c.archived_at IS NULL
             LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
            WHERE sr.session_id=$2 AND sr.eligibility='eligible' AND a.id IS NULL`,
          [user.user_id, id],
        );
        await tx.query("UPDATE training_sessions SET status='closed',updated_at=NOW() WHERE id=$1", [id]);
      } else {
        if (!['scheduled','open'].includes(session.status)) throw new ApiError('Only a scheduled or open session can be cancelled. Attendance history is preserved.', 409);
        await tx.query("UPDATE training_sessions SET status='cancelled',updated_at=NOW() WHERE id=$1", [id]);
      }
    });
    await auditEvent(req, user, `training_session_${action}`, 'training_session', id);
    const message = action === 'open' ? 'Attendance is now open.' : action === 'close'
      ? 'Session closed. Missing roster records were finalized as Absent.'
      : 'Training session cancelled. Existing records were preserved.';
    return { success: true, message };
  }

  if (method === 'POST' || method === 'PUT') {
    const f = fields(body);
    if (f.platoonIds.length) {
      const result = await query('SELECT COUNT(*)::int AS n FROM platoons WHERE is_active=TRUE AND id=ANY($1::bigint[])', [f.platoonIds]);
      if (result.rows[0].n !== f.platoonIds.length) fail('One or more selected platoons are unavailable.');
    }
    const savedId = await withTransaction(async tx => {
      let sessionId = id;
      const values = [
        f.title,f.type,f.date,localTimestamptz(f.date,f.start),localTimestamptz(f.date,f.end),
        localTimestamptz(f.date,f.open),localTimestamptz(f.date,f.close),f.grace,f.location,
      ];
      if (method === 'POST') {
        const result = await tx.query(
          `INSERT INTO training_sessions (title,activity_type,session_date,starts_at,ends_at,
              attendance_opens_at,attendance_closes_at,grace_minutes,location,status,created_by,roster_scope)
           VALUES ($1,$2,$3,$4::timestamptz,$5::timestamptz,$6::timestamptz,$7::timestamptz,$8,$9,'scheduled',$10,'all')
           RETURNING id`,
          [...values,user.user_id],
        );
        sessionId = Number(result.rows[0].id);
      } else {
        if (!sessionId) fail('Missing training session ID.');
        const result = await tx.query('SELECT status FROM training_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
        if (!result.rows[0]) throw new ApiError('Training session not found.', 404);
        if (result.rows[0].status !== 'scheduled') throw new ApiError('Only a scheduled session can be edited. Opened or completed session history is locked.', 409);
        const activity = await tx.query(
          'SELECT (SELECT COUNT(*) FROM attendance_events WHERE session_id=$1)+(SELECT COUNT(*) FROM attendance WHERE session_id=$1) AS n',
          [sessionId],
        );
        if (Number(activity.rows[0].n) > 0) throw new ApiError('This session already has attendance history and cannot be reconfigured. Cancel it and create a new session.', 409);
        await tx.query(
          `UPDATE training_sessions SET title=$1,activity_type=$2,session_date=$3,starts_at=$4::timestamptz,
                  ends_at=$5::timestamptz,attendance_opens_at=$6::timestamptz,attendance_closes_at=$7::timestamptz,
                  grace_minutes=$8,location=$9,updated_at=NOW() WHERE id=$10`,
          [...values,sessionId],
        );
      }
      await saveRoster(tx, sessionId, f.platoonIds);
      return sessionId;
    });
    await auditEvent(req, user, method === 'POST' ? 'training_session_created' : 'training_session_updated',
      'training_session', savedId, { activity_name: f.title, platoon_ids: f.platoonIds });
    return { success: true, message: method === 'POST' ? 'Training session created with a saved roster.' : 'Training session updated.', schedule_id: savedId };
  }

  if (method === 'DELETE') throw new ApiError('Training sessions cannot be deleted because attendance history must be preserved. Cancel a scheduled session instead.', 405);
  throw new ApiError('Unsupported schedule request.', 405);
}
