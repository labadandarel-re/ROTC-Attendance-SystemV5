<?php
$root = dirname(__DIR__);
$ui = file_get_contents($root . '/source-react/src/components/Schedules.jsx');
$api = file_get_contents($root . '/server/routes/schedules.js');
$checks = [
    'Open sessions show an Edit action' =>
        str_contains($ui, "s.session_status === 'Open'") &&
        str_contains($ui, "onClick={() => startEdit(s)}>Edit</button>"),
    'Edit action loads the existing session ID and values' =>
        str_contains($ui, 'setEditingId(s.schedule_id)') &&
        str_contains($ui, 'attendance_open_time: String(s.attendance_open_time'),
    'API permits edits only for scheduled or open sessions' =>
        str_contains($api, "['scheduled','open'].includes(result.rows[0].status)"),
    'API blocks changes after attendance activity exists' =>
        str_contains($api, 'attendance_events WHERE session_id=$1') &&
        str_contains($api, 'attendance WHERE session_id=$1') &&
        str_contains($api, 'attendance activity. Its settings and roster are locked'),
    'Closed and cancelled sessions remain locked' =>
        str_contains($api, 'Closed and cancelled sessions are locked.'),
];
$failed = false;
foreach ($checks as $label => $ok) {
    echo ($ok ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    if (!$ok) $failed = true;
}
if ($failed) exit(1);
echo "Training session edit checks passed.\n";
