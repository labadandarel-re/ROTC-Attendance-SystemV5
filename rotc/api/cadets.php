<?php
require __DIR__ . '/config.php';
require_once __DIR__ . '/search.php';
$user = require_login('admin');
$pdo = db();
ensure_cadet_qr_schema($pdo);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$id = (int)($_GET['id'] ?? 0);
$action = (string)($_GET['action'] ?? '');
schema_require('cadets', ['id','cadet_number','first_name','middle_name','last_name','suffix','course','year_level','platoon_id','qr_token_hash','is_active','archived_at']);
schema_require('platoons', ['id','name','formation_id','is_active']);
schema_require('formations', ['id','name']);
schema_require('users', ['id','username','display_name','password_hash','role','cadet_id','is_active','must_change_password']);

function cadet_text_field(array $b, string $key): string { return trim((string)($b[$key] ?? '')); }
function cadet_fields_v3(array $b, bool $creating): array {
    $f = [
        'student_id' => cadet_text_field($b, 'student_id') ?: cadet_text_field($b, 'cadet_number'),
        'first_name' => cadet_text_field($b, 'first_name'),
        'middle_name' => cadet_text_field($b, 'middle_initial') ?: cadet_text_field($b, 'middle_name'),
        'last_name' => cadet_text_field($b, 'last_name'),
        'suffix' => cadet_text_field($b, 'suffix'),
        'course' => cadet_text_field($b, 'course'),
        'year_level' => (int)($b['year_level'] ?? 0),
        'platoon_id' => ($b['platoon_id'] ?? '') === '' ? null : (int)$b['platoon_id'],
        'contact_no' => cadet_text_field($b, 'contact_no'),
        'address' => cadet_text_field($b, 'address'),
        'email' => cadet_text_field($b, 'email'),
        'facebook' => normalize_facebook_profile(cadet_text_field($b, 'facebook')),
    ];
    if ($f['first_name'] === '' || $f['last_name'] === '' || $f['course'] === '') fail('Please fill in all required fields.');
    if ($creating && !preg_match('/^[A-Za-z0-9._-]{3,40}$/', $f['student_id'])) fail('Cadet number may only contain letters, numbers, dots, underscores, and dashes (3 to 40 characters).');
    if ($f['student_id'] !== '' && !preg_match('/^[A-Za-z0-9._-]{3,40}$/', $f['student_id'])) fail('Cadet number format is invalid.');
    if ($f['year_level'] < 1 || $f['year_level'] > 6) fail('Year level must be from 1 to 6.');
    if ($f['platoon_id'] !== null && $f['platoon_id'] <= 0) fail('Select a valid platoon.');
    if ($f['contact_no'] !== '' && !preg_match('/^[0-9+\-\s]{7,20}$/', $f['contact_no'])) fail('Contact number is not valid.');
    if ($f['email'] !== '' && !filter_var($f['email'], FILTER_VALIDATE_EMAIL)) fail('Email address is not valid.');
    if (strlen($f['address']) > 255 || strlen($f['email']) > 120 || strlen((string)$f['facebook']) > 255) fail('Address, email, or Facebook field is too long.');
    if ($f['platoon_id'] !== null) {
        $check = db()->prepare('SELECT id FROM platoons WHERE id=:id AND is_active=1');
        $check->execute([':id' => $f['platoon_id']]);
        if (!$check->fetchColumn()) fail('Selected platoon does not exist or is inactive.');
    }
    foreach (['contact_no','address','email'] as $field) if ($f[$field] === '') $f[$field] = null;
    return $f;
}
function create_cadet_temporary_password_v3(string $studentId): string { return generate_temporary_password(); }
function cadet_insert_optional(PDO $pdo, array $base, array $optional): int {
    foreach ($optional as $column => $value) {
        $target = $column === 'facebook' && schema_column_exists('cadets', 'facebook_url') ? 'facebook_url' : $column;
        if (schema_column_exists('cadets', $target)) $base[$target] = $value;
    }
    $columns = array_keys($base);
    $names = implode(',', array_map(fn($col) => '`' . $col . '`', $columns));
    $placeholders = implode(',', array_map(fn($i) => ':v' . $i, array_keys($columns)));
    $sql = 'INSERT INTO cadets (' . $names . ') VALUES (' . $placeholders . ')';
    $params = [];
    foreach ($columns as $i => $column) $params[':v' . $i] = $base[$column];
    $pdo->prepare($sql)->execute($params);
    return (int)$pdo->lastInsertId();
}
function cadet_update_optional(PDO $pdo, int $id, array $base, array $optional): void {
    foreach ($optional as $column => $value) {
        $target = $column === 'facebook' && schema_column_exists('cadets', 'facebook_url') ? 'facebook_url' : $column;
        if (schema_column_exists('cadets', $target)) $base[$target] = $value;
    }
    $sets = []; $params = [':id' => $id];
    foreach ($base as $column => $value) { $sets[] = '`' . $column . '`=:' . $column; $params[':' . $column] = $value; }
    $pdo->prepare('UPDATE cadets SET ' . implode(',', $sets) . ' WHERE id=:id')->execute($params);
}
function record_cadet_formation_history_v3(PDO $pdo, int $cadetId, ?int $fromPlatoonId, ?int $toPlatoonId, int $actorId, string $reason): void {
    if ($fromPlatoonId === $toPlatoonId) return;
    schema_require('cadet_formation_history', ['id','cadet_id','from_platoon_id','to_platoon_id','changed_by','reason','effective_at']);
    $stmt = $pdo->prepare('INSERT INTO cadet_formation_history (cadet_id,from_platoon_id,to_platoon_id,changed_by,reason,effective_at) VALUES (:cadet_id,:from_id,:to_id,:actor,:reason,NOW())');
    $stmt->execute([
        ':cadet_id' => $cadetId,
        ':from_id' => $fromPlatoonId,
        ':to_id' => $toPlatoonId,
        ':actor' => $actorId,
        ':reason' => $reason,
    ]);
}

