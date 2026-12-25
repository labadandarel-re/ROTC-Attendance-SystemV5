import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { query } from '../db.js';
import { ApiError, safeInteger, statusLabel } from '../http.js';
import { requireRole } from '../sessions.js';

function cleanXmlText(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}
export function xmlEscape(value) {
  return cleanXmlText(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
export function spreadsheetSafe(value) {
  const text = cleanXmlText(value);
  return /^[\u0000-\u0020]*[=+@-]/.test(text) ? "'" + text : text;
}
export function csvEscape(value) {
  const text = spreadsheetSafe(value);
  return '"' + text.replace(/"/g, '""') + '"';
}
function localTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(d);
}
function localDate(value) {
  if (!value) return '';
  const date = value instanceof Date
    ? value
    : new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? String(value) + 'T00:00:00+08:00' : value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric',
  }).format(date);
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zipFiles(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8');
    const packed = deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(packed.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    local.push(header, name, packed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(packed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    central.push(centralHeader, name);

    offset += header.length + name.length + packed.length;
  }

  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...local, centralBuffer, end]);
}


function docxRun(value, { bold = false, size = 18, color = '111111', italic = false } = {}) {
  return '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial"/>' +
    (bold ? '<w:b/><w:bCs/>' : '') + (italic ? '<w:i/>' : '') +
    '<w:color w:val="' + color + '"/><w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/></w:rPr>' +
    '<w:t xml:space="preserve">' + xmlEscape(value) + '</w:t></w:r>';
}
function docxPara(value, { align = 'left', bold = false, size = 18, color = '111111', before = 0, after = 0, italic = false, keepNext = false } = {}) {
  return '<w:p><w:pPr><w:jc w:val="' + align + '"/><w:spacing w:before="' + before + '" w:after="' + after + '" w:line="230" w:lineRule="auto"/>' +
    (keepNext ? '<w:keepNext/>' : '') + '</w:pPr>' + docxRun(value, { bold, size, color, italic }) + '</w:p>';
}
function docxCell(value, width, { fill = '', color = '111111', bold = false, align = 'center', size = 17, gridSpan = 0 } = {}) {
  const shade = fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/>' : '';
  const span = gridSpan ? '<w:gridSpan w:val="' + gridSpan + '"/>' : '';
  return '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + shade + span +
    '<w:vAlign w:val="center"/><w:tcMar><w:top w:w="45" w:type="dxa"/><w:left w:w="45" w:type="dxa"/><w:bottom w:w="45" w:type="dxa"/><w:right w:w="45" w:type="dxa"/></w:tcMar></w:tcPr>' +
    docxPara(value, { align, bold, size, color }) + '</w:tc>';
}
function docxTable(widths, rows, { borders = true } = {}) {
  const total = widths.reduce((a,b)=>a+b,0);
  const edge = borders
    ? '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="555555"/><w:left w:val="single" w:sz="4" w:color="555555"/><w:bottom w:val="single" w:sz="4" w:color="555555"/><w:right w:val="single" w:sz="4" w:color="555555"/><w:insideH w:val="single" w:sz="4" w:color="555555"/><w:insideV w:val="single" w:sz="4" w:color="555555"/></w:tblBorders>'
    : '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>';
  const grid = '<w:tblGrid>' + widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join('') + '</w:tblGrid>';
  const body = rows.map((row,index) => '<w:tr><w:trPr><w:cantSplit/>' + (index===0 && row.header?'<w:tblHeader w:val="true"/>':'') + '</w:trPr>' +
    row.cells.map((cell,i)=>docxCell(cell.value,widths[i]||1000,cell)).join('') + '</w:tr>').join('');
  return '<w:tbl><w:tblPr><w:tblW w:w="'+total+'" w:type="dxa"/><w:tblLayout w:type="fixed"/>'+edge+'</w:tblPr>'+grid+body+'</w:tbl>';
}
function docxLogoParagraph() {
  return '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent cx="868680" cy="868680"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="1" name="ADSSU ROTC Unit Seal"/>' +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="adssu-rotc-logo-export.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="868680" cy="868680"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
}
function docxFormationPage(schedule, group, pageIndex) {
  const navy = '203D67';
  const date = String(schedule.session_date || '').slice(0,10);
  const start = localTime(schedule.starts_at) || String(schedule.start_time || '').slice(0,5);
  const end = localTime(schedule.ends_at) || String(schedule.end_time || '').slice(0,5);
  const timeRange = (start || end) ? [start,end].filter(Boolean).join(' - ') : 'Not specified';
  const rows = group.rows || [];
  const counts = { Present:0, Late:0, Absent:0, Excused:0, 'Not Recorded':0, 'Not Scheduled':0 };
  for (const row of rows) if (Object.hasOwn(counts,row.export_status)) counts[row.export_status]++;
  let body = '';
  const header = [[
    {value:'',align:'center'}, {value:'',align:'left'},
  ]];
  const headerTable = '<w:tbl><w:tblPr><w:tblW w:w="14832" w:type="dxa"/><w:tblLayout w:type="fixed"/>' +
    '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders></w:tblPr>' +
    '<w:tblGrid><w:gridCol w:w="1750"/><w:gridCol w:w="13082"/></w:tblGrid><w:tr>' +
    '<w:tc><w:tcPr><w:tcW w:w="1750" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>'+docxLogoParagraph()+'</w:tc>' +
    '<w:tc><w:tcPr><w:tcW w:w="13082" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>' +
    docxPara('AGUSAN DEL SUR STATE UNIVERSITY',{bold:true,size:32}) +
    docxPara('DEPARTMENT OF MILITARY SCIENCE AND TACTICS',{size:22}) +
    docxPara('ADSSU ROTC UNIT',{bold:true,size:22}) +
    docxPara('San Francisco, Agusan del Sur',{size:20}) +
    '</w:tc></w:tr></w:tbl>';
  body += headerTable;
  body += docxPara('ADSSU ROTC',{align:'center',bold:true,size:32,color:navy,after:0});
  body += docxPara('TRAINING FORMATION ATTENDANCE SHEET',{align:'center',bold:true,size:28,after:55});
  body += docxTable([14832],[{cells:[{value:'Training formation: '+(schedule.title||'Training Formation')+'  |  Date: '+date+'  |  Time: '+timeRange,align:'center',bold:true,size:18}]} ,
    {cells:[{value:'Location: '+(schedule.location||'Not specified')+'  |  Export scope: All eligible platoons; each saved platoon roster is shown separately',align:'center',italic:true,size:18}]}]);
  body += docxPara(String(group.name||'UNASSIGNED').toUpperCase()+(String(group.name||'').toUpperCase().includes('PLATOON')?'':' PLATOON'),{bold:true,size:20,color:navy,before:65,after:55,keepNext:true});
  const headers=['No.','Student ID','Cadet Name','Course / Year','QR Time Recorded','IN Time','OUT Time','Status'];
  const widths=[740,1900,2900,1850,1950,1800,1800,1892];
  const tableRows=[{header:true,cells:headers.map(value=>({value,fill:navy,color:'FFFFFF',bold:true,size:17}))}];
  rows.forEach((r,i)=>{
    const courseYear=[r.course,r.year_level].filter(v=>String(v??'').trim()).join(' / ');
    const name=[r.last_name,r.first_name,r.middle_name].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ', $1');
    tableRows.push({cells:[
      {value:String(i+1)},{value:r.student_id||''},{value:r.cadet_name||name,align:'left'},
      {value:courseYear},{value:r.qr_time||''},{value:r.time_in||''},{value:r.time_out||''},
      {value:r.export_status||'Not Recorded',bold:true,color:r.export_status==='Present'?'27633E':(r.export_status==='Late'||r.export_status==='Absent'?'8C3535':'111111')},
    ]});
  });
  if (!rows.length) tableRows.push({cells:[{value:'No cadets are currently assigned to this platoon.',gridSpan:8,align:'center'}]});
  body += docxTable(widths,tableRows);
  body += docxPara('Total Cadets: '+rows.length+'   |   Present: '+counts.Present+'   |   Late: '+counts.Late+'   |   Absent: '+counts.Absent+'   |   Excused: '+counts.Excused+'   |   Not Recorded: '+counts['Not Recorded'],{bold:true,size:18,color:'182B40',before:70,after:75});
  body += docxTable([7416,7416],[{cells:[
    {value:'Prepared by: __________________________________________',align:'left',size:19},
    {value:'Checked by: __________________________________________',align:'left',size:19},
  ]}],{borders:false});
  if (pageIndex > 0) body = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + body;
  return body;
}
export function createFormationDocx(schedule, groups) {
  const logo = readFileSync(new URL('../../rotc/adssu-rotc-logo-export.png', import.meta.url));
  const pages = (groups.length ? groups : [{name:'No Cadets in Saved Roster',rows:[]}])
    .map((group,index)=>docxFormationPage(schedule,group,index)).join('');
  const documentXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<w:body>'+pages+'<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="480" w:right="504" w:bottom="480" w:left="504" w:header="240" w:footer="240" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const styles='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="20"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
  const types='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>';
  const rootRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
  const docRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/adssu-rotc-logo-export.png"/></Relationships>';
  return zipFiles([
    {name:'[Content_Types].xml',content:types},{name:'_rels/.rels',content:rootRels},
    {name:'word/document.xml',content:documentXml},{name:'word/styles.xml',content:styles},
    {name:'word/_rels/document.xml.rels',content:docRels},{name:'word/media/adssu-rotc-logo-export.png',content:logo},
  ]);
}

