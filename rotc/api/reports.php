<?php
require __DIR__ . '/config.php';
$user = require_login('admin');
$pdo = db();
$from = trim((string)($_GET['from'] ?? ''));
$to = trim((string)($_GET['to'] ?? ''));
$sessionId = (int)($_GET['schedule_id'] ?? 0);
$platoonId = (int)($_GET['platoon_id'] ?? 0);
$status = trim((string)($_GET['status'] ?? ''));
$query = trim((string)($_GET['q'] ?? ''));
if ($from !== '' && !valid_date($from)) fail('Start date is invalid.');
if ($to !== '' && !valid_date($to)) fail('End date is invalid.');
if ($from !== '' && $to !== '' && $to < $from) fail('End date must not be earlier than start date.');
if ($status !== '' && !in_array(status_label($status), ['Present', 'Late', 'Absent', 'Excused'], true)) fail('Invalid attendance status.');

schema_require('attendance', ['id', 'session_id', 'cadet_id', 'status', 'method', 'first_in_at', 'last_out_at', 'correction_reason', 'corrected_at']);
schema_require('cadets', ['id', 'cadet_number', 'first_name', 'last_name', 'course', 'year_level']);
schema_require('training_sessions', ['id', 'title', 'activity_type', 'session_date', 'starts_at', 'ends_at', 'status']);
schema_require('session_roster', ['session_id', 'cadet_id', 'platoon_id_at_session']);
schema_require('platoons', ['id', 'name']);

$sql = "SELECT a.id AS attendance_id, a.session_id AS schedule_id, a.cadet_id, a.status, a.method,
               COALESCE(a.first_in_at, a.last_out_at) AS time_recorded, a.first_in_at, a.last_out_at,
               a.correction_reason, a.corrected_at,
               c.cadet_number AS student_id, c.first_name, c.last_name, c.course, c.year_level,
               p.name AS platoon_name, s.title AS activity_name, s.activity_type,
               s.session_date AS training_date, TIME(s.starts_at) AS start_time,
               TIME(s.ends_at) AS end_time, s.status AS session_status
        FROM attendance a
        JOIN cadets c ON c.id = a.cadet_id
        JOIN training_sessions s ON s.id = a.session_id
        LEFT JOIN session_roster sr ON sr.session_id = a.session_id AND sr.cadet_id = a.cadet_id
        LEFT JOIN platoons p ON p.id = sr.platoon_id_at_session
        WHERE 1=1";
$params = [];
if ($from !== '') { $sql .= ' AND s.session_date >= :from_date'; $params[':from_date'] = $from; }
if ($to !== '') { $sql .= ' AND s.session_date <= :to_date'; $params[':to_date'] = $to; }
if ($sessionId > 0) { $sql .= ' AND s.id = :session_id'; $params[':session_id'] = $sessionId; }
if ($platoonId > 0) { $sql .= ' AND sr.platoon_id_at_session = :platoon_id'; $params[':platoon_id'] = $platoonId; }
if ($status !== '') { $sql .= ' AND a.status = :status'; $params[':status'] = strtolower($status); }
if ($query !== '') {
    $sql .= ' AND (c.cadet_number LIKE :q1 OR c.first_name LIKE :q2 OR c.last_name LIKE :q3)';
    $like = '%' . $query . '%';
    $params[':q1'] = $like; $params[':q2'] = $like; $params[':q3'] = $like;
}
$sql .= ' ORDER BY s.session_date DESC, s.starts_at DESC, c.last_name, c.first_name LIMIT 10000';
$stmt = $pdo->prepare($sql);
$stmt->execute($params);
$rows = $stmt->fetchAll();
foreach ($rows as &$row) {
    $row['status'] = status_label($row['status']);
    $row['method'] = status_label($row['method']);
    $row['session_status'] = status_label($row['session_status']);
}
unset($row);