if (($method === 'GET' && $action === 'qr') || ($method === 'POST' && $action === 'issue-qr')) {
    if ($id <= 0) fail('Missing cadet ID.');
    $token = ensure_permanent_cadet_qr($pdo, $id);
    respond(['success' => true, 'qr_code' => $token, 'permanent' => true, 'message' => 'This cadet QR code is permanent and unique. Opening or printing it again does not change the code.']);
}

if ($method === 'POST' && $action === 'reset-login') {
    if ($id <= 0) fail('Missing cadet ID.');
    $st = $pdo->prepare("SELECT c.cadet_number,u.id AS user_id,u.username FROM cadets c JOIN users u ON u.cadet_id=c.id AND u.role='cadet' WHERE c.id=:id LIMIT 1");
    $st->execute([':id' => $id]); $row = $st->fetch();
    if (!$row) fail('Cadet account not found.', 404);
    $studentId = trim((string)$row['cadet_number']);
    $conflict = $pdo->prepare('SELECT 1 FROM users WHERE username=:username AND id<>:id LIMIT 1');
    $conflict->execute([':username' => $studentId, ':id' => (int)$row['user_id']]);
    if ($conflict->fetchColumn()) fail('This Student ID is already used by another login account. Ask Admin / S1 to resolve the duplicate before resetting.', 409);
    $password = create_cadet_temporary_password_v3($studentId);
    ensure_user_security_schema($pdo);
    $pdo->prepare('UPDATE users SET username=:username,password_hash=:hash,must_change_password=1,is_active=1,session_version=session_version+1 WHERE id=:id')
        ->execute([':username' => $studentId, ':hash' => password_hash($password, PASSWORD_DEFAULT), ':id' => (int)$row['user_id']]);
    audit_event('cadet_login_reset', 'user', (int)$row['user_id'], ['cadet_id' => $id]);
    respond(['success' => true, 'message' => 'The cadet account was reset. The username remains the Student ID; a random temporary password was generated and must be changed after sign-in.', 'username' => $studentId, 'temporary_password' => $password]);
}

if ($method === 'POST' && $action === 'restore') {
    if ($id <= 0) fail('Missing cadet ID.');
    $pdo->beginTransaction();
    try {
        $st = $pdo->prepare('UPDATE cadets SET is_active=1,archived_at=NULL WHERE id=:id');
        $st->execute([':id' => $id]);
        if (!$st->rowCount()) fail('Cadet not found or already restored.', 404);
        $pdo->prepare("UPDATE users SET is_active=1 WHERE cadet_id=:id AND role='cadet'")->execute([':id' => $id]);
        $pdo->commit();
    } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
    audit_event('cadet_restored', 'cadet', $id);
    respond(['success' => true, 'message' => 'Cadet restored and linked login reactivated.']);
}

