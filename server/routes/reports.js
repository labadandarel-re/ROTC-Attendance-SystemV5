import { query } from '../db.js';
import { ApiError, fail, safeInteger, normalizeStatus, statusLabel } from '../http.js';
import { requireRole } from '../sessions.js';

function validDate(value,label) {
  if(!value) return null;
  const raw=String(value);
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw+'T00:00:00Z') : null;
  if(!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10)!==raw) fail('Enter a valid '+label+'.');
  return raw;
}
export async function handleReports(req,res,url,user) {
  requireRole(user,['admin']);
  if((req.method||'GET')!=='GET') throw new ApiError('Unsupported reports request.',405);
  if(url.searchParams.get('action')==='csv' || url.searchParams.get('action')==='xls') {
    // The shared API handler turns this response descriptor into a file download.
  }
  const from=validDate(url.searchParams.get('from'),'start date');
  const to=validDate(url.searchParams.get('to'),'end date');
  if(from && to && from>to) fail('The start date cannot be later than the end date.');
  const schedule=url.searchParams.get('schedule_id');
  const platoon=url.searchParams.get('platoon_id');
  const status=normalizeStatus(url.searchParams.get('status'));
  const search=String(url.searchParams.get('q')||'').trim().slice(0,120);
  const params=[];
  const where=[];
  if(from){params.push(from);where.push('s.session_date >= $'+params.length);}
  if(to){params.push(to);where.push('s.session_date <= $'+params.length);}
  if(schedule){params.push(safeInteger(schedule,'training session ID'));where.push('a.session_id = $'+params.length);}
  if(platoon){params.push(safeInteger(platoon,'platoon ID'));where.push('sr.platoon_id_at_session = $'+params.length);}
  if(['present','late','absent','excused'].includes(status)){params.push(status);where.push('a.status = $'+params.length);}
  if(search){params.push('%'+search+'%');const n=params.length;where.push('(c.cadet_number ILIKE $'+n+' OR c.first_name ILIKE $'+n+' OR c.last_name ILIKE $'+n+' OR concat_ws(\' \',c.first_name,c.middle_name,c.last_name) ILIKE $'+n+')');}
  const sql=
    'SELECT a.id AS attendance_id,a.session_id AS schedule_id,a.cadet_id,a.status,a.method,'+
    'a.first_in_at AS time_recorded,a.first_in_at,a.last_out_at,a.correction_reason,a.corrected_at,'+
    'c.cadet_number AS student_id,c.first_name,c.last_name,c.course,c.year_level,'+
    'p.name AS platoon_name,f.name AS formation_name,s.title AS activity_name,'+
    's.session_date AS training_date,TO_CHAR(s.starts_at AT TIME ZONE \'Asia/Manila\',\'HH24:MI:SS\') AS start_time,'+
    "TO_CHAR((SELECT MIN(e.occurred_at) FROM attendance_events e WHERE e.session_id=a.session_id AND e.cadet_id=a.cadet_id AND UPPER(e.source) LIKE '%QR%') AT TIME ZONE 'Asia/Manila','HH12:MI AM') AS qr_time "+
    'FROM attendance a JOIN cadets c ON c.id=a.cadet_id JOIN training_sessions s ON s.id=a.session_id '+
    'LEFT JOIN session_roster sr ON sr.session_id=a.session_id AND sr.cadet_id=a.cadet_id '+
    'LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session LEFT JOIN formations f ON f.id=sr.formation_id_at_session '+
    (where.length?'WHERE '+where.join(' AND '):'')+
    ' ORDER BY s.session_date DESC,s.starts_at DESC,c.last_name,c.first_name LIMIT 5000';
  const result=await query(sql,params);
  const data=result.rows.map(row=>({...row,status:statusLabel(row.status),method:statusLabel(row.method)}));
  const totals={Present:0,Late:0,Absent:0,Excused:0};
  for(const row of data) if(Object.hasOwn(totals,row.status)) totals[row.status]++;

  const action=url.searchParams.get('action');
  if(action==='csv'){
    const headers=['No.','Student ID','Cadet Name','Course / Year','QR Time Recorded','IN Time','OUT Time','Status','Training Formation','Date','Platoon'];
    const csvCell=value=>{const text=String(value??'').replace(/[\u0000-\u0008\u000B\u000C-\u001F\uFFFE\uFFFF]/g,'');const safe=/^[\u0000-\u0020]*[=+@-]/.test(text) ? "'"+text : text;return '"'+safe.replace(/"/g,'""')+'"';};
    const lines=[headers,...data.map((row,index)=>[
      index+1,row.student_id,[row.last_name,row.first_name].filter(Boolean).join(', '),
      [row.course,row.year_level].filter(Boolean).join(' / '),(row.qr_time || (String(row.method || '').toLowerCase() === 'qr' ? row.first_in_at : '')),row.first_in_at,row.last_out_at,
      row.status,row.activity_name,row.training_date,row.platoon_name,
    ])].map(line=>line.map(csvCell).join(',')).join('\r\n');
    return {__download:{filename:'ADSSU-ROTC-Attendance.csv',contentType:'text/csv; charset=utf-8',content:'\uFEFF'+lines}};
  }
  if(action==='xls'){
    const escape=value=>String(value??'').replace(/[\u0000-\u0008\u000B\u000C-\u001F\uFFFE\uFFFF]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const safeCell=value=>{const text=String(value??'');return /^[\u0000-\u0020]*[=+@-]/.test(text) ? "'"+text : text;};
    const columns=['No.','Student ID','Cadet Name','Course / Year','QR Time Recorded','IN Time','OUT Time','Status','Training Formation','Date','Platoon'];
    const rows=data.map((row,index)=>'<tr>'+[
      index+1,row.student_id,[row.last_name,row.first_name].filter(Boolean).join(', '),
      [row.course,row.year_level].filter(Boolean).join(' / '),row.qr_time,row.first_in_at,row.last_out_at,
      row.status,row.activity_name,row.training_date,row.platoon_name,
    ].map(value=>'<td>'+escape(safeCell(value))+'</td>').join('')+'</tr>').join('');
    const header=columns.map(h=>'<th>'+escape(h)+'</th>').join('');
    const generated=new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'long'}).format(new Date());
    const scope=[from&&('From '+from),to&&('To '+to),schedule&&('Session '+schedule),platoon&&('Platoon '+platoon),status&&('Status '+status),search&&('Search '+search)].filter(Boolean).join(' | ')||'All matching attendance records';
    const html='<html><head><meta charset="utf-8"><style>@page{size:landscape;margin:.35in}body{font-family:Arial,sans-serif;color:#111}h1,h2,.institution{text-align:center}h1{color:#203D67;font-size:16pt;margin:4px}h2{font-size:13pt;margin:5px}.institution{line-height:1.4}.meta{border:1px solid #777;padding:8px;text-align:center;margin:12px 0}table{border-collapse:collapse;width:100%;font-size:8pt}th{background:#203D67;color:#fff;font-weight:bold}th,td{border:1px solid #555;padding:4px;text-align:center}td:nth-child(3),td:nth-child(9){text-align:left}</style></head><body><div class="institution"><b>AGUSAN DEL SUR STATE UNIVERSITY</b><br>DEPARTMENT OF MILITARY SCIENCE AND TACTICS<br><b>ADSSU ROTC UNIT</b><br>San Francisco, Agusan del Sur</div><h1>ADSSU ROTC</h1><h2>TRAINING FORMATION ATTENDANCE RECORD</h2><div class="meta">Generated: '+escape(generated)+' | Export scope: '+escape(scope)+'</div><table><thead><tr>'+header+'</tr></thead><tbody>'+rows+'</tbody></table><p>Prepared by: __________________________________________ <span style="padding-left:100px">Checked by: __________________________________________</span></p></body></html>';
    return {__download:{filename:'ADSSU-ROTC-Attendance-Record.xls',contentType:'application/vnd.ms-excel; charset=utf-8',content:'\uFEFF'+html}};
  }
  return {success:true,data,totals};
}
