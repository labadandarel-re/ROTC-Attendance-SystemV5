<?php
require __DIR__ . '/config.php';
$user = require_login('admin');
$pdo = db();
$action = (string)($_GET['action'] ?? '');

function rotc_private_backup_dir(): string {
    return 'C:\\xampp\\rotc-private\\backups';
}

function rotc_action_label(string $action): string {
    $labels = [
        'login_success' => 'Signed in', 'password_changed' => 'Changed password',
        'cadet_created' => 'Registered cadet', 'cadet_updated' => 'Updated cadet record',
        'cadet_archived' => 'Archived cadet', 'cadet_restored' => 'Restored cadet',
        'cadets_bulk_imported' => 'Imported cadets', 'attendance_in' => 'Recorded attendance IN',
        'attendance_out' => 'Recorded attendance OUT', 'attendance_manually_corrected' => 'Corrected attendance',
        'training_session_created' => 'Created training session', 'training_session_updated' => 'Updated training session',
        'training_session_open' => 'Opened training session', 'training_session_close' => 'Closed training session',
        'training_session_cancel' => 'Cancelled training session', 'announcement_created' => 'Published announcement',
        'announcement_updated' => 'Updated announcement', 'announcement_archived' => 'Archived announcement',
        'attendance_officer_created' => 'Created attendance officer', 'attendance_officer_password_reset' => 'Reset officer password',
        'cadet_login_reset' => 'Reset cadet password', 'database_backup_exported' => 'Created database backup',
        'cadet_permanent_qr_assigned' => 'Initialized permanent cadet QR',
    ];
    return $labels[$action] ?? ucwords(str_replace(['_', '-'], ' ', $action));
}

function rotc_audit_summary(?string $json): string {
    if (!$json || $json === '[]' || $json === '{}') return '—';
    $details = json_decode($json, true);
    if (!is_array($details)) return '—';
    $parts = [];
    foreach ($details as $key => $value) {
        if (in_array(strtolower((string)$key), ['password','password_hash','token','qr_code','qr_token','secret'], true)) continue;
        $label = ucwords(str_replace('_', ' ', (string)$key));
        if (is_array($value)) $value = implode(', ', array_map('strval', $value));
        if (is_bool($value)) $value = $value ? 'Yes' : 'No';
        if ($value === null || $value === '') continue;
        $parts[] = $label . ': ' . (string)$value;
    }
    return $parts ? implode(' · ', $parts) : '—';
}

function rotc_full_sql_dump(PDO $pdo): string {
    $tables = $pdo->query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name")->fetchAll(PDO::FETCH_COLUMN);
    $sql = "-- ADSSU ROTC complete database backup\n";
    $sql .= '-- Created: ' . date('Y-m-d H:i:s') . " Asia/Manila\n";
    $sql .= "-- Import this file only into a NEW, empty, schema-compatible database.\n";
    $sql .= "-- It contains personal cadet data and password hashes. Protect it.\n\n";
    $sql .= "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\n\n";
    foreach ($tables as $table) {
        if (!preg_match('/^[A-Za-z0-9_]+$/', (string)$table)) continue;
        $createStmt = $pdo->query('SHOW CREATE TABLE `' . $table . '`');
        $createRow = $createStmt->fetch(PDO::FETCH_NUM);
        if (!$createRow || empty($createRow[1])) continue;
        $sql .= "-- Structure for `{$table}`\nDROP TABLE IF EXISTS `{$table}`;\n" . $createRow[1] . ";\n\n";
        $columns = $pdo->query('SHOW COLUMNS FROM `' . $table . '`')->fetchAll(PDO::FETCH_COLUMN);
        if (!$columns) continue;
        $columnList = implode(', ', array_map(static fn($column) => '`' . str_replace('`', '``', (string)$column) . '`', $columns));
        $rows = $pdo->query('SELECT * FROM `' . $table . '`');
        $sql .= "-- Data for `{$table}`\n";
        while ($row = $rows->fetch(PDO::FETCH_NUM)) {
            $values = [];
            foreach ($row as $value) {
                if ($value === null) $values[] = 'NULL';
                else {
                    $quoted = $pdo->quote((string)$value);
                    if ($quoted === false) throw new RuntimeException('A value in table ' . $table . ' could not be encoded for backup.');
                    $values[] = $quoted;
                }
            }
            $sql .= 'INSERT INTO `' . $table . '` (' . $columnList . ') VALUES (' . implode(', ', $values) . ");\n";
        }
        $sql .= "\n";
    }
    $sql .= "SET FOREIGN_KEY_CHECKS=1;\n";
    return $sql;
}

