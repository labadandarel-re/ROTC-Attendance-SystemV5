import { query } from '../db.js';
import { ApiError, safeInteger, statusLabel } from '../http.js';
import { requireRole } from '../sessions.js';

export async function handleDashboard(req,res,url,user) {
  requireRole(user,['admin']);
  const requested=url.searchParams.get('schedule_id');
  const todayResult=await query("SELECT TO_CHAR((NOW() AT TIME ZONE 'Asia/Manila')::date, 'YYYY-MM-DD') AS today");
  const today=String(todayResult.rows[0].today).slice(0,10);
  const countsResult=await query(
    `SELECT
      (SELECT COUNT(*)::int FROM cadets WHERE is_active=TRUE AND archived_at IS NULL) AS cadets,
      (SELECT COUNT(*)::int FROM platoons WHERE is_active=TRUE) AS platoons,
      (SELECT COUNT(*)::int FROM training_sessions) AS schedules,
      (SELECT COUNT(*)::int FROM attendance) AS records,
      (SELECT COUNT(*)::int FROM attendance_correction_requests WHERE status='pending') AS pending_requests,
      (SELECT COUNT(DISTINCT s.user_id)::int FROM user_sessions s
        JOIN users u ON u.id=s.user_id
        WHERE s.expires_at>NOW() AND s.last_seen_at>=NOW()-INTERVAL '5 minutes'
          AND u.is_active=TRUE) AS online_users`,
  );
  const sessionsResult=await query(
    `SELECT s.id AS schedule_id,s.title AS activity_name,s.activity_type,s.session_date AS training_date,
            TO_CHAR(s.starts_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS start_time,
            TO_CHAR(s.ends_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS end_time,
            s.location,s.status AS session_status,s.grace_minutes,
            COALESCE(STRING_AGG(DISTINCT p.name,', ' ORDER BY p.name),'') AS platoon_names,
            COUNT(DISTINCT sr.cadet_id) FILTER (WHERE sr.eligibility='eligible')::int AS roster_count
       FROM training_sessions s
       LEFT JOIN session_roster sr ON sr.session_id=s.id
       LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
      WHERE s.session_date=$1
      GROUP BY s.id
      ORDER BY CASE s.status WHEN 'open' THEN 0 WHEN 'scheduled' THEN 1 WHEN 'closed' THEN 2 ELSE 3 END,s.starts_at`,
    [today],
  );
  const sessionsToday=sessionsResult.rows.map(row=>({...row,session_status:statusLabel(row.session_status)}));
  const selectedId=requested ? safeInteger(requested,'training session ID') : Number(sessionsToday[0]?.schedule_id || 0);
  let selected=null;
  const totals={Present:0,Late:0,Absent:0,Excused:0,NotRecorded:0};
  let platoonStats=[];
  let formationStats=[];
  if(selectedId>0){
    const s=await query(
      `SELECT id AS schedule_id,title AS activity_name,activity_type,session_date AS training_date,
              TO_CHAR(starts_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS start_time,
              TO_CHAR(ends_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS end_time,
              location,status AS session_status,grace_minutes
         FROM training_sessions WHERE id=$1`,
      [selectedId],
    );
    selected=s.rows[0] ? {...s.rows[0],session_status:statusLabel(s.rows[0].session_status)} : null;
    if(selected){
      const sum=await query(
        `SELECT COALESCE(a.status,'not_recorded') AS status,COUNT(*)::int AS n
           FROM session_roster sr LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
          WHERE sr.session_id=$1 AND sr.eligibility='eligible'
          GROUP BY COALESCE(a.status,'not_recorded')`,
        [selectedId],
      );
      for(const row of sum.rows){
        const key=row.status==='not_recorded'?'NotRecorded':statusLabel(row.status);
        if(Object.hasOwn(totals,key)) totals[key]=Number(row.n);
      }
      platoonStats=(await query(
        `SELECT COALESCE(p.name,'Unassigned') AS platoon_name,COUNT(*)::int AS cadets,
                COUNT(*) FILTER (WHERE a.status='present')::int AS present,
                COUNT(*) FILTER (WHERE a.status='late')::int AS late,
                COUNT(*) FILTER (WHERE a.status='absent')::int AS absent,
                COUNT(*) FILTER (WHERE a.status='excused')::int AS excused,
                COUNT(*) FILTER (WHERE a.id IS NULL)::int AS not_recorded
           FROM session_roster sr LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
           LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
          WHERE sr.session_id=$1 AND sr.eligibility='eligible'
          GROUP BY sr.platoon_id_at_session,p.name ORDER BY p.name`,
        [selectedId],
      )).rows;
      formationStats=(await query(
        `SELECT COALESCE(f.name,'General') AS formation_name,COUNT(*)::int AS cadets,
                COUNT(*) FILTER (WHERE a.status IN ('present','late'))::int AS present,
                COUNT(*) FILTER (WHERE a.status='absent')::int AS absent,
                COUNT(*) FILTER (WHERE a.status='excused')::int AS excused,
                COUNT(*) FILTER (WHERE a.id IS NULL)::int AS remaining
           FROM session_roster sr LEFT JOIN formations f ON f.id=sr.formation_id_at_session
           LEFT JOIN attendance a ON a.session_id=sr.session_id AND a.cadet_id=sr.cadet_id
          WHERE sr.session_id=$1 AND sr.eligibility='eligible'
          GROUP BY sr.formation_id_at_session,f.name ORDER BY f.name`,
        [selectedId],
      )).rows;
    }
  }
  const upcoming=(await query(
    `SELECT s.id AS schedule_id,s.title AS activity_name,s.activity_type,s.session_date AS training_date,
            TO_CHAR(s.starts_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS start_time,
            TO_CHAR(s.ends_at AT TIME ZONE 'Asia/Manila','HH24:MI:SS') AS end_time,
            s.location,s.status AS session_status,s.grace_minutes,
            COALESCE(STRING_AGG(DISTINCT p.name,', ' ORDER BY p.name),'') AS platoon_names,
            COUNT(DISTINCT sr.cadet_id) FILTER (WHERE sr.eligibility='eligible')::int AS roster_count
       FROM training_sessions s
       LEFT JOIN session_roster sr ON sr.session_id=s.id
       LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
      WHERE s.session_date>=$1 AND s.status<>'cancelled'
      GROUP BY s.id ORDER BY s.session_date,s.starts_at LIMIT 6`,
    [today],
  )).rows.map(row=>({...row,session_status:statusLabel(row.session_status)}));
  const recent=(await query(
    `SELECT e.id AS log_id,e.event_type,e.source,e.occurred_at AS recorded_at,
            c.first_name,c.last_name,c.cadet_number AS student_id,
            s.title AS activity_name,s.session_date AS training_date,p.name AS platoon_name
       FROM attendance_events e JOIN cadets c ON c.id=e.cadet_id
       JOIN training_sessions s ON s.id=e.session_id
       LEFT JOIN session_roster sr ON sr.session_id=e.session_id AND sr.cadet_id=e.cadet_id
       LEFT JOIN platoons p ON p.id=sr.platoon_id_at_session
      ORDER BY e.occurred_at DESC,e.id DESC LIMIT 8`,
  )).rows;
  const stations=(await query(
    `SELECT u.id AS user_id,u.display_name,u.username,u.station_id,s.name AS station_name,u.is_active,
            COUNT(e.id)::int AS scans,MAX(e.occurred_at) AS last_scan
       FROM users u LEFT JOIN stations s ON s.id=u.station_id
       LEFT JOIN attendance_events e ON e.officer_id=u.id AND ($1::bigint IS NULL OR e.session_id=$1)
      WHERE u.role='attendance_officer'
      GROUP BY u.id,s.name ORDER BY s.name,u.display_name`,
    [selectedId || null],
  )).rows;
  const announcements=(await query(
    `SELECT id AS announcement_id,title,body AS message,priority,published_at AS publish_at,created_at
       FROM announcements
      WHERE is_published=TRUE AND (published_at IS NULL OR published_at<=NOW())
        AND (expires_at IS NULL OR expires_at>NOW())
      ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END,
               published_at DESC NULLS LAST,created_at DESC LIMIT 6`,
  )).rows.map(row=>({...row,priority:statusLabel(row.priority)}));
  totals.session_roster=selected ? (await query(
    "SELECT COUNT(*)::int AS n FROM session_roster WHERE session_id=$1 AND eligibility='eligible'",
    [selectedId],
  )).rows[0].n : 0;
  return {
    success:true,today,counts:countsResult.rows[0],totals,selected_session:selected,
    sessions_today:sessionsToday,upcoming,platoons:platoonStats,formations:formationStats,
    stations,recent,announcements,
  };
}
