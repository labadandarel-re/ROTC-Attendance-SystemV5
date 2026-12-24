import test from 'node:test';
import assert from 'node:assert/strict';
import { requireOfficerPlatoon, assertCadetInOfficerPlatoon, assertOfflineOwner } from '../../server/officer-scope.js';

test('unassigned officer is denied', () => {
  assert.throws(() => requireOfficerPlatoon({ role:'attendance_officer', platoon_id:null }), (error) => error.status === 403 && /Pending platoon assignment/.test(error.message));
});
test('officer may only access assigned platoon', () => {
  assert.doesNotThrow(() => assertCadetInOfficerPlatoon({ role:'attendance_officer', platoon_id:7 }, 7));
  assert.throws(() => assertCadetInOfficerPlatoon({ role:'attendance_officer', platoon_id:7 }, 8), (error) => error.status === 403 && /Wrong Platoon/.test(error.message) && !/8/.test(error.message));
});
test('offline sync must belong to currently authenticated officer', () => {
  const user = { role:'attendance_officer', user_id:15, platoon_id:7 };
  assert.doesNotThrow(() => assertOfflineOwner(user, { user_id:15, officer_id:15 }));
  assert.throws(() => assertOfflineOwner(user, { user_id:16, officer_id:16 }), (error) => error.status === 403 && /Offline Sync Conflict/.test(error.message));
});
test('admin is not restricted by the officer platoon helper', () => {
  assert.equal(requireOfficerPlatoon({ role:'admin' }), null);
  assert.doesNotThrow(() => assertCadetInOfficerPlatoon({ role:'admin' }, null));
});
