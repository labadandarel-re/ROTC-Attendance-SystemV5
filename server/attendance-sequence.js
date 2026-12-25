import { ApiError } from './http.js';

/**
 * Resolve the next attendance event for a single session.
 * The only accepted sequence is IN -> OUT. A second IN or OUT is never
 * accepted, including after an OUT has already been recorded.
 */
export function resolveDirection(lastType, requested, counts = {}) {
  let direction = String(requested || 'AUTO').trim().toUpperCase();
  if (['PRESENT', 'LATE', ''].includes(direction)) direction = 'AUTO';
  if (!['IN', 'OUT', 'AUTO'].includes(direction)) {
    throw new ApiError('Invalid attendance action. Choose IN, OUT, or automatic.', 400);
  }

  const last = String(lastType || '').trim().toUpperCase();
  const inCount = Number(counts.inCount ?? (last === 'IN' || last === 'OUT' ? 1 : 0));
  const outCount = Number(counts.outCount ?? (last === 'OUT' ? 1 : 0));

  if (!Number.isSafeInteger(inCount) || !Number.isSafeInteger(outCount) || inCount < 0 || outCount < 0) {
    throw new ApiError('Attendance event history is invalid. Ask Admin / S1 Personnel to review this record.', 409);
  }

  if (inCount === 0 && outCount === 0 && !last) {
    if (direction === 'OUT') throw new ApiError('This cadet must record Time In before Time Out.', 409);
    return 'IN';
  }

  if (inCount === 1 && outCount === 0 && last === 'IN') {
    if (direction === 'IN') throw new ApiError('Time In is already recorded for this training session.', 409);
    return 'OUT';
  }

  if (inCount === 1 && outCount === 1 && last === 'OUT') {
    throw new ApiError('Time In and Time Out are already complete for this training session. Further scans are not allowed.', 409);
  }

  throw new ApiError('This attendance history does not follow the allowed one-Time-In and one-Time-Out sequence. Ask Admin / S1 Personnel to review it.', 409);
}
