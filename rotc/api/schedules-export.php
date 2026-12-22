<?php
require __DIR__ . '/config.php';
require_login('admin');
$pdo = db();
schema_require('training_sessions', ['id', 'title', 'session_date', 'starts_at', 'ends_at', 'location']);
schema_require('session_roster', ['session_id', 'cadet_id', 'platoon_id_at_session']);
schema_require('attendance', ['id', 'session_id', 'cadet_id']);
schema_require('platoons', ['id', 'name']);
$rows = $pdo->query(
    "SELECT s.id AS schedule_id, s.title AS activity_name, s.session_date AS training_date,
            s.starts_at AS start_time, s.ends_at AS end_time, s.location,
            COALESCE(GROUP_CONCAT(DISTINCT p.name ORDER BY p.name SEPARATOR ', '), 'All active cadets') AS platoon_name,
            COUNT(DISTINCT a.id) AS attendance_records
     FROM training_sessions s
     LEFT JOIN session_roster sr ON sr.session_id = s.id
     LEFT JOIN platoons p ON p.id = sr.platoon_id_at_session
     LEFT JOIN attendance a ON a.session_id = s.id
     GROUP BY s.id
     ORDER BY s.session_date ASC, s.starts_at ASC, s.id ASC"
)->fetchAll();
function xml_value($value) { return htmlspecialchars((string)($value ?? ''), ENT_XML1 | ENT_QUOTES, 'UTF-8'); }
function excel_cell($value, $type = 'String', $style = '') {
    $styleAttr = $style !== '' ? ' ss:StyleID="' . $style . '"' : '';
    return '<Cell' . $styleAttr . '><Data ss:Type="' . $type . '">' . xml_value($value) . '</Data></Cell>';
}
$xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . '<?mso-application progid="Excel.Sheet"?>' . "\n";
$xml .= '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles>';
$xml .= '<Style ss:ID="title"><Font ss:Bold="1" ss:Size="16" ss:Color="#FFFFFF"/><Interior ss:Color="#244A35" ss:Pattern="Solid"/><Alignment ss:Vertical="Center"/></Style>';
$xml .= '<Style ss:ID="meta"><Font ss:Italic="1" ss:Color="#53645A"/></Style>';
$xml .= '<Style ss:ID="header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#4D713B" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>';
$xml .= '<Style ss:ID="date"><NumberFormat ss:Format="yyyy-mm-dd"/></Style><Style ss:ID="time"><NumberFormat ss:Format="hh:mm"/></Style></Styles><Worksheet ss:Name="Training Schedules"><Table>';
foreach ([58,190,82,75,75,180,150,95] as $width) $xml .= '<Column ss:Width="' . $width . '"/>';
$xml .= '<Row ss:Height="30"><Cell ss:MergeAcross="7" ss:StyleID="title"><Data ss:Type="String">ADSSU ROTC TRAINING SCHEDULES</Data></Cell></Row>';
$xml .= '<Row ss:Height="20">' . excel_cell('Exported: ' . date('Y-m-d H:i:s') . ' Asia/Manila', 'String', 'meta') . '<Cell ss:MergeAcross="6" ss:StyleID="meta"><Data ss:Type="String">Saved training sessions and historical rosters.</Data></Cell></Row>';
$headers = ['Session ID', 'Activity', 'Training Date', 'Start Time', 'End Time', 'Location', 'Roster Platoons', 'Attendance Records'];
$xml .= '<Row ss:Height="24">'; foreach ($headers as $header) $xml .= excel_cell($header, 'String', 'header'); $xml .= '</Row>';
foreach ($rows as $row) {
    $xml .= '<Row>' . excel_cell($row['schedule_id'], 'Number') . excel_cell($row['activity_name']);
    $xml .= excel_cell(substr((string)$row['training_date'], 0, 10) . 'T00:00:00.000', 'DateTime', 'date');
    $xml .= excel_cell('1899-12-31T' . substr((string)$row['start_time'], 0, 8), 'DateTime', 'time');
    $xml .= excel_cell('1899-12-31T' . substr((string)$row['end_time'], 0, 8), 'DateTime', 'time');
    $xml .= excel_cell($row['location'] ?? '') . excel_cell($row['platoon_name']) . excel_cell($row['attendance_records'], 'Number') . '</Row>';
}
$xml .= '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>3</SplitHorizontal><TopRowBottomPane>3</TopRowBottomPane><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions></Worksheet></Workbook>';
while (ob_get_level() > 0) ob_end_clean();
header('Content-Type: application/vnd.ms-excel; charset=utf-8');
header('Content-Disposition: attachment; filename="ADSSU-ROTC-Training-Schedules.xls"');
header('Content-Length: ' . strlen($xml));
header('Cache-Control: no-store');
echo $xml; exit;
