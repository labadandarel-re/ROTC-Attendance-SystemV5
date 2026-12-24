<?php
require __DIR__ . '/../rotc/api/attendance-flow.php';

$cases = [
    [null, 'AUTO', 'IN'],
    ['IN', 'AUTO', 'OUT'],
    [null, 'IN', 'IN'],
    ['IN', 'OUT', 'OUT'],
    ['OUT', 'AUTO', null],
    ['OUT', 'IN', null],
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

echo "Attendance sequence tests passed (exactly one IN followed by one OUT; every further scan is rejected).\n";
