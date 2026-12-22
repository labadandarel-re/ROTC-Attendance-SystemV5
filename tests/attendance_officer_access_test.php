<?php
$root = dirname(__DIR__);
$read = static fn($path) => file_get_contents($root . '/' . $path) ?: '';
$sql = $read('docs/fresh-install-only/FRESH-INSTALL-ONLY-DO-NOT-IMPORT-ON-EXISTING-DATABASE.sql');
$auth = $read('rotc/api/auth.php');
$attendance = $read('rotc/api/attendance.php');
$officers = $read('rotc/api/officers.php');
$app = $read('source-react/src/App.jsx');
if (strpos($sql, "role IN ('admin','attendance_officer','cadet')") === false) {
    fwrite(STDERR, "FAIL: V3 users role constraint must include admin, attendance_officer, and cadet.\n"); exit(1);
}
if (strpos($auth, "\$isPersonnel = in_array(\$row['role'], ['admin', 'attendance_officer'], true)") === false) {
    fwrite(STDERR, "FAIL: Attendance Officers must authenticate through the personnel portal.\n"); exit(1);
}
if (strpos($attendance, "\$action === 'scan'") === false || strpos($attendance, 'Attendance Officers may only scan QR codes') === false) {
    fwrite(STDERR, "FAIL: Attendance Officer endpoint restriction is missing.\n"); exit(1);
}
if (strpos($officers, "require_login('admin')") === false || strpos($officers, "'attendance_officer'") === false) {
    fwrite(STDERR, "FAIL: Officer management must be Admin-only.\n"); exit(1);
}
if (strpos($app, "id: 'officers'") === false || strpos($app, 'const officerNav') === false) {
    fwrite(STDERR, "FAIL: Attendance Officer navigation is missing.\n"); exit(1);
}
echo "Attendance Officer role and access-boundary checks passed.\n";