export function createDocx(title, subtitle, rows) {
  const groupRows = (Array.isArray(rows) ? rows : []).map(row => ({
    student_id: row[1], cadet_name: row[2], platoon_name: row[3], course: row[4],
    year_level: '', qr_time: row[6] || '', time_in: row[6] || '', time_out: row[7] || '',
    export_status: row[5] || 'Not Recorded',
  }));
  return createFormationDocx({ title, session_date: '', location: subtitle || '', starts_at: null, ends_at: null },
    [{ name: 'ALL CADETS', rows: groupRows }]);
}

function safeSheetName(value, used) {
  const base = String(value || 'Unassigned')
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31) || 'Platoon';
  let name = base;
  let suffix = 2;
  while (used.has(name.toLowerCase())) {
    const tail = ' ' + suffix++;
    name = base.slice(0, 31 - tail.length) + tail;
  }
  used.add(name.toLowerCase());
  return name;
}

function columnName(index) {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const remainder = (n - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function worksheetXml(rows, printable = false) {
  const width = Math.max(1, ...rows.map(row => row.length));
  const height = Math.max(1, rows.length);
  const cells = rows.map((row, rowIndex) => {
    const r = rowIndex + 1;
    const values = row.map((value, colIndex) => {
      const address = columnName(colIndex) + r;
      // Inline strings prevent user-provided text from being interpreted as formulas.
      const style = printable ? (rowIndex === 0 ? 1 : (rowIndex === 3 || rowIndex === 4 ? 2 : (rowIndex === 8 ? 3 : (rowIndex === 7 ? 4 : (rowIndex === rows.length - 2 ? 5 : 0))))) : (rowIndex === 0 ? 2 : 0);
      return '<c r="' + address + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' +
        xmlEscape(spreadsheetSafe(value)) + '</t></is></c>';
    }).join('');
    return '<row r="' + r + '">' + values + '</row>';
  }).join('');
  const lastCell = columnName(width - 1) + height;
  const filter = rows.length > 1
    ? '<autoFilter ref="A1:' + columnName(width - 1) + rows.length + '"/>'
    : '';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (printable ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '') +
    '<dimension ref="A1:' + lastCell + '"/>' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="18"/>' +
    '<sheetData>' + cells + '</sheetData>' + filter +
    (printable ? '<pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '<pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>') +
    '</worksheet>';
}

export function createXlsx(sheets) {
  if (!Array.isArray(sheets) || !sheets.length || sheets.length > 100) {
    throw new ApiError('The attendance workbook contains an invalid number of sheets.', 400);
  }
  const used = new Set();
  const normalized = sheets.map((sheet, index) => ({
    name: safeSheetName(sheet.name || 'Sheet ' + (index + 1), used),
    rows: Array.isArray(sheet.rows) ? sheet.rows : [],
    printable: Boolean(sheet.printable),
  }));
  const workbookSheets = normalized.map((sheet, index) =>
    '<sheet name="' + xmlEscape(sheet.name) + '" sheetId="' + (index + 1) +
    '" r:id="rId' + (index + 1) + '"/>'
  ).join('');
  const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<bookViews><workbookView/></bookViews><sheets>' + workbookSheets + '</sheets></workbook>';
  const workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    normalized.map((sheet, index) =>
      '<Relationship Id="rId' + (index + 1) +
      '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" ' +
      'Target="worksheets/sheet' + (index + 1) + '.xml"/>'
    ).join('') + '</Relationships>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    normalized.map((sheet, index) =>
      '<Override PartName="/xl/worksheets/sheet' + (index + 1) +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    ).join('') + '</Types>';
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  return zipFiles([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/styles.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="14"/><color rgb="FF203D67"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF203D67"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF555555"/></left><right style="thin"><color rgb="FF555555"/></right><top style="thin"><color rgb="FF555555"/></top><bottom style="thin"><color rgb="FF555555"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>' },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    ...normalized.map((sheet, index) => ({
      name: 'xl/worksheets/sheet' + (index + 1) + '.xml',
      content: worksheetXml(sheet.rows, sheet.printable),
    })),
  ]);
}

