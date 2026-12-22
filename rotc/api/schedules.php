<?php
require __DIR__ . '/config.php';
$user = require_login('admin');
$pdo = db();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? '');
$id = (int)($_GET['id'] ?? 0);

function ensure_session_scope_schema(PDO $pdo): void {
    if (!schema_column_exists('training_sessions', 'roster_scope')) {
        $pdo->exec("ALTER TABLE training_sessions ADD COLUMN roster_scope VARCHAR(16) NOT NULL DEFAULT 'legacy'");
    }
    $pdo->exec("CREATE TABLE IF NOT EXISTS training_session_platoons (session_id BIGINT UNSIGNED NOT NULL, platoon_id BIGINT UNSIGNED NOT NULL, PRIMARY KEY (session_id,platoon_id), KEY idx_training_session_platoons_platoon (platoon_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
ensure_session_scope_schema($pdo);

schema_require('training_sessions', ['id','title','activity_type','session_date','starts_at','ends_at','attendance_opens_at','attendance_closes_at','grace_minutes','location','status','created_by']);
schema_require('session_roster', ['session_id','cadet_id','formation_id_at_session','platoon_id_at_session','eligibility']);
schema_require('cadets', ['id','cadet_number','platoon_id','is_active','archived_at']);
schema_require('platoons', ['id','name','formation_id','is_active']);
schema_require('attendance', ['id','session_id','cadet_id','status','method','recorded_by']);
schema_require('attendance_events', ['id','session_id','cadet_id','event_type','occurred_at']);

function schedule_fields_v3(array $b): array {
    $f = [
        'activity_name' => trim((string)($b['activity_name'] ?? $b['title'] ?? '')),
        'activity_type' => trim((string)($b['activity_type'] ?? 'Regular ROTC Training')),
        'training_date' => trim((string)($b['training_date'] ?? $b['session_date'] ?? '')),
        'start_time' => trim((string)($b['start_time'] ?? $b['starts_at'] ?? '')),
        'end_time' => trim((string)($b['end_time'] ?? $b['ends_at'] ?? '')),
        'attendance_open_time' => trim((string)($b['attendance_open_time'] ?? $b['start_time'] ?? '')),
        'attendance_close_time' => trim((string)($b['attendance_close_time'] ?? $b['end_time'] ?? '')),
        'grace_minutes' => max(0, min(120, (int)($b['grace_minutes'] ?? 15))),
        'location' => trim((string)($b['location'] ?? '')),
        'platoon_ids' => array_values(array_unique(array_filter(array_map('intval', (array)($b['platoon_ids'] ?? [])), fn($n) => $n > 0))),
    ];
    if ($f['activity_name'] === '' || mb_strlen($f['activity_name']) > 160) fail('Enter an activity name up to 160 characters.');
    if ($f['activity_type'] === '' || mb_strlen($f['activity_type']) > 80) fail('Enter a valid activity type.');
    if (!valid_date($f['training_date']) || !valid_time($f['start_time']) || !valid_time($f['end_time']) || !valid_time($f['attendance_open_time']) || !valid_time($f['attendance_close_time'])) fail('Enter a valid training date and time range.');
    if ($f['end_time'] <= $f['start_time']) fail('The end time must be later than the start time.');
    if ($f['attendance_close_time'] <= $f['attendance_open_time']) fail('Attendance closing time must be later than opening time.');
    if (mb_strlen($f['location']) > 150) fail('Location is too long.');
    return $f;
}

function save_session_roster_v3(PDO $pdo, int $sessionId, array $platoonIds): void {
    // Persist the audience independently from current roster membership.
    $scope = $platoonIds ? 'platoons' : 'all';
    $pdo->prepare('UPDATE training_sessions SET roster_scope=:scope WHERE id=:id')->execute([':scope' => $scope, ':id' => $sessionId]);
    $pdo->prepare('DELETE FROM training_session_platoons WHERE session_id=:id')->execute([':id' => $sessionId]);
    if ($platoonIds) {
        $insPlatoon = $pdo->prepare('INSERT INTO training_session_platoons (session_id,platoon_id) VALUES (:sid,:pid)');
        foreach (array_unique(array_map('intval', $platoonIds)) as $platoonId) {
            $insPlatoon->execute([':sid' => $sessionId, ':pid' => $platoonId]);
        }
    }
    // Retain prior roster rows for auditability. Replaced members are marked excluded.
    $pdo->prepare("UPDATE session_roster SET eligibility='excluded' WHERE session_id=:session_id")->execute([':session_id' => $sessionId]);
    $where = 'c.is_active=1 AND c.archived_at IS NULL';
    $params = [$sessionId];
    if ($platoonIds) {
        $marks = implode(',', array_fill(0, count($platoonIds), '?'));
        $where .= " AND c.platoon_id IN ($marks)";
        $params = array_merge($params, $platoonIds);
    }
    $sql = "INSERT INTO session_roster (session_id,cadet_id,formation_id_at_session,platoon_id_at_session,eligibility)
            SELECT ?,c.id,p.formation_id,c.platoon_id,'eligible'
            FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id
            WHERE $where
            ON DUPLICATE KEY UPDATE formation_id_at_session=VALUES(formation_id_at_session),
                                    platoon_id_at_session=VALUES(platoon_id_at_session),eligibility='eligible'";
    $pdo->prepare($sql)->execute($params);
}

function saved_session_platoon_ids(PDO $pdo, int $sessionId): array {
    $st = $pdo->prepare('SELECT platoon_id FROM training_session_platoons WHERE session_id=:id ORDER BY platoon_id');
    $st->execute([':id' => $sessionId]);
    return array_map('intval', array_column($st->fetchAll(), 'platoon_id'));
}

if ($method === 'GET') {
    $q = trim((string)($_GET['q'] ?? ''));
    $sql = "SELECT s.id AS schedule_id,s.title AS activity_name,s.activity_type,
                   s.session_date AS training_date,s.starts_at AS start_time,s.ends_at AS end_time,
                   s.attendance_opens_at AS attendance_open_time,s.attendance_closes_at AS attendance_close_time,
                   s.grace_minutes,s.location,s.status AS session_status,s.roster_scope,
                   GROUP_CONCAT(DISTINCT sp.platoon_id ORDER BY sp.platoon_id) AS platoon_ids_raw,
                   GROUP_CONCAT(DISTINCT p.name ORDER BY p.name SEPARATOR ', ') AS platoon_names,
                   COUNT(DISTINCT a.id) AS recorded,
                   COUNT(DISTINCT sr.cadet_id) AS roster_count
            FROM training_sessions s
            LEFT JOIN session_roster sr ON sr.session_id=s.id AND sr.eligibility='eligible'
            LEFT JOIN training_session_platoons sp ON sp.session_id=s.id
            LEFT JOIN platoons p ON p.id=sp.platoon_id
            LEFT JOIN attendance a ON a.session_id=s.id AND a.cadet_id=sr.cadet_id
            WHERE 1=1";
    $params = [];
    if ($q !== '') {
        $sql .= ' AND (s.title LIKE :q1 OR s.location LIKE :q2 OR s.activity_type LIKE :q3)';
        $like = '%' . $q . '%';
        $params = [':q1' => $like, ':q2' => $like, ':q3' => $like];
    }
    $sql .= ' GROUP BY s.id ORDER BY s.session_date DESC,s.starts_at DESC';
    $st = $pdo->prepare($sql);
    $st->execute($params);
    $rows = $st->fetchAll();
    foreach ($rows as &$r) {
        $r['session_status'] = status_label($r['session_status']);
        $r['platoon_ids'] = $r['platoon_ids_raw'] === null ? [] : array_values(array_unique(array_map('intval', explode(',', $r['platoon_ids_raw']))));
        unset($r['platoon_ids_raw']);
        $r['platoon_id'] = count($r['platoon_ids']) === 1 ? $r['platoon_ids'][0] : null;
        $r['platoon_label'] = ($r['roster_scope'] ?? 'legacy') === 'all' ? 'All active cadets' : (($r['roster_scope'] ?? 'legacy') === 'platoons' ? ($r['platoon_names'] ?: 'Selected platoons (no active cadets yet)') : 'Previously saved roster');
        $r['roster_is_complete'] = 1;
    }
    unset($r);
    respond(['success' => true, 'data' => $rows]);
}

if ($method === 'POST' && in_array($action, ['open','close','cancel'], true)) {
    if ($id <= 0) fail('Missing training session ID.');
    $pdo->beginTransaction();
    try {
        $st = $pdo->prepare('SELECT id,status FROM training_sessions WHERE id=:id FOR UPDATE');
        $st->execute([':id' => $id]);
        $session = $st->fetch();
        if (!$session) fail('Training session not found.', 404);
        if ($action === 'open') {
            if (status_key($session['status']) === 'cancelled') fail('A cancelled session cannot be reopened.', 409);
            $scopeStmt = $pdo->prepare('SELECT roster_scope FROM training_sessions WHERE id=:id');
            $scopeStmt->execute([':id' => $id]);
            $scope = (string)$scopeStmt->fetchColumn();
            if ($scope === 'all' || $scope === 'platoons') {
                save_session_roster_v3($pdo, $id, $scope === 'platoons' ? saved_session_platoon_ids($pdo, $id) : []);
            }
            $pdo->prepare("UPDATE training_sessions SET status='open',updated_at=NOW() WHERE id=:id")->execute([':id' => $id]);
        } elseif ($action === 'close') {
            if (status_key($session['status']) !== 'open') fail('Only an open session can be closed.', 409);
            $pdo->prepare("INSERT INTO attendance (session_id,cadet_id,formation_id_at_scan,platoon_id_at_scan,status,method,recorded_by)
                           SELECT sr.session_id,sr.cadet_id,sr.formation_id_at_session,sr.platoon_id_at_session,'absent','manual',:actor
                           FROM session_roster sr
                           JOIN cadets c ON c.id=sr.cadet_id AND c.is_active=1 AND c.archived_at IS NULL
                           LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
                           WHERE sr.session_id=:sid AND sr.eligibility='eligible' AND a.id IS NULL")
                ->execute([':actor' => (int)$user['user_id'], ':sid' => $id]);
            $pdo->prepare("UPDATE training_sessions SET status='closed',updated_at=NOW() WHERE id=:id")->execute([':id' => $id]);
        } else {
            if (!in_array(status_key($session['status']), ['scheduled','open'], true)) fail('Only a scheduled or open session can be cancelled. Attendance history is preserved.', 409);
            $pdo->prepare("UPDATE training_sessions SET status='cancelled',updated_at=NOW() WHERE id=:id")->execute([':id' => $id]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    audit_event('training_session_' . $action, 'training_session', $id);
    respond(['success' => true, 'message' => $action === 'open' ? 'Attendance is now open.' : ($action === 'close' ? 'Session closed. Missing roster records were finalized as Absent.' : 'Training session cancelled. Existing records were preserved.')]);
}

if ($method === 'POST' || $method === 'PUT') {
    $f = schedule_fields_v3(body());
    if ($f['platoon_ids']) {
        $marks = implode(',', array_fill(0, count($f['platoon_ids']), '?'));
        $check = $pdo->prepare("SELECT COUNT(*) FROM platoons WHERE is_active=1 AND id IN ($marks)");
        $check->execute($f['platoon_ids']);
        if ((int)$check->fetchColumn() !== count($f['platoon_ids'])) fail('One or more selected platoons are unavailable.');
    }
    $pdo->beginTransaction();
    try {
        if ($method === 'POST') {
            $ins = $pdo->prepare("INSERT INTO training_sessions (title,activity_type,session_date,starts_at,ends_at,attendance_opens_at,attendance_closes_at,grace_minutes,location,status,created_by)
                                  VALUES (:title,:type,:date,:starts,:ends,:opens,:closes,:grace,:location,'scheduled',:actor)");
            $ins->execute([
                ':title' => $f['activity_name'], ':type' => $f['activity_type'], ':date' => $f['training_date'],
                ':starts' => $f['start_time'], ':ends' => $f['end_time'], ':opens' => $f['attendance_open_time'],
                ':closes' => $f['attendance_close_time'], ':grace' => $f['grace_minutes'],
                ':location' => $f['location'] === '' ? null : $f['location'], ':actor' => (int)$user['user_id'],
            ]);
            $newId = (int)$pdo->lastInsertId();
        } else {
            if ($id <= 0) fail('Missing training session ID.');
            $check = $pdo->prepare('SELECT status FROM training_sessions WHERE id=:id FOR UPDATE');
            $check->execute([':id' => $id]);
            $old = $check->fetch();
            if (!$old) fail('Training session not found.', 404);
            if (status_key($old['status']) !== 'scheduled') fail('Only a scheduled session can be edited. Opened or completed session history is locked.', 409);
            $activityCount = $pdo->prepare('SELECT (SELECT COUNT(*) FROM attendance_events WHERE session_id=:s1) + (SELECT COUNT(*) FROM attendance WHERE session_id=:s2)');
            $activityCount->execute([':s1' => $id, ':s2' => $id]);
            if ((int)$activityCount->fetchColumn() > 0) fail('This session already has attendance history and cannot be reconfigured. Cancel it and create a new session.', 409);
            $pdo->prepare('UPDATE training_sessions SET title=:title,activity_type=:type,session_date=:date,starts_at=:starts,ends_at=:ends,attendance_opens_at=:opens,attendance_closes_at=:closes,grace_minutes=:grace,location=:location,updated_at=NOW() WHERE id=:id')
                ->execute([
                    ':title' => $f['activity_name'], ':type' => $f['activity_type'], ':date' => $f['training_date'],
                    ':starts' => $f['start_time'], ':ends' => $f['end_time'], ':opens' => $f['attendance_open_time'],
                    ':closes' => $f['attendance_close_time'], ':grace' => $f['grace_minutes'],
                    ':location' => $f['location'] === '' ? null : $f['location'], ':id' => $id,
                ]);
            $newId = $id;
        }
        save_session_roster_v3($pdo, $newId, $f['platoon_ids']);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    audit_event($method === 'POST' ? 'training_session_created' : 'training_session_updated', 'training_session', $newId, ['activity_name' => $f['activity_name'], 'platoon_ids' => $f['platoon_ids']]);
    respond(['success' => true, 'message' => $method === 'POST' ? 'Training session created with a saved roster.' : 'Training session updated.', 'schedule_id' => $newId]);
}

if ($method === 'DELETE') fail('Training sessions cannot be deleted because attendance history must be preserved. Cancel a scheduled session instead.', 405);
fail('Unsupported request.', 405);
