<?php
$root = dirname(__DIR__);
$read = static function (string $relative) use ($root): string {
    $contents = file_get_contents($root . '/' . $relative);
    if ($contents === false) { fwrite(STDERR, "FAIL: Cannot read {$relative}.\n"); exit(1); }
    return $contents;
};
$api = $read('rotc/api/attendance.php');
$client = $read('source-react/src/offlineAttendance.js');
$scanner = $read('source-react/src/components/Scanner.jsx');
$worker = $read('source-react/public/service-worker.js');
$app = $read('source-react/src/App.jsx');
$photoApi = $read('rotc/api/cadet-photo.php');
$photoHtaccess = $read('rotc/uploads/cadet-photos/.htaccess');
$checks = [
    'Offline roster endpoint returns only authorized saved session roster data' => str_contains($api, "\$action === 'offline_roster'") && str_contains($api, "sr.eligibility='eligible'") && str_contains($api, 'qr_hash'),
    'Offline sync endpoint requires a signed-in Attendance Officer' => str_contains($api, "\$action === 'offline_sync'") && str_contains($api, "\$user['role'] ?? '') !== 'attendance_officer'"),
    'Offline sync requires the original officer account' => str_contains($api, '$offlineOfficerId !== (int)($user[\'user_id\'] ?? 0)'),
    'Offline scan records have a UUID idempotency key' => str_contains($api, 'idempotency_key=:key') && str_contains($api, 'CREATE UNIQUE INDEX uq_attendance_events_idempotency'),
    'Duplicate legacy idempotency keys disable offline only, not the existing online attendance API' => str_contains($api, '$offlineSyncAvailable = ensure_offline_attendance_schema($pdo)') && str_contains($api, 'Online attendance is still available.') && str_contains($api, 'Keep the normal online event insert compatible with the pre-V5.3 schema.') && str_contains($api, 'offline attendance schema is unavailable') && str_contains($api, 'catch (Throwable $e)'),
    'Offline scan timestamps are checked against server and attendance window' => str_contains($api, 'The device time is ahead of the server') && str_contains($api, 'outside the attendance window'),
    'Offline sync checks current QR hash, active cadet, and session roster' => str_contains($api, 'c.qr_token_hash=:hash') && str_contains($api, "eligibility='eligible'"),
    'Offline queue uses IndexedDB and stores a QR hash rather than raw QR token or cadet profile details' => str_contains($client, "indexedDB.open(DB_NAME") && str_contains($client, 'qr_hash: String(cadet.qr_hash)') && !str_contains($client, 'raw_qr_token:') && !str_contains($client, 'cadet: {'),
    'Offline cache verifies scanned QR with Web Crypto SHA-256' => str_contains($client, 'crypto.subtle.digest(\'SHA-256\''),
    'Offline queue preserves request ID and saved scans after failures' => str_contains($client, 'request_id: requestId') && str_contains($client, "status: 'pending'"),
    'Scanner keeps explicit IN/OUT selection and automatic sync triggers' => str_contains($scanner, '<option value="IN">Record IN</option>') && str_contains($scanner, '<option value="OUT">Record OUT</option>') && str_contains($scanner, "addEventListener('online'") && str_contains($scanner, "addEventListener('pageshow'") && str_contains($scanner, 'syncPendingAttendance();'),
    'Service worker pre-caches the built app scripts, CSS, manifest and icons on first install' => str_contains($worker, 'const attributePattern') && str_contains($worker, 'manifest.icons') && str_contains($worker, 'adssu-rotc-logo.webp') && str_contains($worker, 'ph-army-seal.webp') && str_contains($worker, 'cache.put(asset, assetResponse)'),
    'Service worker caches cadet photos but never API data' => str_contains($worker, "caches.open(SHELL)") && str_contains($worker, "const PHOTOS") && str_contains($worker, "url.pathname.endsWith('/api/cadet-photo.php')") && str_contains($worker, 'return (await cache.match(request)) || Response.error()'),
    'Offline scanner requires an Attendance Officer identity' => str_contains($scanner, 'Offline scanning is available only to a signed-in Attendance Officer account.'),
    'Cached offline identity is cleared after an explicit server authentication rejection while queued scans remain independent' => str_contains($app, '[401, 403].includes(Number(error?.status))') && str_contains($app, 'await clearOfflineIdentity().catch(() => {})') && str_contains($client, "const QUEUE = 'queue'"),
    'Logout clears only the current officer roster/private identity and preserves all account-scoped attendance queues' => str_contains($app, 'clearOfflineRosterCache(user?.user_id)') && str_contains($client, 'export async function clearOfflineRosterCache(userId)') && str_contains($client, 'Number(row.user_id)===actor') && str_contains($client, 'rosterStore.delete(row.key)') && !str_contains($client, 'tx.objectStore(QUEUE).clear()'),
    'Cadet photo endpoint requires an authenticated role and restricts cadets to their own photo' => str_contains($photoApi, 'require_login()') && str_contains($photoApi, 'Cadets may only view their own ID photo.'),
    'Direct public access to cadet photo files is denied' => str_contains($photoHtaccess, 'Require all denied') && str_contains($worker, '/api/cadet-photo.php'),
    'Offline photo cache is network-first and falls back only when disconnected' => str_contains($worker, 'const response = await fetch(request)') && str_contains($worker, 'return (await cache.match(request)) || Response.error()'),
    'Scanner preloading, service-worker lookup, and logout cleanup share the same private photo cache' => str_contains($client, "OFFLINE_PHOTO_CACHE = 'adssu-rotc-v53-shell-2-photos'") && str_contains($scanner, 'caches.open(OFFLINE_PHOTO_CACHE)') && str_contains($app, 'caches.delete(OFFLINE_PHOTO_CACHE)') && str_contains($worker, "const PHOTOS = 'adssu-rotc-v53-shell-2-photos'") && str_contains($worker, "const VERSION = 'adssu-rotc-v533-shell-1'"),
];
$failed = false;
foreach ($checks as $label => $ok) { echo ($ok ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL; if (!$ok) $failed = true; }
if ($failed) exit(1);
echo "V5.3 offline attendance source checks passed.\n";
