<?php
require __DIR__ . '/config.php';
require_once __DIR__ . '/attendance-export-workbook.php';
require_once __DIR__ . '/attendance-export-docx.php';
require_login('admin');

$pdo = db();
$scheduleId = isset($_GET['schedule_id']) ? (int)$_GET['schedule_id'] : 0;
if ($scheduleId <= 0) fail('Select a training session before exporting attendance.');
require_once __DIR__ . '/attendance-export-data.php';
$exportData = attendance_export_load_session_data($pdo, $scheduleId);
$schedule = $exportData['schedule'];
$groups = $exportData['groups'];
if (!$groups) $groups = [['name' => 'No Cadets in Saved Roster', 'rows' => []]];

$logoPath = __DIR__ . '/../adssu-rotc-logo-export.png';
try {
    $docx = attendance_export_build_docx($schedule, $groups, $logoPath);
} catch (Throwable $error) {
    error_log('ROTC Word attendance export failed: ' . $error->getMessage());
    fail('The Word attendance document could not be created. Check the PHP error log and make sure the ROTC project files are installed completely.', 500);
}

$formationName = (string)$schedule['activity_name'];
$trainingDate = substr((string)$schedule['training_date'], 0, 10);
$unicodeBaseName = preg_replace('~[\\\\/:*?"<>|\x00-\x1F]~u', '-', $formationName);
$unicodeBaseName = trim(preg_replace('/\s+/u', '-', (string)$unicodeBaseName), '-_.');
if ($unicodeBaseName === '') $unicodeBaseName = 'Training-Formation';
$asciiBaseName = preg_replace('/[^A-Za-z0-9_-]+/', '-', $unicodeBaseName);
$asciiBaseName = trim($asciiBaseName, '-_');
if ($asciiBaseName === '') $asciiBaseName = 'Training-Formation';
$unicodeFilename = 'ROTC-Attendance-' . $unicodeBaseName . '-' . $trainingDate . '.docx';
$filename = 'ROTC-Attendance-' . $asciiBaseName . '-' . $trainingDate . '.docx';

while (ob_get_level() > 0) ob_end_clean();
header('Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document');
header('Content-Disposition: attachment; filename="' . $filename . '"; filename*=UTF-8\'\'' . rawurlencode($unicodeFilename));
header('Content-Length: ' . strlen($docx));
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
echo $docx;
exit;
