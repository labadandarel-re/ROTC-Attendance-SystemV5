<?php
/**
 * Pure attendance direction resolver shared by the API and CLI tests.
 * It guarantees a valid sequence: IN -> OUT -> IN -> OUT.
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
    if ($requested === 'AUTO') return $lastType === 'IN' ? 'OUT' : 'IN';
    if (!in_array($requested, ['IN', 'OUT'], true)) {
        throw new AttendanceTransitionException('Invalid attendance action. Choose IN, OUT, or automatic.', 400);
    }
    if ($requested === 'IN' && $lastType === 'IN') {
        throw new AttendanceTransitionException('This cadet is already checked IN. Record OUT before another IN.', 409);
    }
    if ($requested === 'OUT' && $lastType !== 'IN') {
        throw new AttendanceTransitionException('This cadet must be checked IN before recording OUT.', 409);
    }
    return $requested;
}
