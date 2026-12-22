<?php
require __DIR__ . '/config.php';
require __DIR__ . '/attendance-flow.php';
require_once __DIR__ . '/search.php';
$user = require_login();
if (!in_array($user['role'] ?? '', ['admin','attendance_officer'], true)) fail('You do not have access to attendance scanning.', 403);
$isOfficer = $user['role'] === 'attendance_officer';
$pdo = db();
ensure_cadet_qr_schema($pdo);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? '');
$id = (int)($_GET['id'] ?? 0);
$statuses = ['Present','Late','Absent','Excused'];

schema_require('training_sessions', ['id','title','session_date','starts_at','ends_at','attendance_opens_at','attendance_closes_at','grace_minutes','status']);
schema_require('session_roster', ['session_id','cadet_id','formation_id_at_session','platoon_id_at_session','eligibility']);
schema_require('cadets', ['id','cadet_number','first_name','middle_name','last_name','platoon_id','qr_token_hash','is_active','archived_at']);
schema_require('platoons', ['id','name','formation_id']);
schema_require('attendance', ['id','session_id','cadet_id','status','method','first_in_at','last_out_at','recorded_by','station_id','correction_reason','corrected_by','corrected_at']);
schema_require('attendance_events', ['id','session_id','cadet_id','attendance_id','event_type','source','officer_id','station_id','outcome','idempotency_key','occurred_at']);

