<?php
/**
 * Build the Excel 2003 SpreadsheetML workbook for one ROTC training formation.
 * This file is intentionally database-independent so the workbook layout can
 * be tested with fixtures without connecting to a live XAMPP database.
 */

function attendance_export_xml_escape($value) {
    $value = (string)($value ?? '');
    $clean = preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $value);
    if ($clean !== null) $value = $clean;
    return htmlspecialchars($value, ENT_XML1 | ENT_QUOTES, 'UTF-8');
}

function attendance_export_cell($value, $type = 'String', $style = '') {
    $styleAttr = $style !== '' ? ' ss:StyleID="' . attendance_export_xml_escape($style) . '"' : '';
    return '<Cell' . $styleAttr . '><Data ss:Type="' . attendance_export_xml_escape($type) . '">' . attendance_export_xml_escape($value) . '</Data></Cell>';
}

function attendance_export_character_slice($value, $start, $length) {
    $characters = preg_split('//u', (string)$value, -1, PREG_SPLIT_NO_EMPTY);
    if ($characters !== false) return implode('', array_slice($characters, $start, $length));
    return substr((string)$value, $start, $length);
}

function attendance_export_sheet_name($name, &$usedNames) {
    $name = preg_replace('/[\\\\\/\?\*\[\]:]/u', ' ', (string)$name);
    $name = trim(preg_replace('/\s+/u', ' ', $name));
    if ($name === '') $name = 'Platoon';
    $base = attendance_export_character_slice($name, 0, 31);
    $candidate = $base;
    $suffix = 2;
    $used = array_map('strtolower', $usedNames);
    while (in_array(strtolower($candidate), $used, true)) {
        $tail = ' ' . $suffix++;
        $maxLength = 31 - strlen($tail);
        $prefix = attendance_export_character_slice($base, 0, $maxLength);
        $candidate = $prefix . $tail;
    }
    $usedNames[] = $candidate;
    return $candidate;
}

function attendance_export_full_datetime($value) {
    if (!$value) return '';
    $timestamp = strtotime((string)$value);
    return $timestamp ? date('Y-m-d h:i A', $timestamp) : (string)$value;
}

function attendance_export_time_only($value) {
    if (!$value) return '';
    $timestamp = strtotime((string)$value);
    return $timestamp ? date('g:i A', $timestamp) : (string)$value;
}

function attendance_export_qr_time($cadet) {
    $loggedQrTime = attendance_export_time_only($cadet['first_qr_in'] ?? null);
    if ($loggedQrTime !== '') return $loggedQrTime;
    // Compatibility with older records created before the IN/OUT event log.
    if (strtolower((string)($cadet['method'] ?? '')) === 'qr') {
        return attendance_export_time_only($cadet['time_recorded'] ?? null);
    }
    return '';
}

function attendance_export_print_status_style($status) {
    switch (strtolower(trim((string)$status))) {
        case 'present': return 'printPresent';
        case 'late': return 'printLate';
        case 'absent': return 'printAbsent';
        default: return 'printStatus';
    }
}

