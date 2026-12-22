<?php
require __DIR__ . '/../rotc/api/attendance-flow.php';

$cases = [
    [null, 'AUTO', 'IN'],
    ['IN', 'AUTO', 'OUT'],
    ['OUT', 'AUTO', 'IN'],
    [null, 'IN', 'IN'],
    ['OUT', 'IN', 'IN'],
    ['IN', 'OUT', 'OUT'],
    ['OUT', 'OUT', null],
    [null, 'OUT', null],
    ['IN', 'IN', null],
    [null, 'Present', 'IN'], // compatibility with older bundled UI
    [null, 'Late', 'IN'],
];

foreach ($cases as [$last, $requested, $expected]) {
    try {
        $actual = resolve_attendance_direction($last, $requested);
        if ($expected === null || $actual !== $expected) {
            fwrite(STDERR, "FAIL: last=" . var_export($last, true) . " requested=$requested expected=" . var_export($expected, true) . " got=$actual\n");
            exit(1);
        }
    } catch (AttendanceTransitionException $error) {
        if ($expected !== null) {
            fwrite(STDERR, "FAIL: unexpected rejection for last=" . var_export($last, true) . " requested=$requested: {$error->getMessage()}\n");
            exit(1);
        }
    }
}

echo "Attendance sequence tests passed (IN -> OUT -> IN -> OUT, invalid transitions rejected).\n";
