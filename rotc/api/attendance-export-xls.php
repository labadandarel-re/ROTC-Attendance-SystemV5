<?php
require __DIR__ . '/config.php';
$user = require_login('admin');
require_once __DIR__ . '/attendance-export-workbook.php';
require_once __DIR__ . '/attendance-export-data.php';

$scheduleId = (int)($_GET['schedule_id'] ?? 0);
if ($scheduleId <= 0) fail('Select a training session before exporting Excel.');
$pdo = db();
try {
    $data = attendance_export_load_session_data($pdo, $scheduleId);
    $workbook = attendance_export_build_workbook($data['schedule'], $data['groups'], $data['events']);
} catch (Throwable $error) {
    error_log('ROTC Excel attendance export failed: ' . $error->getMessage());
    fail('The Excel workbook could not be created. Check the PHP error log and confirm the V5.1 database schema is installed.', 500);
}

audit_event('attendance_excel_exported', 'training_session', $scheduleId, ['groups' => count($data['groups']), 'events' => count($data['events'])]);
$activity = preg_replace('~[^A-Za-z0-9_-]+~', '-', (string)$data['schedule']['activity_name']);
$activity = trim((string)$activity, '-_') ?: 'Training';
$date = substr((string)$data['schedule']['training_date'], 0, 10);
$filename = 'ADSSU-ROTC-' . $activity . '-' . $date . '.xls';
while (ob_get_level() > 0) ob_end_clean();
header('Content-Type: application/vnd.ms-excel; charset=utf-8');
header('Content-Disposition: attachment; filename="' . $filename . '"');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
echo $workbook;
exit;
