<?php
require __DIR__ . '/config.php';
$user = require_login();
$pdo = db();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$isAdmin = ($user['role'] ?? '') === 'admin';
$requestId = (int)($_GET['id'] ?? 0);
$statuses = ['Present', 'Late', 'Absent', 'Excused'];

if (!schema_column_exists('attendance_correction_requests', 'original_status')) {
    $pdo->exec('ALTER TABLE attendance_correction_requests ADD COLUMN original_status VARCHAR(16) NULL AFTER requested_status');
}

schema_require('attendance_correction_requests', ['id', 'attendance_id', 'requested_by', 'requested_status', 'reason', 'status', 'reviewed_by', 'review_note', 'created_at', 'reviewed_at']);
schema_require('attendance', ['id', 'session_id', 'cadet_id', 'status']);
schema_require('training_sessions', ['id', 'title', 'session_date', 'status']);
schema_require('cadets', ['id', 'cadet_number', 'first_name', 'last_name']);
schema_require('users', ['id', 'username']);

if ($method === 'GET') {
    $filter = trim((string)($_GET['status'] ?? ''));
    $sql = "SELECT r.id AS request_id, r.attendance_id, r.requested_by, r.requested_status, r.reason,
                   r.status, r.review_note AS admin_note, r.created_at, r.reviewed_at,
                   a.session_id AS schedule_id, a.cadet_id, COALESCE(r.original_status,a.status) AS original_status,
                   c.cadet_number AS student_id, c.first_name, c.last_name,
                   p.name AS platoon_name, s.title AS activity_name, s.session_date AS training_date,
                   reviewer.username AS reviewer, requester.username AS requester
            FROM attendance_correction_requests r
            JOIN attendance a ON a.id = r.attendance_id
            JOIN training_sessions s ON s.id = a.session_id
            JOIN cadets c ON c.id = a.cadet_id
            LEFT JOIN platoons p ON p.id = a.platoon_id_at_scan
            LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
            LEFT JOIN users requester ON requester.id = r.requested_by
            WHERE 1=1";
    $params = [];
    if (!$isAdmin) {
        $sql .= ' AND r.requested_by = :requester_id';
        $params[':requester_id'] = (int)$user['user_id'];
    } elseif (in_array(status_key($filter), ['pending', 'approved', 'rejected'], true)) {
        $sql .= ' AND r.status = :status';
        $params[':status'] = status_key($filter);
    }
    $sql .= " ORDER BY CASE LOWER(r.status) WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, r.created_at DESC LIMIT 500";
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$row) {
        $row['status'] = status_label($row['status']);
        $row['requested_status'] = status_label($row['requested_status']);
        $row['original_status'] = status_label($row['original_status']);
    }
    unset($row);
    respond(['success' => true, 'data' => $rows]);
}

