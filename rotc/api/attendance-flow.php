<?php
/**
 * Pure attendance direction resolver shared by the API and CLI tests.
 * It guarantees exactly one IN followed by one OUT per session.
 */
class AttendanceTransitionException extends RuntimeException {
    public $httpStatus;

    public function __construct($message, $httpStatus = 409) {
        parent::__construct($message);
        $this->httpStatus = (int)$httpStatus;
    }
}

function resolve_attendance_direction($lastType, $requested) {
    $requested = strtoupper(trim((string)$requested));
    // Older production UI values are treated as automatic alternation.
    if (in_array($requested, ['PRESENT', 'LATE', ''], true)) $requested = 'AUTO';

    $lastType = strtoupper(trim((string)$lastType));
    if ($lastType === 'OUT') {
        throw new AttendanceTransitionException('Time In and Time Out are already complete for this training session. Further scans are not allowed.', 409);
    }
    if ($requested === 'AUTO') return $lastType === 'IN' ? 'OUT' : 'IN';
    if (!in_array($requested, ['IN', 'OUT'], true)) {
        throw new AttendanceTransitionException('Invalid attendance action. Choose IN, OUT, or automatic.', 400);
    }
    if ($requested === 'IN' && $lastType === 'IN') {
        throw new AttendanceTransitionException('Time In is already recorded for this training session.', 409);
    }
    if ($requested === 'OUT' && $lastType !== 'IN') {
        throw new AttendanceTransitionException('This cadet must record Time In before Time Out.', 409);
    }
    return $requested;
}
