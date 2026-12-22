<?php
require_once __DIR__ . '/../rotc/api/attendance-export-workbook.php';

$schedule = [
    'schedule_id' => 77,
    'activity_name' => 'Physical Fitness Training',
    'training_date' => '2026-11-28',
    'start_time' => '06:00:00',
    'end_time' => '08:00:00',
    'location' => 'ROTC Parade Ground',
    'platoon_id' => null,
    'scheduled_platoon_name' => null,
];

$groups = [
    '1' => [
        'name' => 'Alpha',
        'rows' => [[
            'student_id' => '2024-0012', 'first_name' => 'Jasmine', 'last_name' => 'Aquino',
            'course' => 'BSIT', 'year_level' => 2, 'method' => 'QR', 'time_recorded' => '2026-11-28 06:06:00',
            'first_qr_in' => '2026-11-28 06:06:00', 'first_in' => '2026-11-28 06:06:00', 'last_out' => '2026-11-28 07:45:00',
            'in_count' => 1, 'out_count' => 1, 'export_status' => 'Present',
        ]],
    ],
    '2' => [
        'name' => 'Bravo',
        'rows' => [[
            'student_id' => '2024-0005', 'first_name' => 'Mark', 'last_name' => 'Bautista',
            'course' => 'BSCRIM', 'year_level' => 1, 'method' => 'QR', 'time_recorded' => '2026-11-28 06:35:00',
            'first_qr_in' => '2026-11-28 06:35:00', 'first_in' => '2026-11-28 06:35:00', 'last_out' => null,
            'in_count' => 1, 'out_count' => 0, 'export_status' => 'Late',
        ]],
    ],
    '3' => ['name' => 'Charlie', 'rows' => [[
        'student_id' => '2024-0030', 'first_name' => 'Lina', 'last_name' => 'Rivera',
        'course' => 'BSIT', 'year_level' => 1, 'method' => 'Manual', 'time_recorded' => '2026-11-28 07:00:00',
        'first_qr_in' => null, 'first_in' => null, 'last_out' => null, 'in_count' => 0, 'out_count' => 0,
        'export_status' => 'Excused',
    ]]],
    'unassigned' => [
        'name' => 'Unassigned Cadets',
        'rows' => [
            [
                'student_id' => '2024-0009', 'first_name' => 'Daniel', 'last_name' => 'Castillo',
                'course' => 'BSIT', 'year_level' => 2, 'method' => '', 'time_recorded' => null,
                'first_in' => null, 'last_out' => null, 'in_count' => 0, 'out_count' => 0,
                'export_status' => 'Not Recorded',
            ],
            [
                'student_id' => '2024-0022', 'first_name' => 'Ethan', 'last_name' => 'Santos',
                'course' => 'BSIT', 'year_level' => 1, 'method' => '', 'time_recorded' => null,
                'first_in' => null, 'last_out' => null, 'in_count' => 0, 'out_count' => 0,
                'export_status' => 'Not Scheduled',
            ],
        ],
    ],
];

$events = [
    ['log_id' => 1, 'event_type' => 'IN', 'source' => 'QR', 'recorded_at' => '2026-11-28 06:06:00', 'student_id' => '2024-0012', 'first_name' => 'Jasmine', 'last_name' => 'Aquino', 'platoon_name' => 'Alpha'],
    ['log_id' => 2, 'event_type' => 'OUT', 'source' => 'QR', 'recorded_at' => '2026-11-28 07:45:00', 'student_id' => '2024-0012', 'first_name' => 'Jasmine', 'last_name' => 'Aquino', 'platoon_name' => 'Alpha'],
    ['log_id' => 3, 'event_type' => 'IN', 'source' => 'QR', 'recorded_at' => '2026-11-28 06:35:00', 'student_id' => '2024-0005', 'first_name' => 'Mark', 'last_name' => 'Bautista', 'platoon_name' => 'Bravo'],
];

$xml = attendance_export_build_workbook($schedule, $groups, $events);
if (strpos($xml, '<Worksheet ss:Name="Class Record">') === false) {
    fwrite(STDERR, "FAIL: Class Record worksheet missing\n");
    exit(1);
}
if (strpos($xml, 'PresentLateAbsent') !== false || strpos($xml, 'Actions') !== false) {
    fwrite(STDERR, "FAIL: UI dropdown/actions leaked into export\n");
    exit(1);
}
if (strpos($xml, '<Data ss:Type="String">6:06 AM</Data>') === false || strpos($xml, '<Data ss:Type="String">7:45 AM</Data>') === false) {
    fwrite(STDERR, "FAIL: separate IN/OUT times missing\n");
    exit(1);
}
if (strpos($xml, 'Excused') === false || strpos($xml, 'Excused: 1') === false) {
    fwrite(STDERR, "FAIL: Excused status and count are missing from workbook\n");
    exit(1);
}
if (strpos($xml, 'TRAINING FORMATION ATTENDANCE SHEET') === false
    || strpos($xml, 'QR Time Recorded') === false
    || strpos($xml, 'ALPHA PLATOON') === false
    || strpos($xml, 'Prepared by:') === false
    || strpos($xml, 'Checked by:') === false) {
    fwrite(STDERR, "FAIL: printable platoon attendance layout is incomplete\n");
    exit(1);
}
if ($argc > 1) {
    if (file_put_contents($argv[1], $xml) === false) {
        fwrite(STDERR, "FAIL: could not write workbook fixture\n");
        exit(1);
    }
}
echo "PASS: transfer-ready class record workbook fixture generated\n";
