<?php
$root = dirname(__DIR__);
$scanner = file_get_contents($root . '/source-react/src/components/Scanner.jsx');
$photoApi = file_get_contents($root . '/rotc/api/cadet-photo.php');
$idCard = file_get_contents($root . '/source-react/src/components/IDCardModal.jsx');
$attendanceApi = file_get_contents($root . '/server/routes/attendance.js');
$checks = [
    'Scan verification is rendered before the scanner and attendance sheet so it appears immediately' => strpos($scanner, 'className={`scan-verification') !== false && strpos($scanner, 'className={`scan-verification') < strpos($scanner, '<div className="split station">'),
    'Scan result panel stays movable without forcing camera scroll and is clamped to the viewport' => str_contains($scanner, 'panelPosition') && str_contains($scanner, 'beginPanelDrag') && str_contains($scanner, 'movePanelDrag') && str_contains($scanner, 'window.innerWidth-node.offsetWidth-8') && !str_contains($scanner, 'scrollIntoView('),
    'Scanner explicitly distinguishes verified QR from recorded attendance' => str_contains($scanner, 'QR VERIFIED ·') && str_contains($scanner, 'QR VERIFIED · ATTENDANCE NOT RECORDED') && str_contains($scanner, 'attendanceRecorded: !res.duplicate'),
    'Offline verification is labeled pending sync rather than recorded centrally' => str_contains($scanner, 'QR VERIFIED · PENDING SYNC') && str_contains($scanner, 'pendingSync: !duplicate'),
    'Direction remains the selected IN or OUT mode for online and offline scans' => str_contains($scanner, 'direction: selectedMode') && str_contains($scanner, 'direction: selectedMode') && str_contains($scanner, 'Each cadet may record one IN and one OUT per session'),
    'Attendance-window enforcement uses the PostgreSQL clock and returns Philippine Time diagnostics' => str_contains($attendanceApi, 'NOW() >= attendance_opens_at') && str_contains($attendanceApi, 'database_now_ph') && str_contains($attendanceApi, 'configured window:'),
    'Append-only attendance event lookup does not require UPDATE permission for row locking' => str_contains($attendanceApi, 'ORDER BY occurred_at DESC,id DESC LIMIT 1') && !str_contains($attendanceApi, 'ORDER BY occurred_at DESC,id DESC LIMIT 1 FOR UPDATE'),
    'Empty attendance roster explains whether the saved roster count is zero' => str_contains($scanner, 'zero eligible cadets in its saved roster') && str_contains($scanner, 'active platoon assignments'),
    'Attendance window is shown with Philippine Time before scanning' => str_contains($scanner, 'Attendance window · {windowState.label}') && str_contains($scanner, 'Philippine Time'),
    'Default session selection prefers an active or upcoming attendance window' => str_contains($scanner, 'chooseDefaultOpenSession') && str_contains($scanner, "getAttendanceWindow(session).state === 'open'"),
    'Window-closed errors identify the cadet separately and never bypass server time rules' => str_contains($scanner, 'qrVerified: Boolean(recognizedCadet)') && str_contains($scanner, 'The scanner will not bypass the attendance time rule.'),
    'Photo endpoint accepts current and legacy cadet photo filenames' => str_contains($photoApi, '(?:[_-][A-Za-z0-9_-]{1,80})?') && str_contains($photoApi, 'cadet-photos'),
    'Photo endpoint still confines realpath inside the protected cadet-photo directory' => str_contains($photoApi, 'dirname($filePath) !== $uploadRoot') && str_contains($photoApi, '$allowed = [\'image/jpeg\', \'image/png\', \'image/webp\']'),
    'ID photo verification sends authenticated no-store fetch and surfaces HTTP/API details' => str_contains($idCard, "credentials: 'same-origin'") && str_contains($idCard, "cache: 'no-store'") && str_contains($idCard, 'The photo endpoint returned HTTP'),
    'Photo saved on the server is not falsely reported as unsaved when browser display verification fails' => str_contains($idCard, 'photoSavedOnServer') && str_contains($idCard, "setSavedPhotoState(photoSavedOnServer ? 'error'"),
];
$failed = false;
foreach ($checks as $label => $passed) {
    echo ($passed ? '[PASS] ' : '[FAIL] ') . $label . PHP_EOL;
    if (!$passed) $failed = true;
}
if ($failed) exit(1);
echo "V5.3.3 scanner verification and photo compatibility checks passed.\n";
