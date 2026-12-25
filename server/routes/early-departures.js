import { query, withTransaction } from '../db.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail, safeInteger } from '../http.js';
import { requireRole } from '../sessions.js';
import { requireOfficerPlatoon, assertCadetInOfficerPlatoon } from '../officer-scope.js';

const REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'superseded'];
const MIN_REASON = 12;
const MAX_REASON = 1000;

function displayStatus(value) {
  const key = String(value || '').toLowerCase();
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : key;
}

async function currentAttendanceEvent(tx, sessionId, cadetId) {
  const result = await tx.query(
    `SELECT event_type,occurred_at
       FROM attendance_events
      WHERE session_id=$1 AND cadet_id=$2 AND outcome='accepted' AND event_type IN ('IN','OUT')
      ORDER BY occurred_at DESC,id DESC LIMIT 1`,
    [sessionId,cadetId],
  );
  return result.rows[0] || null;
}

export async function handleEarlyDepartures(req, res, url, user, body) {
  const method = req.method || 'GET';
  const requestId = url.searchParams.get('id') ? safeInteger(url.searchParams.get('id'),'early-departure request ID') : null;
  const storage = await query(
    "SELECT to_regclass('attendance_early_departure_requests') AS table_name",
  );
  if (!storage.rows[0]?.table_name) {
    throw new ApiError('Early-departure explanations are not enabled in this environment yet. The required database setup is pending.',409);
  }

  if (method === 'GET') {
    requireRole(user,['admin','attendance_officer','cadet']);
    const params = [];
    const where = [];
    if (user.role === 'cadet') {
      if (!user.cadet_id) throw new ApiError('Your account is not linked to a cadet record.',403);
      params.push(user.cadet_id);
      where.push(`a.cadet_id::text=$${params.length}::text`);
    } else if (user.role === 'attendance_officer') {
      const platoonId = requireOfficerPlatoon(user);
      params.push(platoonId);
      where.push(`sr.platoon_id_at_session::text=$${params.length}::text`);
    }
    if (user.role === 'admin' || user.role === 'attendance_officer') {
      const filter = String(url.searchParams.get('status') || '').trim().toLowerCase();
      if (REQUEST_STATUSES.includes(filter)) {
        params.push(filter);
        where.push(`r.status::text=$${params.length}::text`);
      }
    }

    const rows = await query(
      `SELECT r.id AS request_id,r.attendance_id,r.requested_by,r.reason,r.status,r.review_note,
              r.created_at,r.reviewed_at,r.reviewed_by,
              a.session_id AS schedule_id,a.status AS attendance_status,a.first_in_at,a.last_out_at,
              c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.last_name,
              p.name AS platoon_name,s.title AS activity_name,s.session_date AS training_date,
              requester.display_name AS requester_name,reviewer.display_name AS reviewer_name,
              (SELECT e.event_type FROM attendance_events e
                WHERE e.session_id=a.session_id AND e.cadet_id=a.cadet_id AND e.outcome='accepted'
                  AND e.event_type IN ('IN','OUT')
                ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event
         FROM attendance_early_departure_requests r
         JOIN attendance a ON a.id=r.attendance_id
         JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id
         JOIN cadets c ON c.id=a.cadet_id
         JOIN training_sessions s ON s.id=a.session_id
         LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
         LEFT JOIN users requester ON requester.id=r.requested_by
         LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
                 r.created_at DESC LIMIT 500`,
      params,
    );

    let eligibleAttendance = [];
    if (user.role === 'cadet') {
      const eligible = await query(
        `SELECT a.id AS attendance_id,a.session_id AS schedule_id,a.first_in_at,a.status AS attendance_status,
                s.title AS activity_name,s.session_date AS training_date,s.status AS session_status,
                (SELECT r.status FROM attendance_early_departure_requests r
                  WHERE r.attendance_id=a.id ORDER BY r.created_at DESC,r.id DESC LIMIT 1) AS request_status
           FROM attendance a
           JOIN training_sessions s ON s.id=a.session_id
           JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id
          WHERE a.cadet_id=$1 AND sr.eligibility='eligible'
            AND a.first_in_at IS NOT NULL AND a.last_out_at IS NULL
            AND s.status IN ('open','closed')
            AND (SELECT e.event_type FROM attendance_events e
                  WHERE e.session_id=a.session_id AND e.cadet_id=a.cadet_id AND e.outcome='accepted'
                    AND e.event_type IN ('IN','OUT')
                  ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1)='IN'
            AND NOT EXISTS (
              SELECT 1 FROM attendance_early_departure_requests r
               WHERE r.attendance_id=a.id AND r.status IN ('pending','approved')
            )
          ORDER BY s.session_date DESC,s.starts_at DESC LIMIT 100`,
        [user.cadet_id],
      );
      eligibleAttendance = eligible.rows.map(row => ({
        ...row,
        attendance_status: row.attendance_status ? displayStatus(row.attendance_status) : null,
        session_status: displayStatus(row.session_status),
      }));
    }

    return {
      success:true,
      data: rows.map(row => ({
        ...row,
        status:displayStatus(row.status),
        attendance_status:row.attendance_status ? displayStatus(row.attendance_status) : null,
      })),
      eligible_attendance:eligibleAttendance,
    };
  }

  if (method === 'POST') {
    requireRole(user,['cadet']);
    if (!user.cadet_id) throw new ApiError('Your account is not linked to a cadet record.',403);
    const attendanceId = safeInteger(body.attendance_id,'attendance ID');
    const reason = String(body.reason || '').trim();
    if (reason.length < MIN_REASON || reason.length > MAX_REASON) {
      fail(`Explain why Time Out was not recorded in at least ${MIN_REASON} characters and no more than ${MAX_REASON} characters.`);
    }

    const createdId = await withTransaction(async tx => {
      const found = await tx.query(
        `SELECT a.id AS attendance_id,a.session_id,a.cadet_id,a.first_in_at,a.last_out_at,
                s.status AS session_status,s.title AS activity_name
           FROM attendance a
           JOIN training_sessions s ON s.id=a.session_id
           JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id
          WHERE a.id::text=$1::text AND a.cadet_id::text=$2::text AND sr.eligibility='eligible'
          LIMIT 1 FOR UPDATE OF a`,
        [attendanceId,user.cadet_id],
      );
      const attendance = found.rows[0];
      if (!attendance) throw new ApiError('Attendance record not found for your account.',404);
      if (!attendance.first_in_at) throw new ApiError('A verified Time In is required before submitting an early-departure explanation.',409);
      if (attendance.last_out_at) throw new ApiError('A Time Out is already recorded. Use an attendance correction request if that record is incorrect.',409);
      if (!['open','closed'].includes(attendance.session_status)) {
        throw new ApiError('This training session is not available for an early-departure explanation.',409);
      }
      const last = await currentAttendanceEvent(tx,attendance.session_id,attendance.cadet_id);
      if (last?.event_type !== 'IN') {
        throw new ApiError('An early-departure explanation is available only while your latest verified attendance event is Time In.',409);
      }
      const prior = await tx.query(
        `SELECT id FROM attendance_early_departure_requests
          WHERE attendance_id::text=$1::text AND status::text IN ('pending','approved') LIMIT 1`,
        [attendanceId],
      );
      if (prior.rows[0]) throw new ApiError('A pending or approved early-departure explanation already exists for this session.',409);
      const inserted = await tx.query(
        `INSERT INTO attendance_early_departure_requests
          (attendance_id,requested_by,reason,status)
         VALUES ($1,$2,$3,'pending') RETURNING id`,
        [attendanceId,user.user_id,reason],
      );
      return Number(inserted.rows[0].id);
    });

    await auditEvent(req,user,'attendance_early_departure_requested','attendance_early_departure_request',createdId,{
      attendance_id:attendanceId,
    });
    return {success:true,message:'Your early-departure explanation was sent for review.'};
  }

  if (method === 'PUT') {
    requireRole(user,['admin','attendance_officer']);
    if (!requestId) fail('Missing early-departure request ID.');
    const decision = String(body.decision || '').trim().toLowerCase();
    const note = String(body.review_note || body.admin_note || '').trim();
    if (!['approved','rejected'].includes(decision)) fail('Choose Approve or Reject.');
    if (decision === 'rejected' && note.length < 5) fail('Provide a short reason when rejecting an explanation.');

    const reviewed = await withTransaction(async tx => {
      const found = await tx.query(
        `SELECT r.*,a.session_id,a.cadet_id,a.first_in_at,a.last_out_at,
                sr.platoon_id_at_session,s.status AS session_status
           FROM attendance_early_departure_requests r
           JOIN attendance a ON a.id=r.attendance_id
           JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id
           JOIN training_sessions s ON s.id=a.session_id
          WHERE r.id::text=$1::text LIMIT 1 FOR UPDATE OF r,a`,
        [requestId],
      );
      const request = found.rows[0];
      if (!request) throw new ApiError('Early-departure explanation not found.',404);
      assertCadetInOfficerPlatoon(user,request.platoon_id_at_session);
      if (request.status !== 'pending') throw new ApiError('This explanation has already been reviewed or superseded.',409);

      if (decision === 'approved') {
        if (!request.first_in_at || request.last_out_at || !['open','closed'].includes(request.session_status)) {
          throw new ApiError('This explanation cannot be approved because the attendance record is no longer eligible.',409);
        }
        const last = await currentAttendanceEvent(tx,request.session_id,request.cadet_id);
        if (last?.event_type !== 'IN') {
          throw new ApiError('A valid Time Out or later attendance event exists. This explanation cannot be approved.',409);
        }
      }

      await tx.query(
        `UPDATE attendance_early_departure_requests
            SET status=$1,review_note=$2,reviewed_by=$3,reviewed_at=NOW()
          WHERE id=$4`,
        [decision,note || null,user.user_id,requestId],
      );
      return {attendance_id:Number(request.attendance_id),session_id:Number(request.session_id),cadet_id:Number(request.cadet_id)};
    });

    await auditEvent(req,user,`attendance_early_departure_${decision}`,'attendance_early_departure_request',requestId,{
      ...reviewed,review_note:note || null,
    });
    return {success:true,message:`Early-departure explanation ${decision}.`};
  }

  throw new ApiError('Unsupported early-departure request.',405);
}
