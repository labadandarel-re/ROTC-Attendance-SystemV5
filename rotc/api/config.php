<?php
// Keep PHP notices/warnings out of API response bodies. Errors remain in the
// Apache/PHP log, while clients receive valid JSON diagnostics.
ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);
if (ob_get_level() === 0) {
    ob_start();
}
// Shared settings and helper functions for every API file.
date_default_timezone_set('Asia/Manila');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
// Harden session cookies. Secure is enabled automatically when HTTPS is active.
$isHttps = (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off')
    || (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443);
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => $isHttps,
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();
if (empty($_SESSION['csrf_token'])) {
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}
// All state-changing requests require the per-session CSRF token, including login.
if (in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
    $sentToken = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    $knownToken = (string)($_SESSION['csrf_token'] ?? '');
    if ($sentToken === '' || $knownToken === '' || !hash_equals($knownToken, $sentToken)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'message' => 'Your session token expired. Refresh the page and try again.']);
        exit;
    }
}

// XAMPP-compatible defaults; production installs should supply ROTC_DB_* environment variables.
define('DB_HOST', getenv('ROTC_DB_HOST') ?: 'localhost');
define('DB_NAME', getenv('ROTC_DB_NAME') ?: 'adssu_rotc_v3');
define('DB_USER', getenv('ROTC_DB_USER') ?: 'root');
define('DB_PASS', getenv('ROTC_DB_PASS') !== false ? getenv('ROTC_DB_PASS') : '');
const QR_PREFIX = 'ADSSU-ROTC-';
const GRACE_MINUTES = 15;    // scanning after start time + grace = Late

function db() {
    static $pdo = null;
    if ($pdo === null) {
        $pdo = new PDO(
            'mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4',
            DB_USER,
            DB_PASS,
            [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => true,
            ]
        );
        // Use Philippine Standard Time consistently for NOW(), session windows, and audit timestamps.
        $pdo->exec("SET time_zone = '+08:00'");
    }
    return $pdo;
}


function schema_table_exists(string $table): bool {
    static $cache = [];
    if (!preg_match('/^[A-Za-z0-9_]+$/', $table)) return false;
    if (!array_key_exists($table, $cache)) {
        $stmt = db()->prepare('SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :name LIMIT 1');
        $stmt->execute([':name' => $table]);
        $cache[$table] = (bool)$stmt->fetchColumn();
    }
    return $cache[$table];
}

function schema_column_exists(string $table, string $column): bool {
    static $cache = [];
    if (!preg_match('/^[A-Za-z0-9_]+$/', $table) || !preg_match('/^[A-Za-z0-9_]+$/', $column)) return false;
    $key = $table . '.' . $column;
    if (!array_key_exists($key, $cache)) {
        $stmt = db()->prepare('SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :table_name AND column_name = :column_name LIMIT 1');
        $stmt->execute([':table_name' => $table, ':column_name' => $column]);
        $cache[$key] = (bool)$stmt->fetchColumn();
    }
    return $cache[$key];
}

function schema_require(string $table, array $columns = []): void {
    if (!schema_table_exists($table)) fail('Required database table `' . $table . '` is missing from the selected database. No data was changed.', 500);
    foreach ($columns as $column) {
        if (!schema_column_exists($table, $column)) fail('The database table `' . $table . '` is missing the required column `' . $column . '`. No data was changed.', 500);
    }
}

function schema_optional_select(string $table, string $alias, string $column, string $output, string $fallback = 'NULL'): string {
    if (!preg_match('/^[A-Za-z0-9_]+$/', $table . $alias . $column . $output)) throw new InvalidArgumentException('Invalid schema identifier.');
    return schema_column_exists($table, $column) ? "$alias.`$column` AS `$output`" : "$fallback AS `$output`";
}

function status_key($value): string {
    return strtolower(trim((string)$value));
}

function status_label($value): string {
    $value = status_key($value);
    return $value === '' ? '' : ucfirst($value);
}

