import test from 'node:test';
import assert from 'node:assert/strict';
import { requireOfficerPlatoon, assertCadetInOfficerPlatoon, assertOfflineOwner, authorizeOfficerEndpoint } from '../../server/officer-scope.js';
import { sessionNotExpired } from '../../server/sessions.js';

const officer={role:'attendance_officer',user_id:15,platoon_id:7};

test('unmatched officer is denied every attendance endpoint',()=>{
  assert.throws(()=>requireOfficerPlatoon({...officer,platoon_id:null}),(error)=>error.status===403&&/Pending or inactive platoon assignment/.test(error.message));
  assert.throws(()=>authorizeOfficerEndpoint({...officer,platoon_id:null},{method:'GET',path:'schedules.php',action:''}),(error)=>error.status===403);
});

test('inactive platoon assignment is blocked',()=>{
  assert.throws(()=>requireOfficerPlatoon({...officer,platoon_is_active:false}),(error)=>error.status===403&&/inactive platoon assignment/i.test(error.message));
});

test('unmatched officer can still reach account security and logout',()=>{
  assert.doesNotThrow(()=>authorizeOfficerEndpoint({...officer,platoon_id:null},{method:'POST',path:'auth.php',action:'logout'}));
  assert.doesNotThrow(()=>authorizeOfficerEndpoint({...officer,platoon_id:null},{method:'GET',path:'auth.php',action:'me'}));
});

test('cross-platoon ID tampering returns a generic 403 without identity disclosure',()=>{
  assert.doesNotThrow(()=>assertCadetInOfficerPlatoon(officer,7));
  assert.throws(()=>assertCadetInOfficerPlatoon(officer,8),(error)=>error.status===403&&/Wrong Platoon/.test(error.message)&&!/8|cadet|student/i.test(error.message));
});

test('officer endpoint allowlist blocks exports, dashboards, global search, and admin data',()=>{
  for(const path of ['dashboard.php','reports.php','attendance-export.php','attendance-export-xls.php','cadets.php','officers.php','platoons.php']){
    assert.throws(()=>authorizeOfficerEndpoint(officer,{method:'GET',path,action:''}),(error)=>error.status===403,path);
  }
  assert.doesNotThrow(()=>authorizeOfficerEndpoint(officer,{method:'GET',path:'schedules.php',action:''}));
  assert.doesNotThrow(()=>authorizeOfficerEndpoint(officer,{method:'GET',path:'attendance.php',action:'roster'}));
  assert.doesNotThrow(()=>authorizeOfficerEndpoint(officer,{method:'POST',path:'attendance.php',action:'offline_sync'}));
});

test('expired token cannot become an active authenticated session',()=>{
  const now=Date.parse('2026-12-24T00:00:00.000Z');
  assert.equal(sessionNotExpired({expires_at:'2026-12-23T23:59:59.000Z'},now),false);
  assert.equal(sessionNotExpired({expires_at:'2026-12-24T00:00:01.000Z'},now),true);
  assert.equal(sessionNotExpired({},now),false);
});

test('shared-device offline sync cannot be claimed by a different officer after logout',()=>{
  const previousAccount={...officer};
  assert.doesNotThrow(()=>assertOfflineOwner(previousAccount,{user_id:15,officer_id:15}));
  assert.throws(()=>assertOfflineOwner({...officer,user_id:16},{user_id:15,officer_id:15}),(error)=>error.status===403&&/Offline Sync Conflict/.test(error.message));
});

test('administrators are not constrained by officer platoon scope',()=>{
  assert.equal(requireOfficerPlatoon({role:'admin'}),null);
  assert.doesNotThrow(()=>assertCadetInOfficerPlatoon({role:'admin'},null));
});
