<?php
require __DIR__ . '/config.php';
$user = require_login();
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') fail('Use GET to view a cadet photo.', 405);
$role = (string)($user['role'] ?? '');
if (!in_array($role, ['admin', 'attendance_officer', 'cadet'], true)) fail('You do not have access to cadet photos.', 403);
$cadetId = (int)($_GET['id'] ?? 0);
if ($cadetId <= 0) fail('A valid cadet ID is required.', 400);
if ($role === 'cadet' && (int)($user['cadet_id'] ?? 0) !== $cadetId) fail('Cadets may only view their own ID photo.', 403);
$pdo = db();
$photoSelect = schema_optional_select('cadets', 'c', 'photo_path', 'photo_path');
$st = $pdo->prepare("SELECT c.id AS cadet_id,c.is_active,c.archived_at,$photoSelect FROM cadets c WHERE c.id=:id LIMIT 1");
$st->execute([':id' => $cadetId]);
$row = $st->fetch();
if (!$row) fail('Cadet photo record not found.', 404);
if ($role !== 'admin' && ((int)$row['is_active'] !== 1 || $row['archived_at'] !== null)) fail('Active cadet photo not found.', 404);
$relative = str_replace('\\', '/', trim((string)($row['photo_path'] ?? '')));
$relative = preg_replace('#^/?rotc/#i', '', $relative);
$relative = ltrim($relative, '/');
$expected = '/^uploads\/cadet-photos\/cadet_' . $cadetId . '(?:[_-][A-Za-z0-9_-]{1,80})?\.(?:jpg|jpeg|png|webp)$/i';
if ($relative === '' || !preg_match($expected, $relative)) fail('A saved cadet photo was not found.', 404);
$uploadRoot = realpath(__DIR__ . '/../uploads/cadet-photos');
$filePath = realpath(__DIR__ . '/../' . $relative);
if ($uploadRoot === false || $filePath === false || dirname($filePath) !== $uploadRoot || !is_file($filePath) || !is_readable($filePath)) {
    fail('The saved cadet photo is unavailable. Check that the file still exists in uploads/cadet-photos and that Apache can read it.', 404);
}
$image = @getimagesize($filePath);
$mime = $image['mime'] ?? '';
$allowed = ['image/jpeg', 'image/png', 'image/webp'];
if (!$image || !in_array($mime, $allowed, true)) fail('The saved cadet photo is not a supported image.', 415);
while (ob_get_level() > 0) ob_end_clean();
header('Content-Type: ' . $mime);
header('Content-Length: ' . (string)filesize($filePath));
header('Content-Disposition: inline; filename="cadet-' . $cadetId . '.' . pathinfo($filePath, PATHINFO_EXTENSION) . '"');
header('Cache-Control: private, no-store, max-age=0');
header('X-Content-Type-Options: nosniff');
readfile($filePath);
exit;