async function exportRows(sessionId) {
  const sessionResult = await query(
    "SELECT id,title,session_date,activity_type,location,starts_at,ends_at FROM training_sessions WHERE id=$1 LIMIT 1",
    [sessionId],
  );
  const session = sessionResult.rows[0];
  if (!session) throw new ApiError('Training session not found.',404);
  const result = await query(
    "SELECT c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,c.course,c.year_level," +
    "COALESCE(p.name,'Unassigned') AS platoon_name,COALESCE(f.name,'General') AS formation_name," +
    "COALESCE(a.status,'not_recorded') AS status,a.method," +
    "TO_CHAR(a.first_in_at AT TIME ZONE 'Asia/Manila','HH12:MI AM') AS time_in," +
    "TO_CHAR(a.last_out_at AT TIME ZONE 'Asia/Manila','HH12:MI AM') AS time_out," +
    "TO_CHAR(qr.first_qr_at AT TIME ZONE 'Asia/Manila','HH12:MI AM') AS qr_time " +
    "FROM session_roster sr JOIN cadets c ON c.id=sr.cadet_id " +
    "LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session " +
    "LEFT JOIN formations f ON f.id=sr.formation_id_at_session " +
    "LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id " +
    "LEFT JOIN LATERAL (SELECT MIN(e.occurred_at) AS first_qr_at FROM attendance_events e " +
    "WHERE e.session_id=sr.session_id AND e.cadet_id=sr.cadet_id AND UPPER(e.source) LIKE '%QR%') qr ON TRUE " +
    "WHERE sr.session_id=$1 AND sr.eligibility='eligible' " +
    "ORDER BY f.name NULLS FIRST,p.name NULLS FIRST,c.last_name,c.first_name",
    [sessionId],
  );
  const records = result.rows.map(row => {
    const status = row.status === 'not_recorded' ? 'Not Recorded' : statusLabel(row.status);
    return { ...row, export_status: status, cadet_name: [row.last_name,row.first_name,row.middle_name].filter(Boolean).join(', '),
      qr_time: row.qr_time || (String(row.method || '').toLowerCase() === 'qr' ? (row.time_in || '') : ''), time_in: row.time_in || '', time_out: row.time_out || '' };
  });
  const grouped = new Map();
  for (const row of records) {
    const name = String(row.platoon_name || 'Unassigned');
    if (!grouped.has(name)) grouped.set(name, []);
    grouped.get(name).push(row);
  }
  const groups = [...grouped.entries()].map(([name, rows]) => ({ name, rows }));
  const flatRows = records.map((row,index)=>[
    String(index+1),row.student_id,row.cadet_name,row.course,row.year_level,row.platoon_name,
    row.formation_name,row.qr_time,row.time_in,row.time_out,row.export_status,
  ]);
  return { session, rows: flatRows, records, groups };
}
export async function handleAttendanceExport(req,res,url,user) {
  requireRole(user,['admin']);
  if ((req.method || 'GET') !== 'GET') throw new ApiError('Attendance exports use GET.',405);
  const sessionId=safeInteger(url.searchParams.get('schedule_id'),'training session ID');
  const exported=await exportRows(sessionId);
  const session=exported.session;
  const subtitle='Activity: '+session.title+' | Date: '+localDate(session.session_date)+
    (session.location?' | Location: '+session.location:'');
  const action=url.searchParams.get('action') || '';
  const path=url.pathname.split('/').pop();

  if(path==='attendance-export-data.php'){
    return {success:true,data:exported.records,groups:exported.groups,session};
  }
  if(path==='attendance-export.php' || path==='attendance-export-docx.php'){
    const filename='ROTC-Formation-Attendance.docx';
    const content=createFormationDocx(session,exported.groups);
    return {__download:{filename,contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',content}};
  }
  if(path==='attendance-export-xls.php'){
    const headers=['No.','Student ID','Cadet Name','Course / Year','QR Time Recorded','IN Time','OUT Time','Status'];
    const escape=xmlEscape;
    const sections=exported.groups.map(group=>{
      const rows=group.rows.map((r,i)=>'<tr>'+[
        i+1,r.student_id,r.cadet_name,[r.course,r.year_level].filter(Boolean).join(' / '),
        r.qr_time,r.time_in,r.time_out,r.export_status,
      ].map(v=>'<td>'+escape(spreadsheetSafe(v))+'</td>').join('')+'</tr>').join('');
      const head='<tr>'+headers.map(v=>'<th>'+escape(v)+'</th>').join('')+'</tr>';
      return '<h2>'+escape(String(group.name).toUpperCase()+(String(group.name).toUpperCase().includes('PLATOON')?'':' PLATOON'))+'</h2><table><thead>'+head+'</thead><tbody>'+rows+'</tbody></table>';
    }).join('<div class="page-break"></div>');
    const html='<html><head><meta charset="utf-8"><style>@page{size:landscape;margin:.35in}body{font-family:Arial,sans-serif;color:#111}h1,h2,p{text-align:center}h1{color:#203D67;font-size:16pt}h2{color:#203D67;text-align:left;font-size:13pt;margin-top:16px}table{border-collapse:collapse;width:100%;font-size:9pt}th{background:#203D67;color:#fff}th,td{border:1px solid #555;padding:5px;text-align:center}td:nth-child(3){text-align:left}.page-break{page-break-before:always}.meta{border:1px solid #777;padding:8px}</style></head><body><h1>AGUSAN DEL SUR STATE UNIVERSITY</h1><p>DEPARTMENT OF MILITARY SCIENCE AND TACTICS<br><b>ADSSU ROTC UNIT</b><br>San Francisco, Agusan del Sur</p><h1>ADSSU ROTC</h1><h2 style="text-align:center">TRAINING FORMATION ATTENDANCE SHEET</h2><p class="meta">Training formation: '+escape(session.title)+' | Date: '+escape(String(session.session_date).slice(0,10))+' | Time: '+escape(localTime(session.starts_at)+' - '+localTime(session.ends_at))+'<br>Location: '+escape(session.location||'Not specified')+' | Export scope: All eligible platoons</p>'+sections+'</body></html>';
    return {__download:{filename:'ADSSU-ROTC-Formation-Attendance.xls',contentType:'application/vnd.ms-excel; charset=utf-8',content:String.fromCharCode(0xfeff)+html}};
  }
  if(path==='attendance-export-workbook.php'){
    const makePrintRows=(group)=>{
      const counts={Present:0,Late:0,Absent:0,Excused:0,'Not Recorded':0};
      for(const r of group.rows) if(Object.hasOwn(counts,r.export_status)) counts[r.export_status]++;
      const rows=[
        ['AGUSAN DEL SUR STATE UNIVERSITY'],
        ['DEPARTMENT OF MILITARY SCIENCE AND TACTICS'],
        ['ADSSU ROTC UNIT | San Francisco, Agusan del Sur'],
        ['ADSSU ROTC'],
        ['TRAINING FORMATION ATTENDANCE SHEET'],
        ['Training formation: '+session.title+' | Date: '+String(session.session_date).slice(0,10)+' | Time: '+localTime(session.starts_at)+' - '+localTime(session.ends_at)],
        ['Location: '+(session.location||'Not specified')+' | Export scope: All eligible platoons'],
        [String(group.name).toUpperCase()+(String(group.name).toUpperCase().includes('PLATOON')?'':' PLATOON')],
        ['No.','Student ID','Cadet Name','Course / Year','QR Time Recorded','IN Time','OUT Time','Status'],
      ];
      group.rows.forEach((r,i)=>rows.push([i+1,r.student_id,r.cadet_name,[r.course,r.year_level].filter(Boolean).join(' / '),r.qr_time,r.time_in,r.time_out,r.export_status]));
      rows.push(['Total Cadets: '+group.rows.length+' | Present: '+counts.Present+' | Late: '+counts.Late+' | Absent: '+counts.Absent+' | Excused: '+counts.Excused+' | Not Recorded: '+counts['Not Recorded']]);
      rows.push(['Prepared by: __________________________________________','','','','Checked by: __________________________________________']);
      return rows;
    };
    const classRows=[['ADSSU ROTC — CLASS RECORD'],['Training formation: '+session.title+' | Date: '+String(session.session_date).slice(0,10)],['No.','Student ID','Cadet Name','Course / Year','QR Time Recorded','IN Time','OUT Time','Status','Platoon']];
    exported.records.forEach((r,i)=>classRows.push([i+1,r.student_id,r.cadet_name,[r.course,r.year_level].filter(Boolean).join(' / '),r.qr_time,r.time_in,r.time_out,r.export_status,r.platoon_name]));
    const sheets=[{name:'Class Record',rows:classRows},...exported.groups.map(g=>({name:g.name,rows:makePrintRows(g),printable:true}))];
    const eventResult=await query(
      "SELECT c.cadet_number AS student_id,c.first_name,c.last_name,e.event_type,"+
      "TO_CHAR(e.occurred_at AT TIME ZONE 'Asia/Manila','HH12:MI AM') AS recorded_at,"+
      "e.source,COALESCE(u.display_name,u.username,'System') AS officer_name,"+
      "COALESCE(p.name,'Unassigned') AS platoon_name "+
      "FROM attendance_events e JOIN cadets c ON c.id=e.cadet_id "+
      "LEFT JOIN users u ON u.id=e.officer_id "+
      "LEFT JOIN session_roster sr ON sr.session_id=e.session_id AND sr.cadet_id=e.cadet_id "+
      "LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session "+
      "WHERE e.session_id=$1 ORDER BY e.occurred_at,e.id",[sessionId]);
    sheets.push({name:'IN OUT Log',rows:[['Student ID','Cadet Name','Event','Recorded At','Source','Officer','Platoon'],...eventResult.rows.map(r=>[r.student_id,[r.first_name,r.last_name].filter(Boolean).join(' '),r.event_type,r.recorded_at,r.source,r.officer_name,r.platoon_name])]});
    const content=createXlsx(sheets);
    return {__download:{filename:'ADSSU-ROTC-Formation-Attendance.xlsx',contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',content}};
  }
  if(path==='schedules-export.php'){
    const headers=['Training date','Activity','Type','Location'];
    const csv=[headers,...[[localDate(session.session_date),session.title,session.activity_type,session.location]]]
      .map(row=>row.map(csvEscape).join(',')).join('\r\n');
    return {__download:{filename:'ADSSU-ROTC-Formation-Attendance.xls',contentType:'application/vnd.ms-excel; charset=utf-8',content:String.fromCharCode(0xfeff)+html}};
  }
  throw new ApiError('Unsupported export request.',404);
}