if ($action === 'audit' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    schema_require('audit_logs', ['id', 'actor_id', 'action', 'entity_type', 'entity_id', 'details', 'ip_address', 'created_at']);
    $sql = "SELECT a.id AS audit_id, a.action, a.entity_type, a.entity_id, a.details AS details_json,
                   a.ip_address, a.created_at, u.username, u.display_name
            FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
            WHERE a.action NOT IN ('cadet_qr_token_issued','cadet_permanent_qr_assigned')
            ORDER BY a.created_at DESC, a.id DESC LIMIT 500";
    $rows = $pdo->query($sql)->fetchAll();
    foreach ($rows as &$row) {
        $row['action_label'] = rotc_action_label((string)$row['action']);
        $row['details_summary'] = rotc_audit_summary($row['details_json'] ?? null);
        unset($row['details_json'], $row['ip_address']);
    }
    unset($row);
    respond(['success' => true, 'data' => $rows]);
}

if ($action === 'backups' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $dir = rotc_private_backup_dir();
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    $rows = [];
    if (is_dir($dir) && is_readable($dir)) {
        foreach (glob($dir . DIRECTORY_SEPARATOR . 'ADSSU-ROTC-full-backup-*.sql') ?: [] as $file) {
            if (!is_file($file)) continue;
            $rows[] = [
                'backup_id' => basename($file),
                'file_name' => basename($file),
                'created_at' => date('Y-m-d H:i:s', (int)filemtime($file)),
                'backup_type' => 'Complete SQL',
                'size_bytes' => (int)filesize($file),
                'username' => 'Admin / S1',
            ];
        }
    }
    usort($rows, static fn($a, $b) => strcmp($b['created_at'], $a['created_at']));
    respond(['success' => true, 'data' => array_slice($rows, 0, 100), 'history_supported' => true]);
}

if ($action === 'backup' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $dir = rotc_private_backup_dir();
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) fail('The private backup folder could not be created. Create C:\\xampp\\rotc-private\\backups and allow Apache to write to it.', 500);
    if (!is_writable($dir)) fail('The private backup folder is not writable by Apache. Allow Modify permission for C:\\xampp\\rotc-private\\backups.', 500);
    try {
        $sql = rotc_full_sql_dump($pdo);
    } catch (Throwable $error) {
        error_log('ROTC SQL backup failed: ' . $error->getMessage());
        fail('The complete SQL backup could not be generated. No backup file was downloaded.', 500);
    }
    $file = 'ADSSU-ROTC-full-backup-' . date('Ymd-His') . '.sql';
    $path = $dir . DIRECTORY_SEPARATOR . $file;
    $written = file_put_contents($path, $sql, LOCK_EX);
    if ($written === false || $written !== strlen($sql)) {
        @unlink($path);
        fail('The private SQL backup could not be saved. Check free disk space and folder permissions.', 500);
    }
    @chmod($path, 0600);
    audit_event('database_backup_exported', 'database', null, ['file_name' => $file, 'size_bytes' => strlen($sql)]);
    while (ob_get_level() > 0) ob_end_clean();
    header('Content-Type: application/sql; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $file . '"');
    header('Content-Length: ' . strlen($sql));
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo $sql; exit;
}
fail('Unsupported system action.', 404);
