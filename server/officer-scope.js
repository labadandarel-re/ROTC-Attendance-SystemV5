function deny(message) { const error = new Error(message); error.status = 403; return error; }

export function requireOfficerPlatoon(user) {
  if (user?.role !== 'attendance_officer') return null;
  const platoonId = Number(user.platoon_id);
  if (!Number.isSafeInteger(platoonId) || platoonId <= 0 || user?.platoon_is_active === false) {
    throw deny('Pending or inactive platoon assignment. Contact Admin / S1 Personnel before using attendance scanning.');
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


export function authorizeOfficerEndpoint(user,{method,path,action}) {
  const accountAction=path==='auth.php'&&['me','logout','change-password','activity'].includes(action);
  if(accountAction)return null;
  const platoonId=requireOfficerPlatoon(user);
  const allowed=
    (method==='GET'&&path==='schedules.php'&&action==='')||
    (path==='attendance.php'&&((method==='GET'&&['roster','offline_roster'].includes(action))||(method==='POST'&&['scan','lookup','event','offline_sync'].includes(action))))||
    (method==='GET'&&path==='cadet-photo.php'&&action==='')||
    (path==='early-departure-requests.php'&&((method==='GET'&&action==='')||method==='PUT'));
  if(!allowed)throw deny('Attendance Officers may only access their assigned platoon attendance station, account security, and authorized cadet photos.');
  return platoonId;
}
export function assertOfflineOwner(user, event) {
  if (user?.role !== 'attendance_officer') return;
  requireOfficerPlatoon(user);
  const claimed = Number(event?.user_id ?? event?.officer_id);
  if (!Number.isSafeInteger(claimed) || claimed !== Number(user.user_id) || Number(event?.officer_id) !== Number(user.user_id)) {
    throw deny('Offline Sync Conflict. Sign in with the original Attendance Officer account.');
  }
}
