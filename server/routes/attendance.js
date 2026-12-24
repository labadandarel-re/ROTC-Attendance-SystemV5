import { randomUUID } from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { auditEvent } from '../audit.js';
import { findCadetByQr, scanCadetIdentity, hashQrToken } from '../qr.js';
import { ApiError, fail, safeInteger, statusLabel, normalizeStatus } from '../http.js';
import { requireRole } from '../sessions.js';
import { requireOfficerPlatoon, assertCadetInOfficerPlatoon, assertOfflineOwner } from '../officer-scope.js';
import { resolveDirection } from '../attendance-sequence.js';

const ALLOWED_STATUS = ['present','late','absent','excused'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function sessionInfo(sessionId) {
  if (!sessionId) fail('Select a valid training session.');
  const result = await query(
    `SELECT id AS schedule_id,title AS activity_name,activity_type,session_date AS training_date,
            TO_CHAR(starts_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS start_time,
            TO_CHAR(ends_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS end_time,
            attendance_opens_at AS attendance_open_time,attendance_closes_at AS attendance_close_time,
            grace_minutes,location,status AS session_status
       FROM training_sessions WHERE id=$1 LIMIT 1`,
    [sessionId],
  );
  if (!result.rows[0]) throw new ApiError('Training session not found.', 404);
  return result.rows[0];
}

function attendanceStatus(session, at) {
  const startAt = new Date(session.start_time === null ? session.training_date : `${session.training_date}T${session.start_time}+08:00`);
  const deadline = startAt.getTime() + Math.min(120, Math.max(0, Number(session.grace_minutes || 0))) * 60_000;
  return at.getTime() > deadline ? 'late' : 'present';
}

function scanIdentity(cadet) {
  return {
    ...scanCadetIdentity(cadet),
    name: [cadet.first_name,cadet.middle_name,cadet.last_name].filter(Boolean).join(' '),
  };
}

async function recordEvent({ sessionId, cadet, direction, source, user, idempotencyKey = randomUUID(), deviceAt = null, offline = false }) {
  return withTransaction(async tx => {
    const sessionResult = await tx.query(
      `SELECT id,status,session_date,starts_at,ends_at,attendance_opens_at,attendance_closes_at,grace_minutes,
              (NOW() >= attendance_opens_at AND NOW() <= attendance_closes_at) AS attendance_window_open,
              TO_CHAR(NOW() AT TIME ZONE 'Asia/Manila','YYYY-MM-DD HH12:MI:SS AM') AS database_now_ph,
              TO_CHAR(attendance_opens_at AT TIME ZONE 'Asia/Manila','YYYY-MM-DD HH12:MI:SS AM') AS attendance_opens_ph,
              TO_CHAR(attendance_closes_at AT TIME ZONE 'Asia/Manila','YYYY-MM-DD HH12:MI:SS AM') AS attendance_closes_ph
         FROM training_sessions WHERE id=$1 FOR UPDATE`,
      [sessionId],
    );
    const session = sessionResult.rows[0];
    if (!session) throw new ApiError('Training session not found.', 404);
    assertCadetInOfficerPlatoon(user,cadet.platoon_id);

    // Check idempotency after locking the session row so concurrent retries for
    // this session observe the first committed event before applying a new scan.
    const duplicate = await tx.query(
      'SELECT id,session_id,cadet_id,officer_id,event_type,occurred_at,attendance_id FROM attendance_events WHERE idempotency_key=$1 LIMIT 1',
      [idempotencyKey],
    );
    if (duplicate.rows[0]) {
      const saved = duplicate.rows[0];
      const sameIdentity =
        Number(saved.session_id) === Number(sessionId) &&
        Number(saved.cadet_id) === Number(cadet.cadet_id) &&
        Number(saved.officer_id) === Number(user.user_id);
      if (!sameIdentity) {
        throw new ApiError('This offline request ID has already been used for a different cadet, session, or officer.', 409);
      }
      return {
        duplicate: true,event_type: saved.event_type,recorded_at: saved.occurred_at,
        status: null,attendance_id: saved.attendance_id,
        message: 'This attendance item was already synchronized.',
        idempotency_key: idempotencyKey,
      };
    }

    if (session.status !== 'open' && !(offline && session.status === 'closed')) {
      throw new ApiError('Attendance is not open for this training session.', 409);
    }
    const member = await tx.query(
      `SELECT sr.formation_id_at_session,sr.platoon_id_at_session
         FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id
        WHERE sr.session_id=$1 AND sr.cadet_id=$2 AND sr.eligibility='eligible'
          AND c.is_active=TRUE AND c.archived_at IS NULL
          AND ($3::bigint IS NULL OR sr.platoon_id_at_session=$3)
        LIMIT 1`,
      [sessionId,cadet.cadet_id,user.role==='attendance_officer'?requireOfficerPlatoon(user):null],
    );
    if (!member.rows[0]) {
      if (user.role==='attendance_officer') throw new ApiError('Wrong Platoon or session unavailable for your assigned platoon.',403);
      throw new ApiError(`${cadet.first_name} ${cadet.last_name} is not included in the saved session roster.`, 422);
    }

    const now = new Date();
    const recordedAt = offline && deviceAt ? new Date(deviceAt) : now;
    const opensAt = new Date(session.attendance_opens_at);
    const closesAt = new Date(session.attendance_closes_at);
    // PostgreSQL is authoritative for online attendance. Comparing NOW() with
    // timestamptz columns avoids Node/runtime timezone and driver parsing drift.
    if (!offline && !session.attendance_window_open) {
      throw new ApiError(
        'The attendance window is closed at this time. ' +
        'Database time: ' + session.database_now_ph + ' Philippine Time; ' +
        'configured window: ' + session.attendance_opens_ph + '–' + session.attendance_closes_ph + ' Philippine Time.',
        409,
      );
    }
    if (offline) {
      if (!deviceAt || Number.isNaN(recordedAt.getTime())) throw new ApiError('The offline scan time is invalid.', 400);
      if (recordedAt > new Date(now.getTime() + 2 * 60_000)) throw new ApiError('The device time is ahead of the server. Check the device clock.', 409);
      if (recordedAt < new Date(now.getTime() - 7 * 24 * 60 * 60_000)) throw new ApiError('This offline scan is too old to synchronize automatically. Ask an administrator to review it.', 409);
      if (recordedAt < opensAt || recordedAt > closesAt) throw new ApiError('The recorded offline scan time is outside the attendance window.', 409);
    }

    await tx.query('SELECT id FROM cadets WHERE id=$1 FOR UPDATE', [cadet.cadet_id]);
    const lastResult = await tx.query(
      "SELECT id,event_type,occurred_at FROM attendance_events WHERE session_id=$1 AND cadet_id=$2 AND outcome='accepted' AND event_type IN ('IN','OUT') ORDER BY occurred_at DESC,id DESC LIMIT 1 FOR UPDATE",
      [sessionId,cadet.cadet_id],
    );
    const last = lastResult.rows[0] || null;
    if (offline && last && recordedAt.getTime() < new Date(last.occurred_at).getTime()) {
      throw new ApiError('This offline scan is older than a later attendance event already on the server. It needs administrator review.', 409);
    }
    const eventCountsResult = await tx.query(
      `SELECT COUNT(*) FILTER (WHERE event_type='IN')::int AS in_count,
              COUNT(*) FILTER (WHERE event_type='OUT')::int AS out_count
         FROM attendance_events
        WHERE session_id=$1 AND cadet_id=$2 AND outcome='accepted'`,
      [sessionId,cadet.cadet_id],
    );
    const eventCounts = {
      inCount: Number(eventCountsResult.rows[0]?.in_count || 0),
      outCount: Number(eventCountsResult.rows[0]?.out_count || 0),
    };
    const att = await tx.query(
      'SELECT id,status,first_in_at,last_out_at FROM attendance WHERE session_id=$1 AND cadet_id=$2 FOR UPDATE',
      [sessionId,cadet.cadet_id],
    );
    let attendanceId = att.rows[0] ? Number(att.rows[0].id) : null;
    const earlyDepartureStorage = await tx.query(
      "SELECT to_regclass('attendance_early_departure_requests') AS table_name",
    );
    const earlyDepartureEnabled = Boolean(earlyDepartureStorage.rows[0]?.table_name);
    if (attendanceId && earlyDepartureEnabled) {
      const earlyDeparture = await tx.query(
        "SELECT id FROM attendance_early_departure_requests WHERE attendance_id=$1 AND status='approved' LIMIT 1",
        [attendanceId],
      );
      if (earlyDeparture.rows[0]) {
        throw new ApiError('This cadet has an approved early-departure record. No further attendance scans are allowed for this session.',409);
      }
    }
    const resolved = resolveDirection(last?.event_type, direction, eventCounts);
    let status = null;

    if (resolved === 'IN') {
      status = attendanceStatus(
        { ...session, training_date: session.session_date, start_time: new Date(session.starts_at).toLocaleTimeString('en-GB',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',second:'2-digit'}) },
        recordedAt,
      );
      if (!att.rows[0]) {
        const inserted = await tx.query(
          `INSERT INTO attendance
             (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,first_in_at,recorded_by,station_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [sessionId,cadet.cadet_id,member.rows[0].formation_id_at_session,member.rows[0].platoon_id_at_session,
            status,source==='manual'?'manual':'qr',recordedAt.toISOString(),user.user_id,user.station_id],
        );
        attendanceId = Number(inserted.rows[0].id);
      } else {
        const prior = normalizeStatus(att.rows[0].status);
        await tx.query(
          `UPDATE attendance SET first_in_at=COALESCE(first_in_at,$1),
                  status=CASE WHEN status IN ('absent','excused') THEN $2 ELSE status END,
                  method=CASE WHEN status IN ('absent','excused') THEN $3 ELSE method END,
                  recorded_by=$4,station_id=$5,updated_at=NOW()
            WHERE id=$6`,
          [recordedAt.toISOString(),status,source==='manual'?'manual':'qr',user.user_id,user.station_id,attendanceId],
        );
        if (prior === 'absent' || prior === 'excused') status = status;
      }
    } else {
      if (attendanceId) {
        await tx.query('UPDATE attendance SET last_out_at=$1,updated_at=NOW() WHERE id=$2', [recordedAt.toISOString(),attendanceId]);
      }
    }

    const savedEvent = await tx.query(
      `INSERT INTO attendance_events
         (session_id,cadet_id,attendance_id,event_type,source,officer_id,station_id,outcome,idempotency_key,occurred_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'accepted',$8,$9)
       RETURNING id,occurred_at`,
      [sessionId,cadet.cadet_id,attendanceId,resolved,offline?'offline':source,user.user_id,user.station_id,idempotencyKey,recordedAt.toISOString()],
    );
    let supersededEarlyDepartureIds = [];
    if (resolved === 'OUT' && attendanceId && earlyDepartureEnabled) {
      const superseded = await tx.query(
        `UPDATE attendance_early_departure_requests
            SET status='superseded',
                review_note='A valid Time Out was recorded after this explanation was submitted.',
                reviewed_at=NOW()
          WHERE attendance_id=$1 AND status='pending'
          RETURNING id`,
        [attendanceId],
      );
      supersededEarlyDepartureIds = superseded.rows.map(row => Number(row.id));
    }
    return {
      duplicate: false,event_type: resolved,recorded_at: savedEvent.rows[0].occurred_at,
      status,attendance_id: attendanceId,idempotency_key: idempotencyKey,offline,
      event_id: Number(savedEvent.rows[0].id),
      superseded_early_departure_ids: supersededEarlyDepartureIds,
      message: `${cadet.first_name} ${cadet.last_name} checked ${resolved} successfully.`,
    };
  });
}

function filters(url) {
  const params = [];
  const where = [];
  const scheduleId = url.searchParams.get('schedule_id');
  const platoonId = url.searchParams.get('platoon_id');
  const date = url.searchParams.get('date');
  const status = normalizeStatus(url.searchParams.get('status'));
  const queryText = String(url.searchParams.get('q') || '').trim().slice(0, 120);
  if (scheduleId) { params.push(safeInteger(scheduleId,'training session ID')); where.push(`a.session_id=$${params.length}`); }
  if (platoonId) { params.push(safeInteger(platoonId,'platoon ID')); where.push(`sr.platoon_id_at_session=$${params.length}`); }
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) { params.push(date); where.push(`s.session_date=$${params.length}`); }
  if (ALLOWED_STATUS.includes(status)) { params.push(status); where.push(`a.status=$${params.length}`); }
  if (queryText) {
    params.push(`%${queryText}%`);
    const n = params.length;
    where.push(`(c.cadet_number ILIKE $${n} OR c.first_name ILIKE $${n} OR c.middle_name ILIKE $${n} OR c.last_name ILIKE $${n} OR concat_ws(' ',c.first_name,c.middle_name,c.last_name) ILIKE $${n})`);
  }
  return { params, where };
}

export async function handleAttendance(req, res, url, user, body) {
  const method = req.method || 'GET';
  const action = url.searchParams.get('action') || '';
  const id = url.searchParams.get('id') ? safeInteger(url.searchParams.get('id'),'attendance ID') : null;
  const isOfficer = user.role === 'attendance_officer';
  requireRole(user, ['admin','attendance_officer']);
  if (isOfficer) requireOfficerPlatoon(user);

  if (isOfficer && !(
    (method === 'GET' && ['roster','offline_roster'].includes(action)) ||
    (method === 'POST' && ['scan','lookup','event','offline_sync'].includes(action))
  )) {
    throw new ApiError('Attendance Officers may only scan QR codes, look up scanned cadets, synchronize offline scans, and view session rosters.', 403);
  }

  if (method === 'GET' && action === 'roster') {
    const sid = safeInteger(url.searchParams.get('schedule_id'),'training session ID');
    await sessionInfo(sid);
    if (isOfficer) {
      const allowed = await query("SELECT 1 FROM session_roster WHERE session_id=$1 AND eligibility='eligible' AND platoon_id_at_session=$2 LIMIT 1",[sid,requireOfficerPlatoon(user)]);
      if (!allowed.rows[0]) throw new ApiError('This session is not available for your assigned platoon.',403);
    }
    const result = await query(
      `SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
              p.name AS platoon_name,f.name AS formation_name,a.id AS attendance_id,a.status,a.method,
              a.first_in_at AS time_recorded,a.first_in_at,a.last_out_at,
              (SELECT e.event_type FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event,
              (SELECT e.occurred_at FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event_at,
              (SELECT COUNT(*)::int FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id) AS event_count
         FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id
         LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
         LEFT JOIN formations f ON f.id=sr.formation_id_at_session
         LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
        WHERE sr.session_id=$1 AND sr.eligibility='eligible' AND c.is_active=TRUE AND c.archived_at IS NULL
          AND ($2::bigint IS NULL OR sr.platoon_id_at_session=$2)
        ORDER BY c.last_name,c.first_name`,
      [sid,isOfficer?requireOfficerPlatoon(user):null],
    );
    return { success: true, data: result.rows.map(row => ({ ...row, status: row.status ? statusLabel(row.status) : null, method: row.method ? statusLabel(row.method) : null })) };
  }

  if (method === 'GET' && action === 'offline_roster') {
    const sid = safeInteger(url.searchParams.get('schedule_id'),'training session ID');
    const session = await sessionInfo(sid);
    if (isOfficer) {
      const allowed = await query("SELECT 1 FROM session_roster WHERE session_id=$1 AND eligibility='eligible' AND platoon_id_at_session=$2 LIMIT 1",[sid,requireOfficerPlatoon(user)]);
      if (!allowed.rows[0]) throw new ApiError('This session is not available for your assigned platoon.',403);
    }
    if (session.session_status !== 'open') throw new ApiError('Only an open training session can be prepared for offline scanning.', 409);
    const result = await query(
      `SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
              p.name AS platoon_name,f.name AS formation_name,c.photo_path,
              CASE WHEN c.qr_token_version=2 AND c.qr_token_hash ~ '^[a-f0-9]{64}$' THEN c.qr_token_hash ELSE NULL END AS qr_hash,
              (SELECT e.event_type FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event,
              (SELECT e.occurred_at FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event_at
         FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id
         LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
         LEFT JOIN formations f ON f.id=sr.formation_id_at_session
        WHERE sr.session_id=$1 AND sr.eligibility='eligible' AND c.is_active=TRUE AND c.archived_at IS NULL
          AND ($2::bigint IS NULL OR sr.platoon_id_at_session=$2)
        ORDER BY c.last_name,c.first_name`,
      [sid,isOfficer?requireOfficerPlatoon(user):null],
    );
    const data = result.rows;
    const ready = data.filter(row => row.qr_hash);
    return { success: true, schedule_id: sid, session, data, offline_ready_count: ready.length, offline_unavailable_count: data.length-ready.length };
  }

  if (method === 'GET' && action === 'events') {
    const params = [];
    const where = [];
    const sid = url.searchParams.get('schedule_id');
    const pid = url.searchParams.get('platoon_id');
    const date = url.searchParams.get('date');
    const event = url.searchParams.get('event_type');
    const search = String(url.searchParams.get('q') || '').trim().slice(0,120);
    if (sid) { params.push(safeInteger(sid,'training session ID')); where.push(`e.session_id=$${params.length}`); }
    if (pid) { params.push(safeInteger(pid,'platoon ID')); where.push(`sr.platoon_id_at_session=$${params.length}`); }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) { params.push(date); where.push(`s.session_date=$${params.length}`); }
    if (['IN','OUT'].includes(event)) { params.push(event); where.push(`e.event_type=$${params.length}`); }
    if (search) { params.push(`%${search}%`); const n=params.length; where.push(`(c.cadet_number ILIKE $${n} OR concat_ws(' ',c.first_name,c.last_name) ILIKE $${n})`); }
    const result = await query(
      `SELECT e.id AS log_id,e.session_id AS schedule_id,e.cadet_id,e.event_type,e.source,
              e.occurred_at AS recorded_at,c.cadet_number AS student_id,c.first_name,c.last_name,
              p.name AS platoon_name,f.name AS formation_name,s.title AS activity_name,
              s.session_date AS training_date,a.status
         FROM attendance_events e JOIN cadets c ON c.id=e.cadet_id
         JOIN training_sessions s ON s.id=e.session_id
         LEFT JOIN session_roster sr ON sr.session_id=e.session_id AND sr.cadet_id=e.cadet_id
         LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
         LEFT JOIN formations f ON f.id=sr.formation_id_at_session
         LEFT JOIN attendance a ON a.session_id=e.session_id AND a.cadet_id=e.cadet_id
        ${where.length ? 'WHERE '+where.join(' AND ') : ''}
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1000`,
      params,
    );
    return { success: true, data: result.rows.map(row => ({ ...row, status: row.status ? statusLabel(row.status) : null })) };
  }

  if (method === 'GET') {
    const { params, where } = filters(url);
    const result = await query(
      `SELECT a.id AS attendance_id,a.session_id AS schedule_id,a.cadet_id,a.status,a.method,
              a.first_in_at AS time_recorded,a.first_in_at,a.last_out_at,a.correction_reason,a.corrected_at,
              c.cadet_number AS student_id,c.first_name,c.last_name,c.course,c.year_level,
              p.name AS platoon_name,f.name AS formation_name,s.title AS activity_name,
              s.session_date AS training_date,s.starts_at AS start_time
         FROM attendance a JOIN cadets c ON c.id=a.cadet_id
         JOIN training_sessions s ON s.id=a.session_id
         LEFT JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id
         LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
         LEFT JOIN formations f ON f.id=sr.formation_id_at_session
        ${where.length ? 'WHERE '+where.join(' AND ') : ''}
        ORDER BY s.session_date DESC,s.starts_at DESC,c.last_name,c.first_name
        LIMIT 2000`,
      params,
    );
    return { success: true, data: result.rows.map(row => ({ ...row, status: statusLabel(row.status), method: statusLabel(row.method) })) };
  }

  if (method === 'POST' && action === 'lookup') {
    const cadet = await findCadetByQr(String(body.qr_code || '').trim());
    assertCadetInOfficerPlatoon(user,cadet.platoon_id);
    return { success: true, cadet: scanIdentity(cadet) };
  }

  if (method === 'POST' && ['scan','event'].includes(action)) {
    const sid = safeInteger(body.schedule_id,'training session ID');
    const session = await sessionInfo(sid);
    const direction = String(body.direction || body.mode || 'AUTO').trim();
    const source = action === 'scan' ? 'qr' : 'manual';
    const cadet = action === 'scan'
      ? await findCadetByQr(String(body.qr_code || '').trim())
      : (await query(
          `SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
                  c.platoon_id,c.photo_path,p.name AS platoon_name,p.formation_id,f.name AS formation_name
             FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id LEFT JOIN formations f ON f.id=p.formation_id
            WHERE c.id=$1 AND c.is_active=TRUE AND c.archived_at IS NULL`,
          [safeInteger(body.cadet_id,'cadet ID')],
        )).rows[0];
    if (!cadet) throw new ApiError('Cadet not found or inactive.',404);
    assertCadetInOfficerPlatoon(user,cadet.platoon_id);
    const result = await recordEvent({ sessionId:sid,cadet,direction,source,user });
    if (!result.duplicate) await auditEvent(req,user,`attendance_${result.event_type.toLowerCase()}`,'attendance_event',result.event_id || null,
      {session_id:sid,cadet_id:cadet.cadet_id,source});
    for (const requestId of result.superseded_early_departure_ids || []) {
      await auditEvent(req,user,'attendance_early_departure_superseded','attendance_early_departure_request',requestId,
        {session_id:sid,cadet_id:cadet.cadet_id,reason:'A valid Time Out was recorded after submission.'});
    }
    delete result.superseded_early_departure_ids;
    if (result.status) result.status = statusLabel(result.status);
    return { success: true, ...result, cadet: scanIdentity(cadet) };
  }

  if (method === 'POST' && action === 'offline_sync') {
    if (user.role !== 'attendance_officer') throw new ApiError('Only the original Attendance Officer account may synchronize offline scans.',403);
    const event = body.event && typeof body.event === 'object' ? body.event : {};
    assertOfflineOwner(user,event);
    const sid = safeInteger(event.schedule_id,'training session ID');
    const cid = safeInteger(event.cadet_id,'cadet ID');
    const direction = String(event.direction || '').trim().toUpperCase();
    const qrHash = String(event.qr_hash || '').trim().toLowerCase();
    const requestId = String(event.request_id || '').trim().toLowerCase();
    if (!['IN','OUT'].includes(direction)) fail('Offline attendance direction must be IN or OUT.');
    if (!/^[a-f0-9]{64}$/.test(qrHash)) fail('The offline QR verification hash is invalid.');
    if (!UUID_V4.test(requestId)) fail('The offline request ID is invalid.');
    const deviceAt = new Date(event.recorded_at);
    if (Number.isNaN(deviceAt.getTime())) fail('The offline scan time is invalid.');
    const found = await query(
      `SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
              c.platoon_id,c.photo_path,p.name AS platoon_name,p.formation_id,f.name AS formation_name
         FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id LEFT JOIN formations f ON f.id=p.formation_id
        WHERE c.id=$1 AND c.qr_token_hash=$2 AND c.qr_token_version=2
          AND c.is_active=TRUE AND c.archived_at IS NULL LIMIT 1`,
      [cid,qrHash],
    );
    const cadet = found.rows[0];
    if (!cadet) throw new ApiError('This cadet QR is not current or is no longer active. Refresh the authorized roster while online.',422);
    assertCadetInOfficerPlatoon(user,cadet.platoon_id);
    const result = await recordEvent({ sessionId:sid,cadet,direction,source:'offline',user,idempotencyKey:requestId,deviceAt,offline:true });
    if (result.status) result.status = statusLabel(result.status);
    return { success: true, ...result, cadet: scanIdentity(cadet) };
  }

  if (method === 'POST' && action === 'mark') {
    requireRole(user,['admin']);
    const sid = safeInteger(body.schedule_id,'training session ID');
    const cid = safeInteger(body.cadet_id,'cadet ID');
    const status = normalizeStatus(body.status);
    const reason = String(body.reason || '').trim();
    if (!ALLOWED_STATUS.includes(status)) fail('Invalid attendance status.');
    if (reason.length < 5 || reason.length > 500) fail('Enter a correction reason of 5 to 500 characters.');
    const session = await sessionInfo(sid);
    if (status === 'absent' && session.session_status !== 'closed') throw new ApiError('A cadet can only be marked Absent after the training session is closed.',409);
    const saved = await withTransaction(async tx => {
      const member = await tx.query(
        `SELECT formation_id_at_session,platoon_id_at_session FROM session_roster
          WHERE session_id=$1 AND cadet_id=$2 AND eligibility='eligible'`,
        [sid,cid],
      );
      if (!member.rows[0]) throw new ApiError('Cadet is not part of this training session roster.',422);
      const old = await tx.query('SELECT id,status FROM attendance WHERE session_id=$1 AND cadet_id=$2 FOR UPDATE',[sid,cid]);
      if (old.rows[0]) {
        await tx.query(
          `UPDATE attendance SET status=$1,method='manual',correction_reason=$2,corrected_by=$3,
                  corrected_at=NOW(),recorded_by=$3,updated_at=NOW() WHERE id=$4`,
          [status,reason,user.user_id,old.rows[0].id],
        );
        return {id:Number(old.rows[0].id),old_status:old.rows[0].status};
      }
      const inserted = await tx.query(
        `INSERT INTO attendance
           (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by,correction_reason,corrected_by,corrected_at)
         VALUES ($1,$2,$3,$4,$5,'manual',$6,$7,$6,NOW()) RETURNING id`,
        [sid,cid,member.rows[0].formation_id_at_session,member.rows[0].platoon_id_at_session,status,user.user_id,reason],
      );
      return {id:Number(inserted.rows[0].id),old_status:null};
    });
    await auditEvent(req,user,'attendance_manually_corrected','attendance',saved.id,
      {session_id:sid,cadet_id:cid,old_status:saved.old_status,new_status:status,reason});
    return { success: true, message: `Attendance saved as ${statusLabel(status)} with a correction note.` };
  }

  if (method === 'POST' && action === 'mark_absent') {
    requireRole(user,['admin']);
    const sid = safeInteger(body.schedule_id,'training session ID');
    const session = await sessionInfo(sid);
    if (session.session_status !== 'closed') throw new ApiError('Close the training session before finalizing absent cadets.',409);
    const result = await query(
      `INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by)
       SELECT sr.session_id,sr.cadet_id,sr.formation_id_at_session,sr.platoon_id_at_session,'absent','manual',$1
         FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id AND c.is_active=TRUE AND c.archived_at IS NULL
         LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
        WHERE sr.session_id=$2 AND sr.eligibility='eligible' AND a.id IS NULL`,
      [user.user_id,sid],
    );
    return { success: true, message: `${result.rowCount} cadet(s) without an attendance summary were marked Absent.` };
  }

  if (method === 'PUT') {
    requireRole(user,['admin']);
    if (!id) fail('Missing attendance ID.');
    const status = normalizeStatus(body.status);
    const reason = String(body.reason || '').trim();
    if (!ALLOWED_STATUS.includes(status)) fail('Invalid attendance status.');
    if (reason.length < 5 || reason.length > 500) fail('Enter a correction reason of 5 to 500 characters.');
    const old = await query('SELECT id,session_id,cadet_id,status FROM attendance WHERE id=$1',[id]);
    if (!old.rows[0]) throw new ApiError('Attendance record not found.',404);
    const session = await sessionInfo(Number(old.rows[0].session_id));
    if (status === 'absent' && session.session_status !== 'closed') throw new ApiError('A cadet can only be marked Absent after the training session is closed.',409);
    await query(
      `UPDATE attendance SET status=$1,method='manual',correction_reason=$2,corrected_by=$3,
              corrected_at=NOW(),updated_at=NOW() WHERE id=$4`,
      [status,reason,user.user_id,id],
    );
    await auditEvent(req,user,'attendance_manually_corrected','attendance',id,
      {session_id:Number(old.rows[0].session_id),cadet_id:Number(old.rows[0].cadet_id),old_status:old.rows[0].status,new_status:status,reason});
    return { success: true, message: 'Attendance record updated with a correction reason.' };
  }

  if (method === 'DELETE') throw new ApiError('Attendance history cannot be deleted. Use a correction with a reason instead.',405);
  throw new ApiError('Unsupported attendance request.',405);
}

export { sessionInfo };
