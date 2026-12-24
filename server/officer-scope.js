function deny(message) { const error = new Error(message); error.status = 403; return error; }

export function requireOfficerPlatoon(user) {
  if (user?.role !== 'attendance_officer') return null;
  const platoonId = Number(user.platoon_id);
  if (!Number.isSafeInteger(platoonId) || platoonId <= 0) {
    throw deny('Pending platoon assignment. Contact Admin / S1 Personnel before using attendance scanning.');
  }
  return platoonId;
}

export function assertCadetInOfficerPlatoon(user, cadetPlatoonId) {
  if (user?.role !== 'attendance_officer') return;
  const assigned = requireOfficerPlatoon(user);
  if (Number(cadetPlatoonId) !== assigned) {
    throw deny('Wrong Platoon. This QR code is not authorized for your assigned platoon.');
  }
}

export function assertOfflineOwner(user, event) {
  if (user?.role !== 'attendance_officer') return;
  requireOfficerPlatoon(user);
  const claimed = Number(event?.user_id ?? event?.officer_id);
  if (!Number.isSafeInteger(claimed) || claimed !== Number(user.user_id) || Number(event?.officer_id) !== Number(user.user_id)) {
    throw deny('Offline Sync Conflict. Sign in with the original Attendance Officer account.');
  }
}
