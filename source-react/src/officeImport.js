const decoder = new TextDecoder('utf-8');

function normalizePath(path) {
  const parts = [];
  for (const part of path.replace(/^\//, '').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

async function unzipEntries(file) {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) throw new Error('Choose a non-empty Excel or Word file.');
  if (file.size > 20 * 1024 * 1024) throw new Error('The selected Office file is larger than 20 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This file is not a valid .xlsx or .docx Office document.');
  const entryCount = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let i = 0; i < entryCount; i += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('The Office file has a damaged ZIP directory.');
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if ((view.getUint16(cursor + 8, true) & 1) !== 0) throw new Error('Password-protected Office files cannot be imported.');
    entries.set(name, { method, compressedSize, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  async function read(name) {
    const entry = entries.get(name);
    if (!entry) return null;
    const offset = entry.localOffset;
    if (view.getUint32(offset, true) !== 0x04034b50) throw new Error(`The Office file entry ${name} is damaged.`);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const start = offset + 30 + nameLength + extraLength;
    const compressed = bytes.slice(start, start + entry.compressedSize);
    if (entry.method === 0) return decoder.decode(compressed);
    if (entry.method !== 8) throw new Error(`Unsupported compression method in ${name}.`);
    if (typeof DecompressionStream === 'undefined') throw new Error('Your browser cannot read Office files. Please use a current version of Google Chrome or Microsoft Edge.');
    try {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      const xml = await new Response(stream).text();
      if (xml.length > 25 * 1024 * 1024) throw new Error('The Office XML content is too large to import safely.');
      return xml;
    } catch {
      throw new Error('Could not decompress this Office file. Re-save it as a standard .xlsx or .docx file and try again.');
    }
  }
  return { entries, read };
}

function parseXml(xml, label) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error(`The ${label} content is not valid XML.`);
  return doc;
}

function descendants(node, localName) {
  return Array.from(node.getElementsByTagNameNS('*', localName));
}

function columnIndex(reference) {
  const letters = String(reference || '').match(/^[A-Z]+/i)?.[0]?.toUpperCase() || '';
  let index = 0;
  for (const char of letters) index = index * 26 + char.charCodeAt(0) - 64;
  return index - 1;
}

async function parseXlsx(file) {
  const zip = await unzipEntries(file);
  const workbookXml = await zip.read('xl/workbook.xml');
  const relsXml = await zip.read('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !relsXml) throw new Error('The Excel workbook is missing its workbook metadata.');
  const workbook = parseXml(workbookXml, 'Excel workbook');
  const rels = parseXml(relsXml, 'Excel relationships');
  const firstSheet = descendants(workbook, 'sheet')[0];
  if (!firstSheet) throw new Error('The Excel workbook contains no worksheets.');
  const relationId = firstSheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || firstSheet.getAttribute('r:id');
  const relation = descendants(rels, 'Relationship').find((item) => item.getAttribute('Id') === relationId);
  if (!relation) throw new Error('Could not locate the first Excel worksheet.');
  const target = relation.getAttribute('Target') || '';
  const sheetPath = normalizePath(target.startsWith('/') ? target : `xl/${target}`);
  const sheetXml = await zip.read(sheetPath);
  if (!sheetXml) throw new Error('The first Excel worksheet could not be opened.');
  const sharedXml = await zip.read('xl/sharedStrings.xml');
  const shared = sharedXml ? descendants(parseXml(sharedXml, 'Excel shared strings'), 'si').map((item) => descendants(item, 't').map((t) => t.textContent || '').join('')) : [];
  const sheet = parseXml(sheetXml, 'Excel worksheet');
  const rows = descendants(sheet, 'row').map((row) => {
    const cells = [];
    for (const cell of descendants(row, 'c')) {
      const index = columnIndex(cell.getAttribute('r'));
      if (index < 0) continue;
      const type = cell.getAttribute('t');
      const valueNode = descendants(cell, 'v')[0];
      let value = valueNode ? valueNode.textContent || '' : '';
      if (type === 's') value = shared[Number(value)] ?? '';
      else if (type === 'inlineStr') value = descendants(cell, 't').map((t) => t.textContent || '').join('');
      else if (type === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
      cells[index] = value;
    }
    return cells;
  }).filter((row) => row.some((value) => String(value ?? '').trim() !== ''));
  return rowsToObjects(rows, 'Excel');
}

async function parseDocx(file) {
  const zip = await unzipEntries(file);
  const documentXml = await zip.read('word/document.xml');
  if (!documentXml) throw new Error('The Word document has no main document content.');
  const doc = parseXml(documentXml, 'Word document');
  const tables = descendants(doc, 'tbl');
  if (!tables.length) throw new Error('The Word document must contain a cadet table. Put the column headings in the first table row and one cadet per following row.');
  const rows = descendants(tables[0], 'tr').map((tr) => descendants(tr, 'tc').map((tc) => {
    const parts = descendants(tc, 't').map((t) => t.textContent || '');
    return parts.join(' ').trim();
  })).filter((row) => row.some((value) => value !== ''));
  return rowsToObjects(rows, 'Word');
}

function rowsToObjects(rows, sourceName) {
  if (rows.length < 2) throw new Error(`${sourceName} file must have a header row and at least one cadet row.`);
  const headers = rows[0].map((value) => String(value ?? '').replace(/^\uFEFF/, '').trim());
  return rows.slice(1).map((cells) => Object.fromEntries(headers.map((header, index) => [header, String(cells[index] ?? '').trim()])));
}

function keyForHeader(header) {
  return String(header ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIASES = {
  student_id: ['studentid', 'cadetnumber', 'cadetid', 'studentnumber', 'idnumber', 'serialnumber', 'studentno'],
  first_name: ['firstname', 'givenname', 'forename'],
  middle_name: ['middleinitial', 'middleinit', 'middlename', 'mi'],
  last_name: ['lastname', 'surname', 'familyname'],
  suffix: ['suffix', 'namesuffix'],
  course: ['course', 'program', 'degreeprogram'],
  year_level: ['yearlevel', 'year', 'gradelevel', 'yearstanding'],
  contact_no: ['contactnumber', 'contactno', 'phonenumber', 'mobile', 'mobilenumber'],
  address: ['address', 'homeaddress', 'residentialaddress'],
  email: ['email', 'emailaddress'],
  facebook: ['facebook', 'facebookoptional', 'facebookprofile', 'facebooklink'],
  platoon: ['platoon', 'platoonname', 'platoonid'],
};

function cleanOptional(value) {
  const text = String(value ?? '').trim();
  return /^(n\/a|na|none|null|-)$/i.test(text) ? '' : text;
}

function mapRecords(records, platoons = []) {
  const reverse = new Map();
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) for (const alias of aliases) reverse.set(alias, field);
  const normalized = records.map((record, index) => {
    const raw = {};
    for (const [header, value] of Object.entries(record)) {
      const field = reverse.get(keyForHeader(header));
      if (field && raw[field] === undefined) raw[field] = String(value ?? '').trim();
    }
    const yearText = String(raw.year_level || '').trim();
    const yearMatch = yearText.match(/(?:year|yr|level)\s*([1-6])/i) || yearText.match(/^([1-6])(?:st|nd|rd|th)?(?:\s|$)/i);
    const yearLevel = yearMatch ? Number(yearMatch[1]) : 0;
    const sourcePlatoon = cleanOptional(raw.platoon);
    let platoonId = '';
    let platoonError = '';
    if (sourcePlatoon) {
      if (/^\d+$/.test(sourcePlatoon)) platoonId = sourcePlatoon;
      else {
        const found = platoons.find((p) => keyForHeader(p.platoon_name || p.name) === keyForHeader(sourcePlatoon));
        if (found) platoonId = String(found.platoon_id ?? found.id);
        else platoonError = `Platoon "${sourcePlatoon}" does not match an active platoon.`;
      }
    }
    const row = {
      student_id: cleanOptional(raw.student_id),
      first_name: cleanOptional(raw.first_name),
      middle_name: cleanOptional(raw.middle_name),
      last_name: cleanOptional(raw.last_name),
      suffix: cleanOptional(raw.suffix),
      course: cleanOptional(raw.course),
      year_level: yearLevel,
      contact_no: cleanOptional(raw.contact_no),
      address: cleanOptional(raw.address),
      email: cleanOptional(raw.email),
      facebook: cleanOptional(raw.facebook),
      platoon_id: platoonId,
      _source_row: index + 2,
      _errors: [],
    };
    if (!row.student_id) row._errors.push('Student ID is required.');
    if (!row.first_name) row._errors.push('First name is required.');
    if (!row.last_name) row._errors.push('Last name is required.');
    if (!row.course) row._errors.push('Course is required.');
    if (row.year_level < 1 || row.year_level > 6) row._errors.push('Year level must be 1 to 6.');
    if (platoonError) row._errors.push(platoonError);
    if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) row._errors.push('Email format is invalid.');
    if (row.contact_no && !/^[0-9+\-\s]{7,20}$/.test(row.contact_no)) row._errors.push('Contact number format is invalid.');
    return row;
  }).filter((row) => row.student_id || row.first_name || row.last_name || row.course);

  const counts = new Map();
  for (const row of normalized) {
    const key = row.student_id.toLowerCase();
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const row of normalized) if (row.student_id && counts.get(row.student_id.toLowerCase()) > 1) row._errors.push('Duplicate Student ID in this file.');
  return normalized;
}

export async function readCadetImportFile(file, platoons = []) {
  const name = String(file?.name || '').toLowerCase();
  let records;
  if (name.endsWith('.xlsx')) records = await parseXlsx(file);
  else if (name.endsWith('.docx')) records = await parseDocx(file);
  else throw new Error('Choose an Excel workbook (.xlsx) or a Word document (.docx). Save older .xls or .doc files in the newer format first.');
  if (records.length > 500) throw new Error('Import is limited to 500 cadets per batch.');
  const rows = mapRecords(records, platoons);
  if (!rows.length) throw new Error('No cadet rows were found. Check the column headings and data.');
  return rows;
}

export function importRowsHaveErrors(rows) {
  return rows.some((row) => Array.isArray(row._errors) && row._errors.length > 0);
}