if ($method === 'POST' && $action === 'account-status') {
    if ($id <= 0) fail('Missing cadet ID.');
    $active = !empty(body()['is_active']) ? 1 : 0;
    $st = $pdo->prepare("UPDATE users SET is_active=:active WHERE cadet_id=:id AND role='cadet'");
    $st->execute([':active' => $active, ':id' => $id]);
    if (!$st->rowCount()) fail('Linked cadet login was not found or already had that status.', 404);
    audit_event($active ? 'cadet_account_activated' : 'cadet_account_deactivated', 'cadet', $id);
    respond(['success' => true, 'message' => $active ? 'Cadet login activated.' : 'Cadet login deactivated.']);
}

if ($method === 'GET' && $action === 'history') {
    if ($id <= 0) fail('Missing cadet ID.');
    schema_require('cadet_formation_history', ['id','cadet_id','from_platoon_id','to_platoon_id','changed_by','reason','effective_at']);
    $st = $pdo->prepare("SELECT h.id,h.from_platoon_id,h.to_platoon_id,pf.name AS from_platoon_name,pt.name AS to_platoon_name,COALESCE(u.display_name,u.username,'System') AS changed_by_name,h.reason,h.effective_at FROM cadet_formation_history h LEFT JOIN platoons pf ON pf.id=h.from_platoon_id LEFT JOIN platoons pt ON pt.id=h.to_platoon_id LEFT JOIN users u ON u.id=h.changed_by WHERE h.cadet_id=:id ORDER BY h.effective_at DESC,h.id DESC");
    $st->execute([':id' => $id]);
    respond(['success' => true, 'data' => $st->fetchAll()]);
}

if ($method === 'GET') {
    $sql = "SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,c.suffix,
                   c.course,c.year_level,c.platoon_id,c.is_active AS cadet_is_active,(c.archived_at IS NOT NULL) AS is_archived,c.archived_at,
                   p.name AS platoon_name,p.formation_id,f.name AS formation_name,
                   COALESCE(u.is_active,0) AS is_active,NULL AS qr_code, " .
                     schema_optional_select('cadets','c','photo_path','photo_path') . ', ' .
                     schema_optional_select('cadets','c','contact_no','contact_no') . ', ' .
                     schema_optional_select('cadets','c','address','address') . ', ' .
                     schema_optional_select('cadets','c','email','email') . ', ' .
                     (schema_column_exists('cadets','facebook_url') ? 'c.facebook_url AS facebook' : schema_optional_select('cadets','c','facebook','facebook')) . "
            FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id
            LEFT JOIN formations f ON f.id=p.formation_id
            LEFT JOIN users u ON u.cadet_id=c.id AND u.role='cadet'
            WHERE 1=1";
    if (($_GET['include_archived'] ?? '') !== '1') $sql .= ' AND c.archived_at IS NULL AND c.is_active=1';
    if (!empty($_GET['platoon_id'])) $sql .= ' AND c.platoon_id=' . (int)$_GET['platoon_id'];
    $params = [];
    [$sql, $params] = append_cadet_search_filter($sql, $params, $_GET['q'] ?? '');
    $sql .= ' ORDER BY c.last_name,c.first_name,c.cadet_number';
    $st = $pdo->prepare($sql); $st->execute($params);
    respond(['success' => true, 'data' => $st->fetchAll()]);
}

