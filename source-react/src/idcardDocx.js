const XML_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const EMU_PER_CM = 360000;
const PAGE_WIDTH_TWIPS = 3506; // 6.18 cm
const PAGE_HEIGHT_TWIPS = 6809; // 12.01 cm
const FONT_KEY = '{2F45A0C1-1A67-4B8D-9D46-5DAE2D5C0021}';

function xml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]);
}

function dataUriBytes(value, label) {
  const match = String(value || '').match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) throw new Error(label + ' could not be prepared for the Word ID card.');
  const binary = atob(match[2].replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return { bytes, mime: match[1] };
}

function run(text, options = {}) {
  const font = xml(options.font || 'Arial');
  const size = Number(options.size || 18);
  const color = xml(options.color || '17251C');
  const properties = [
    '<w:rFonts w:ascii="' + font + '" w:hAnsi="' + font + '" w:eastAsia="' + font + '"/>',
    '<w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/>',
    options.bold ? '<w:b/><w:bCs/>' : '',
    options.italic ? '<w:i/>' : '',
    '<w:color w:val="' + color + '"/>',
    options.spacing ? '<w:spacing w:val="' + Number(options.spacing) + '"/>' : '',
  ].join('');
  return '<w:r><w:rPr>' + properties + '</w:rPr><w:t xml:space="preserve">' + xml(text) + '</w:t></w:r>';
}

function paragraph(content, options = {}) {
  const alignment = options.align || 'center';
  const before = Number(options.before || 0);
  const after = Number(options.after || 0);
  const line = options.line ? '<w:line w:val="' + Number(options.line) + '" w:lineRule="auto"/>' : '';
  const pPr = '<w:pPr><w:jc w:val="' + alignment + '"/><w:spacing w:before="' + before + '" w:after="' + after + '" ' + (line ? '>' + line + '</w:spacing>' : '/>') +
    (options.keepNext ? '<w:keepNext/>' : '') + '</w:pPr>';
  return '<w:p>' + pPr + content + '</w:p>';
}

function drawing(relId, widthCm, heightCm, label, drawingId) {
  const cx = Math.round(widthCm * EMU_PER_CM);
  const cy = Math.round(heightCm * EMU_PER_CM);
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent cx="' + cx + '" cy="' + cy + '"/>' +
    '<wp:effectExtent l="0" t="0" r="0" b="0"/>' +
    '<wp:docPr id="' + drawingId + '" name="' + xml(label) + '" descr="' + xml(label) + '"/>' +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic><pic:nvPicPr><pic:cNvPr id="' + drawingId + '" name="' + xml(label) + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="' + relId + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

function cell(content, options = {}) {
  const width = Number(options.width || PAGE_WIDTH_TWIPS);
  const margins = options.margins || { top: 60, bottom: 60, start: 100, end: 100 };
  const shading = options.fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + xml(options.fill) + '"/>' : '';
  const borderColor = options.borderColor || 'D8DED6';
  const borders = options.borders
    ? '<w:tcBorders><w:top w:val="single" w:sz="6" w:color="' + borderColor + '"/><w:left w:val="single" w:sz="6" w:color="' + borderColor + '"/><w:bottom w:val="single" w:sz="6" w:color="' + borderColor + '"/><w:right w:val="single" w:sz="6" w:color="' + borderColor + '"/></w:tcBorders>'
    : '';
  const tcPr = '<w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + shading + borders +
    '<w:vAlign w:val="center"/><w:tcMar><w:top w:w="' + margins.top + '" w:type="dxa"/><w:bottom w:w="' + margins.bottom + '" w:type="dxa"/><w:start w:w="' + margins.start + '" w:type="dxa"/><w:end w:w="' + margins.end + '" w:type="dxa"/></w:tcMar></w:tcPr>';
  return '<w:tc>' + tcPr + (content || paragraph('')) + '</w:tc>';
}

function row(content, height, options = {}) {
  return '<w:tr><w:trPr><w:trHeight w:val="' + Number(height) + '" w:hRule="exact"/><w:cantSplit/></w:trPr>' + cell(content, options) + '</w:tr>';
}

function cardTable(rows) {
  const borders = '<w:tblBorders>' +
    ['top','left','bottom','right','insideH','insideV'].map((edge) =>
      '<w:' + edge + ' w:val="' + (edge.startsWith('inside') ? 'nil' : 'single') + '" w:sz="14" w:space="0" w:color="B18A3C"/>'
    ).join('') + '</w:tblBorders>';
  return '<w:tbl><w:tblPr><w:tblW w:w="' + PAGE_WIDTH_TWIPS + '" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblInd w:w="0" w:type="dxa"/>' + borders + '</w:tblPr><w:tblGrid><w:gridCol w:w="' + PAGE_WIDTH_TWIPS + '"/></w:tblGrid>' + rows.join('') + '</w:tbl>';
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStored(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    const checksum = crc32(data);
    const local = new Uint8Array(30);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0x0021, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    localParts.push(local, name, data);

    const central = new Uint8Array(46);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0x0021, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    centralParts.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);
  const total = offset + centralSize + end.length;
  const zip = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, end]) {
    zip.set(part, cursor);
    cursor += part.length;
  }
  return zip;
}