function attendance_export_build_workbook($schedule, $groups, $events) {
    $summaryRows = [];
    $totals = [
        'cadets' => 0,
        'Present' => 0,
        'Late' => 0,
        'Absent' => 0,
        'Excused' => 0,
        'Not Recorded' => 0,
        'Not Scheduled' => 0,
    ];

    foreach ($groups as $group) {
        $counts = [
            'cadets' => count($group['rows']),
            'Present' => 0,
            'Late' => 0,
            'Absent' => 0,
            'Excused' => 0,
            'Not Recorded' => 0,
            'Not Scheduled' => 0,
        ];
        foreach ($group['rows'] as $cadet) {
            $status = $cadet['export_status'] ?? 'Not Recorded';
            if (isset($counts[$status])) $counts[$status]++;
        }
        foreach ($totals as $key => $value) $totals[$key] += $counts[$key];
        $summaryRows[] = ['name' => $group['name']] + $counts;
    }

    $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
    $xml .= '<?mso-application progid="Excel.Sheet"?>' . "\n";
    $xml .= '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">';
    $xml .= '<Styles>';
    $xml .= '<Style ss:ID="title"><Font ss:Bold="1" ss:Size="16" ss:Color="#FFFFFF"/><Interior ss:Color="#244A35" ss:Pattern="Solid"/><Alignment ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="meta"><Font ss:Italic="1" ss:Color="#53645A"/><Alignment ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#4D713B" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#25382A"/></Borders></Style>';
    $xml .= '<Style ss:ID="number"><NumberFormat ss:Format="0"/></Style>';
    $xml .= '<Style ss:ID="status"><Font ss:Bold="1"/></Style>';
    $xml .= '<Style ss:ID="institution"><Font ss:Bold="1" ss:Size="14" ss:Color="#1D2920"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="institutionSub"><Font ss:Bold="1" ss:Size="10" ss:Color="#1D2920"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="printTitle"><Font ss:Bold="1" ss:Size="15" ss:Color="#203D5B"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="printSubTitle"><Font ss:Bold="1" ss:Size="13" ss:Color="#111111"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="printMeta"><Font ss:Size="10" ss:Color="#333333"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="platoonTitle"><Font ss:Bold="1" ss:Size="15" ss:Color="#203D5B"/><Alignment ss:Horizontal="Left" ss:Vertical="Center"/></Style>';
    $xml .= '<Style ss:ID="printHeader"><Font ss:Bold="1" ss:Size="10" ss:Color="#FFFFFF"/><Interior ss:Color="#203D67" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/><Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#333333"/><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#333333"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#333333"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#333333"/></Borders></Style>';
    $xml .= '<Style ss:ID="printCell"><Font ss:Size="10" ss:Color="#111111"/><Alignment ss:Vertical="Center"/><Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/></Borders></Style>';
    $xml .= '<Style ss:ID="printCenter"><Font ss:Size="10" ss:Color="#111111"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/></Borders></Style>';
    $xml .= '<Style ss:ID="printPresent"><Font ss:Bold="1" ss:Size="10" ss:Color="#27633E"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/></Borders></Style>';
    $xml .= '<Style ss:ID="printLate"><Font ss:Bold="1" ss:Size="10" ss:Color="#8C3535"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/></Borders></Style>';
    $xml .= '<Style ss:ID="printAbsent"><Font ss:Bold="1" ss:Size="10" ss:Color="#8C3535"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/></Borders></Style>';
    $xml .= '<Style ss:ID="printStatus"><Font ss:Bold="1" ss:Size="10" ss:Color="#333333"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/></Borders></Style>';
    $xml .= '<Style ss:ID="printTotals"><Font ss:Bold="1" ss:Size="10" ss:Color="#182B40"/><Alignment ss:Vertical="Center"/></Style>';
    $xml .= '</Styles>';

    $formationName = (string)($schedule['activity_name'] ?? 'Training Formation');
    $trainingDate = substr((string)($schedule['training_date'] ?? ''), 0, 10);
    $timeRange = substr((string)($schedule['start_time'] ?? ''), 0, 5) . ' - ' . substr((string)($schedule['end_time'] ?? ''), 0, 5);
    $scope = (string)($schedule['export_scope_label'] ?? ((($schedule['platoon_id'] ?? null) === null) ? 'All platoons' : ('Scheduled for ' . (($schedule['scheduled_platoon_name'] ?? '') ?: 'one platoon'))));
    $usedSheetNames = ['Summary', 'Class Record', 'IN OUT Log'];

    // Summary worksheet.
    $xml .= '<Worksheet ss:Name="Summary"><Table>';
    foreach ([180, 70, 70, 70, 70, 70, 100, 100] as $width) $xml .= '<Column ss:Width="' . $width . '"/>';
    $xml .= '<Row ss:Height="30"><Cell ss:MergeAcross="7" ss:StyleID="title"><Data ss:Type="String">ADSSU ROTC FORMATION ATTENDANCE</Data></Cell></Row>';
    $xml .= '<Row ss:Height="21">' . attendance_export_cell('Training formation: ' . $formationName, 'String', 'meta') . '<Cell ss:MergeAcross="6" ss:StyleID="meta"><Data ss:Type="String">Training date: ' . attendance_export_xml_escape($trainingDate) . ' | Time: ' . attendance_export_xml_escape($timeRange) . '</Data></Cell></Row>';
    $xml .= '<Row ss:Height="20">' . attendance_export_cell('Location: ' . (($schedule['location'] ?? '') ?: 'Not specified'), 'String', 'meta') . '<Cell ss:MergeAcross="6" ss:StyleID="meta"><Data ss:Type="String">Scope: ' . attendance_export_xml_escape($scope) . '</Data></Cell></Row>';
    $xml .= '<Row ss:Height="20">' . attendance_export_cell('Exported: ' . date('Y-m-d h:i A') . ' Asia/Manila', 'String', 'meta') . '<Cell ss:MergeAcross="6" ss:StyleID="meta"><Data ss:Type="String">A Class Record sheet, full IN/OUT log, and one sheet per platoon are included.</Data></Cell></Row>';
    $xml .= '<Row ss:Height="8"></Row>';
    $summaryHeaders = ['Platoon', 'Cadets', 'Present', 'Late', 'Absent', 'Excused', 'Not Recorded', 'Not Scheduled'];
    $xml .= '<Row ss:Height="24">';
    foreach ($summaryHeaders as $header) $xml .= attendance_export_cell($header, 'String', 'header');
    $xml .= '</Row>';
    foreach ($summaryRows as $row) {
        $xml .= '<Row>' . attendance_export_cell($row['name']);
        foreach (['cadets', 'Present', 'Late', 'Absent', 'Excused', 'Not Recorded', 'Not Scheduled'] as $key) $xml .= attendance_export_cell($row[$key], 'Number', 'number');
        $xml .= '</Row>';
    }
    $xml .= '<Row ss:Height="22">' . attendance_export_cell('TOTAL', 'String', 'header');
    foreach (['cadets', 'Present', 'Late', 'Absent', 'Excused', 'Not Recorded', 'Not Scheduled'] as $key) $xml .= attendance_export_cell($totals[$key], 'Number', 'header');
    $xml .= '</Row>';
    $xml .= '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>5</SplitHorizontal><TopRowBottomPane>5</TopRowBottomPane><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions></Worksheet>';

    // Transfer-ready one-row-per-cadet sheet. Each field occupies its own cell.
    $classHeaders = ['No.', 'Student ID', 'Last Name', 'First Name', 'Course', 'Year Level', 'Platoon', 'Training Formation', 'Training Date', 'QR Time Recorded', 'IN Time', 'OUT Time', 'Attendance Status', 'IN Scan Count', 'OUT Scan Count', 'Attendance Method'];
    $xml .= '<Worksheet ss:Name="Class Record"><Table>';
    foreach ([42, 100, 105, 105, 105, 65, 100, 160, 90, 95, 85, 85, 115, 75, 75, 110] as $width) $xml .= '<Column ss:Width="' . $width . '"/>';
    $xml .= '<Row ss:Height="30"><Cell ss:MergeAcross="15" ss:StyleID="title"><Data ss:Type="String">' . attendance_export_xml_escape($formationName) . ' - CLASS RECORD</Data></Cell></Row>';
    $xml .= '<Row ss:Height="20">' . attendance_export_cell('Training date: ' . $trainingDate, 'String', 'meta') . '<Cell ss:MergeAcross="14" ss:StyleID="meta"><Data ss:Type="String">QR Time Recorded shows the first QR IN scan. IN Time shows the first IN scan. OUT Time shows the last OUT scan. See IN OUT Log for every scan.</Data></Cell></Row>';
    $xml .= '<Row ss:Height="20">' . attendance_export_cell('Training time: ' . $timeRange, 'String', 'meta') . '<Cell ss:MergeAcross="14" ss:StyleID="meta"><Data ss:Type="String">Each status cell contains one selected attendance status, not the dropdown choices.</Data></Cell></Row>';
    $xml .= '<Row ss:Height="8"></Row><Row ss:Height="24">';
    foreach ($classHeaders as $header) $xml .= attendance_export_cell($header, 'String', 'header');
    $xml .= '</Row>';
    $classRecordNumber = 1;
    $hasClassRows = false;
    foreach ($groups as $group) {
        foreach ($group['rows'] as $cadet) {
            $hasClassRows = true;
            $xml .= '<Row>';
            $xml .= attendance_export_cell($classRecordNumber++, 'Number', 'number');
            $xml .= attendance_export_cell($cadet['student_id'] ?? '');
            $xml .= attendance_export_cell($cadet['last_name'] ?? '');
            $xml .= attendance_export_cell($cadet['first_name'] ?? '');
            $xml .= attendance_export_cell($cadet['course'] ?? '');
            $xml .= attendance_export_cell($cadet['year_level'] ?? '', 'Number', 'number');
            $xml .= attendance_export_cell($group['name']);
            $xml .= attendance_export_cell($formationName);
            $xml .= attendance_export_cell($trainingDate);
            $xml .= attendance_export_cell(attendance_export_qr_time($cadet));
            $xml .= attendance_export_cell(attendance_export_time_only($cadet['first_in'] ?? null));
            $xml .= attendance_export_cell(attendance_export_time_only($cadet['last_out'] ?? null));
            $xml .= attendance_export_cell($cadet['export_status'] ?? 'Not Recorded', 'String', 'status');
            $xml .= attendance_export_cell((int)($cadet['in_count'] ?? 0), 'Number', 'number');
            $xml .= attendance_export_cell((int)($cadet['out_count'] ?? 0), 'Number', 'number');
            $xml .= attendance_export_cell($cadet['method'] ?? '');
            $xml .= '</Row>';
        }
    }
    if (!$hasClassRows) {
        $xml .= '<Row><Cell ss:MergeAcross="15"><Data ss:Type="String">No cadets were found for this training formation.</Data></Cell></Row>';
    }
    $xml .= '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>4</SplitHorizontal><TopRowBottomPane>4</TopRowBottomPane><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions></Worksheet>';

    // Full chronological event log. Repeated IN and OUT cycles are not collapsed.
    $xml .= '<Worksheet ss:Name="IN OUT Log"><Table>';
    foreach ([45, 110, 105, 170, 75, 145, 80] as $width) $xml .= '<Column ss:Width="' . $width . '"/>';
    $xml .= '<Row ss:Height="30"><Cell ss:MergeAcross="6" ss:StyleID="title"><Data ss:Type="String">' . attendance_export_xml_escape($formationName) . ' - FULL IN/OUT EVENT LOG</Data></Cell></Row>';
    $xml .= '<Row ss:Height="20">' . attendance_export_cell('Training date: ' . $trainingDate, 'String', 'meta') . '<Cell ss:MergeAcross="5" ss:StyleID="meta"><Data ss:Type="String">All recorded IN and OUT events for this formation.</Data></Cell></Row>';
    $eventHeaders = ['No.', 'Platoon', 'Student ID', 'Cadet Name', 'Event', 'Recorded At', 'Source'];
    $xml .= '<Row ss:Height="24">';
    foreach ($eventHeaders as $header) $xml .= attendance_export_cell($header, 'String', 'header');
    $xml .= '</Row>';
    if (count($events) === 0) {
        $xml .= '<Row><Cell ss:MergeAcross="6"><Data ss:Type="String">No IN/OUT events have been recorded for this formation.</Data></Cell></Row>';
    } else {
        $eventNumber = 1;
        foreach ($events as $event) {
            $xml .= '<Row>';
            $xml .= attendance_export_cell($eventNumber++, 'Number', 'number');
            $xml .= attendance_export_cell($event['platoon_name'] ?: 'Unassigned');
            $xml .= attendance_export_cell($event['student_id']);
            $xml .= attendance_export_cell(trim($event['last_name'] . ', ' . $event['first_name']));
            $xml .= attendance_export_cell($event['event_type'], 'String', 'status');
            $xml .= attendance_export_cell(attendance_export_full_datetime($event['recorded_at']));
            $xml .= attendance_export_cell($event['source']);
            $xml .= '</Row>';
        }
    }
    $xml .= '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>2</SplitHorizontal><TopRowBottomPane>2</TopRowBottomPane><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions></Worksheet>';

    // Print-ready attendance sheet for each platoon, following the supplied paper form.
    // The detailed Class Record and full IN/OUT Log above retain the complete data.
    foreach ($groups as $group) {
        $sheetName = attendance_export_sheet_name($group['name'], $usedSheetNames);
        $displayPlatoon = strtoupper(trim((string)$group['name']));
        if (stripos($displayPlatoon, 'PLATOON') === false) $displayPlatoon .= ' PLATOON';
        $printHeaders = ['No.', 'Student ID', 'Cadet Name', 'Course / Year', 'QR Time Recorded', 'IN Time', 'OUT Time', 'Status'];
        $groupCounts = ['Present' => 0, 'Late' => 0, 'Absent' => 0, 'Excused' => 0, 'Not Recorded' => 0, 'Not Scheduled' => 0];
        foreach ($group['rows'] as $cadet) {
            $status = $cadet['export_status'] ?? 'Not Recorded';
            if (isset($groupCounts[$status])) $groupCounts[$status]++;
        }

        $xml .= '<Worksheet ss:Name="' . attendance_export_xml_escape($sheetName) . '"><Table>';
        foreach ([38, 105, 175, 100, 110, 85, 85, 90] as $width) $xml .= '<Column ss:Width="' . $width . '"/>';
        $xml .= '<Row ss:Height="26"><Cell ss:MergeAcross="7" ss:StyleID="institution"><Data ss:Type="String">AGUSAN DEL SUR STATE UNIVERSITY</Data></Cell></Row>';
        $xml .= '<Row ss:Height="20"><Cell ss:MergeAcross="7" ss:StyleID="institutionSub"><Data ss:Type="String">DEPARTMENT OF MILITARY SCIENCE AND TACTICS</Data></Cell></Row>';
        $xml .= '<Row ss:Height="19"><Cell ss:MergeAcross="7" ss:StyleID="institutionSub"><Data ss:Type="String">ADSSU ROTC UNIT | San Francisco, Agusan del Sur</Data></Cell></Row>';
        $xml .= '<Row ss:Height="8"></Row>';
        $xml .= '<Row ss:Height="24"><Cell ss:MergeAcross="7" ss:StyleID="printTitle"><Data ss:Type="String">ADSSU ROTC</Data></Cell></Row>';
        $xml .= '<Row ss:Height="24"><Cell ss:MergeAcross="7" ss:StyleID="printSubTitle"><Data ss:Type="String">TRAINING FORMATION ATTENDANCE SHEET</Data></Cell></Row>';
        $metaOne = 'Training formation: ' . $formationName . ' | Date: ' . $trainingDate . ' | Time: ' . $timeRange;
        $metaTwo = 'Location: ' . (($schedule['location'] ?? '') ?: 'Not specified') . ' | Export scope: ' . $scope;
        $xml .= '<Row ss:Height="21"><Cell ss:MergeAcross="7" ss:StyleID="printMeta"><Data ss:Type="String">' . attendance_export_xml_escape($metaOne) . '</Data></Cell></Row>';
        $xml .= '<Row ss:Height="21"><Cell ss:MergeAcross="7" ss:StyleID="printMeta"><Data ss:Type="String">' . attendance_export_xml_escape($metaTwo) . '</Data></Cell></Row>';
        $xml .= '<Row ss:Height="7"></Row>';
        $xml .= '<Row ss:Height="26"><Cell ss:MergeAcross="7" ss:StyleID="platoonTitle"><Data ss:Type="String">' . attendance_export_xml_escape($displayPlatoon) . '</Data></Cell></Row>';
        $xml .= '<Row ss:Height="30">';
        foreach ($printHeaders as $header) $xml .= attendance_export_cell($header, 'String', 'printHeader');
        $xml .= '</Row>';

        if (count($group['rows']) === 0) {
            $xml .= '<Row ss:Height="22"><Cell ss:MergeAcross="7" ss:StyleID="printCell"><Data ss:Type="String">No cadets are currently assigned to this platoon.</Data></Cell></Row>';
        } else {
            $index = 1;
            foreach ($group['rows'] as $cadet) {
                $courseYear = trim((string)($cadet['course'] ?? ''));
                $yearLevel = trim((string)($cadet['year_level'] ?? ''));
                if ($yearLevel !== '') $courseYear .= ($courseYear !== '' ? ' / ' : '') . $yearLevel;
                $cadetName = trim((string)($cadet['last_name'] ?? '') . ', ' . (string)($cadet['first_name'] ?? ''), ' ,');
                $status = $cadet['export_status'] ?? 'Not Recorded';
                $xml .= '<Row ss:Height="19">';
                $xml .= attendance_export_cell($index++, 'Number', 'printCenter');
                $xml .= attendance_export_cell($cadet['student_id'] ?? '', 'String', 'printCenter');
                $xml .= attendance_export_cell($cadetName, 'String', 'printCell');
                $xml .= attendance_export_cell($courseYear, 'String', 'printCenter');
                $xml .= attendance_export_cell(attendance_export_qr_time($cadet), 'String', 'printCenter');
                $xml .= attendance_export_cell(attendance_export_time_only($cadet['first_in'] ?? null), 'String', 'printCenter');
                $xml .= attendance_export_cell(attendance_export_time_only($cadet['last_out'] ?? null), 'String', 'printCenter');
                $xml .= attendance_export_cell($status, 'String', attendance_export_print_status_style($status));
                $xml .= '</Row>';
            }
        }

        $summaryParts = [
            'Total Cadets: ' . count($group['rows']),
            'Present: ' . $groupCounts['Present'],
            'Late: ' . $groupCounts['Late'],
            'Absent: ' . $groupCounts['Absent'],
            'Excused: ' . $groupCounts['Excused'],
            'Not Recorded: ' . $groupCounts['Not Recorded'],
        ];
        if ($groupCounts['Not Scheduled'] > 0) $summaryParts[] = 'Not Scheduled: ' . $groupCounts['Not Scheduled'];
        $summaryText = implode('   |   ', $summaryParts);
        $xml .= '<Row ss:Height="24"><Cell ss:MergeAcross="7" ss:StyleID="printTotals"><Data ss:Type="String">' . attendance_export_xml_escape($summaryText) . '</Data></Cell></Row>';
        $xml .= '<Row ss:Height="16"></Row>';
        $xml .= '<Row ss:Height="27"><Cell ss:MergeAcross="3"><Data ss:Type="String">Prepared by: __________________________________</Data></Cell><Cell ss:Index="6" ss:MergeAcross="2"><Data ss:Type="String">Checked by: ________________________________</Data></Cell></Row>';
        $xml .= '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><PageSetup><Layout x:Orientation="Landscape"/><PageMargins x:Bottom="0.35" x:Left="0.25" x:Right="0.25" x:Top="0.35"/></PageSetup><FitToPage/><Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight></Print><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions></Worksheet>';
    }

    $xml .= '</Workbook>';
    return $xml;
}
