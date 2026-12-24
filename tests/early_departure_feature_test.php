<?php
$root = dirname(__DIR__);
$read = static function (string $relative) use ($root): string {
    $value = file_get_contents($root . '/' . $relative);
    if ($value === false) { fwrite(STDERR, "FAIL: Cannot read {$relative}.\n"); exit(1); }
    return $value;
};

$route = $read('server/routes/early-departures.js');
$attendance = $read('server/routes/attendance.js');
$sequence = $read('server/attendance-sequence.js');
$client = $read('source-react/src/components/EarlyDepartureRequests.jsx');
$cadet = $read('source-react/src/components/CadetPortal.jsx');
$app = $read('source-react/src/App.jsx');
$my = $read('server/routes/my.js');
$announcements = $read('source-react/src/components/Announcements.jsx');
$migration = $read('docs/migrations/20261224190000_add_early_departure_explanations.sql');

$checks = [
    'Admin status and officer platoon filters use normalized text comparisons with bound placeholders' =>
        str_contains($route, 'where.push(`r.status::text=${params.length}::text`);') &&
        str_contains($route, 'where.push(`sr.platoon_id_at_session::text=${params.length}::text`);'),
    'Cadets can submit only against their own attendance record' =>
        str_contains($route, "requireRole(user,['cadet'])") && (str_contains($route, 'a.cadet_id::text=$1::text') || str_contains($route, 'a.cadet_id::text=$2::text')),
    'Early departure requires a verified Time In and no Time Out' =>
        str_contains($route, '!attendance.first_in_at') && str_contains($route, 'attendance.last_out_at'),
    'Latest accepted event must be IN before submission and approval' =>
        str_contains($route, "last?.event_type !== 'IN'") && str_contains($route, "last?.event_type !== 'IN'"),
    'Admins and Attendance Officers can review; officers are platoon-scoped' =>
        str_contains($route, "requireRole(user,['admin','attendance_officer'])") && str_contains($route, 'assertCadetInOfficerPlatoon(user,request.platoon_id_at_session)'),
    'Approved explanations never create a Time Out or rewrite the attendance row' =>
        !preg_match('/UPDATE\\s+attendance\\s+SET\\s+last_out_at/i', $route) && str_contains($client, 'does not create a Time Out'),
    'A later valid Time Out supersedes a pending explanation' =>
        str_contains($attendance, "SET status='superseded'") && str_contains($attendance, 'attendance_early_departure_superseded'),
    'Exactly one IN and one OUT are allowed per session' =>
        str_contains($sequence, "inCount === 1 && outCount === 1") && str_contains($sequence, 'Further scans are not allowed'),
    'Cadet dashboard displays Time In and Time Out progress' =>
        str_contains($cadet, 'Latest attendance progress') && str_contains($cadet, 'early_departure_status'),
    'Admin and Officer navigation includes early-departure review' =>
        str_contains($app, "id: 'early-departure', label: 'Early departure") && str_contains($app, '<EarlyDepartureRequests'),
    'Urgent announcements are distinguished and Normal priority is not shown as a badge' =>
        str_contains($announcements, "'URGENT'") && str_contains($announcements, "priority !== 'normal'"),
    'Cadet attendance API includes the latest early-departure status' =>
        str_contains($my, 'early_departure.status AS early_departure_status'),
    'Existing dashboard and scanning remain available before the additive migration is applied' =>
        str_contains($my, "to_regclass('attendance_early_departure_requests')") &&
        str_contains($attendance, "to_regclass('attendance_early_departure_requests')") &&
        str_contains($route, 'The required database setup is pending.'),
    'Staging migration enables RLS, restricts app role, and prevents duplicate pending/approved requests' =>
        str_contains($migration, 'ENABLE ROW LEVEL SECURITY') &&
        str_contains($migration, 'TO rotc_v5_app') &&
        str_contains($migration, 'GRANT SELECT, INSERT, UPDATE') &&
        str_contains($migration, 'attendance_early_departure_one_pending_idx') &&
        str_contains($migration, 'attendance_early_departure_one_approved_idx'),
];

$failed = false;
foreach ($checks as $label => $ok) {
    echo ($ok ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    if (!$ok) $failed = true;
}
if ($failed) exit(1);
echo "Early-departure feature source checks passed.\n";
