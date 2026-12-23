import { query, withTransaction } from '../db.js';
import { generateTemporaryPassword, hashPassword } from '../passwords.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail, safeInteger } from '../http.js';
import { requireRole } from '../sessions.js';

function clean(value, max) {
  const result = String(value ?? '').trim();
  if (!result || result.length > max) fail('Enter a valid value.');
  return result;
}

export async function handleOfficers(req,res,url,user,body) {
  requireRole(user,['admin']);
  const method=req.method || 'GET';
  const action=url.searchParams.get('action') || '';

  if (method==='GET' && action==='stations') {
    const result=await query('SELECT id,name,is_active FROM stations ORDER BY name');
    return {success:true,data:result.rows};
  }

  if (method==='POST' && action==='create-station') {
    const name=clean(body.name,100);
    const result=await query(
      'INSERT INTO stations (name,is_active) VALUES ($1,TRUE) ON CONFLICT (name) DO UPDATE SET is_active=TRUE RETURNING id,name',
      [name],
    );
    const station=result.rows[0];
    await auditEvent(req,user,'station_created','station',Number(station.id),{name:station.name});
    return {success:true,message:'Station created or selected.',station:{id:Number(station.id),name:station.name}};
  }

  if (method==='GET') {
    const result=await query(
      'SELECT u.id AS user_id,u.username,u.display_name,u.station_id,s.name AS station_name,u.is_active '+
      "FROM users u LEFT JOIN stations s ON s.id=u.station_id WHERE u.role='attendance_officer' "+
      'ORDER BY u.display_name,u.username',
    );
    return {success:true,data:result.rows};
  }

  if (method==='POST' && action==='create') {
    const displayName=clean(body.display_name,120);
    const username=clean(body.officer_id || body.username,40);
    const stationName=clean(body.station_name,100);
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
      fail('Officer ID must be 3–40 characters and use letters, numbers, dots, underscores, or hyphens.');
    }
    const password=generateTemporaryPassword();
    const passwordHash=await hashPassword(password);
    const saved=await withTransaction(async tx=>{
      const station=await tx.query('SELECT id FROM stations WHERE name=$1 AND is_active=TRUE',[stationName]);
      if (!station.rows[0]) throw new ApiError('Select a station that already exists.',400);
      const existing=await tx.query('SELECT id FROM users WHERE LOWER(username)=LOWER($1) LIMIT 1',[username]);
      if (existing.rows[0]) throw new ApiError('That username is already in use.',409);
      const inserted=await tx.query(
        "INSERT INTO users (username,display_name,password_hash,role,cadet_id,station_id,must_change_password,is_active,created_by) "+
        "VALUES ($1,$2,$3,'attendance_officer',NULL,$4,TRUE,TRUE,$5) RETURNING id",
        [username,displayName,passwordHash,station.rows[0].id,user.user_id],
      );
      return Number(inserted.rows[0].id);
    });
    await auditEvent(req,user,'attendance_officer_created','user',saved,{username,station:stationName});
    return {
      success:true,message:'Attendance Officer account created. A random temporary password was generated and must be changed after sign-in.',
      user_id:saved,officer_id:username,username,temporary_password:password,
    };
  }

  if (method==='POST' && action==='status') {
    const id=safeInteger(body.user_id,'officer ID');
    const active=Boolean(body.is_active);
    const result=await query(
      "UPDATE users SET is_active=$1,session_version=session_version+1,updated_at=NOW() "+
      "WHERE id=$2 AND role='attendance_officer' RETURNING id",
      [active,id],
    );
    if (!result.rows[0]) throw new ApiError('Officer account was not found or already had that status.',404);
    if (!active) await query('DELETE FROM user_sessions WHERE user_id=$1',[id]);
    await auditEvent(req,user,active?'attendance_officer_activated':'attendance_officer_deactivated','user',id);
    return {success:true,message:active?'Officer account activated.':'Officer account deactivated.'};
  }

  if (method==='POST' && action==='reset-password') {
    const id=safeInteger(body.user_id,'officer ID');
    const password=generateTemporaryPassword();
    const passwordHash=await hashPassword(password);
    const result=await withTransaction(async tx=>{
      const found=await tx.query("SELECT username FROM users WHERE id=$1 AND role='attendance_officer' FOR UPDATE",[id]);
      if (!found.rows[0]) throw new ApiError('Officer account was not found.',404);
      await tx.query(
        "UPDATE users SET password_hash=$1,must_change_password=TRUE,session_version=session_version+1,failed_login_count=0,locked_until=NULL,updated_at=NOW() "+
        "WHERE id=$2 AND role='attendance_officer'",
        [passwordHash,id],
      );
      await tx.query('DELETE FROM user_sessions WHERE user_id=$1',[id]);
      return found.rows[0].username;
    });
    await auditEvent(req,user,'attendance_officer_password_reset','user',id);
    return {
      success:true,message:'Officer login reset. The new temporary password must be changed after sign-in.',
      username:result,temporary_password:password,
    };
  }

  throw new ApiError('Unsupported officer request.',405);
}
