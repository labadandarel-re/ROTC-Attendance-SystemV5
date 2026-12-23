import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocx, csvEscape, spreadsheetSafe, xmlEscape } from '../routes/exports.js';

test('removes XML 1.0 forbidden control characters and escapes markup', () => {
  assert.equal(xmlEscape('Cadet\u0001 & <ID>'), 'Cadet &amp; &lt;ID&gt;');
});

test('protects spreadsheet formula prefixes even after leading whitespace', () => {
  assert.equal(spreadsheetSafe(' =1+1'), "' =1+1");
  assert.equal(spreadsheetSafe('\t@SUM(A1:A2)'), "'\t@SUM(A1:A2)");
  assert.equal(spreadsheetSafe('Cadet 001'), 'Cadet 001');
});

test('quotes CSV data and neutralizes formulas', () => {
  assert.equal(csvEscape('=1,"x"'), '"\'=1,""x"""');
});

test('builds a Word document as a ZIP archive with safe XML content', () => {
  const file = createDocx('Attendance', 'Activity <Training>\u0001', [
    ['1', '=1+1', 'Cadet Name', 'Alpha', 'General', 'Present', '8:00 AM', '9:00 AM'],
  ]);
  assert.equal(file.subarray(0, 4).toString('hex'), '504b0304');
  assert.ok(file.length > 500);
});