function respond($data, $code = 200) {
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function fail($message, $code = 400) {
    respond(['success' => false, 'message' => $message], $code);
}

function body() {
    $data = json_decode(file_get_contents('php://input'), true);
    return is_array($data) ? $data : [];
}

// Store only validated raster images for cadet ID cards. Files are written
// outside the API directory and never accept executable or SVG uploads.
function store_cadet_photo($cadetId, $dataUrl) {
    if (!is_string($dataUrl) || $dataUrl === '') {
        return null;
    }
    if (strlen($dataUrl) > 6500000 || !preg_match('/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+\/\r\n=]+)$/', $dataUrl, $matches)) {
        fail('Please upload a JPG, PNG, or WEBP photo under 4 MB. Any image size is accepted; the app creates the square crop.');
    }
    $binary = base64_decode($matches[2], true);
    if ($binary === false || strlen($binary) > 4 * 1024 * 1024) {
        fail('The photo is too large. Please use an image under 4 MB.');
    }
    $imageInfo = @getimagesizefromstring($binary);
    if (!$imageInfo || !isset($imageInfo['mime']) || !in_array($imageInfo['mime'], ['image/jpeg', 'image/png', 'image/webp'], true)) {
        fail('The uploaded file is not a supported image.');
    }
    $width = (int)$imageInfo[0];
    $height = (int)$imageInfo[1];
    if ($width < 100 || $height < 100 || $width > 6000 || $height > 6000 || ($width * $height) > 20000000) {
        fail('The photo dimensions are not supported. Choose a JPG, PNG, or WEBP image within the supported size limits.');
    }
    $extension = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'][$imageInfo['mime']];
    // Resolve from this API folder so the same path works in XAMPP and in a
    // project installed under a subfolder such as /rotc.
    $uploadDir = __DIR__ . '/../uploads/cadet-photos';
    if (!is_dir($uploadDir) && !mkdir($uploadDir, 0775, true) && !is_dir($uploadDir)) {
        fail('Could not create rotc/uploads/cadet-photos. Make sure the Apache user can write to the rotc/uploads folder.');
    }
    if (!is_writable($uploadDir)) {
        fail('The folder rotc/uploads/cadet-photos is not writable by Apache. In Windows, check the folder Security permissions and allow Modify for your Windows user / Apache process.');
    }
    $filename = 'cadet_' . (int)$cadetId . '_' . bin2hex(random_bytes(6)) . '.' . $extension;
    $target = $uploadDir . '/' . $filename;
    $written = @file_put_contents($target, $binary, LOCK_EX);
    clearstatcache(true, $target);
    if ($written === false || !is_file($target) || (int)filesize($target) !== strlen($binary)) {
        fail('The server could not finish writing the ID photo into rotc/uploads/cadet-photos. Check disk space and folder permissions.');
    }
    $savedInfo = @getimagesize($target);
    if (!$savedInfo || !in_array($savedInfo['mime'] ?? '', ['image/jpeg', 'image/png', 'image/webp'], true)) {
        fail('The server wrote a file, but it could not verify it as a valid JPG, PNG, or WEBP image. Please choose another photo.');
    }
    // Do not remove the previous photo here. The database must point to the
    // new verified file first. replace_cadet_photo() performs cleanup only
    // after the database update has committed successfully.
    return 'uploads/cadet-photos/' . $filename;
}

/**
 * Replace a cadet photo safely. The new unique file is written and verified,
 * the database path is updated in a transaction. Existing and newly written
 * photo files are retained; this application does not delete uploaded photos.
 */
function replace_cadet_photo(PDO $pdo, $cadetId, $dataUrl) {
    $cadetId = (int)$cadetId;
    if ($cadetId <= 0) {
        fail('Invalid cadet ID.', 400);
    }

    if (!schema_column_exists('cadets', 'photo_path')) fail('ID photo storage is not enabled in the current cadets schema. Your database records were not changed.', 409);
    $exists = $pdo->prepare('SELECT photo_path FROM cadets WHERE id = :id LIMIT 1');
    $exists->execute([':id' => $cadetId]);
    $oldPath = $exists->fetchColumn();
    if ($oldPath === false) {
        fail('Cadet record not found.', 404);
    }

    $newPath = store_cadet_photo($cadetId, $dataUrl);
    if (!is_string($newPath) || $newPath === '') {
        fail('The server did not create a new ID photo. Please try again.', 500);
    }

    try {
        $pdo->beginTransaction();
        $update = $pdo->prepare('UPDATE cadets SET photo_path = :photo WHERE id = :id');
        $update->execute([':photo' => $newPath, ':id' => $cadetId]);

        $verify = $pdo->prepare('SELECT photo_path FROM cadets WHERE id = :id LIMIT 1');
        $verify->execute([':id' => $cadetId]);
        $savedPath = $verify->fetchColumn();
        if (!is_string($savedPath) || !hash_equals($newPath, $savedPath)) {
            throw new RuntimeException('MySQL did not save the new ID photo path. The previous photo was kept.');
        }

        $diskPath = __DIR__ . '/../' . $newPath;
        clearstatcache(true, $diskPath);
        if (!is_file($diskPath) || !is_readable($diskPath) || (int)filesize($diskPath) < 100) {
            throw new RuntimeException('The new ID photo could not be read from the server. The previous photo was kept.');
        }

        $imageInfo = @getimagesize($diskPath);
        if (!$imageInfo || !in_array($imageInfo['mime'] ?? '', ['image/jpeg', 'image/png', 'image/webp'], true)) {
            throw new RuntimeException('The new ID photo failed image verification. The previous photo was kept.');
        }

        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }

    // Keep every photo file. Only the database pointer changes; no photo
    // deletion helper or cleanup script is used by this application.

    return $newPath;
}

function ensure_user_security_schema(PDO $pdo): void {
    static $ready = false;
    if ($ready) return;
    if (!schema_column_exists('users', 'session_version')) {
        $pdo->exec('ALTER TABLE users ADD COLUMN session_version INT UNSIGNED NOT NULL DEFAULT 1');
    }
    $ready = true;
}

function generate_temporary_password(): string {
    return rtrim(strtr(base64_encode(random_bytes(9)), '+/', '-_'), '=');
}

function require_login($role = null, $allowPasswordChange = false) {
    if (empty($_SESSION['user'])) fail('Please log in first.', 401);
    $pdo = db();
    ensure_user_security_schema($pdo);
    $user = $_SESSION['user'];
    $accountCheck = $pdo->prepare('SELECT is_active,must_change_password,session_version FROM users WHERE id = :uid LIMIT 1');
    $accountCheck->execute([':uid' => (int)($user['user_id'] ?? 0)]);
    $account = $accountCheck->fetch();
    if (!$account || !(int)$account['is_active']) {
        $_SESSION = [];
        session_regenerate_id(true);
        fail('This account is inactive. Contact Admin / S1 Personnel.', 403);
    }
    $now = time();
    $lastActivity = (int)($_SESSION['last_activity'] ?? $now);
    if ($now - $lastActivity > 1800) {
        $_SESSION = [];
        session_regenerate_id(true);
        fail('Your session expired after 30 minutes of inactivity. Please sign in again.', 401);
    }
    if ((int)($user['session_version'] ?? 0) !== (int)$account['session_version']) {
        $_SESSION = [];
        session_regenerate_id(true);
        fail('Your account security details changed. Please sign in again.', 401);
    }
    if (!empty($account['must_change_password']) && !$allowPasswordChange) {
        fail('Change your temporary password before using the system.', 403);
    }
    if ($role !== null && $user['role'] !== $role) fail('You do not have access to this page.', 403);
    $_SESSION['last_activity'] = $now;
    return $user;
}

function normalize_facebook_profile($value) {
    $value = trim((string)$value);
    if ($value === '') return null;
    if (preg_match('/\s/', $value)) {
        fail('Enter a Facebook profile URL or username without spaces.');
    }
    if (!preg_match('/^[a-z][a-z0-9+.-]*:\/\//i', $value)) {
        if (preg_match('/^(?:www\.|m\.)?(?:facebook\.com|fb\.com|fb\.me)\//i', $value)) {
            $value = 'https://' . $value;
        } elseif (preg_match('/^[A-Za-z0-9.]{3,100}$/', $value)) {
            $value = 'https://www.facebook.com/' . rawurlencode($value);
        } else {
            fail('Enter a valid Facebook profile URL or username.');
        }
    }
    $parts = parse_url($value);
    $host = strtolower((string)($parts['host'] ?? ''));
    $allowedHosts = ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com', 'www.fb.com', 'fb.me'];
    if (!in_array($host, $allowedHosts, true) || empty($parts['path']) || isset($parts['user']) || isset($parts['pass'])) {
        fail('Facebook must be a valid facebook.com, fb.com, or fb.me profile link.');
    }
    $path = '/' . ltrim((string)$parts['path'], '/');
    if (strlen($path) > 200) fail('Facebook profile link is too long.');
    $query = '';
    if (strtolower($path) === '/profile.php' && !empty($parts['query'])) {
        parse_str($parts['query'], $params);
        if (!empty($params['id']) && preg_match('/^[0-9]{5,30}$/', (string)$params['id'])) {
            $query = '?id=' . rawurlencode((string)$params['id']);
        }
    }
    return 'https://www.facebook.com' . $path . $query;
}

function audit_event($action, $entityType, $entityId = null, $details = []) {
    try {
        if (!schema_table_exists('audit_logs')) return;
        $statement = db()->prepare(
            'INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
             VALUES (:actor, :action, :entity, :entity_id, :details, :ip)'
        );
        $statement->execute([
            ':actor' => isset($_SESSION['user']['user_id']) ? (int)$_SESSION['user']['user_id'] : null,
            ':action' => substr((string)$action, 0, 100),
            ':entity' => substr((string)$entityType, 0, 100),
            ':entity_id' => $entityId === null ? null : (int)$entityId,
            ':details' => json_encode($details, JSON_UNESCAPED_UNICODE),
            ':ip' => substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45),
        ]);
    } catch (Throwable $e) {
        error_log('ROTC audit log failed: ' . $e->getMessage());
    }
}


