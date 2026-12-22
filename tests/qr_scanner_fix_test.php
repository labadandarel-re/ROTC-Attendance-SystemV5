<?php
$attendance = file_get_contents(__DIR__ . '/../rotc/api/attendance.php');
$scanner = file_get_contents(__DIR__ . '/../source-react/src/components/Scanner.jsx');
$cadets = file_get_contents(__DIR__ . '/../source-react/src/components/Cadets.jsx');
$cadetsApi = file_get_contents(__DIR__ . '/../rotc/api/cadets.php');
$idCard = file_get_contents(__DIR__ . '/../source-react/src/components/IDCardModal.jsx');
$portal = file_get_contents(__DIR__ . '/../source-react/src/components/CadetPortal.jsx');
$myApi = file_get_contents(__DIR__ . '/../rotc/api/my.php');
$myQrApi = file_get_contents(__DIR__ . '/../rotc/api/my-qr.php');
$systemApi = file_get_contents(__DIR__ . '/../rotc/api/system.php');
$checks = [
    'QR lookup uses indexed SHA-256 token lookup' => str_contains($attendance, 'c.qr_token_hash=:hash') || str_contains($attendance, 'c.qr_token_hash=:hash OR c.qr_token_legacy_hash=:hash'),
    'Legacy QR hash is retained and accepted' => str_contains($attendance, 'c.qr_token_legacy_hash=:hash') && str_contains($attendance, 'password_verify($code, (string)$row[\'qr_token_legacy_hash\'])'),
    'QR scan response returns cadet photo path' => str_contains($attendance, "'photo_path' => \$cadet['photo_path'] ?? null"),
    'QR scan response returns full cadet identity' => str_contains($attendance, "'name' => \$fullName"),
    'ZXing automatic scan interval is fast' => str_contains($scanner, 'delayBetweenScanAttempts: 50') && str_contains($scanner, 'delayBetweenScanSuccess: 100'),
    'Repeated visible QR stays locked until the camera no longer sees it' => str_contains($scanner, 'lastScan.current.lastSeen = now') && str_contains($scanner, 'now - lastScan.current.lastSeen > 2500'),
    'Scanner displays saved cadet photo with fallback' => str_contains($scanner, 'resolveCadetPhotoUrl(result.photoPath, result.cadet?.cadet_id)') && str_contains($scanner, 'Photo unavailable'),
    'Scanner shows permanent QR guidance without asking to reissue' => str_contains($scanner, 'permanent QR code') && !str_contains($scanner, 'Open Cadets to reissue QR'),
    'Admin QR endpoint returns permanent token idempotently' => str_contains($cadetsApi, "require_login('admin')") && str_contains($cadetsApi, "\$action === 'qr'") && str_contains($cadetsApi, 'ensure_permanent_cadet_qr'),
    'ID card loads existing permanent token with GET' => str_contains($idCard, "cadets.php?action=qr&id=") && str_contains($idCard, "api(endpoint)"),
    'Cadet portal displays assigned QR without refresh controls' => str_contains($portal, 'This QR code is unique to your cadet record and permanent') && !str_contains($portal, 'Refresh my QR token') && !str_contains($portal, "api('my-qr.php', 'POST', {})"),
    'Cadet my endpoint returns stable QR code' => str_contains($myApi, 'ensure_permanent_cadet_qr') && str_contains($myApi, ':qr_code AS qr_code'),
    'Self-service QR endpoint rejects token refresh' => str_contains($myQrApi, 'Permanent QR codes cannot be refreshed') && str_contains($myQrApi, "!== 'GET'"),
    'Noisy historical cadet QR issue events hidden from administrator activity view' => str_contains($systemApi, "cadet_permanent_qr_assigned") && str_contains($systemApi, "cadet_qr_token_issued"),
];
$failed = false;
foreach ($checks as $label => $passed) {
    echo ($passed ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    if (!$passed) $failed = true;
}
if ($failed) exit(1);
echo 'Permanent QR and scanner regression checks passed.' . PHP_EOL;
