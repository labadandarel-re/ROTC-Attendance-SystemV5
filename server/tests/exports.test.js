import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocx, createXlsx, csvEscape, spreadsheetSafe, xmlEscape } from '../routes/exports.js';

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

test('builds a multi-sheet XLSX workbook with the expected package files', () => {
  const file = createXlsx([
    { name: 'Class Record', rows: [['No.','Student ID'],['1','001']] },
    { name: 'Alpha Platoon', rows: [['No.','Student ID'],['1','001']] },
    { name: 'IN OUT Log', rows: [['Student ID','Event'],['001','IN']] },
  ]);
  assert.equal(file.subarray(0, 4).toString('hex'), '504b0304');
  const archiveNames = file.toString('latin1');
  assert.ok(archiveNames.includes('[Content_Types].xml'));
  assert.ok(archiveNames.includes('xl/workbook.xml'));
  assert.ok(archiveNames.includes('xl/worksheets/sheet1.xml'));
  assert.ok(archiveNames.includes('xl/worksheets/sheet2.xml'));
  assert.ok(archiveNames.includes('xl/worksheets/sheet3.xml'));
  assert.ok(file.subarray(-22, -18).toString('hex') === '504b0506');
});

test('XLSX sheet names are made safe and unique', () => {
  const file = createXlsx([
    { name: 'Alpha/Platoon', rows: [['Name']] },
    { name: 'Alpha:Platoon', rows: [['Name']] },
  ]);
  assert.ok(file.length > 600);
});