if ($method === 'POST' && $action === 'bulk-import') {
    $rows = body()['rows'] ?? [];
    if (!is_array($rows) || !$rows || count($rows) > 500) fail('Choose between 1 and 500 cadet rows.');
    $prepared = []; $seen = [];
    foreach ($rows as $row) {
        if (!is_array($row)) fail('The import contains an invalid row.');
        $f = cadet_fields_v3($row, true);
        $key = strtolower($f['student_id']);
        if (isset($seen[$key])) fail('Cadet number ' . $f['student_id'] . ' appears more than once in the import file. No rows were imported.');
        $seen[$key] = true; $prepared[] = $f;
    }
    $numbers = array_column($prepared, 'student_id');
    $marks = implode(',', array_fill(0, count($numbers), '?'));
    $dupes = $pdo->prepare("SELECT cadet_number FROM cadets WHERE cadet_number IN ($marks)");
    $dupes->execute($numbers);
    if ($dupes->fetchColumn()) fail('One or more cadet numbers already exist. No rows were imported.', 409);
    $loginDupes = $pdo->prepare("SELECT username FROM users WHERE username IN ($marks)");
    $loginDupes->execute($numbers);
    if ($loginDupes->fetchColumn()) fail('One or more Student IDs are already used by another login account. No rows were imported.', 409);
    $pdo->beginTransaction(); $credentials = [];
    try {
        foreach ($prepared as $f) {
            $password = create_cadet_temporary_password_v3($f['student_id']);
            $qrToken = bin2hex(random_bytes(32));
            $cid = cadet_insert_optional($pdo, [
                'cadet_number' => $f['student_id'],'first_name' => $f['first_name'],'middle_name' => $f['middle_name'],
                'last_name' => $f['last_name'],'suffix' => $f['suffix'],'course' => $f['course'],'year_level' => $f['year_level'],
                'platoon_id' => $f['platoon_id'],'qr_token_hash' => hash('sha256', $qrToken),'is_active' => 1,
            ], ['contact_no' => $f['contact_no'],'address' => $f['address'],'email' => $f['email'],'facebook' => $f['facebook']]);
            save_new_cadet_permanent_qr($pdo, $cid);
            if ($f['platoon_id'] !== null) {
                record_cadet_formation_history_v3($pdo, $cid, null, (int)$f['platoon_id'], (int)$user['user_id'], 'Initial platoon assignment during bulk import.');
            }
            $displayName = trim(implode(' ', array_filter([$f['first_name'], $f['middle_name'], $f['last_name'], $f['suffix']], fn($part) => $part !== '')));
            $pdo->prepare("INSERT INTO users (username,display_name,password_hash,role,cadet_id,station_id,must_change_password,is_active) VALUES (:username,:name,:hash,'cadet',:cadet_id,NULL,1,1)")
                ->execute([':username' => $f['student_id'], ':name' => $displayName, ':hash' => password_hash($password, PASSWORD_DEFAULT), ':cadet_id' => $cid]);
            $credentials[] = ['student_id' => $f['student_id'], 'username' => $f['student_id'], 'temporary_password' => $password];
        }
        $pdo->commit();
    } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
    audit_event('cadets_bulk_imported', 'cadet', null, ['count' => count($prepared)]);
    respond(['success' => true, 'message' => count($prepared) . ' cadet(s) imported.', 'created' => count($prepared), 'credentials' => $credentials]);
}