function obfuscateFont(bytes) {
  const hex = FONT_KEY.replace(/[{}-]/g, '');
  const key = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) key[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const encrypted = bytes.slice();
  for (let i = 0; i < Math.min(32, encrypted.length); i += 1) encrypted[i] ^= key[15 - (i % 16)];
  return encrypted;
}

function imageRelationship(id, filename) {
  return '<Relationship Id="' + id + '" Type="' + REL_NS + '/image" Target="media/' + filename + '"/>';
}

export function buildIdCardDocx({ cadet, photoDataUri, logoDataUri, attendanceQrDataUri, facebookQrDataUri = '', fontDataUri = '' }) {
  if (!cadet || !photoDataUri || !logoDataUri || !attendanceQrDataUri) {
    throw new Error('The cadet photo, ADSSU seal, and permanent attendance QR are required for the Word ID card.');
  }

  const photo = dataUriBytes(photoDataUri, 'Cadet photo');
  const logo = dataUriBytes(logoDataUri, 'ADSSU seal');
  const attendanceQr = dataUriBytes(attendanceQrDataUri, 'Attendance QR');
  const facebookQr = facebookQrDataUri ? dataUriBytes(facebookQrDataUri, 'Facebook QR') : null;
  const font = fontDataUri ? dataUriBytes(fontDataUri, 'Stencil font') : null;

  const fullName = [cadet.first_name, cadet.last_name].filter(Boolean).join(' ').trim();
  const studentId = String(cadet.student_id || '');
  const qrCaption = 'ADSSU ROTC · ' + fullName;
  const contact = [
    ['CONTACT NUMBER', cadet.contact_no || 'Not provided', 750],
    ['ADDRESS', cadet.address || 'Not provided', 950],
    ['EMAIL', cadet.email || 'Not provided', 750],
  ];
  const imageFiles = [
    ['photo.png', photo.bytes, 'rIdPhoto'],
    ['seal.png', logo.bytes, 'rIdSeal'],
    ['attendance-qr.png', attendanceQr.bytes, 'rIdAttendanceQr'],
  ];
  if (facebookQr) imageFiles.push(['facebook-qr.png', facebookQr.bytes, 'rIdFacebookQr']);

  const photoParagraph = paragraph(drawing('rIdPhoto', 4.25, 4.25, 'Cadet ID photo', 1), { align: 'center' });
  const frontLogoRun = drawing('rIdSeal', 0.82, 0.82, 'ADSSU ROTC seal', 2);
  const backLogoRun = drawing('rIdSeal', 0.82, 0.82, 'ADSSU ROTC seal', 5);
  const school = 'AGUSAN DEL SUR STATE UNIVERSITY';
  const frontRows = [
    row(paragraph(frontLogoRun + run(' ROTC CADET ID', { font: 'Stardos Stencil', size: 19, color: 'FFFFFF' }), { align: 'center', after: 25 }) +
      paragraph(run(school, { size: 11, color: 'E6D6A9', bold: true }), { align: 'center' }), 700, { fill: '203D2B', margins: { top: 60, bottom: 60, start: 80, end: 80 } }),
    row(photoParagraph, 2550, { margins: { top: 60, bottom: 60, start: 100, end: 100 } }),
    row(paragraph(run('CADET NAME', { size: 11, color: '667266', bold: true, spacing: 16 }), { after: 30 }) +
      paragraph(run(fullName.toUpperCase(), { font: 'Stardos Stencil', size: 22, color: '17251C' }), { after: 35 }) +
      paragraph(run('STUDENT ID · ' + studentId, { font: 'Stardos Stencil', size: 16, color: '314D37' }), { after: 25 }) +
      paragraph(run(String(cadet.course || '') + ' · Year ' + String(cadet.year_level || ''), { size: 13, color: '586659' })), 1250, { margins: { top: 40, bottom: 40, start: 100, end: 100 } }),
    row(paragraph(drawing('rIdAttendanceQr', 2.05, 2.05, 'Permanent attendance QR code', 3), { align: 'center', after: 20 }) +
      paragraph(run(qrCaption, { size: 9, color: '314D37', bold: true })), 1800, { margins: { top: 20, bottom: 20, start: 50, end: 50 } }),
    row(paragraph(run('ADSSU ROTC UNIT · OFFICIAL CADET ID', { font: 'Stardos Stencil', size: 11, color: '59665A' })), 300, { margins: { top: 0, bottom: 0, start: 50, end: 50 } }),
    row(paragraph(''), 209, { margins: { top: 0, bottom: 0, start: 0, end: 0 } }),
  ];

  const backRows = [
    row(paragraph(backLogoRun + run('  ADSSU ROTC', { font: 'Stardos Stencil', size: 23, color: '203D2B' }), { align: 'center', after: 15 }) +
      paragraph(run(school, { size: 11, color: '667266' }), { align: 'center' }), 950, { margins: { top: 35, bottom: 35, start: 90, end: 90 } }),
    row(paragraph(run('IN CASE ID IS LOST', { font: 'Stardos Stencil', size: 18, color: 'FFFFFF' })), 600, { fill: '203D2B', margins: { top: 45, bottom: 45, start: 80, end: 80 } }),
    row(paragraph(run('Please contact the cadet using the information below.', { size: 12, color: '667266' })), 500, { margins: { top: 25, bottom: 25, start: 100, end: 100 } }),
  ];
  for (const [label, value, height] of contact) {
    backRows.push(row(
      paragraph(run(label, { size: 11, color: '607061', bold: true, spacing: 12 }), { align: 'left', after: 18 }) +
      paragraph(run(value, { size: 14, color: '17251C' }), { align: 'left' }),
      height,
      { fill: 'FBFCFA', borders: true, borderColor: 'CBD3CA', margins: { top: 45, bottom: 45, start: 115, end: 115 } },
    ));
  }
  const facebook = facebookQr
    ? paragraph(drawing('rIdFacebookQr', 1.55, 1.55, 'Facebook profile QR code', 4), { align: 'center', after: 10 }) +
      paragraph(run('SCAN TO OPEN FACEBOOK PROFILE', { size: 10, color: '314D37', bold: true }), { after: 5 }) +
      paragraph(run(String(cadet.facebook || ''), { size: 9, color: '53645A' }))
    : paragraph(run('Facebook profile not provided', { size: 12, color: '667266' }));
  backRows.push(row(facebook, 1800, { fill: 'FBFCFA', borders: true, borderColor: 'CBD3CA', margins: { top: 35, bottom: 35, start: 80, end: 80 } }));
  backRows.push(row(paragraph(run('This card is for ROTC identification and attendance purposes.', { size: 10, color: '788277' })), 509, { margins: { top: 30, bottom: 30, start: 70, end: 70 } }));

  const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="' + XML_NS + '" xmlns:r="' + REL_NS + '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' +
    cardTable(frontRows) + pageBreak + cardTable(backRows) +
    '<w:sectPr><w:pgSz w:w="' + PAGE_WIDTH_TWIPS + '" w:h="' + PAGE_HEIGHT_TWIPS + '"/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>' +
    '</w:body></w:document>';

  const relationships = [
    '<Relationship Id="rIdPhoto" Type="' + REL_NS + '/image" Target="media/photo.png"/>',
    '<Relationship Id="rIdSeal" Type="' + REL_NS + '/image" Target="media/seal.png"/>',
    '<Relationship Id="rIdAttendanceQr" Type="' + REL_NS + '/image" Target="media/attendance-qr.png"/>',
    facebookQr ? '<Relationship Id="rIdFacebookQr" Type="' + REL_NS + '/image" Target="media/facebook-qr.png"/>' : '',
    '<Relationship Id="rIdFontTable" Type="' + REL_NS + '/fontTable" Target="fontTable.xml"/>',
    '<Relationship Id="rIdSettings" Type="' + REL_NS + '/settings" Target="settings.xml"/>',
  ].join('');
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
    (font ? '<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/>' : '') +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>' +
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
    '</Types>';
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL_NS + '/officeDocument" Target="word/document.xml"/></Relationships>';
  const fontTable = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:fonts xmlns:w="' + XML_NS + '" xmlns:r="' + REL_NS + '">' +
    '<w:font w:name="Stardos Stencil"><w:family w:val="decorative"/><w:charset w:val="00"/>' +
    (font ? '<w:embedRegular r:id="rIdFont1" w:fontKey="' + FONT_KEY + '"/>' : '') +
    '</w:font></w:fonts>';
  const settings = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:settings xmlns:w="' + XML_NS + '">' + (font ? '<w:embedTrueTypeFonts/><w:saveSubsetFonts/>' : '') + '</w:settings>';
  const fontRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    (font ? '<Relationship Id="rIdFont1" Type="' + REL_NS + '/font" Target="fonts/font1.odttf"/>' : '') +
    '</Relationships>';

  const entries = [
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'word/document.xml', content: documentXml },
    { name: 'word/_rels/document.xml.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + relationships + '</Relationships>' },
    { name: 'word/fontTable.xml', content: fontTable },
    { name: 'word/_rels/fontTable.xml.rels', content: fontRels },
    { name: 'word/settings.xml', content: settings },
    ...imageFiles.map(([filename, bytes]) => ({ name: 'word/media/' + filename, content: bytes })),
  ];
  if (font) entries.push({ name: 'word/fonts/font1.odttf', content: obfuscateFont(font.bytes) });
  const zip = zipStored(entries);
  return new Blob([zip], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
