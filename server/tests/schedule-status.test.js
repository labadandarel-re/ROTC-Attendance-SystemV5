import test from 'node:test';
import assert from 'node:assert/strict';
import { statusLabel } from '../http.js';

test('schedule states are serialized in the labels expected by React screens', () => {
  assert.equal(statusLabel('scheduled'), 'Scheduled');
  assert.equal(statusLabel('open'), 'Open');
  assert.equal(statusLabel('closed'), 'Closed');
  assert.equal(statusLabel('cancelled'), 'Cancelled');
});
