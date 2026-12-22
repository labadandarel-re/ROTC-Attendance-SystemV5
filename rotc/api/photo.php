<?php
require __DIR__ . '/config.php';
$user = require_login();
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') fail('Use POST to upload an ID photo.', 405);
if (!schema_column_exists('cadets', 'photo_path')) {
    fail('ID photo uploads are not supported by the current cadets table because it has no photo_path column. No database change was made.', 409);
}
$payload = body();
$photoData = (string)($payload['photo_data'] ?? '');
if ($photoData === '') fail('No photo data was received. Choose a photo and try again.');
$isAdmin = ($user['role'] ?? '') === 'admin';
$cadetId = $isAdmin ? (int)($payload['cadet_id'] ?? 0) : (int)($user['cadet_id'] ?? 0);
if ($cadetId <= 0) fail($isAdmin ? 'Choose which cadet this photo belongs to.' : 'Your login is not linked to a cadet record.');
$pdo = db();
$exists = $pdo->prepare('SELECT id FROM cadets WHERE id = :id LIMIT 1');
$exists->execute([':id' => $cadetId]);
if (!$exists->fetchColumn()) fail('Cadet record not found.', 404);
$photoPath = replace_cadet_photo($pdo, $cadetId, $photoData);
$select = $pdo->prepare(
    'SELECT c.id AS cadet_id, c.cadet_number AS student_id, c.first_name, c.last_name, c.course, c.year_level,
            c.photo_path, c.platoon_id, p.name AS platoon_name
     FROM cadets c LEFT JOIN platoons p ON p.id = c.platoon_id WHERE c.id = :id LIMIT 1'
);
$select->execute([':id' => $cadetId]);
$cadet = $select->fetch();
if (!$cadet || !hash_equals($photoPath, (string)($cadet['photo_path'] ?? ''))) fail('The photo file was written, but MySQL did not keep its photo path.', 500);
$diskPath = __DIR__ . '/../' . $photoPath;
clearstatcache(true, $diskPath);
if (!is_file($diskPath) || !is_readable($diskPath) || (int)filesize($diskPath) < 100) fail('Apache cannot read the saved photo. Check the uploads folder permissions.', 500);
$verified = @getimagesize($diskPath);
if (!$verified || !in_array($verified['mime'] ?? '', ['image/jpeg', 'image/png', 'image/webp'], true)) fail('The saved photo file could not be verified.', 500);
respond(['success' => true, 'message' => 'The ID photo was saved and verified on the server.', 'photo_path' => $photoPath, 'photo_size' => (int)filesize($diskPath), 'photo_mime' => $verified['mime'], 'file_verified' => true, 'cadet' => $cadet]);