if (($_GET['action'] ?? '') === 'xls') {
    audit_event('report_excel_exported', 'report', null, ['rows' => count($rows)]);
    $escape = static fn($value): string => htmlspecialchars((string)($value ?? ''), ENT_XML1 | ENT_QUOTES, 'UTF-8');
    $columns = [
        'Training date' => 'training_date', 'Activity' => 'activity_name', 'Cadet number' => 'student_id',
        'Cadet name' => null, 'Course' => 'course', 'Year level' => 'year_level', 'Platoon' => 'platoon_name',
        'Status' => 'status', 'Method' => 'method', 'First IN' => 'first_in_at', 'Last OUT' => 'last_out_at',
        'Correction reason' => 'correction_reason', 'Corrected at' => 'corrected_at',
    ];
    $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
    $xml .= '<?mso-application progid="Excel.Sheet"?>' . "\n";
    $xml .= '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">';
    $xml .= '<Styles><Style ss:ID="title"><Font ss:Bold="1" ss:Size="14" ss:Color="#FFFFFF"/><Interior ss:Color="#244A35" ss:Pattern="Solid"/></Style><Style ss:ID="header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#4D713B" ss:Pattern="Solid"/></Style></Styles>';
    $xml .= '<Worksheet ss:Name="Attendance Report"><Table>';
    $xml .= '<Row><Cell ss:MergeAcross="' . (count($columns) - 1) . '" ss:StyleID="title"><Data ss:Type="String">ADSSU ROTC ATTENDANCE REPORT</Data></Cell></Row>';
    $xml .= '<Row><Cell><Data ss:Type="String">Generated (Asia/Manila)</Data></Cell><Cell ss:MergeAcross="' . (count($columns) - 2) . '"><Data ss:Type="String">' . $escape(date('Y-m-d h:i A')) . '</Data></Cell></Row><Row>';
    foreach (array_keys($columns) as $label) $xml .= '<Cell ss:StyleID="header"><Data ss:Type="String">' . $escape($label) . '</Data></Cell>';
    $xml .= '</Row>';
    foreach ($rows as $row) {
        $xml .= '<Row>';
        foreach ($columns as $field) {
            $value = $field === null ? trim((string)$row['last_name'] . ', ' . (string)$row['first_name']) : ($row[$field] ?? '');
            $xml .= '<Cell><Data ss:Type="String">' . $escape($value) . '</Data></Cell>';
        }
        $xml .= '</Row>';
    }
    $xml .= '</Table></Worksheet></Workbook>';
    while (ob_get_level() > 0) ob_end_clean();
    header('Content-Type: application/vnd.ms-excel; charset=utf-8');
    header('Content-Disposition: attachment; filename="ADSSU-ROTC-Filtered-Report-' . date('Ymd-His') . '.xls"');
    header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff');
    echo $xml; exit;
}
if (($_GET['action'] ?? '') === 'csv') {
    audit_event('report_csv_exported', 'report', null, ['rows' => count($rows)]);
    while (ob_get_level() > 0) ob_end_clean();
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="ADSSU-ROTC-Attendance-Report-' . date('Ymd-His') . '.csv"');
    $out = fopen('php://output', 'w'); fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, ['Training date', 'Activity', 'Cadet number', 'Cadet name', 'Course', 'Year', 'Platoon', 'Status', 'Method', 'First IN', 'Last OUT', 'Corrected at']);
    foreach ($rows as $row) {
        $fields = [$row['training_date'], $row['activity_name'], $row['student_id'], $row['last_name'] . ', ' . $row['first_name'], $row['course'], $row['year_level'], $row['platoon_name'], $row['status'], $row['method'], $row['first_in_at'], $row['last_out_at'], $row['corrected_at']];
        foreach ($fields as &$field) { $field = (string)($field ?? ''); if ($field !== '' && preg_match('/^[=+@\-]/', $field)) $field = "'" . $field; }
        unset($field); fputcsv($out, $fields);
    }
    fclose($out); exit;
}
$totals = ['Present' => 0, 'Late' => 0, 'Absent' => 0, 'Excused' => 0];
foreach ($rows as $row) { $label = status_label($row['status']); if (isset($totals[$label])) $totals[$label]++; }
respond(['success' => true, 'data' => $rows, 'totals' => $totals, 'row_count' => count($rows), 'filters' => ['from' => $from, 'to' => $to, 'schedule_id' => $sessionId, 'platoon_id' => $platoonId, 'status' => $status, 'q' => $query]]);
