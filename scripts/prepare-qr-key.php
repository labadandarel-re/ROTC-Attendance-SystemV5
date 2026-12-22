<?php
declare(strict_types=1);

// Safe one-time key initializer for upgrades from pre-HMAC versions.
// It refuses to replace an existing key and refuses to create a new key if
// any cadet has already been assigned a permanent QR version.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit("Not found.\n");
}

$keyPath = 'C:\\xampp\\rotc-private\\cadet-qr.key';
$privateDir = dirname($keyPath);

if (is_file($keyPath)) {
    $existing = base64_decode(trim((string)file_get_contents($keyPath)), true);
    if (!is_string($existing) || strlen($existing) !== 32) {
        fwrite(STDERR, "Existing permanent QR key is invalid. Restore the original key from a protected backup.\n");
        exit(3);
    }
    echo "Existing permanent QR key verified and preserved.\n";
    exit(0);
}

$host = getenv('ROTC_DB_HOST') ?: 'localhost';
$name = getenv('ROTC_DB_NAME') ?: 'adssu_rotc_v3';
$user = getenv('ROTC_DB_USER') ?: 'root';
$pass = getenv('ROTC_DB_PASS') !== false ? (string)getenv('ROTC_DB_PASS') : '';

try {
    $pdo = new PDO("mysql:host={$host};dbname={$name};charset=utf8mb4", $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);

    $table = $pdo->prepare("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cadets' LIMIT 1");
    $table->execute();
    if (!$table->fetchColumn()) {
        fwrite(STDERR, "The existing database does not contain the cadets table. Check ROTC_DB_NAME before continuing.\n");
        exit(4);
    }

    $versionColumn = $pdo->prepare("SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='cadets' AND column_name='qr_token_version' LIMIT 1");
    $versionColumn->execute();
    if ($versionColumn->fetchColumn()) {
        $permanentCount = (int)$pdo->query('SELECT COUNT(*) FROM cadets WHERE qr_token_version >= 1')->fetchColumn();
        if ($permanentCount > 0) {
            fwrite(STDERR, "Permanent QR records already exist, but the key file is missing. Do NOT create a new key. Restore C:\\xampp\\rotc-private\\cadet-qr.key from your protected backup.\n");
            exit(5);
        }
    }

    if (!is_dir($privateDir) && !mkdir($privateDir, 0700, true) && !is_dir($privateDir)) {
        throw new RuntimeException('Could not create the private XAMPP directory.');
    }
    $encoded = base64_encode(random_bytes(32)) . PHP_EOL;
    $createdKeyFile = false;
    $handle = @fopen($keyPath, 'x');
    if ($handle === false) {
        if (is_file($keyPath)) {
            $existing = base64_decode(trim((string)file_get_contents($keyPath)), true);
            if (is_string($existing) && strlen($existing) === 32) {
                echo "A valid permanent QR key already exists and was preserved.\n";
                exit(0);
            }
        }
        throw new RuntimeException('Could not create the key without overwriting an existing file.');
    }
    $createdKeyFile = true;
    try {
        if (fwrite($handle, $encoded) !== strlen($encoded)) {
            throw new RuntimeException('Could not completely write the permanent QR key.');
        }
        fflush($handle);
    } finally {
        fclose($handle);
    }
    @chmod($keyPath, 0600);
    echo "Created a one-time permanent QR key. Existing legacy QR hashes remain in the database and will be preserved by the V5.3 migration.\n";
    echo "Key path: {$keyPath}\nBack it up outside htdocs. Never regenerate it.\n";
} catch (Throwable $error) {
    if (!empty($createdKeyFile) && is_file($keyPath)) @unlink($keyPath);
    error_log('ROTC QR key preparation failed: ' . $error->getMessage());
    fwrite(STDERR, "Could not safely prepare the permanent QR key. No existing key was overwritten. Check DB connectivity and directory permissions.\n");
    exit(1);
}
