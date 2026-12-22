<?php
require __DIR__ . '/config.php';
$user = require_login('cadet');
$pdo = db();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$cadetId = (int)($user['cadet_id'] ?? 0);
if ($cadetId <= 0) fail('Your account is not linked to a cadet record.', 403);
ensure_cadet_qr_schema($pdo);
$qrCode = ensure_permanent_cadet_qr($pdo, $cadetId);

schema_require('cadets', ['id', 'cadet_number', 'first_name', 'last_name', 'course', 'year_level', 'platoon_id', 'is_active']);
schema_require('platoons', ['id', 'name']);
schema_require('training_sessions', ['id', 'title', 'activity_type', 'session_date', 'starts_at', 'ends_at', 'location', 'status', 'attendance_opens_at', 'attendance_closes_at', 'grace_minutes']);
schema_require('session_roster', ['session_id', 'cadet_id', 'platoon_id_at_session', 'eligibility']);
schema_require('attendance', ['id', 'session_id', 'cadet_id', 'status', 'method', 'first_in_at', 'last_out_at']);

if ($method === 'PUT') {
    $payload = body();
    $fields = [
        'contact_no' => trim((string)($payload['contact_no'] ?? '')),
        'address' => trim((string)($payload['address'] ?? '')),
        'email' => trim((string)($payload['email'] ?? '')),
        'facebook' => normalize_facebook_profile(trim((string)($payload['facebook'] ?? ''))),
    ];
    if ($fields['contact_no'] !== '' && !preg_match('/^[0-9+\-\s]{7,20}$/', $fields['contact_no'])) fail('Contact number is not valid.');
    if ($fields['email'] !== '' && !filter_var($fields['email'], FILTER_VALIDATE_EMAIL)) fail('Email address is not valid.');
    if (strlen($fields['address']) > 255 || strlen($fields['email']) > 120 || strlen((string)$fields['facebook']) > 255) fail('Address, email, or Facebook field is too long.');

    $sets = [];
    $params = [':id' => $cadetId];
    foreach ($fields as $column => $value) {
        $target = $column === 'facebook' && schema_column_exists('cadets', 'facebook_url') ? 'facebook_url' : $column;
        if (schema_column_exists('cadets', $target)) {
            $sets[] = "`$target` = :$column";
            $params[":$column"] = $value === '' ? null : $value;
        }
    }
    if ($sets) {
        $stmt = $pdo->prepare('UPDATE cadets SET ' . implode(', ', $sets) . ' WHERE id = :id');
        $stmt->execute($params);
    }
    if (!empty($payload['photo_data'])) replace_cadet_photo($pdo, $cadetId, (string)$payload['photo_data']);
}
if (!in_array($method, ['GET', 'PUT'], true)) fail('Unsupported request.', 405);

$optionalCadet = [
    schema_optional_select('cadets', 'c', 'contact_no', 'contact_no'),
    schema_optional_select('cadets', 'c', 'address', 'address'),
    schema_optional_select('cadets', 'c', 'email', 'email'),
    (schema_column_exists('cadets', 'facebook_url') ? 'c.facebook_url AS facebook' : schema_optional_select('cadets', 'c', 'facebook', 'facebook')),
    schema_optional_select('cadets', 'c', 'photo_path', 'photo_path'),
    schema_optional_select('cadets', 'c', 'qr_token_hash', 'qr_token_hash'),
];
$cadetSql = 'SELECT c.id AS cadet_id, c.cadet_number AS student_id, c.first_name, c.middle_name, c.last_name, c.suffix,
                    c.course, c.year_level, c.platoon_id, c.is_active, ' . implode(', ', $optionalCadet) . ',
                    :qr_code AS qr_code, p.name AS platoon_name
             FROM cadets c LEFT JOIN platoons p ON p.id = c.platoon_id
             WHERE c.id = :id AND c.is_active = 1';
$stmt = $pdo->prepare($cadetSql);
$stmt->execute([':id' => $cadetId, ':qr_code' => $qrCode]);
$cadet = $stmt->fetch();
if (!$cadet) fail('Cadet record not found or is inactive.', 404);
unset($cadet['qr_token_hash']);

