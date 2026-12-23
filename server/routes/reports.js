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
    's.session_date AS training_date,TO_CHAR(s.starts_at AT TIME ZONE \'Asia/Manila\',\'HH24:MI:SS\') AS start_time '+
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
    const headers=['Date','Student ID','Last Name','First Name','Course','Year Level','Training','Platoon','Status','IN','OUT'];
    const csvCell=value=>{const text=String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'');const safe=/^[\u0000-\u0020]*[=+@-]/.test(text) ? "'"+text : text;return '"'+safe.replace(/"/g,'""')+'"';};
    const lines=[headers,...data.map(row=>[
      row.training_date,row.student_id,row.last_name,row.first_name,row.course,row.year_level,
      row.activity_name,row.platoon_name,row.status,row.first_in_at,row.last_out_at,
    ])].map(line=>line.map(csvCell).join(',')).join('\r\n');
    return {__download:{filename:'ADSSU-ROTC-Attendance.csv',contentType:'text/csv; charset=utf-8',content:'\uFEFF'+lines}};
  }
  if(action==='xls'){
    const escape=value=>String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const safeCell=value=>{const text=String(value??'');return /^[\u0000-\u0020]*[=+@-]/.test(text) ? "'"+text : text;};
    const rows=data.map(row=>'<tr>'+[
      row.training_date,row.student_id,row.last_name+', '+row.first_name,row.course,row.year_level,
      row.activity_name,row.platoon_name,row.status,row.first_in_at,row.last_out_at,
    ].map(value=>'<td>'+escape(safeCell(value))+'</td>').join('')+'</tr>').join('');
    const table='<table><thead><tr>'+['Date','Student ID','Cadet','Course','Year','Training','Platoon','Status','IN','OUT'].map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table>';
    return {__download:{filename:'ADSSU-ROTC-Attendance-Report.xls',contentType:'application/vnd.ms-excel; charset=utf-8',content:'<html><meta charset="utf-8"><body>'+table+'</body></html>'}};
  }
  return {success:true,data,totals};
}