/**
 * Permanent cadet QR tokens are deterministic HMACs of the immutable cadet
 * database ID. The HMAC key lives outside htdocs and is created once by the
 * installer. Changing or losing this key will make permanent tokens unreadable.
 */
function cadet_qr_secret_key(): string {
    $keyFile = 'C:\\xampp\\rotc-private\\cadet-qr.key';
    if (!is_file($keyFile) || !is_readable($keyFile)) {
        fail('The permanent QR key is missing. Restore C:\\xampp\\rotc-private\\cadet-qr.key from the installation backup; do not generate a replacement key.', 500);
    }
    $encoded = trim((string)file_get_contents($keyFile));
    $key = base64_decode($encoded, true);
    if (!is_string($key) || strlen($key) !== 32) {
        fail('The permanent QR key is invalid. Restore the original key file from backup.', 500);
    }
    return $key;
}

function permanent_cadet_qr_token(int $cadetId): string {
    if ($cadetId <= 0) fail('Invalid cadet ID for permanent QR generation.', 400);
    return hash_hmac('sha256', 'ADSSU-ROTC|CADET|PERMANENT-QR|V1|' . $cadetId, cadet_qr_secret_key());
}

/** Additive, idempotent upgrade. Existing qr_token_hash values are preserved
 * in qr_token_legacy_hash before a permanent token hash is installed. */