if ($method === 'POST' || $method === 'PUT') {
    $f = cadet_fields_v3(body(), $method === 'POST');
    if ($method === 'POST') {
        $dupe = $pdo->prepare('SELECT 1 FROM cadets WHERE cadet_number=:number LIMIT 1');
        $dupe->execute([':number' => $f['student_id']]);
        if ($dupe->fetchColumn()) fail('This cadet number is already registered.', 409);
        $loginDupe = $pdo->prepare('SELECT 1 FROM users WHERE username=:username LIMIT 1');
        $loginDupe->execute([':username' => $f['student_id']]);
        if ($loginDupe->fetchColumn()) fail('This Student ID is already used by another login account.', 409);
        $password = create_cadet_temporary_password_v3($f['student_id']);
        $qrToken = bin2hex(random_bytes(32));
        $pdo->beginTransaction();
        try {
            $cid = cadet_insert_optional($pdo, [
                'cadet_number' => $f['student_id'],'first_name' => $f['first_name'],'middle_name' => $f['middle_name'],
                'last_name' => $f['last_name'],'suffix' => $f['suffix'],'course' => $f['course'],'year_level' => $f['year_level'],
                'platoon_id' => $f['platoon_id'],'qr_token_hash' => hash('sha256', $qrToken),'is_active' => 1,
            ], ['contact_no' => $f['contact_no'],'address' => $f['address'],'email' => $f['email'],'facebook' => $f['facebook']]);
            save_new_cadet_permanent_qr($pdo, $cid);
            if ($f['platoon_id'] !== null) {
                record_cadet_formation_history_v3($pdo, $cid, null, (int)$f['platoon_id'], (int)$user['user_id'], 'Initial platoon assignment during cadet registration.');
            }
            $displayName = trim($f['first_name'] . ' ' . $f['middle_name'] . ' ' . $f['last_name'] . ' ' . $f['suffix']);
            $pdo->prepare("INSERT INTO users (username,display_name,password_hash,role,cadet_id,station_id,must_change_password,is_active) VALUES (:username,:name,:hash,'cadet',:cadet_id,NULL,1,1)")
                ->execute([':username' => $f['student_id'], ':name' => trim($displayName), ':hash' => password_hash($password, PASSWORD_DEFAULT), ':cadet_id' => $cid]);
            $pdo->commit();
        } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
        audit_event('cadet_created', 'cadet', $cid, ['cadet_number' => $f['student_id']]);
        respond(['success' => true, 'message' => 'Cadet added. The Student ID is the username; a random temporary password was generated and must be changed after sign-in.', 'cadet_id' => $cid, 'temporary_password' => $password]);
    }
    if ($id <= 0) fail('Missing cadet ID.');
    $exists = $pdo->prepare('SELECT id,platoon_id FROM cadets WHERE id=:id AND archived_at IS NULL');
    $exists->execute([':id' => $id]); $old = $exists->fetch();
    if (!$old) fail('Cadet not found or archived.', 404);
    $dupe = $pdo->prepare('SELECT 1 FROM cadets WHERE cadet_number=:number AND id<>:id LIMIT 1');
    $dupe->execute([':number' => $f['student_id'], ':id' => $id]);
    if ($dupe->fetchColumn()) fail('This cadet number is already used by another record.', 409);
    $oldPlatoonId = $old['platoon_id'] === null ? null : (int)$old['platoon_id'];
    if ($oldPlatoonId !== null && $oldPlatoonId !== $f['platoon_id']) {
        fail('Platoon transfers are disabled. A cadet already assigned to a platoon cannot be moved or unassigned. Contact Admin / S1 for an official review.', 409);
    }
    $assignedPlatoonId = $oldPlatoonId ?? $f['platoon_id'];
    $isInitialAssignment = $oldPlatoonId === null && $assignedPlatoonId !== null;
    $pdo->beginTransaction();
    try {
        cadet_update_optional($pdo, $id, [
            'first_name' => $f['first_name'],'middle_name' => $f['middle_name'],'last_name' => $f['last_name'],
            'suffix' => $f['suffix'],'course' => $f['course'],'year_level' => $f['year_level'],'platoon_id' => $assignedPlatoonId,
        ], ['contact_no' => $f['contact_no'],'address' => $f['address'],'email' => $f['email'],'facebook' => $f['facebook']]);
        if ($isInitialAssignment) {
            record_cadet_formation_history_v3($pdo, $id, null, $assignedPlatoonId, (int)$user['user_id'], 'Initial platoon assignment by Admin / S1.');
        }
        $pdo->commit();
    } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
    audit_event('cadet_updated', 'cadet', $id, ['cadet_number' => $f['student_id'], 'platoon_id' => $assignedPlatoonId, 'initial_platoon_assignment' => $isInitialAssignment]);
    respond(['success' => true, 'message' => $isInitialAssignment ? 'Cadet details saved and platoon assigned by Admin / S1.' : 'Cadet details updated.']);
}

if ($method === 'DELETE') {
    if ($id <= 0) fail('Missing cadet ID.');
    $reason = trim((string)(body()['reason'] ?? ''));
    if (mb_strlen($reason) < 5 || mb_strlen($reason) > 500) fail('Enter an archive reason of 5 to 500 characters.');
    $pdo->beginTransaction();
    try {
        $st = $pdo->prepare('UPDATE cadets SET is_active=0,archived_at=NOW() WHERE id=:id AND archived_at IS NULL');
        $st->execute([':id' => $id]);
        if (!$st->rowCount()) fail('Cadet was not found or already archived.', 404);
        $pdo->prepare("UPDATE users SET is_active=0 WHERE cadet_id=:id AND role='cadet'")->execute([':id' => $id]);
        $pdo->commit();
    } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
    audit_event('cadet_archived', 'cadet', $id, ['reason' => $reason]);
    respond(['success' => true, 'message' => 'Cadet archived. Login disabled; training and attendance history preserved.']);
}

fail('Unsupported request.', 405);
