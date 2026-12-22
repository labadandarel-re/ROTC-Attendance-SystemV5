<?php
$root = dirname(__DIR__);
$read = static fn($f) => file_get_contents($root . '/' . $f) ?: '';
$auth = $read('rotc/api/auth.php'); $config = $read('rotc/api/config.php');
$ann = $read('rotc/api/announcements.php'); $schedules = $read('rotc/api/schedules.php');
$attendance = $read('rotc/api/attendance.php'); $corrections = $read('rotc/api/correction-requests.php');
$system = $read('rotc/api/system.php'); $officers = $read('rotc/api/officers.php');
$scanner = $read('source-react/src/components/Scanner.jsx'); $login = $read('source-react/src/components/Login.jsx');
$cadets = $read('rotc/api/cadets.php');
$checks = [
  'Idle timeout and session-version invalidation enabled' => str_contains($config, '1800') && str_contains($config, 'session_version'),
  'Temporary password blocks protected API calls' => str_contains($config, 'must_change_password') && str_contains($config, '$allowPasswordChange'),
  'Station name is included in login session' => str_contains($auth, 'station_name'),
  'Announcements map selected platoons in a separate mapping table' => str_contains($ann, 'announcement_platoons') && str_contains($ann, 'ap1.platoon_id = $platoonAlias.id'),
  'Session audience stored independently from roster rows' => str_contains($schedules, 'roster_scope') && str_contains($schedules, 'training_session_platoons'),
  'Session open refreshes roster from saved audience' => str_contains($schedules, 'save_session_roster_v3($pdo, $id'),
  'Scanner uses explicit IN and OUT actions without AUTO mode' => str_contains($scanner, '<option value="IN">Record IN</option>') && str_contains($scanner, '<option value="OUT">Record OUT</option>') && !str_contains($scanner, '<option value="AUTO">'),
  'Attendance status transitions return conflict responses, not generic 500' => str_contains($attendance, 'catch (AttendanceTransitionException $transition)'),
  'Duplicate scans are guarded for 120 seconds' => str_contains($attendance, '<= 120'),
  'Cadet platoon transfers are blocked server-side' => str_contains($cadets, 'Platoon transfers are disabled.'),
  'Correction requests preserve original status' => str_contains($corrections, 'original_status') && str_contains($corrections, 'COALESCE(r.original_status,a.status)'),
  'SQL backup includes schema and table data with foreign key handling' => str_contains($system, 'SHOW CREATE TABLE') && str_contains($system, 'SELECT * FROM') && str_contains($system, 'FOREIGN_KEY_CHECKS=0'),
  'Backup history reads private backup folder' => str_contains($system, 'ADSSU-ROTC-full-backup-*.sql') && str_contains($system, 'history_supported'),
  'Station create/list API exists for officer stations' => str_contains($officers, "action === 'stations'") && str_contains($officers, 'create-station'),
  'Login screen lets server determine the role' => !str_contains($login, 'portal-switch') && !str_contains($login, 'expected_role'),
];
$failed=false;
foreach ($checks as $label=>$ok) { echo ($ok?'[PASS] ':'[FAIL] ').$label.PHP_EOL; if(!$ok)$failed=true; }
if($failed) exit(1); echo "V5.3 core audit fix checks passed.\n";
