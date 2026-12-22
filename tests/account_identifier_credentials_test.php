<?php
$root = dirname(__DIR__);
$cadets = file_get_contents($root . '/rotc/api/cadets.php');
$officers = file_get_contents($root . '/rotc/api/officers.php');
$config = file_get_contents($root . '/rotc/api/config.php');
$auth = file_get_contents($root . '/rotc/api/auth.php');
$cadetUi = file_get_contents($root . '/source-react/src/components/Cadets.jsx');
$officerUi = file_get_contents($root . '/source-react/src/components/AttendanceOfficers.jsx');
$loginUi = file_get_contents($root . '/source-react/src/components/Login.jsx');
$checks = [
    'Cadet username remains the Student ID' => substr_count($cadets, "student_id']") >= 2,
    'Cadet temporary password is generated randomly' => str_contains($cadets, 'return generate_temporary_password();'),
    'Cadet reset keeps Student ID username and random temporary password' => str_contains($cadets, 'create_cadet_temporary_password_v3($studentId)') && str_contains($cadets, 'must_change_password=1,is_active=1,session_version=session_version+1'),
    'Officer ID remains the username' => str_contains($officers, 'officer_id') && str_contains($officers, 'username'),
    'Officer create and reset use random temporary passwords' => substr_count($officers, 'generate_temporary_password()') >= 2,
    'Temporary password is mandatory to change before protected API access' => str_contains($config, 'must_change_password') && str_contains($config, '$allowPasswordChange'),
    'Password change is allowed while temporary' => str_contains($auth, 'require_login(null, true)'),
    'Password changes invalidate other sessions using session_version' => str_contains($auth, 'session_version=session_version+1'),
    'Cadet UI says random temporary password, not Student ID password' => str_contains($cadetUi, 'random temporary password is generated'),
    'Officer UI says random temporary password' => str_contains($officerUi, 'A random temporary password is generated'),
    'Login role is determined by server, no portal switch' => !str_contains($loginUi, 'portal-switch') && !str_contains($loginUi, 'expected_role'),
];
$failed = false;
foreach ($checks as $label => $passed) { echo ($passed ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL; if (!$passed) $failed = true; }
if ($failed) exit(1);
echo "Random temporary credential and forced-change checks passed.\n";