function ensure_cadet_qr_schema(PDO $pdo): void {
    static $ready = false;
    if ($ready) return;
    if (!schema_column_exists('cadets', 'qr_token_legacy_hash')) {
        $pdo->exec('ALTER TABLE cadets ADD COLUMN qr_token_legacy_hash VARCHAR(255) NULL AFTER qr_token_hash');
    }
    if (!schema_column_exists('cadets', 'qr_token_version')) {
        $pdo->exec('ALTER TABLE cadets ADD COLUMN qr_token_version TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER qr_token_legacy_hash');
    }
    $index = $pdo->prepare("SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='cadets' AND index_name='idx_cadets_qr_legacy_hash' LIMIT 1");
    $index->execute();
    if (!$index->fetchColumn()) $pdo->exec('CREATE INDEX idx_cadets_qr_legacy_hash ON cadets(qr_token_legacy_hash)');
    $ready = true;
}

/**
 * Returns the same code for the same cadet forever. During the first access
 * after upgrade, the previous hash is retained as a legacy accepted token,
 * so the currently printed QR remains usable while the permanent code is
 * adopted for future portal views and ID-card reprints.
 */
function ensure_permanent_cadet_qr(PDO $pdo, int $cadetId): string {
    ensure_cadet_qr_schema($pdo);
    $stmt = $pdo->prepare('SELECT id, qr_token_hash, qr_token_legacy_hash, qr_token_version FROM cadets WHERE id=:id AND is_active=1 AND archived_at IS NULL LIMIT 1');
    $stmt->execute([':id' => $cadetId]);
    $row = $stmt->fetch();
    if (!$row) fail('Cadet record not found or inactive.', 404);

    $token = permanent_cadet_qr_token($cadetId);
    $newHash = hash('sha256', $token);
    $storedHash = (string)($row['qr_token_hash'] ?? '');
    if ((int)$row['qr_token_version'] >= 1) {
        if ($storedHash === '' || !hash_equals($storedHash, $newHash)) {
            fail('Permanent QR key mismatch. The previous QR remains stored for scanning; restore the original key file instead of issuing a replacement.', 500);
        }
        return $token;
    }

    $legacyHash = $storedHash !== '' && !hash_equals($storedHash, $newHash)
        ? ($row['qr_token_legacy_hash'] ?: $storedHash)
        : $row['qr_token_legacy_hash'];
    $update = $pdo->prepare('UPDATE cadets SET qr_token_legacy_hash=:legacy_hash, qr_token_hash=:new_hash, qr_token_version=1 WHERE id=:id AND qr_token_version=0');
    $update->execute([
        ':legacy_hash' => $legacyHash,
        ':new_hash' => $newHash,
        ':id' => $cadetId,
    ]);
    if ($update->rowCount() === 1) {
        audit_event('cadet_permanent_qr_assigned', 'cadet', $cadetId, ['version' => 1, 'legacy_qr_preserved' => $legacyHash !== null]);
    } else {
        $verify = $pdo->prepare('SELECT qr_token_hash, qr_token_version FROM cadets WHERE id=:id LIMIT 1');
        $verify->execute([':id' => $cadetId]);
        $current = $verify->fetch();
        if (!$current || (int)$current['qr_token_version'] < 1 || !hash_equals((string)$current['qr_token_hash'], $newHash)) {
            fail('Could not safely initialize the permanent QR code. No replacement token was issued.', 409);
        }
    }
    return $token;
}

