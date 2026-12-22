<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit("Not found.\n");
}
$host = getenv('ROTC_DB_HOST') ?: 'localhost';
$name = getenv('ROTC_DB_NAME') ?: 'adssu_rotc_v3';
$user = getenv('ROTC_DB_USER') ?: 'root';
$pass = getenv('ROTC_DB_PASS') !== false ? (string)getenv('ROTC_DB_PASS') : '';
$username = trim((string)getenv('ROTC_ADMIN_USERNAME'));
$display = trim((string)getenv('ROTC_ADMIN_DISPLAY_NAME'));
$password = (string)getenv('ROTC_ADMIN_PASSWORD');
if ($username === '' || $display === '' || $password === '') {
    fwrite(STDERR, "Admin setup input is incomplete. Run CREATE-ADMIN.ps1; do not pass passwords as command-line arguments.\n");
    exit(2);
}
if (!preg_match('/^[A-Za-z0-9._-]{3,80}$/', $username)) {
    fwrite(STDERR, "Username must be 3 to 80 characters and use letters, numbers, dots, underscores, or hyphens.\n");
    exit(2);
}
if (strlen($password) < 12 || strlen($password) > 72) {
    fwrite(STDERR, "Choose an initial administrator password between 12 and 72 bytes.\n");
    exit(2);
}
try {
    $pdo = new PDO("mysql:host={$host};dbname={$name};charset=utf8mb4", $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $existing = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role='admin'")->fetchColumn();
    if ($existing > 0) {
        fwrite(STDERR, "An administrator account already exists. This setup script will not add another administrator.\n");
        exit(3);
    }
    $stmt = $pdo->prepare("INSERT INTO users (username,display_name,password_hash,role,is_active,must_change_password) VALUES (:username,:display,:hash,'admin',1,0)");
    $stmt->execute([
        ':username' => $username,
        ':display' => $display,
        ':hash' => password_hash($password, PASSWORD_DEFAULT),
    ]);
    echo "Initial administrator created successfully. Sign in with the username you chose.\n";
} catch (Throwable $error) {
    error_log('ADSSU ROTC initial admin setup failed: ' . $error->getMessage());
    fwrite(STDERR, "Could not create the administrator. Confirm that the target database has the fresh V3 schema and that the DB settings are correct.\n");
    exit(1);
}
