<?php
require __DIR__ . '/config.php';
$admin = require_login('admin');
$pdo = db();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? '');
schema_require('users', ['id','username','display_name','password_hash','role','station_id','is_active','must_change_password']);
schema_require('stations', ['id']);

function station_name_column(): ?string {
    foreach (['name','station_name','title','display_name'] as $candidate) {
        if (schema_column_exists('stations', $candidate)) return $candidate;
    }
    return null;
}

if ($method === 'GET' && $action === 'stations') {
    $nameColumn = station_name_column();
    if (!$nameColumn) fail('The stations table has no recognized name column.', 409);
    $rows = $pdo->query('SELECT id, `' . $nameColumn . '` AS name, is_active FROM stations ORDER BY `' . $nameColumn . '`')->fetchAll();
    respond(['success' => true, 'data' => $rows]);
}

if ($method === 'POST' && $action === 'create-station') {
    $payload = body();
    $name = trim((string)($payload['name'] ?? ''));
    if ($name === '' || mb_strlen($name) > 100) fail('Enter a station name up to 100 characters.');
    $nameColumn = station_name_column();
    if (!$nameColumn) fail('The stations table has no recognized name column.', 409);
    $check = $pdo->prepare('SELECT id FROM stations WHERE `' . $nameColumn . '`=:name LIMIT 1');
    $check->execute([':name' => $name]);
    $existing = $check->fetchColumn();
    if ($existing) {
        $pdo->prepare('UPDATE stations SET is_active=1 WHERE id=:id')->execute([':id' => (int)$existing]);
        respond(['success' => true, 'message' => 'Existing station selected.', 'station' => ['id' => (int)$existing, 'name' => $name]]);
    }
    $insert = $pdo->prepare('INSERT INTO stations (`' . $nameColumn . '`,is_active) VALUES (:name,1)');
    $insert->execute([':name' => $name]);
    $newId = (int)$pdo->lastInsertId();
    audit_event('station_created', 'station', $newId, ['name' => $name]);
    respond(['success' => true, 'message' => 'Station created.', 'station' => ['id' => $newId, 'name' => $name]]);
}

if ($method === 'GET') {
    $nameColumn = station_name_column();
    $stationExpr = $nameColumn ? 's.`' . $nameColumn . '`' : "CONCAT('Station #',u.station_id)";
    $sql = "SELECT u.id AS user_id,u.username,u.display_name,u.station_id,$stationExpr AS station_name,u.is_active
            FROM users u LEFT JOIN stations s ON s.id=u.station_id
            WHERE u.role='attendance_officer' ORDER BY u.display_name,u.username";
    respond(['success' => true, 'data' => $pdo->query($sql)->fetchAll()]);
}

if ($method === 'POST' && $action === 'create') {
    $b = body();
    $name = trim((string)($b['display_name'] ?? ''));
    // Officer ID remains the username; the temporary password is random and shown only once.
    $username = trim((string)($b['officer_id'] ?? $b['username'] ?? ''));
    $password = generate_temporary_password();
    $stationLabel = trim((string)($b['station_name'] ?? ''));
    if ($name === '' || mb_strlen($name) > 120) fail('Enter the officer name (up to 120 characters).');
    if (!preg_match('/^[A-Za-z0-9._-]{3,40}$/', $username)) fail('Officer ID must be 3–40 characters and use letters, numbers, dots, underscores, or hyphens.');
    if ($stationLabel === '' || mb_strlen($stationLabel) > 80) fail('Enter the assigned scanning station.');
    $labelColumn = station_name_column();
    if (!$labelColumn) fail('The stations table has no recognized name column. No officer account was created.');
    $station = $pdo->prepare('SELECT id FROM stations WHERE `' . $labelColumn . '`=:station LIMIT 1');
    $station->execute([':station' => $stationLabel]);
    $stationId = $station->fetchColumn();
    if (!$stationId) fail('Select a station that already exists in the Stations module.');
    $check = $pdo->prepare('SELECT 1 FROM users WHERE username=:username LIMIT 1');
    $check->execute([':username' => $username]);
    if ($check->fetchColumn()) fail('That username is already in use.', 409);
    $ins = $pdo->prepare("INSERT INTO users (username,display_name,password_hash,role,cadet_id,station_id,must_change_password,is_active)
                          VALUES (:username,:name,:hash,'attendance_officer',NULL,:station_id,1,1)");
    $ins->execute([':username' => $username, ':name' => $name, ':hash' => password_hash($password, PASSWORD_DEFAULT), ':station_id' => (int)$stationId]);
    $id = (int)$pdo->lastInsertId();
    audit_event('attendance_officer_created', 'user', $id, ['username' => $username, 'station_id' => (int)$stationId]);
    respond(['success' => true, 'message' => 'Attendance Officer account created. Officer ID is the username. A random temporary password was generated and must be changed after sign-in.', 'user_id' => $id, 'officer_id' => $username, 'username' => $username, 'temporary_password' => $password]);
}

if ($method === 'POST' && $action === 'status') {
    $b = body();
    $id = (int)($b['user_id'] ?? 0);
    if ($id <= 0) fail('Select a valid officer account.');
    $active = !empty($b['is_active']) ? 1 : 0;
    $st = $pdo->prepare("UPDATE users SET is_active=:active WHERE id=:id AND role='attendance_officer'");
    $st->execute([':active' => $active, ':id' => $id]);
    if (!$st->rowCount()) fail('Officer account was not found or already had that status.', 404);
    audit_event($active ? 'attendance_officer_activated' : 'attendance_officer_deactivated', 'user', $id);
    respond(['success' => true, 'message' => $active ? 'Officer account activated.' : 'Officer account deactivated.']);
}

if ($method === 'POST' && $action === 'reset-password') {
    $b = body();
    $id = (int)($b['user_id'] ?? 0);
    if ($id <= 0) fail('Select a valid officer account.');
    $lookup = $pdo->prepare("SELECT username FROM users WHERE id=:id AND role='attendance_officer' LIMIT 1");
    $lookup->execute([':id' => $id]);
    $username = $lookup->fetchColumn();
    if (!$username) fail('Officer account was not found.', 404);
    $password = generate_temporary_password();
    ensure_user_security_schema($pdo);
    $st = $pdo->prepare("UPDATE users SET password_hash=:hash,must_change_password=1,session_version=session_version+1 WHERE id=:id AND role='attendance_officer'");
    $st->execute([':hash' => password_hash($password, PASSWORD_DEFAULT), ':id' => $id]);
    audit_event('attendance_officer_password_reset', 'user', $id);
    respond(['success' => true, 'message' => 'Officer login reset. The Officer ID remains the username; a new random temporary password must be changed after sign-in.', 'username' => $username, 'temporary_password' => $password]);
}

fail('Unsupported request.', 405);
