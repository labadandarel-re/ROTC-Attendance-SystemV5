import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIdCardDocx } from '../src/idcardDocx.js';

function dataUri(mime, bytes) {
  return 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
}

function zipEntries(buffer) {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder();
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= bytes.length && new DataView(bytes.buffer).getUint32(offset, true) === 0x04034b50) {
    const view = new DataView(bytes.buffer);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength + extraLength;
    entries.set(name, decoder.decode(bytes.subarray(start, start + size)));
    offset = start + size;
  }
  return entries;
}

test('creates a real two-page editable DOCX with the exact card paper size and embedded assets', async () => {
  const blob = buildIdCardDocx({
    cadet: {
      first_name: 'Darel', last_name: 'Labadan', student_id: '2026-100',
      course: 'BSIT', year_level: '2', contact_no: '09123456789',
      address: 'Bunawan, Agusan del Sur', email: 'darel@example.edu.ph',
      facebook: 'https://facebook.com/example',
    },
    photoDataUri: dataUri('image/png', [137,80,78,71,13,10,26,10]),
    logoDataUri: dataUri('image/png', [137,80,78,71,13,10,26,10]),
    attendanceQrDataUri: dataUri('image/png', [137,80,78,71,13,10,26,10]),
    facebookQrDataUri: dataUri('image/png', [137,80,78,71,13,10,26,10]),
    fontDataUri: dataUri('font/ttf', [0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]),
  });
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const entries = zipEntries(await blob.arrayBuffer());
  assert.ok(entries.has('[Content_Types].xml'));
  assert.ok(entries.has('word/document.xml'));
  assert.ok(entries.has('word/media/photo.png'));
  assert.ok(entries.has('word/media/seal.png'));
  assert.ok(entries.has('word/media/attendance-qr.png'));
  assert.ok(entries.has('word/media/facebook-qr.png'));
  assert.ok(entries.has('word/fonts/font1.odttf'));
  const document = entries.get('word/document.xml');
  assert.match(document, /w:w="3506" w:h="6809"/);
  assert.match(document, /w:type="page"/);
  assert.match(document, /Darel LABADAN|DAREL LABADAN/);
  assert.match(document, /Stardos Stencil/);
});

test('rejects an export when required card images are missing', () => {
  assert.throws(() => buildIdCardDocx({ cadet: {}, photoDataUri: '', logoDataUri: '', attendanceQrDataUri: '' }), /required for the Word ID card/);
});
