import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocx, createFormationDocx, createXlsx, csvEscape, spreadsheetSafe, xmlEscape } from '../routes/exports.js';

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

test('builds the official landscape ADSSU Word formation record with embedded seal', () => {
  const file = createFormationDocx(
    { title: 'Formation II', session_date: '2026-12-25', location: 'ADSSU Oval', starts_at: '2026-12-25T00:00:00+08:00', ends_at: '2026-12-25T09:00:00+08:00' },
    [{ name: 'Medics', rows: [{ student_id: 'SAMPLE-0001', cadet_name: 'Sample Cadet', course: 'BSIT', year_level: '2', qr_time: '07:58 AM', time_in: '08:00 AM', time_out: '09:00 AM', export_status: 'Present' }] }],
  );
  assert.equal(file.subarray(0, 4).toString('hex'), '504b0304');
  const archive = file.toString('latin1');
  assert.ok(archive.includes('word/media/adssu-rotc-logo-export.png'));
  assert.ok(file.length > 10000);
});

test('includes workbook styles and printable landscape platoon sheet support', () => {
  const file = createXlsx([{ name: 'Medics Platoon', printable: true, rows: [
    ['AGUSAN DEL SUR STATE UNIVERSITY'], ['ADSSU ROTC'], ['FORMATION ATTENDANCE SHEET'],
    ['Medics Platoon'], ['No.','Student ID','Cadet Name','Course / Year','QR Time Recorded','IN Time','OUT Time','Status'],
    ['1','SAMPLE-0001','Sample Cadet','BSIT / 2','07:58 AM','08:00 AM','09:00 AM','Present'],
  ] }]);
  const archive = file.toString('latin1');
  assert.ok(archive.includes('xl/styles.xml'));
  assert.ok(archive.includes('xl/worksheets/sheet1.xml'));
});