function ensure_offline_attendance_schema(PDO $pdo): bool {
    static $checked = false;
    static $available = false;
    if ($checked) return $available;
    try {
        if (!schema_column_exists('attendance_events', 'device_recorded_at')) {
            $pdo->exec('ALTER TABLE attendance_events ADD COLUMN device_recorded_at DATETIME(3) NULL AFTER occurred_at');
        }
        if (!schema_column_exists('attendance_events', 'is_offline')) {
            $pdo->exec('ALTER TABLE attendance_events ADD COLUMN is_offline TINYINT(1) NOT NULL DEFAULT 0 AFTER device_recorded_at');
        }
        if (!schema_column_exists('attendance_events', 'synced_at')) {
            $pdo->exec('ALTER TABLE attendance_events ADD COLUMN synced_at DATETIME(3) NULL AFTER is_offline');
        }
        $uniqueIndex = $pdo->prepare("SELECT s.index_name FROM information_schema.statistics s
            WHERE s.table_schema=DATABASE() AND s.table_name='attendance_events' AND s.column_name='idempotency_key' AND s.non_unique=0
            AND (SELECT COUNT(*) FROM information_schema.statistics all_parts WHERE all_parts.table_schema=s.table_schema
                 AND all_parts.table_name=s.table_name AND all_parts.index_name=s.index_name)=1 LIMIT 1");
        $uniqueIndex->execute();
        if (!$uniqueIndex->fetchColumn()) {
            $duplicates = (int)$pdo->query("SELECT COUNT(*) FROM (SELECT idempotency_key FROM attendance_events WHERE idempotency_key IS NOT NULL GROUP BY idempotency_key HAVING COUNT(*)>1) duplicate_keys")->fetchColumn();
            if ($duplicates > 0) {
                $available = false;
                $checked = true;
                return false;
            }
            $pdo->exec('CREATE UNIQUE INDEX uq_attendance_events_idempotency ON attendance_events(idempotency_key)');
        }
        $available = true;
    } catch (Throwable $e) {
        // If database privileges prevent the additive migration, keep normal online
        // attendance available and disable only the offline preparation/sync feature.
        error_log('ADSSU V5.3 offline attendance schema is unavailable: ' . $e->getMessage());
        $available = false;
    }
    $checked = true;
    return $available;
}
$offlineSyncAvailable = ensure_offline_attendance_schema($pdo);

if ($isOfficer && !(($method === 'GET' && in_array($action, ['roster','offline_roster'], true)) || ($method === 'POST' && in_array($action, ['scan','lookup','offline_sync'], true)))) {
    fail('Attendance Officers may only scan QR codes, look up a scanned cadet identity, and view the selected session roster.', 403);
}

function get_session_v3(PDO $pdo, int $sessionId): array {
    if ($sessionId <= 0) fail('Select a valid training session.');
    $st = $pdo->prepare("SELECT id AS schedule_id,title AS activity_name,activity_type,session_date AS training_date,
                                starts_at AS start_time,ends_at AS end_time,attendance_opens_at AS attendance_open_time,
                                attendance_closes_at AS attendance_close_time,grace_minutes,location,status AS session_status
                         FROM training_sessions WHERE id=:id LIMIT 1");
    $st->execute([':id' => $sessionId]);
    $row = $st->fetch();
    if (!$row) fail('Training session not found.', 404);
    return $row;
}

function attendance_status_v3(array $session, ?DateTimeImmutable $recordedAt = null): string {
    $at = $recordedAt ?: new DateTimeImmutable('now', new DateTimeZone('Asia/Manila'));
    $start = new DateTimeImmutable($session['training_date'] . ' ' . $session['start_time'], new DateTimeZone('Asia/Manila'));
    $start = $start->modify('+' . max(0, min(120, (int)$session['grace_minutes'])) . ' minutes');
    return $at > $start ? 'Late' : 'Present';
}

function get_cadet_v3(PDO $pdo, int $cadetId): array {
    $st = $pdo->prepare("SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
                                c.platoon_id,p.name AS platoon_name,p.formation_id,f.name AS formation_name
                         FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id
                         LEFT JOIN formations f ON f.id=p.formation_id
                         WHERE c.id=:id AND c.is_active=1 AND c.archived_at IS NULL LIMIT 1");
    $st->execute([':id' => $cadetId]);
    $row = $st->fetch();
    if (!$row) fail('Cadet not found or inactive.', 404);
    return $row;
}

function find_cadet_by_qr_v3(PDO $pdo, string $code): array {
    if ($code === '' || strlen($code) > 2048) fail('No valid QR token was received.');
    $hash = hash('sha256', $code);
    $photoSelect = schema_optional_select('cadets', 'c', 'photo_path', 'photo_path');
    $selectColumns = "SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
                             c.platoon_id,p.name AS platoon_name,p.formation_id,f.name AS formation_name,
                             $photoSelect,c.qr_token_hash,c.qr_token_legacy_hash
                      FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id
                      LEFT JOIN formations f ON f.id=p.formation_id ";

    // Current tokens are stored as SHA-256 hex. Resolve them with an indexed
    // equality lookup first instead of loading every active cadet on each scan.
    $current = $pdo->prepare($selectColumns . "WHERE c.is_active=1 AND c.archived_at IS NULL
                                                   AND (c.qr_token_hash=:hash OR c.qr_token_legacy_hash=:hash) LIMIT 1");
    $current->execute([':hash' => $hash]);
    $matched = $current->fetch();
    if ($matched) return $matched;

    // Retain compatibility with legacy password_hash() QR tokens. The current
    // pre-migration QR hash is kept in qr_token_legacy_hash during adoption.
    $legacy = $pdo->prepare($selectColumns . "WHERE c.is_active=1 AND c.archived_at IS NULL
          AND ((c.qr_token_hash IS NOT NULL AND c.qr_token_hash NOT REGEXP '^[a-f0-9]{64}$')
            OR (c.qr_token_legacy_hash IS NOT NULL AND c.qr_token_legacy_hash NOT REGEXP '^[a-f0-9]{64}$'))");
    $legacy->execute();
    foreach ($legacy->fetchAll() as $row) {
        if (password_verify($code, (string)$row['qr_token_hash']) || password_verify($code, (string)$row['qr_token_legacy_hash'])) return $row;
    }
    fail('QR code not recognized. Verify that the cadet is using their assigned permanent QR code. No QR token was refreshed or invalidated.', 404);
}

function scan_cadet_identity_v3(array $cadet): array {
    $fullName = trim(implode(' ', array_filter([
        $cadet['first_name'] ?? '',
        $cadet['middle_name'] ?? '',
        $cadet['last_name'] ?? '',
    ], static fn($part) => trim((string)$part) !== '')));
    return [
        'cadet_id' => isset($cadet['cadet_id']) ? (int)$cadet['cadet_id'] : null,
        'name' => $fullName,
        'student_id' => $cadet['student_id'] ?? null,
        'first_name' => $cadet['first_name'] ?? null,
        'middle_name' => $cadet['middle_name'] ?? null,
        'last_name' => $cadet['last_name'] ?? null,
        'platoon_name' => $cadet['platoon_name'] ?? null,
        'formation_name' => $cadet['formation_name'] ?? null,
        'photo_path' => $cadet['photo_path'] ?? null,
    ];
}

function record_attendance_event_v3(
    PDO $pdo,
    array $session,
    array $cadet,
    string $requestedDirection,
    string $source,
    array $user,
    ?string $idempotencyKey = null,
    ?DateTimeImmutable $deviceRecordedAt = null,
    bool $offline = false
): array {
    $sid = (int)$session['schedule_id'];
    $cid = (int)$cadet['cadet_id'];
    $zone = new DateTimeZone('Asia/Manila');
    $serverNow = new DateTimeImmutable('now', $zone);
    $recordedAt = $offline && $deviceRecordedAt ? $deviceRecordedAt->setTimezone($zone) : $serverNow;

    if ($idempotencyKey !== null) {
        $existing = $pdo->prepare('SELECT id,event_type,occurred_at,attendance_id FROM attendance_events WHERE idempotency_key=:key LIMIT 1');
        $existing->execute([':key' => $idempotencyKey]);
        $saved = $existing->fetch();
        if ($saved) {
            return [
                'duplicate' => true,
                'event_type' => $saved['event_type'],
                'recorded_at' => $saved['occurred_at'],
                'status' => null,
                'attendance_id' => $saved['attendance_id'],
                'message' => 'This offline attendance item was already synchronized.',
                'idempotency_key' => $idempotencyKey,
            ];
        }
    }

    $sessionStatus = status_key($session['session_status']);
    if ($sessionStatus !== 'open' && !($offline && $sessionStatus === 'closed')) {
        fail('Attendance is not open for this training session.', 409);
    }
    $membership = $pdo->prepare("SELECT 1 FROM session_roster WHERE session_id=:sid AND cadet_id=:cid AND eligibility='eligible' LIMIT 1");
    $membership->execute([':sid' => $sid, ':cid' => $cid]);
    if (!$membership->fetchColumn()) fail($cadet['first_name'] . ' ' . $cadet['last_name'] . ' is not included in the saved session roster.', 422);

    $opensAt = new DateTimeImmutable($session['training_date'] . ' ' . $session['attendance_open_time'], $zone);
    $closesAt = new DateTimeImmutable($session['training_date'] . ' ' . $session['attendance_close_time'], $zone);
    if (!$offline && ($serverNow < $opensAt || $serverNow > $closesAt)) fail('The attendance window is closed at this time.', 409);
    if ($offline) {
        if (!$deviceRecordedAt) fail('The offline scan is missing its recorded time.', 400);
        if ($recordedAt > $serverNow->modify('+2 minutes')) fail('The device time is ahead of the server. Ask an administrator to check the device clock.', 409);
        if ($recordedAt < $serverNow->modify('-7 days')) fail('This offline scan is too old to synchronize automatically. Ask an administrator to review it.', 409);
        if ($recordedAt < $opensAt || $recordedAt > $closesAt) fail('The recorded offline scan time is outside the attendance window.', 409);
    }

    $recordedSql = $recordedAt->format('Y-m-d H:i:s.v');
    $pdo->beginTransaction();
    try {
        $lock = $pdo->prepare('SELECT id FROM cadets WHERE id=:id FOR UPDATE');
        $lock->execute([':id' => $cid]);
        if (!$lock->fetchColumn()) fail('Cadet record not found.', 404);

        $lastStmt = $pdo->prepare('SELECT id,event_type,occurred_at FROM attendance_events WHERE session_id=:sid AND cadet_id=:cid ORDER BY occurred_at DESC,id DESC LIMIT 1');
        $lastStmt->execute([':sid' => $sid, ':cid' => $cid]);
        $last = $lastStmt->fetch();
        $lastAt = $last ? new DateTimeImmutable((string)$last['occurred_at'], $zone) : null;
        $ageSeconds = $lastAt ? ($recordedAt->getTimestamp() - $lastAt->getTimestamp()) : null;
        if ($offline && $lastAt && $ageSeconds < 0) {
            fail('This offline scan is older than a later attendance event already on the server. It was not applied and needs administrator review.', 409);
        }
        if ($source === 'QR' && $last && $ageSeconds !== null && $ageSeconds >= 0 && $ageSeconds <= 120
            && strtoupper($requestedDirection) === strtoupper((string)$last['event_type'])) {
            $pdo->commit();
            return ['duplicate' => true, 'event_type' => $last['event_type'], 'recorded_at' => $last['occurred_at'], 'status' => null, 'attendance_id' => null,
                    'message' => $cadet['first_name'] . ' was just recorded as ' . $last['event_type'] . '. Duplicate scan ignored.'];
        }

        $direction = resolve_attendance_direction($last['event_type'] ?? null, $requestedDirection);
        $summaryStmt = $pdo->prepare('SELECT id,status FROM attendance WHERE session_id=:sid AND cadet_id=:cid FOR UPDATE');
        $summaryStmt->execute([':sid' => $sid, ':cid' => $cid]);
        $summary = $summaryStmt->fetch();
        $status = null;
        if ($direction === 'IN') {
            $status = attendance_status_v3($session, $recordedAt);
            if (!$summary) {
                $insert = $pdo->prepare('INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by,station_id,first_in_at)
                                         SELECT :sid,:cid,sr.formation_id_at_session,sr.platoon_id_at_session,:status,:method,:actor,:station,:first_in
                                         FROM session_roster sr WHERE sr.session_id=:sid2 AND sr.cadet_id=:cid2');
                $insert->execute([':sid' => $sid, ':cid' => $cid, ':status' => $status, ':method' => 'qr', ':actor' => (int)$user['user_id'], ':station' => $user['station_id'] ?? null, ':first_in' => $recordedSql, ':sid2' => $sid, ':cid2' => $cid]);
                $attendanceId = (int)$pdo->lastInsertId();
            } else {
                $attendanceId = (int)$summary['id'];
                if (in_array(status_key($summary['status']), ['absent','excused'], true)) {
                    $pdo->prepare('UPDATE attendance SET status=:status,method=:method,recorded_by=:actor,station_id=:station,first_in_at=COALESCE(first_in_at,:first_in) WHERE id=:id')
                        ->execute([':status' => $status, ':method' => 'qr', ':actor' => (int)$user['user_id'], ':station' => $user['station_id'] ?? null, ':first_in' => $recordedSql, ':id' => $attendanceId]);
                }
            }
        } else {
            $attendanceId = $summary ? (int)$summary['id'] : null;
            if ($attendanceId) $pdo->prepare('UPDATE attendance SET last_out_at=:last_out WHERE id=:id')->execute([':last_out' => $recordedSql, ':id' => $attendanceId]);
        }

        if ($idempotencyKey === null) {
            $rawKey = bin2hex(random_bytes(16));
            $idempotencyKey = substr($rawKey, 0, 8) . '-' . substr($rawKey, 8, 4) . '-4' . substr($rawKey, 13, 3) . '-a' . substr($rawKey, 17, 3) . '-' . substr($rawKey, 20, 12);
        }
        if ($offline) {
            // Offline sync is enabled only after the additive V5.3 schema check succeeds.
            $event = $pdo->prepare('INSERT INTO attendance_events (session_id,cadet_id,attendance_id,event_type,source,officer_id,station_id,outcome,idempotency_key,occurred_at,device_recorded_at,is_offline,synced_at)
                                    VALUES (:sid,:cid,:attendance_id,:event,:source,:officer,:station,\'recorded\',:key,:occurred,:device_time,1,NOW(3))');
            $event->execute([
                ':sid' => $sid, ':cid' => $cid, ':attendance_id' => $attendanceId, ':event' => $direction,
                ':source' => 'qr', ':officer' => (int)$user['user_id'], ':station' => $user['station_id'] ?? null,
                ':key' => $idempotencyKey, ':occurred' => $recordedSql, ':device_time' => $recordedSql,
            ]);
        } else {
            // Keep the normal online event insert compatible with the pre-V5.3 schema.
            $event = $pdo->prepare('INSERT INTO attendance_events (session_id,cadet_id,attendance_id,event_type,source,officer_id,station_id,outcome,idempotency_key,occurred_at)
                                    VALUES (:sid,:cid,:attendance_id,:event,:source,:officer,:station,\'recorded\',:key,NOW(3))');
            $event->execute([
                ':sid' => $sid, ':cid' => $cid, ':attendance_id' => $attendanceId, ':event' => $direction,
                ':source' => 'qr', ':officer' => (int)$user['user_id'], ':station' => $user['station_id'] ?? null,
                ':key' => $idempotencyKey,
            ]);
        }
        $eventId = (int)$pdo->lastInsertId();
        $timeStmt = $pdo->prepare('SELECT occurred_at FROM attendance_events WHERE id=:id');
        $timeStmt->execute([':id' => $eventId]);
        $savedTime = $timeStmt->fetchColumn();
        $pdo->commit();
        audit_event($offline ? 'attendance_' . strtolower($direction) . '_offline_synced' : 'attendance_' . strtolower($direction), 'attendance_event', $eventId,
            ['session_id' => $sid, 'cadet_id' => $cid, 'source' => $source, 'offline' => $offline, 'device_recorded_at' => $offline ? $recordedSql : null]);
        return ['duplicate' => false, 'event_type' => $direction, 'recorded_at' => $savedTime, 'status' => $status, 'attendance_id' => $attendanceId,
                'message' => $cadet['first_name'] . ' ' . $cadet['last_name'] . ' checked ' . $direction . ' successfully.', 'idempotency_key' => $idempotencyKey, 'offline' => $offline];
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        if ($idempotencyKey !== null && $e instanceof PDOException && (string)$e->getCode() === '23000') {
            $existing = $pdo->prepare('SELECT id,event_type,occurred_at,attendance_id FROM attendance_events WHERE idempotency_key=:key LIMIT 1');
            $existing->execute([':key' => $idempotencyKey]);
            $saved = $existing->fetch();
            if ($saved) return ['duplicate' => true, 'event_type' => $saved['event_type'], 'recorded_at' => $saved['occurred_at'],
                'status' => null, 'attendance_id' => $saved['attendance_id'], 'message' => 'This offline attendance item was already synchronized.', 'idempotency_key' => $idempotencyKey];
        }
        throw $e;
    }
}

if ($method === 'GET' && $action === 'offline_roster') {
    if (!$offlineSyncAvailable) fail('Offline preparation is paused because existing attendance idempotency keys contain duplicates. Online attendance is still available. Ask an administrator to review duplicate keys before enabling offline sync.', 503);
    $sid = (int)($_GET['schedule_id'] ?? 0);
    $session = get_session_v3($pdo, $sid);
    if (status_key($session['session_status']) !== 'open') fail('Only an open training session can be prepared for offline scanning.', 409);
    $photoSelect = schema_optional_select('cadets', 'c', 'photo_path', 'photo_path');
    $st = $pdo->prepare("SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
                                p.name AS platoon_name,f.name AS formation_name,$photoSelect,
                                CASE WHEN c.qr_token_version>=1 AND c.qr_token_hash REGEXP '^[a-f0-9]{64}$' THEN c.qr_token_hash ELSE NULL END AS qr_hash,
                                (SELECT e.event_type FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event,
                                (SELECT e.occurred_at FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event_at
                         FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id
                         LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
                         LEFT JOIN formations f ON f.id=sr.formation_id_at_session
                         WHERE sr.session_id=:sid AND sr.eligibility='eligible' AND c.is_active=1 AND c.archived_at IS NULL
                         ORDER BY c.last_name,c.first_name");
    $st->execute([':sid' => $sid]);
    $rows = $st->fetchAll();
    $eligible = array_values(array_filter($rows, static fn($r) => !empty($r['qr_hash'])));
    respond(['success' => true, 'schedule_id' => $sid, 'session' => $session, 'data' => $rows,
        'offline_ready_count' => count($eligible), 'offline_unavailable_count' => count($rows) - count($eligible)]);
}

if ($method === 'POST' && $action === 'offline_sync') {
    if (!$offlineSyncAvailable) fail('Offline synchronization is paused until duplicate attendance idempotency keys are reviewed. Existing online attendance is unaffected.', 503);
    if (($user['role'] ?? '') !== 'attendance_officer') fail('Only the original Attendance Officer account may synchronize offline scans.', 403);
    $b = body();
    $event = is_array($b['event'] ?? null) ? $b['event'] : [];
    $sid = (int)($event['schedule_id'] ?? 0);
    $cid = (int)($event['cadet_id'] ?? 0);
    $direction = strtoupper(trim((string)($event['direction'] ?? '')));
    $qrHash = strtolower(trim((string)($event['qr_hash'] ?? '')));
    $requestId = strtolower(trim((string)($event['request_id'] ?? '')));
    $offlineOfficerId = (int)($event['officer_id'] ?? 0);
    if ($offlineOfficerId <= 0 || $offlineOfficerId !== (int)($user['user_id'] ?? 0)) fail('Sign in with the same Attendance Officer account that recorded this offline scan.', 403);
    $timeRaw = trim((string)($event['recorded_at'] ?? ''));
    if (!in_array($direction, ['IN','OUT'], true)) fail('Offline attendance direction must be IN or OUT.', 400);
    if (!preg_match('/^[a-f0-9]{64}$/', $qrHash)) fail('The offline QR verification hash is invalid.', 400);
    if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $requestId)) fail('The offline request ID is invalid.', 400);
    try {
        $deviceAt = new DateTimeImmutable($timeRaw);
    } catch (Throwable $e) {
        fail('The offline scan time is invalid.', 400);
    }
    $session = get_session_v3($pdo, $sid);
    $cadetStmt = $pdo->prepare("SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
                                       c.platoon_id,p.name AS platoon_name,p.formation_id,f.name AS formation_name,
                                       " . schema_optional_select('cadets', 'c', 'photo_path', 'photo_path') . ",c.qr_token_hash
                                FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id LEFT JOIN formations f ON f.id=p.formation_id
                                WHERE c.id=:cid AND c.is_active=1 AND c.archived_at IS NULL AND c.qr_token_version>=1 AND c.qr_token_hash=:hash LIMIT 1");
    $cadetStmt->execute([':cid' => $cid, ':hash' => $qrHash]);
    $cadet = $cadetStmt->fetch();
    if (!$cadet) fail('This cadet QR is not current or is no longer active. Refresh the authorized roster while online.', 422);
    $result = record_attendance_event_v3($pdo, $session, $cadet, $direction, 'QR', $user, $requestId, $deviceAt, true);
    if (isset($result['status']) && $result['status'] !== null) $result['status'] = status_label($result['status']);
    $result['cadet'] = scan_cadet_identity_v3($cadet);
    respond(['success' => true] + $result);
}

if ($method === 'GET' && $action === 'roster') {
    $sid = (int)($_GET['schedule_id'] ?? 0);
    get_session_v3($pdo, $sid);
    $st = $pdo->prepare("SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,
                                p.name AS platoon_name,f.name AS formation_name,a.id AS attendance_id,a.status,a.method,
                                a.first_in_at AS time_recorded,a.first_in_at,a.last_out_at,
                                (SELECT e.event_type FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.id DESC LIMIT 1) AS last_event,
                                (SELECT e.occurred_at FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id ORDER BY e.id DESC LIMIT 1) AS last_event_at,
                                (SELECT COUNT(*) FROM attendance_events e WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id) AS event_count
                         FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id
                         LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
                         LEFT JOIN formations f ON f.id=sr.formation_id_at_session
                         LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
                         WHERE sr.session_id=:sid AND sr.eligibility='eligible' AND c.is_active=1 AND c.archived_at IS NULL
                         ORDER BY c.last_name,c.first_name");
    $st->execute([':sid' => $sid]);
    $rows = $st->fetchAll();
    foreach ($rows as &$row) { if ($row['status'] !== null) $row['status'] = status_label($row['status']); if ($row['method'] !== null) $row['method'] = status_label($row['method']); }
    unset($row);
    respond(['success' => true, 'data' => $rows]);
}

if ($method === 'GET' && $action === 'events') {
    $sql = "SELECT e.id AS log_id,e.session_id AS schedule_id,e.cadet_id,e.event_type,e.source,e.occurred_at AS recorded_at,
                   c.cadet_number AS student_id,c.first_name,c.last_name,p.name AS platoon_name,f.name AS formation_name,
                   s.title AS activity_name,s.session_date AS training_date,a.status
            FROM attendance_events e JOIN cadets c ON c.id=e.cadet_id
            JOIN training_sessions s ON s.id=e.session_id
            LEFT JOIN session_roster sr ON sr.session_id=e.session_id AND sr.cadet_id=e.cadet_id
            LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
            LEFT JOIN formations f ON f.id=sr.formation_id_at_session
            LEFT JOIN attendance a ON a.session_id=e.session_id AND a.cadet_id=e.cadet_id WHERE 1=1";
    $params = [];
    if (!empty($_GET['schedule_id'])) { $sql .= ' AND e.session_id=:sid'; $params[':sid'] = (int)$_GET['schedule_id']; }
    if (!empty($_GET['platoon_id'])) { $sql .= ' AND sr.platoon_id_at_session=:pid'; $params[':pid'] = (int)$_GET['platoon_id']; }
    if (!empty($_GET['date']) && valid_date($_GET['date'])) { $sql .= ' AND s.session_date=:date'; $params[':date'] = $_GET['date']; }
    if (!empty($_GET['event_type']) && in_array($_GET['event_type'], ['IN','OUT'], true)) { $sql .= ' AND e.event_type=:event'; $params[':event'] = $_GET['event_type']; }
    [$sql, $params] = append_cadet_search_filter($sql, $params, $_GET['q'] ?? '');
    $sql .= ' ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1000';
    $st = $pdo->prepare($sql); $st->execute($params);
    $rows = $st->fetchAll();
    foreach ($rows as &$row) if ($row['status'] !== null) $row['status'] = status_label($row['status']);
    unset($row);
    respond(['success' => true, 'data' => $rows]);
}

if ($method === 'GET') {
    $sql = "SELECT a.id AS attendance_id,a.session_id AS schedule_id,a.cadet_id,a.status,a.method,
                   a.first_in_at AS time_recorded,a.first_in_at,a.last_out_at,a.correction_reason,a.corrected_at,
                   c.cadet_number AS student_id,c.first_name,c.last_name,c.course,c.year_level,
                   p.name AS platoon_name,f.name AS formation_name,s.title AS activity_name,
                   s.session_date AS training_date,s.starts_at AS start_time
            FROM attendance a JOIN cadets c ON c.id=a.cadet_id
            JOIN training_sessions s ON s.id=a.session_id
            LEFT JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id
            LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
            LEFT JOIN formations f ON f.id=sr.formation_id_at_session WHERE 1=1";
    $params = [];
    if (!empty($_GET['schedule_id'])) { $sql .= ' AND a.session_id=:sid'; $params[':sid'] = (int)$_GET['schedule_id']; }
    if (!empty($_GET['platoon_id'])) { $sql .= ' AND sr.platoon_id_at_session=:pid'; $params[':pid'] = (int)$_GET['platoon_id']; }
    if (!empty($_GET['status']) && in_array($_GET['status'], $statuses, true)) { $sql .= ' AND a.status=:status'; $params[':status'] = strtolower($_GET['status']); }
    if (!empty($_GET['date']) && valid_date($_GET['date'])) { $sql .= ' AND s.session_date=:date'; $params[':date'] = $_GET['date']; }
    [$sql, $params] = append_cadet_search_filter($sql, $params, $_GET['q'] ?? '');
    $sql .= ' ORDER BY s.session_date DESC,s.starts_at DESC,c.last_name,c.first_name';
    $st = $pdo->prepare($sql); $st->execute($params);
    $rows = $st->fetchAll();
    foreach ($rows as &$row) { if ($row['status'] !== null) $row['status'] = status_label($row['status']); if ($row['method'] !== null) $row['method'] = status_label($row['method']); }
    unset($row);
    respond(['success' => true, 'data' => $rows]);
}

if ($method === 'POST' && $action === 'lookup') {
    $b = body();
    $cadet = find_cadet_by_qr_v3($pdo, trim((string)($b['qr_code'] ?? '')));
    respond(['success' => true, 'cadet' => scan_cadet_identity_v3($cadet)]);
}

if ($method === 'POST' && in_array($action, ['scan','event'], true)) {
    $b = body();
    $sid = (int)($b['schedule_id'] ?? 0);
    $session = get_session_v3($pdo, $sid);
    $source = $action === 'scan' ? 'QR' : 'Manual';
    $direction = trim((string)($b['direction'] ?? $b['mode'] ?? 'AUTO'));
    $cadet = $action === 'scan' ? find_cadet_by_qr_v3($pdo, trim((string)($b['qr_code'] ?? ''))) : get_cadet_v3($pdo, (int)($b['cadet_id'] ?? 0));
    try {
        $result = record_attendance_event_v3($pdo, $session, $cadet, $direction, $source, $user);
    } catch (AttendanceTransitionException $transition) {
        fail($transition->getMessage(), in_array((int)$transition->getCode(), [400,409,422], true) ? (int)$transition->getCode() : 409);
    }
    if (isset($result['status']) && $result['status'] !== null) $result['status'] = status_label($result['status']);
    $result['cadet'] = scan_cadet_identity_v3($cadet);
    respond(['success' => true] + $result);
}

if ($method === 'POST' && $action === 'mark') {
    if ($isOfficer) fail('Attendance Officers cannot manually correct attendance.', 403);
    $b = body(); $sid = (int)($b['schedule_id'] ?? 0); $cid = (int)($b['cadet_id'] ?? 0);
    $status = (string)($b['status'] ?? ''); $reason = trim((string)($b['reason'] ?? ''));
    if (!in_array($status, $statuses, true)) fail('Invalid attendance status.');
    if (mb_strlen($reason) < 5 || mb_strlen($reason) > 500) fail('Enter a correction reason of 5 to 500 characters.');
    $session = get_session_v3($pdo, $sid);
    if ($status === 'Absent' && status_key($session['session_status']) !== 'closed') fail('A cadet can only be marked Absent after the training session is closed.', 409);
    $member = $pdo->prepare("SELECT sr.formation_id_at_session,sr.platoon_id_at_session FROM session_roster sr WHERE sr.session_id=:sid AND sr.cadet_id=:cid AND sr.eligibility='eligible'");
    $member->execute([':sid' => $sid, ':cid' => $cid]); $roster = $member->fetch();
    if (!$roster) fail('Cadet is not part of this training session roster.', 422);
    $current = $pdo->prepare('SELECT id,status FROM attendance WHERE session_id=:sid AND cadet_id=:cid');
    $current->execute([':sid' => $sid, ':cid' => $cid]); $old = $current->fetch();
    if ($old) {
        $attendanceId = (int)$old['id'];
        $pdo->prepare("UPDATE attendance SET status=:status,method='manual',correction_reason=:reason,corrected_by=:actor,corrected_at=NOW(),recorded_by=:actor WHERE id=:id")
            ->execute([':status' => strtolower($status), ':reason' => $reason, ':actor' => (int)$user['user_id'], ':id' => $attendanceId]);
    } else {
        $pdo->prepare("INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by,correction_reason,corrected_by,corrected_at)
                       VALUES (:sid,:cid,:formation,:platoon,:status,'manual',:actor,:reason,:actor2,NOW())")
            ->execute([':sid' => $sid, ':cid' => $cid, ':formation' => $roster['formation_id_at_session'], ':platoon' => $roster['platoon_id_at_session'], ':status' => strtolower($status), ':actor' => (int)$user['user_id'], ':reason' => $reason, ':actor2' => (int)$user['user_id']]);
        $attendanceId = (int)$pdo->lastInsertId();
    }
    audit_event('attendance_manually_corrected', 'attendance', $attendanceId, ['session_id' => $sid, 'cadet_id' => $cid, 'old_status' => $old['status'] ?? null, 'new_status' => $status, 'reason' => $reason]);
    respond(['success' => true, 'message' => 'Attendance saved as ' . $status . ' with a correction note.']);
}

if ($method === 'POST' && $action === 'mark_absent') {
    if ($isOfficer) fail('Attendance Officers cannot finalize absent records.', 403);
    $sid = (int)(body()['schedule_id'] ?? 0);
    $session = get_session_v3($pdo, $sid);
    if (status_key($session['session_status']) !== 'closed') fail('Close the training session before finalizing absent cadets.', 409);
    $st = $pdo->prepare("INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by)
                         SELECT sr.session_id,sr.cadet_id,sr.formation_id_at_session,sr.platoon_id_at_session,'absent','manual',:actor
                         FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id AND c.is_active=1 AND c.archived_at IS NULL
                         LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
                         WHERE sr.session_id=:sid AND sr.eligibility='eligible' AND a.id IS NULL");
    $st->execute([':actor' => (int)$user['user_id'], ':sid' => $sid]);
    respond(['success' => true, 'message' => $st->rowCount() . ' cadet(s) without an attendance summary were marked Absent.']);
}

if ($method === 'PUT') {
    if ($isOfficer) fail('Attendance Officers cannot correct attendance records.', 403);
    if ($id <= 0) fail('Missing attendance ID.');
    $b = body(); $status = (string)($b['status'] ?? ''); $reason = trim((string)($b['reason'] ?? ''));
    if (!in_array($status, $statuses, true)) fail('Invalid attendance status.');
    if (mb_strlen($reason) < 5 || mb_strlen($reason) > 500) fail('Enter a correction reason of 5 to 500 characters.');
    $current = $pdo->prepare('SELECT id,session_id,cadet_id,status FROM attendance WHERE id=:id');
    $current->execute([':id' => $id]); $old = $current->fetch();
    if (!$old) fail('Attendance record not found.', 404);
    if ($status === 'Absent' && status_key(get_session_v3($pdo, (int)$old['session_id'])['session_status']) !== 'closed') fail('A cadet can only be marked Absent after the training session is closed.', 409);
    $pdo->prepare("UPDATE attendance SET status=:status,method='manual',correction_reason=:reason,corrected_by=:actor,corrected_at=NOW() WHERE id=:id")
        ->execute([':status' => strtolower($status), ':reason' => $reason, ':actor' => (int)$user['user_id'], ':id' => $id]);
    audit_event('attendance_manually_corrected', 'attendance', $id, ['session_id' => (int)$old['session_id'], 'cadet_id' => (int)$old['cadet_id'], 'old_status' => $old['status'], 'new_status' => $status, 'reason' => $reason]);
    respond(['success' => true, 'message' => 'Attendance record updated with a correction reason.']);
}

if ($method === 'DELETE') fail('Attendance history cannot be deleted. Use a correction with a reason instead.', 405);
fail('Unsupported request.', 405);
