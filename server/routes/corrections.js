import { query, withTransaction } from '../db.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail, safeInteger, statusLabel, normalizeStatus } from '../http.js';
import { requireRole } from '../sessions.js';

const statuses = ['present', 'late', 'absent', 'excused'];

export async function handleCorrections(req, res, url, user, body) {
  const method = req.method || 'GET';
  const requestId = url.searchParams.get('id') ? safeInteger(url.searchParams.get('id'), 'correction request ID') : null;
  const isAdmin = user.role === 'admin';

  if (method === 'GET') {
    const params = [];
    const where = [];
    if (!isAdmin) {
      requireRole(user, ['cadet']);
      if (!user.cadet_id) throw new ApiError('Your account is not linked to a cadet record.', 403);
      params.push(user.user_id);
      where.push('r.requested_by=$' + params.length);
    } else {
      const state = normalizeStatus(url.searchParams.get('status'));
      if (['pending', 'approved', 'rejected'].includes(state)) {
        params.push(state);
        where.push('r.status=$' + params.length);
      }
    }
    const result = await query(
      'SELECT r.id AS request_id,r.attendance_id,r.requested_by,r.requested_status,r.reason,' +
      'r.status,r.review_note AS admin_note,r.created_at,r.reviewed_at,' +
      'a.session_id AS schedule_id,a.cadet_id,COALESCE(r.original_status,a.status) AS original_status,' +
      'c.cadet_number AS student_id,c.first_name,c.last_name,p.name AS platoon_name,' +
      's.title AS activity_name,s.session_date AS training_date,' +
      'reviewer.username AS reviewer,requester.username AS requester ' +
      'FROM attendance_correction_requests r JOIN attendance a ON a.id=r.attendance_id ' +
      'JOIN training_sessions s ON s.id=a.session_id JOIN cadets c ON c.id=a.cadet_id ' +
      'LEFT JOIN platoons p ON p.id=a.platoon_id_at_scan ' +
      'LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by ' +
      'LEFT JOIN users requester ON requester.id=r.requested_by ' +
      (where.length ? 'WHERE ' + where.join(' AND ') : '') +
      " ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,r.created_at DESC LIMIT 500",
      params,
    );
    return {
      success: true,
      data: result.rows.map(row => ({
        ...row,
        status: statusLabel(row.status),
        requested_status: statusLabel(row.requested_status),
        original_status: statusLabel(row.original_status),
      })),
    };
  }

  if (method === 'POST' && !isAdmin) {
    requireRole(user, ['cadet']);
    const sessionId = safeInteger(body.schedule_id, 'training session ID');
    const requested = normalizeStatus(body.requested_status);
    const reason = String(body.reason || '').trim();
    if (!statuses.includes(requested)) fail('Choose a training session and a valid attendance status.');
    if (reason.length < 12 || reason.length > 1000) {
      fail('Explain the correction in at least 12 characters and no more than 1,000 characters.');
    }
    if (!user.cadet_id) throw new ApiError('Your account is not linked to a cadet record.', 403);

    const createdId = await withTransaction(async tx => {
      const found = await tx.query(
        "SELECT a.id AS attendance_id,a.status,s.status AS session_status " +
        "FROM attendance a JOIN training_sessions s ON s.id=a.session_id " +
        "JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id " +
        "WHERE a.session_id=$1 AND a.cadet_id=$2 LIMIT 1 FOR UPDATE",
        [sessionId, user.cadet_id],
      );
      const attendance = found.rows[0];
      if (!attendance) throw new ApiError('No attendance record exists for this session. Ask Admin / S1 to check the roster first.', 404);
      if (!['open', 'closed'].includes(attendance.session_status)) {
        throw new ApiError('This training session is not available for correction requests.', 409);
      }
      if (requested === 'absent' && attendance.session_status !== 'closed') {
        throw new ApiError('Absent can only be requested after the training session is closed.', 409);
      }
      if (normalizeStatus(attendance.status) === requested) throw new ApiError('Your attendance already has that status.', 409);
      const pending = await tx.query(
        "SELECT id FROM attendance_correction_requests WHERE attendance_id=$1 AND status='pending' LIMIT 1",
        [attendance.attendance_id],
      );
      if (pending.rows[0]) throw new ApiError('You already have a pending request for this attendance record.', 409);
      const inserted = await tx.query(
        "INSERT INTO attendance_correction_requests " +
        "(attendance_id,requested_by,requested_status,original_status,reason,status) " +
        "VALUES ($1,$2,$3,$4,$5,'pending') RETURNING id",
        [attendance.attendance_id, user.user_id, requested, attendance.status, reason],
      );
      return Number(inserted.rows[0].id);
    });
    await auditEvent(req, user, 'attendance_correction_requested', 'attendance_correction_request', createdId, {
      schedule_id: sessionId, requested_status: requested,
    });
    return { success: true, message: 'Your correction request was sent to Admin / S1 Personnel.' };
  }

  if (method === 'PUT' && isAdmin) {
    requireRole(user, ['admin']);
    if (!requestId) fail('Missing request ID.');
    const decision = String(body.decision || '').trim().toLowerCase();
    const note = String(body.admin_note || body.review_note || '').trim();
    if (!['approved', 'rejected'].includes(decision)) fail('Choose Approve or Reject.');
    if (decision === 'rejected' && note.length < 5) fail('Provide a short reason when rejecting a request.');

    await withTransaction(async tx => {
      const found = await tx.query('SELECT * FROM attendance_correction_requests WHERE id=$1 FOR UPDATE', [requestId]);
      const request = found.rows[0];
      if (!request) throw new ApiError('Correction request not found.', 404);
      if (request.status !== 'pending') throw new ApiError('This request has already been reviewed.', 409);
      if (decision === 'approved') {
        const att = await tx.query(
          'SELECT a.id,a.session_id,s.status AS session_status FROM attendance a ' +
          'JOIN training_sessions s ON s.id=a.session_id WHERE a.id=$1 FOR UPDATE',
          [request.attendance_id],
        );
        if (!att.rows[0]) throw new ApiError('The linked attendance record no longer exists.', 409);
        if (request.requested_status === 'absent' && att.rows[0].session_status !== 'closed') {
          throw new ApiError('An Absent correction can only be approved after the session is closed.', 409);
        }
        await tx.query(
          "UPDATE attendance SET status=$1,method='manual',correction_reason=$2,corrected_by=$3," +
          'corrected_at=NOW(),updated_at=NOW() WHERE id=$4',
          [request.requested_status, 'Cadet request: ' + request.reason, user.user_id, request.attendance_id],
        );
      }
      await tx.query(
        'UPDATE attendance_correction_requests SET status=$1,review_note=$2,reviewed_by=$3,reviewed_at=NOW() WHERE id=$4',
        [decision, note || null, user.user_id, requestId],
      );
    });
    await auditEvent(req, user, 'attendance_correction_' + decision, 'attendance_correction_request', requestId, {
      review_note: note,
    });
    return { success: true, message: 'Correction request ' + decision + '.' };
  }

  throw new ApiError('Unsupported correction request.', 405);
}