/** Called inside the cadet creation/import transaction. The temporary random
 * hash used to satisfy the non-null unique column is never exposed or retained. */
function save_new_cadet_permanent_qr(PDO $pdo, int $cadetId): void {
    ensure_cadet_qr_schema($pdo);
    $token = permanent_cadet_qr_token($cadetId);
    $stmt = $pdo->prepare('UPDATE cadets SET qr_token_hash=:hash, qr_token_legacy_hash=NULL, qr_token_version=1 WHERE id=:id');
    $stmt->execute([':hash' => hash('sha256', $token), ':id' => $cadetId]);
    if ($stmt->rowCount() !== 1) fail('Could not save the permanent QR token for the new cadet.', 500);
}

function valid_date($d) {
    return is_string($d) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

function valid_time($t) {
    return is_string($t) && preg_match('/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/', $t);
}

set_exception_handler(function ($e) {
    if ($e instanceof AttendanceTransitionException) {
        fail($e->getMessage(), in_array((int)$e->getCode(), [400, 409, 422], true) ? (int)$e->getCode() : 409);
    }
    if ($e instanceof PDOException) {
        $requestId = bin2hex(random_bytes(6));
        error_log('ROTC database error [' . $requestId . ']: ' . $e->getMessage());
        fail('A database operation could not be completed. Reference: ' . $requestId, 500);
    }
    $requestId = bin2hex(random_bytes(6));
    error_log('ROTC API error [' . $requestId . ']: ' . $e->getMessage());
    fail('A server error interrupted this request. Reference: ' . $requestId, 500);
});


// Convert runtime fatal errors into a controlled JSON response for the browser.
register_shutdown_function(function () {
    $error = error_get_last();
    $fatalTypes = [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR];
    if (!$error || !in_array($error['type'], $fatalTypes, true)) {
        return;
    }
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode([
            'success' => false,
            'message' => 'A PHP fatal error interrupted this request. Check the Apache error log in XAMPP for the exact file and line.'
        ], JSON_UNESCAPED_UNICODE);
    }
});
