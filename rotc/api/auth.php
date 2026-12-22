<?php
require __DIR__ . '/config.php';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? '');

if ($method === 'GET' && $action === 'health') {
    schema_require('users', ['id', 'username', 'password_hash', 'role', 'is_active']);
    schema_require('cadets', ['id', 'cadet_number']);
    db()->query('SELECT 1');
    respond(['success' => true, 'message' => 'Database connection is healthy.']);
}

if ($method === 'GET' && $action === 'me') {
    respond(['success' => true, 'user' => $_SESSION['user'] ?? null, 'csrf_token' => $_SESSION['csrf_token']]);
}

if ($method === 'POST' && $action === 'logout') {
    $_SESSION = [];
    session_regenerate_id(true);
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    respond(['success' => true, 'csrf_token' => $_SESSION['csrf_token']]);
}

if ($method === 'POST' && $action === 'change-password') {
    $user = require_login(null, true);
    $b = body();
    $currentPassword = (string)($b['current_password'] ?? '');
    $newPassword = (string)($b['new_password'] ?? '');
    $confirmPassword = (string)($b['confirm_password'] ?? '');
    if ($currentPassword === '' || $newPassword === '' || $confirmPassword === '') fail('Enter your current password, new password, and confirmation.');
    if (strlen($newPassword) < 8 || strlen($newPassword) > 72) fail('Your new password must be between 8 and 72 bytes.');
    if (!hash_equals($newPassword, $confirmPassword)) fail('The new password and confirmation do not match.');
    $st = db()->prepare('SELECT username, password_hash FROM users WHERE id = :id LIMIT 1');
    $st->execute([':id' => (int)$user['user_id']]);
    $account = $st->fetch();
    if (!$account || !password_verify($currentPassword, (string)$account['password_hash'])) fail('Your current password is incorrect.', 403);
    if (hash_equals((string)$account['username'], $newPassword)) fail('Choose a password that is not your username.');
    if (password_verify($newPassword, (string)$account['password_hash'])) fail('Your new password must be different from your current password.');
    ensure_user_security_schema(db());
    db()->prepare('UPDATE users SET password_hash = :hash, must_change_password = 0, session_version=session_version+1 WHERE id = :id')
        ->execute([':hash' => password_hash($newPassword, PASSWORD_DEFAULT), ':id' => (int)$user['user_id']]);
    $versionStmt = db()->prepare('SELECT session_version FROM users WHERE id=:id');
    $versionStmt->execute([':id' => (int)$user['user_id']]);
    session_regenerate_id(true);
    $_SESSION['user']['must_change_password'] = false;
    $_SESSION['user']['session_version'] = (int)$versionStmt->fetchColumn();
    $_SESSION['last_activity'] = time();
    audit_event('password_changed', 'user', (int)$user['user_id']);
    respond(['success' => true, 'message' => 'Your password was changed successfully.']);
}

if ($method === 'POST' && $action === 'login') {
    schema_require('users', ['id', 'username', 'display_name', 'password_hash', 'role', 'cadet_id', 'station_id', 'is_active', 'must_change_password']);
    ensure_user_security_schema(db());
    schema_require('cadets', ['id', 'cadet_number', 'first_name', 'last_name']);
    schema_require('login_attempts', ['username', 'ip_address', 'succeeded', 'attempted_at']);
    $b = body();
    $username = trim((string)($b['username'] ?? ''));
    $password = (string)($b['password'] ?? '');
    if ($username === '' || $password === '') fail('Enter your username and password.');

    $ip = substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
    $recent = db()->prepare('SELECT COUNT(*) FROM login_attempts WHERE username=:username AND ip_address=:ip AND succeeded=0 AND attempted_at >= (NOW() - INTERVAL 15 MINUTE)');
    $recent->execute([':username' => $username, ':ip' => $ip]);
    if ((int)$recent->fetchColumn() >= 5) fail('Too many failed attempts for this account. Please wait 15 minutes before trying again.', 429);
    $recentIp = db()->prepare('SELECT COUNT(*) FROM login_attempts WHERE ip_address=:ip AND succeeded=0 AND attempted_at >= (NOW() - INTERVAL 15 MINUTE)');
    $recentIp->execute([':ip' => $ip]);
    if ((int)$recentIp->fetchColumn() >= 20) fail('Too many failed sign-in attempts from this connection. Please wait 15 minutes before trying again.', 429);

    $st = db()->prepare(
        'SELECT u.id AS user_id, u.username, u.password_hash, u.role, u.cadet_id,
                u.must_change_password, u.is_active, u.display_name, u.station_id, u.session_version,
                c.first_name, c.last_name, c.cadet_number AS student_id,
                s.name AS station_name
         FROM users u LEFT JOIN cadets c ON c.id = u.cadet_id
         LEFT JOIN stations s ON s.id = u.station_id
         WHERE u.username = :username LIMIT 1'
    );
    $st->execute([':username' => $username]);
    $row = $st->fetch();
    if (!$row) {
        db()->prepare('INSERT INTO login_attempts (username,ip_address,succeeded) VALUES (:username,:ip,0)')->execute([':username' => $username, ':ip' => $ip]);
        fail('Incorrect username or password.', 401);
    }
    if (!(int)$row['is_active']) fail('This account is inactive. Contact Admin / S1 Personnel.', 403);
    $hash = (string)($row['password_hash'] ?? '');
    $valid = $hash !== '' && password_verify($password, $hash);
    if (!$valid) {
        db()->prepare('INSERT INTO login_attempts (username,ip_address,succeeded) VALUES (:username,:ip,0)')->execute([':username' => $username, ':ip' => $ip]);
        fail('Incorrect username or password.', 401);
    }

    $expectedRole = strtolower(trim((string)($b['expected_role'] ?? '')));
    if ($expectedRole !== '' && !in_array($expectedRole, ['admin', 'cadet'], true)) fail('Choose a valid sign-in portal.');
    $isPersonnel = in_array($row['role'], ['admin', 'attendance_officer'], true);
    if ($expectedRole === 'admin' && !$isPersonnel) fail('This account belongs to the Cadet portal. Switch to Cadet / User sign in.');
    if ($expectedRole === 'cadet' && $row['role'] !== 'cadet') fail('This account belongs to the personnel portal. Switch to Admin / S1 sign in.');

    db()->prepare('INSERT INTO login_attempts (username,ip_address,succeeded) VALUES (:username,:ip,1)')->execute([':username' => $username, ':ip' => $ip]);
    session_regenerate_id(true);
    $displayName = trim((string)($row['display_name'] ?? ''));
    if ($displayName === '') $displayName = trim((string)($row['first_name'] ?? '') . ' ' . (string)($row['last_name'] ?? ''));
    if ($displayName === '') $displayName = (string)$row['username'];
    $_SESSION['user'] = [
        'user_id' => (int)$row['user_id'],
        'username' => (string)$row['username'],
        'role' => (string)$row['role'],
        'cadet_id' => $row['cadet_id'] === null ? null : (int)$row['cadet_id'],
        'name' => $row['role'] === 'admin' ? 'Admin / S1 Personnel' : $displayName,
        'station_id' => $row['station_id'] === null ? null : (int)$row['station_id'],
        'station_name' => (string)($row['station_name'] ?? ''),
        'must_change_password' => !empty($row['must_change_password']),
        'session_version' => (int)$row['session_version'],
    ];
    $_SESSION['last_activity'] = time();
    audit_event('login_success', 'user', (int)$row['user_id']);
    respond(['success' => true, 'user' => $_SESSION['user']]);
}

fail('Unknown request.', 404);
