<?php
$root = dirname(__DIR__);
$read = static function (string $relative) use ($root): string {
    $value = file_get_contents($root . '/' . $relative);
    if ($value === false) { fwrite(STDERR, "FAIL: Cannot read {$relative}.\n"); exit(1); }
    return $value;
};
$cadets = $read('rotc/api/cadets.php');
foreach (["cadets', ['id','cadet_number'", "cadet_text_field(\$b, 'middle_initial')", "action === 'bulk-import'", "No rows were imported"] as $expected) {
    if (strpos($cadets, $expected) === false) { fwrite(STDERR, "FAIL: cadet API is missing expected V5.1 support: {$expected}.\n"); exit(1); }
}
$sourceImport = $read('source-react/src/officeImport.js');
foreach (["name.endsWith('.xlsx')", "name.endsWith('.docx')", 'middleinitial', 'records.length > 500', 'platoon_id'] as $expected) {
    if (strpos($sourceImport, $expected) === false) { fwrite(STDERR, "FAIL: Office import is missing {$expected}.\n"); exit(1); }
}
if (strpos($sourceImport, "name.endsWith('.csv')") !== false) {
    fwrite(STDERR, "FAIL: CSV must not be accepted by the V5.1 Office importer.\n"); exit(1);
}
$ui = $read('source-react/src/components/Cadets.jsx');
foreach (['Import Excel / Word','Excel template','Word template','Middle initial','bulk-import','importErrors','import-error-list'] as $expected) {
    if (strpos($ui, $expected) === false) { fwrite(STDERR, "FAIL: Cadets UI is missing {$expected}.\n"); exit(1); }
}
foreach (['ADSSU-ROTC-Cadet-Import-Template.xlsx','ADSSU-ROTC-Cadet-Import-Template.docx'] as $template) {
    if (strpos($ui, $template) === false || !is_file($root . '/source-react/public/templates/' . $template)) { fwrite(STDERR, "FAIL: Cadets template link is missing or unresolved: {$template}.\n"); exit(1); }
}
foreach (['rotc/api/officers.php','rotc/api/dashboard.php','rotc/api/attendance.php','rotc/api/cadets.php','rotc/api/schedules.php','rotc/api/reports.php'] as $endpoint) {
    if (!is_file($root . '/' . $endpoint)) { fwrite(STDERR, "FAIL: Missing API endpoint {$endpoint}.\n"); exit(1); }
}
foreach (['schedule_platoons','backup_events','attendance_logs','a.attendance_id','c.cadet_id','c.student_id','p.platoon_id'] as $legacy) {
    $files = glob($root . '/rotc/api/*.php') ?: [];
    foreach ($files as $file) {
        $source = file_get_contents($file);
        if (preg_match('/\\b' . preg_quote($legacy, '/') . '\\b/i', $source)) {
            fwrite(STDERR, "FAIL: legacy schema dependency {$legacy} found in " . basename($file) . ".\n"); exit(1);
        }
    }
}
$auth = $read('rotc/api/auth.php');
$app = $read('source-react/src/App.jsx');
if (strpos($auth, "'must_change_password' =>") === false || strpos($app, 'Temporary password reminder') === false) {
    fwrite(STDERR, "FAIL: temporary password reminders must not block the whole dashboard.\n"); exit(1);
}
$html = $read('source-react/index.html');
if (strpos($html, 'ADSSU ROTC V5.3') === false || strpos($html, 'V2.1') !== false) { fwrite(STDERR, "FAIL: application title must identify the current V5.3 release.\n"); exit(1); }
$xlsApi = $read('rotc/api/attendance-export-xls.php');
if (strpos($xlsApi, 'V2.1 migration') !== false) { fwrite(STDERR, "FAIL: legacy V2.1 error text remains in export API.\n"); exit(1); }
$apiJs = $read('source-react/src/api.js');
if (strpos($apiJs, 'refreshCsrfToken') === false || strpos($apiJs, 'csrfExpired') === false) {
    fwrite(STDERR, "FAIL: API CSRF retry support is missing.\n"); exit(1);
}
$nodeAuth = $read('server/routes/auth.js');
if (strpos($nodeAuth, 'Incorrect username or password.') === false || strpos($nodeAuth, 'legacy PHP system') !== false) { fwrite(STDERR, "FAIL: login error must use the concise credential message.\n"); exit(1); }
$passwords = $read('server/passwords.js');
if (strpos($passwords, 'TEMPORARY_PASSWORD_ALPHABET') === false || strpos($passwords, 'length: 10') === false) { fwrite(STDERR, "FAIL: temporary credentials must use the short easy-entry format.\n"); exit(1); }
$qrUi = $read('source-react/src/components/QRCode.jsx');
if (strpos($qrUi, 'displayLabel') === false || strpos($qrUi, 'makeQR(value)') === false) { fwrite(STDERR, "FAIL: QR label must not replace the signed QR payload.\n"); exit(1); }
$idCss = $read('source-react/src/index.css');
if (strpos($idCss, '.id-card-modal-backdrop') === false || strpos($idCss, 'overflow-y: auto') === false || strpos($idCss, '-webkit-overflow-scrolling: touch') === false) { fwrite(STDERR, "FAIL: mobile ID-card scrolling styles are missing.\n"); exit(1); }
$dashboard = $read('source-react/src/components/Dashboard.jsx');
$dashboardApi = $read('server/routes/dashboard.js');
if (strpos($dashboard, 'dashboard-online-pill') === false || strpos($dashboardApi, 'AS online_users') === false || strpos($dashboardApi, "INTERVAL '5 minutes'") === false) { fwrite(STDERR, "FAIL: active-user aggregate count is missing or not time-bounded.\n"); exit(1); }
echo "V5.3 feature integrity tests passed (V3 API, no known legacy query references, Excel/Word import, Middle Initial, officer endpoint, CSRF recovery).\n";
