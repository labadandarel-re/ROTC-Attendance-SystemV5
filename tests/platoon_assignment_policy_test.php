<?php
$api = file_get_contents(__DIR__ . '/../rotc/api/cadets.php');
$ui = file_get_contents(__DIR__ . '/../source-react/src/components/Cadets.jsx');
$portal = file_get_contents(__DIR__ . '/../source-react/src/components/CadetPortal.jsx');
$checks = [
    'Cadet administration endpoint is Admin-only' => str_contains($api, "require_login('admin')"),
    'Existing platoon assignments cannot be changed or removed' => str_contains($api, 'Platoon transfers are disabled') && str_contains($api, '$oldPlatoonId !== null && $oldPlatoonId !== $f[\'platoon_id\']'),
    'Admin may make an initial assignment for an unassigned cadet' => str_contains($api, '$oldPlatoonId === null && $assignedPlatoonId !== null'),
    'Initial assignment is written to formation history' => str_contains($api, 'Initial platoon assignment by Admin / S1.'),
    'Assigned platoon selector is locked in the UI' => str_contains($ui, 'disabled={Boolean(editingId && originalPlatoonId)}'),
    'UI explains that transfers are disabled' => str_contains($ui, 'transfers and unassignment are not allowed.'),
    'Cadet profile does not expose a platoon editing field' => !preg_match('/name=["\']platoon_id["\']/', $portal),
];
$failed = false;
foreach ($checks as $label => $passed) {
    echo ($passed ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    if (!$passed) $failed = true;
}
if ($failed) exit(1);
echo 'Platoon assignment policy checks passed.' . PHP_EOL;
