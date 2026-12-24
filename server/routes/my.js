import { query } from '../db.js';
import { ensurePermanentQr } from '../qr.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail } from '../http.js';
import { requireRole } from '../sessions.js';

function validateProfile(body) {
  const fields = {
    contact_no: String(body.contact_no || '').trim(),
    address: String(body.address || '').trim(),
    email: String(body.email || '').trim(),
    facebook: String(body.facebook || '').trim(),
  };
  if (fields.contact_no && !/^[0-9+\-\s]{7,20}$/.test(fields.contact_no)) fail('Contact number is not valid.');
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) fail('Email address is not valid.');
  if (fields.address.length>255 || fields.email.length>120 || fields.facebook.length>255) fail('Address, email, or Facebook field is too long.');
  return fields;
}

export async function handleMy(req,res,url,user,body) {
  requireRole(user,['cadet']);
  const method=req.method || 'GET';
  const cadetId=Number(user.cadet_id || 0);
  if(!cadetId) throw new ApiError('Your account is not linked to a cadet record.',403);

  if(method==='PUT'){
    const f=validateProfile(body);
    await query(
      'UPDATE cadets SET contact_no=$1,address=$2,email=$3,facebook_url=$4,updated_at=NOW() WHERE id=$5 AND is_active=TRUE',
      [f.contact_no||null,f.address||null,f.email||null,f.facebook||null,cadetId],
    );
    await auditEvent(req,user,'cadet_profile_updated','cadet',cadetId,{fields:['contact_no','address','email','facebook_url']});
  }else if(method!=='GET'){
    throw new ApiError('Unsupported request.',405);
  }

  const qrCode=await ensurePermanentQr(cadetId);
  const cadetResult=await query(
    `SELECT c.id AS cadet_id,c.cadet_number AS student_id,c.first_name,c.middle_name,c.last_name,c.suffix,
            c.course,c.year_level,c.platoon_id,c.is_active,c.contact_no,c.address,c.email,
            c.facebook_url AS facebook,c.photo_path,p.name AS platoon_name
       FROM cadets c LEFT JOIN platoons p ON p.id=c.platoon_id
      WHERE c.id=$1 AND c.is_active=TRUE AND c.archived_at IS NULL LIMIT 1`,
    [cadetId],
  );
  const cadet=cadetResult.rows[0];
  if(!cadet) throw new ApiError('Cadet record not found or is inactive.',404);
  cadet.qr_code=qrCode;

  const earlyDepartureStorage = await query(
    "SELECT to_regclass('attendance_early_departure_requests') AS table_name",
  );
  const earlyDepartureEnabled = Boolean(earlyDepartureStorage.rows[0]?.table_name);
  const earlyDepartureStatusSelect = earlyDepartureEnabled
    ? 'early_departure.status AS early_departure_status,'
    : 'NULL::text AS early_departure_status,';
  const earlyDepartureJoin = earlyDepartureEnabled ? `
       LEFT JOIN LATERAL (
         SELECT r.status FROM attendance_early_departure_requests r
          WHERE r.attendance_id=a.id ORDER BY r.created_at DESC,r.id DESC LIMIT 1
       ) early_departure ON TRUE` : '';

  const schedules=(await query(
    `SELECT s.id AS schedule_id,s.title AS activity_name,s.activity_type,s.session_date AS training_date,
            TO_CHAR(s.starts_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS start_time,
            TO_CHAR(s.ends_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS end_time,s.location,
            s.status AS session_status,(s.status='closed') AS roster_is_complete,
            s.attendance_opens_at AS attendance_open_time,s.attendance_closes_at AS attendance_close_time,
            s.grace_minutes,p.name AS platoon_name_at_session,a.status,
            COALESCE(a.first_in_at,a.last_out_at) AS time_recorded,a.first_in_at,a.last_out_at,
            ${earlyDepartureStatusSelect}
            (SELECT MAX(e.occurred_at) FROM attendance_events e WHERE e.session_id=s.id AND e.cadet_id=$1 AND e.event_type='IN' AND e.outcome='accepted') AS last_in_at,
            (SELECT MAX(e.occurred_at) FROM attendance_events e WHERE e.session_id=s.id AND e.cadet_id=$1 AND e.event_type='OUT') AS last_out_event_at,
            (SELECT COUNT(*)::int FROM attendance_events e WHERE e.session_id=s.id AND e.cadet_id=$1) AS event_count
       FROM training_sessions s
       JOIN session_roster sr ON sr.session_id=s.id AND sr.cadet_id=$1 AND sr.eligibility='eligible'
       LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
       LEFT JOIN attendance a ON a.session_id=s.id AND a.cadet_id=$1
       ${earlyDepartureJoin}
      WHERE s.status<>'cancelled'
      ORDER BY s.session_date DESC,s.starts_at DESC`,
    [cadetId],
  )).rows.map(row=>({
    ...row,
    session_status:row.session_status==='closed'?'Closed':row.session_status==='open'?'Open':row.session_status==='cancelled'?'Cancelled':'Scheduled',
    status:row.status ? String(row.status).charAt(0).toUpperCase()+String(row.status).slice(1) : null,
    early_departure_status:row.early_departure_status ? String(row.early_departure_status).charAt(0).toUpperCase()+String(row.early_departure_status).slice(1) : null,
    last_out_at:row.last_out_event_at || row.last_out_at,
  })).map(({last_out_event_at,...row})=>row);

  const summary={Present:0,Late:0,Absent:0,Excused:0,completed_sessions:0,attendance_percentage:null};
  let verifiedAttended=0,verifiedExcused=0;
  for(const row of schedules){
    if(row.status && Object.hasOwn(summary,row.status)) summary[row.status]++;
    if(row.session_status==='Closed' && row.roster_is_complete){
      summary.completed_sessions++;
      if(['Present','Late'].includes(row.status)) verifiedAttended++;
      if(row.status==='Excused') verifiedExcused++;
    }
  }
  const eligible=Math.max(0,summary.completed_sessions-verifiedExcused);
  summary.attendance_percentage=eligible>0?Math.round(verifiedAttended/eligible*100):null;

  const unread=await query(
    `SELECT COUNT(*)::int AS n FROM announcements a
      LEFT JOIN announcement_reads ar ON ar.announcement_id=a.id AND ar.cadet_id=$1
      LEFT JOIN platoons p ON p.id=$2
     WHERE a.is_published=TRUE AND (a.published_at IS NULL OR a.published_at<=NOW())
       AND (a.expires_at IS NULL OR a.expires_at>NOW())
       AND ar.announcement_id IS NULL
       AND (
         (NOT EXISTS(SELECT 1 FROM announcement_formations af0 WHERE af0.announcement_id=a.id)
          AND NOT EXISTS(SELECT 1 FROM announcement_cadets ac0 WHERE ac0.announcement_id=a.id)
          AND NOT EXISTS(SELECT 1 FROM announcement_platoons ap0 WHERE ap0.announcement_id=a.id))
         OR EXISTS(SELECT 1 FROM announcement_cadets ac WHERE ac.announcement_id=a.id AND ac.cadet_id=$1)
         OR EXISTS(SELECT 1 FROM announcement_platoons ap WHERE ap.announcement_id=a.id AND ap.platoon_id=$2)
         OR EXISTS(SELECT 1 FROM announcement_formations af WHERE af.announcement_id=a.id AND af.formation_id=p.formation_id)
       )`,
    [cadetId,cadet.platoon_id],
  );
  summary.unread_announcements=Number(unread.rows[0]?.n || 0);
  return {
    success:true,
    message:method==='PUT'?'Your available ID details were updated.':null,
    cadet,schedules,summary,
  };
}

export async function handleMyQr(req,res,user) {
  requireRole(user,['cadet']);
  const cadetId=Number(user.cadet_id || 0);
  if(!cadetId) throw new ApiError('Your login is not linked to a cadet record.',403);
  const token=await ensurePermanentQr(cadetId);
  return {
    success:true,qr_code:token,permanent:true,
    message:'This is your permanent unique ROTC QR code. It does not refresh when you sign in or open it again.',
  };
}
