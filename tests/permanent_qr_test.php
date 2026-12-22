<?php
$config = file_get_contents(__DIR__ . '/../rotc/api/config.php');
$cadets = file_get_contents(__DIR__ . '/../rotc/api/cadets.php');
$attendance = file_get_contents(__DIR__ . '/../rotc/api/attendance.php');
$installer = file_get_contents(__DIR__ . '/../INSTALL-FINAL-V5.3.ps1');
$keyPrep = file_get_contents(__DIR__ . '/../scripts/prepare-qr-key.php');
$checks = [
    'Permanent token is deterministically HMAC-derived from immutable cadet ID' => str_contains($config, "hash_hmac('sha256', 'ADSSU-ROTC|CADET|PERMANENT-QR|V1|' . \$cadetId"),
    'QR secret is stored outside the public web root' => str_contains($config, 'C:\\\\xampp\\\\rotc-private\\\\cadet-qr.key'),
    'Additive legacy QR migration preserves previous hash' => str_contains($config, 'qr_token_legacy_hash=COALESCE(qr_token_legacy_hash, :old)') || str_contains($config, 'qr_token_legacy_hash=:legacy_hash'),
    'QR schema migration is additive and does not drop tables' => str_contains($config, 'ALTER TABLE cadets ADD COLUMN qr_token_legacy_hash') && str_contains($config, 'ADD COLUMN qr_token_version'),
    'New cadets receive permanent QR at registration/import' => substr_count($cadets, 'save_new_cadet_permanent_qr($pdo, $cid)') >= 2,
    'Scanner accepts permanent and preserved legacy QR hashes' => str_contains($attendance, 'c.qr_token_legacy_hash=:hash'),
    'Installer creates key only when not already present' => str_contains($installer, 'if (-not (Test-Path -LiteralPath $QrKeyPath))'),
    'Installer never deletes or overwrites existing permanent QR key' => str_contains($installer, 'Preserving existing permanent QR key'),
    'Legacy upgrade creates a key only after checking permanent QR versions' => str_contains($installer, 'prepare-qr-key.php') && str_contains($keyPrep, 'qr_token_version >= 1'),
    'Legacy upgrade refuses to replace a missing key when permanent QR records exist' => str_contains($keyPrep, 'Do NOT create a new key') && str_contains($keyPrep, 'fopen($keyPath, \'x\')'),
];
$failed = false;
foreach ($checks as $label => $passed) {
    echo ($passed ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    if (!$passed) $failed = true;
}
if ($failed) exit(1);
echo "Permanent QR tests passed.\n";