$sc = $pdo->prepare(
    "SELECT s.id AS schedule_id, s.title AS activity_name, s.activity_type,
            s.session_date AS training_date, TIME(s.starts_at) AS start_time, TIME(s.ends_at) AS end_time,
            s.location, s.status AS session_status, (LOWER(s.status) = 'closed') AS roster_is_complete,
            s.attendance_opens_at AS attendance_open_time, s.attendance_closes_at AS attendance_close_time,
            s.grace_minutes, p.name AS platoon_name_at_session,
            a.status, COALESCE(a.first_in_at, a.last_out_at) AS time_recorded,
            a.first_in_at, a.last_out_at,
            (SELECT MAX(e.occurred_at) FROM attendance_events e WHERE e.session_id = s.id AND e.cadet_id = :cid_in AND e.event_type = 'IN') AS last_in_at,
            (SELECT MAX(e.occurred_at) FROM attendance_events e WHERE e.session_id = s.id AND e.cadet_id = :cid_out AND e.event_type = 'OUT') AS last_out_event_at,
            (SELECT COUNT(*) FROM attendance_events e WHERE e.session_id = s.id AND e.cadet_id = :cid_count) AS event_count
     FROM training_sessions s
     JOIN session_roster sr ON sr.session_id = s.id AND sr.cadet_id = :cid_roster AND sr.eligibility = 'eligible'
     LEFT JOIN platoons p ON p.id = sr.platoon_id_at_session
     LEFT JOIN attendance a ON a.session_id = s.id AND a.cadet_id = :cid
     WHERE LOWER(s.status) <> 'cancelled'
     ORDER BY s.session_date DESC, s.starts_at DESC"
);
$sc->execute([
    ':cid' => $cadetId,
    ':cid_roster' => $cadetId,
    ':cid_in' => $cadetId,
    ':cid_out' => $cadetId,
    ':cid_count' => $cadetId,
]);
$schedules = $sc->fetchAll();
foreach ($schedules as &$scheduleRow) {
    $scheduleRow['session_status'] = status_label($scheduleRow['session_status']);
    if ($scheduleRow['status'] !== null) $scheduleRow['status'] = status_label($scheduleRow['status']);
    $scheduleRow['last_out_at'] = $scheduleRow['last_out_event_at'] ?: $scheduleRow['last_out_at'];
    unset($scheduleRow['last_out_event_at']);
}
unset($scheduleRow);

$summary = ['Present' => 0, 'Late' => 0, 'Absent' => 0, 'Excused' => 0];
$completedSessions = 0;
$verifiedAttended = 0;
$verifiedExcused = 0;
foreach ($schedules as $row) {
    $statusLabel = status_label($row['status'] ?? '');
    if (isset($summary[$statusLabel])) $summary[$statusLabel]++;
    if (status_key($row['session_status']) === 'closed' && (int)$row['roster_is_complete'] === 1) {
        $completedSessions++;
        if (in_array(status_key($row['status']), ['present', 'late'], true)) $verifiedAttended++;
        if (status_key($row['status']) === 'excused') $verifiedExcused++;
    }
}
$eligible = max(0, $completedSessions - $verifiedExcused);
$summary['attendance_percentage'] = $eligible > 0 ? (int)round(($verifiedAttended / $eligible) * 100) : null;
$summary['completed_sessions'] = $completedSessions;

$announcementUnread = 0;
$hasAnnouncementCore = schema_table_exists('announcements')
    && schema_table_exists('announcement_formations')
    && schema_table_exists('announcement_cadets')
    && schema_table_exists('announcement_reads')
    && schema_column_exists('announcements', 'id')
    && schema_column_exists('announcements', 'title')
    && schema_column_exists('announcements', 'created_by')
    && schema_column_exists('announcement_formations', 'announcement_id')
    && schema_column_exists('announcement_formations', 'formation_id')
    && schema_column_exists('announcement_cadets', 'announcement_id')
    && schema_column_exists('announcement_cadets', 'cadet_id')
    && schema_column_exists('announcement_reads', 'announcement_id')
    && schema_column_exists('announcement_reads', 'cadet_id');
if ($hasAnnouncementCore) {
    $pubColumn = schema_column_exists('announcements', 'published_at') ? 'published_at' : (schema_column_exists('announcements', 'publish_at') ? 'publish_at' : null);
    $expireColumn = schema_column_exists('announcements', 'expires_at') ? 'expires_at' : null;
    $publishedFilter = schema_column_exists('announcements', 'is_published') ? 'a.is_published = 1' : (schema_column_exists('announcements', 'status') ? "LOWER(a.status) = 'published'" : '0=1');
    $pubFilter = $pubColumn ? "(a.`$pubColumn` IS NULL OR a.`$pubColumn` <= NOW())" : '1=1';
    $expireFilter = $expireColumn ? "(a.`$expireColumn` IS NULL OR a.`$expireColumn` > NOW())" : '1=1';
    $formationStmt = $pdo->prepare('SELECT formation_id FROM platoons WHERE id = :id');
    $formationStmt->execute([':id' => (int)$cadet['platoon_id']]);
    $formationId = (int)$formationStmt->fetchColumn();
    $unread = $pdo->prepare(
        "SELECT COUNT(*) FROM announcements a
         WHERE $publishedFilter AND $pubFilter AND $expireFilter
           AND NOT EXISTS (SELECT 1 FROM announcement_reads ar WHERE ar.announcement_id = a.id AND ar.cadet_id = :read_cadet)
           AND (
             (NOT EXISTS (SELECT 1 FROM announcement_formations af0 WHERE af0.announcement_id = a.id)
              AND NOT EXISTS (SELECT 1 FROM announcement_cadets ac0 WHERE ac0.announcement_id = a.id))
             OR EXISTS (SELECT 1 FROM announcement_cadets ac WHERE ac.announcement_id = a.id AND ac.cadet_id = :target_cadet)
             OR EXISTS (SELECT 1 FROM announcement_formations af WHERE af.announcement_id = a.id AND af.formation_id = :target_formation)
           )"
    );
    $unread->execute([':read_cadet' => $cadetId, ':target_cadet' => $cadetId, ':target_formation' => $formationId]);
    $announcementUnread = (int)$unread->fetchColumn();
}
$summary['unread_announcements'] = $announcementUnread;
respond(['success' => true, 'message' => $method === 'PUT' ? 'Your available ID details were updated.' : null, 'cadet' => $cadet, 'schedules' => $schedules, 'summary' => $summary]);
