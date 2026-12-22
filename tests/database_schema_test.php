<?php
$root = dirname(__DIR__);
$sql = file_get_contents($root . '/docs/fresh-install-only/FRESH-INSTALL-ONLY-DO-NOT-IMPORT-ON-EXISTING-DATABASE.sql');
if ($sql === false) { fwrite(STDERR, "FAIL: Cannot read database.sql.\n"); exit(1); }
$requiredTables = [
    'formations','platoons','cadets','stations','users','training_sessions','session_formations',
    'session_roster','attendance','attendance_events','cadet_formation_history','announcements',
    'announcement_formations','announcement_cadets','announcement_reads','attendance_correction_requests',
    'training_schedules','audit_logs','user_sessions','login_attempts','schema_migrations',
];
foreach ($requiredTables as $table) {
    if (!preg_match('/CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?`?' . preg_quote($table, '/') . '`?\\s*\\(/i', $sql)) {
        fwrite(STDERR, "FAIL: V3 schema is missing table {$table}.\n"); exit(1);
    }
}
foreach (['cadet_number','middle_name','qr_token_hash','password_hash','must_change_password','attendance_id','event_type','idempotency_key','platoon_id_at_session','first_in_at','last_out_at','formation_id_at_session'] as $column) {
    if (stripos($sql, $column) === false) { fwrite(STDERR, "FAIL: V3 schema is missing column {$column}.\n"); exit(1); }
}
foreach (['schedule_platoons','attendance_logs','backup_events'] as $legacy) {
    if (preg_match('/CREATE\\s+TABLE\\s+`?' . preg_quote($legacy, '/') . '`?/i', $sql)) {
        fwrite(STDERR, "FAIL: obsolete table {$legacy} must not be recreated in V3 schema.\n"); exit(1);
    }
}
if (stripos($sql, 'FRESH') === false || stripos($sql, 'DROP TABLE IF EXISTS') === false) {
    fwrite(STDERR, "FAIL: database.sql must clearly warn that it is a destructive fresh-install schema.\n"); exit(1);
}
$rootSql = glob($root . '/*.sql') ?: [];
if (count($rootSql) !== 0) {
    fwrite(STDERR, "FAIL: destructive SQL must not sit at project root.\n"); exit(1);
}
$installer = file_get_contents($root . '/INSTALL-FINAL-V5.3.ps1');
if ($installer === false || stripos($installer, 'mysql.exe') !== false || stripos($installer, 'database.sql') !== false) {
    fwrite(STDERR, "FAIL: installer must not import or execute SQL against an existing database.\n"); exit(1);
}
echo "V3 schema safety tests passed (expected tables/columns, no legacy tables, fresh-install warning, no database import by installer).\n";