if ($method === 'POST' && !$isAdmin) {
    $payload = body();
    $sessionId = (int)($payload['schedule_id'] ?? 0);
    $requested = (string)($payload['requested_status'] ?? '');
    $reason = trim((string)($payload['reason'] ?? ''));
    if ($sessionId <= 0 || !in_array($requested, $statuses, true)) fail('Choose a training session and a valid attendance status.');
    if (mb_strlen($reason) < 12 || mb_strlen($reason) > 1000) fail('Explain the correction in at least 12 characters and no more than 1,000 characters.');
    $cadetId = (int)($user['cadet_id'] ?? 0);
    if ($cadetId <= 0) fail('Your login is not linked to a cadet record.', 403);

    $find = $pdo->prepare(
        "SELECT a.id AS attendance_id, a.status, s.status AS session_status
         FROM attendance a
         JOIN training_sessions s ON s.id = a.session_id
         JOIN session_roster sr ON sr.session_id = a.session_id AND sr.cadet_id = a.cadet_id
         WHERE a.session_id = :session_id AND a.cadet_id = :cadet_id
         LIMIT 1"
    );
    $find->execute([':session_id' => $sessionId, ':cadet_id' => $cadetId]);
    $attendance = $find->fetch();
    if (!$attendance) fail('No attendance record exists for this session. Ask Admin / S1 Personnel to check the roster first.', 404);
    if (!in_array(status_key($attendance['session_status']), ['open', 'closed'], true)) fail('This training session is not available for correction requests.', 409);
    if ($requested === 'Absent' && status_key($attendance['session_status']) !== 'closed') fail('Absent can only be requested after the training session is closed.', 409);
    if (status_key($attendance['status']) === strtolower($requested)) fail('Your attendance already has that status.', 409);

    $pending = $pdo->prepare("SELECT id FROM attendance_correction_requests WHERE attendance_id = :attendance_id AND LOWER(status) = 'pending' LIMIT 1");
    $pending->execute([':attendance_id' => (int)$attendance['attendance_id']]);
    if ($pending->fetchColumn()) fail('You already have a pending request for this attendance record.', 409);

    $insert = $pdo->prepare("INSERT INTO attendance_correction_requests (attendance_id, requested_by, requested_status, original_status, reason, status) VALUES (:attendance_id, :requested_by, :requested_status, :original_status, :reason, 'pending')");
    $insert->execute([
        ':attendance_id' => (int)$attendance['attendance_id'],
        ':requested_by' => (int)$user['user_id'],
        ':requested_status' => strtolower($requested),
        ':original_status' => strtolower((string)$attendance['status']),
        ':reason' => $reason,
    ]);
    $newId = (int)$pdo->lastInsertId();
    audit_event('attendance_correction_requested', 'attendance_correction_request', $newId, ['attendance_id' => (int)$attendance['attendance_id'], 'requested_status' => $requested]);
    respond(['success' => true, 'message' => 'Your correction request was sent to Admin / S1 Personnel.']);
}

if ($method === 'PUT' && $isAdmin) {
    if ($requestId <= 0) fail('Missing request ID.');
    $payload = body();
    $decision = (string)($payload['decision'] ?? '');
    $note = trim((string)($payload['admin_note'] ?? $payload['review_note'] ?? ''));
    if (!in_array($decision, ['Approved', 'Rejected'], true)) fail('Choose Approve or Reject.');
    if ($decision === 'Rejected' && mb_strlen($note) < 5) fail('Provide a short reason when rejecting a request.');

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT * FROM attendance_correction_requests WHERE id = :id FOR UPDATE');
        $stmt->execute([':id' => $requestId]);
        $request = $stmt->fetch();
        if (!$request) fail('Correction request not found.', 404);
        if (status_key($request['status']) !== 'pending') fail('This request has already been reviewed.', 409);

        if ($decision === 'Approved') {
            $attStmt = $pdo->prepare(
                "SELECT a.id, a.status, a.session_id, s.status AS session_status
                 FROM attendance a JOIN training_sessions s ON s.id = a.session_id
                 WHERE a.id = :id FOR UPDATE"
            );
            $attStmt->execute([':id' => (int)$request['attendance_id']]);
            $attendance = $attStmt->fetch();
            if (!$attendance) fail('The linked attendance record no longer exists.', 409);
            if (status_key($request['requested_status']) === 'absent' && status_key($attendance['session_status']) !== 'closed') {
                fail('An Absent correction can only be approved after the session is closed.', 409);
            }
            $updateAttendance = $pdo->prepare(
                'UPDATE attendance SET status = :status, method = :method, correction_reason = :reason, corrected_by = :reviewer, corrected_at = NOW() WHERE id = :id'
            );
            $updateAttendance->execute([
                ':status' => status_key($request['requested_status']),
                ':method' => 'manual',
                ':reason' => 'Cadet request: ' . $request['reason'],
                ':reviewer' => (int)$user['user_id'],
                ':id' => (int)$attendance['id'],
            ]);
        }
        $review = $pdo->prepare("UPDATE attendance_correction_requests SET status = :status, review_note = :note, reviewed_by = :reviewer, reviewed_at = NOW() WHERE id = :id");
        $review->execute([
            ':status' => strtolower($decision),
            ':note' => $note === '' ? null : $note,
            ':reviewer' => (int)$user['user_id'],
            ':id' => $requestId,
        ]);
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
    audit_event('attendance_correction_' . strtolower($decision), 'attendance_correction_request', $requestId, ['review_note' => $note]);
    respond(['success' => true, 'message' => 'Correction request ' . $decision . '.']);
}

fail('Unsupported request.', 405);
