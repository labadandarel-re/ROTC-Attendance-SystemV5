<?php
require_once __DIR__ . '/../rotc/api/attendance-export-docx.php';

$schedule = [
    'schedule_id' => 77,
    'activity_name' => 'Physical Fitness Training',
    'training_date' => '2026-11-28',
    'start_time' => '06:00:00',
    'end_time' => '09:00:00',
    'location' => 'ADSSU Gymnasium',
    'platoon_id' => null,
    'scheduled_platoon_name' => null,
];

$alphaRows = [];
$sampleCadets = [
    ['Dela Cruz', 'Juan'], ['Garcia', 'Ana'], ['Reyes', 'Jose'], ['Santos', 'Maria'],
    ['Abad', 'Juan'], ['Alcantara', 'Ramon'], ['Bautista', 'Mark'], ['Castro', 'Miguel'],
    ['Domingo', 'Angelo'], ['Flores', 'Christian'], ['Gonzales', 'Joshua'], ['Hernandez', 'Ryan'],
    ['Lopez', 'Gabriel'], ['Mendoza', 'Paolo'], ['Navarro', 'Daniel'], ['Perez', 'David'],
    ['Ramos', 'Jose'], ['Rivera', 'Kevin'], ['Torres', 'Antonio'],
];
foreach ($sampleCadets as $index => $name) {
    $status = $index < 3 ? 'Present' : ($index === 3 ? 'Late' : ($index === 18 ? 'Excused' : 'Absent'));
    $scanTime = $index < 4 ? sprintf('2026-11-28 06:%02d:00', [4, 6, 5, 34][$index]) : null;
    $alphaRows[] = [
        'student_id' => sprintf('2024-%04d', $index + 1), 'last_name' => $name[0], 'first_name' => $name[1],
        'course' => ['BSIT', 'BSA', 'BSED'][($index + 1) % 3], 'year_level' => ($index % 2) + 1,
        'method' => $index < 4 ? 'QR' : '', 'time_recorded' => $scanTime, 'first_qr_in' => $scanTime,
        'first_in' => $scanTime, 'last_out' => $index < 3 ? '2026-11-28 08:40:00' : null,
        'in_count' => $index < 4 ? 1 : 0, 'out_count' => $index < 3 ? 1 : 0, 'export_status' => $status,
    ];
}

$groups = [
    '1' => ['name' => 'Alpha', 'rows' => $alphaRows],
    '2' => [
        'name' => 'Bravo Platoon',
        'rows' => [[
            'student_id' => '2024-0003', 'first_name' => 'Jose', 'last_name' => 'Reyes',
            'course' => 'BSED', 'year_level' => 2, 'method' => '', 'time_recorded' => null,
            'first_qr_in' => null, 'first_in' => null, 'last_out' => null,
            'in_count' => 0, 'out_count' => 0, 'export_status' => 'Absent',
        ]],
    ],
    '3' => ['name' => 'Charlie', 'rows' => []],
];

$logoPath = __DIR__ . '/../rotc/adssu-rotc-logo-export.png';
$docx = attendance_export_build_docx($schedule, $groups, $logoPath);
if (substr($docx, 0, 2) !== 'PK') {
    fwrite(STDERR, "FAIL: output is not a DOCX ZIP package\n");
    exit(1);
}
foreach (['word/document.xml', 'word/styles.xml', 'word/media/adssu-rotc-logo-export.png'] as $requiredEntry) {
    if (strpos($docx, $requiredEntry) === false) {
        fwrite(STDERR, "FAIL: required Word package entry missing: {$requiredEntry}\n");
        exit(1);
    }
}
foreach (['TRAINING FORMATION ATTENDANCE SHEET', 'ALPHA PLATOON', 'BRAVO PLATOON', 'CHARLIE PLATOON', 'QR Time', 'Total Cadets: 19', 'Present: 3', 'Late: 1', 'Absent: 14', 'Excused: 1', 'Prepared by:', 'Checked by:'] as $requiredText) {
    if (strpos($docx, $requiredText) === false) {
        fwrite(STDERR, "FAIL: attendance sheet content missing: {$requiredText}\n");
        exit(1);
    }
}
if ($argc > 1 && file_put_contents($argv[1], $docx) === false) {
    fwrite(STDERR, "FAIL: could not write DOCX fixture\n");
    exit(1);
}
echo "PASS: Word attendance export fixture generated\n";
