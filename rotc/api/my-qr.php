<?php
require __DIR__ . '/config.php';
$user = require_login('cadet');
$pdo = db();
$cadetId = (int)($user['cadet_id'] ?? 0);
if ($cadetId <= 0) fail('Your login is not linked to a cadet record.', 403);
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    fail('Permanent QR codes cannot be refreshed. Open your cadet profile to display the same assigned QR code.', 405);
}
$token = ensure_permanent_cadet_qr($pdo, $cadetId);
respond(['success' => true, 'qr_code' => $token, 'permanent' => true, 'message' => 'This is your permanent unique ROTC QR code. It does not refresh when you sign in or open it again.']);
