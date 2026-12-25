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

async function activePlatoon(tx, value) {
  const id = safeInteger(value,'platoon ID');
  const result = await tx.query('SELECT id,name FROM platoons WHERE id=$1 AND is_active=TRUE LIMIT 1',[id]);
  if (!result.rows[0]) throw new ApiError('Select an active platoon.',400);
  return { id:Number(result.rows[0].id), name:result.rows[0].name };
}

export async function handleOfficers(req,res,url,user,body) {
  requireRole(user,['admin']);
  const method=req.method || 'GET';
  const action=url.searchParams.get('action') || '';

  if (method==='GET' && action==='platoons') {
    const result=await query('SELECT id,name,is_active FROM platoons WHERE is_active=TRUE ORDER BY name');
    return {success:true,data:result.rows.map(row=>({...row,id:Number(row.id)}))};
  }

  if (method==='GET') {
    const result=await query(
      'SELECT u.id AS user_id,u.username,u.display_name,u.platoon_id,p.name AS platoon_name,u.is_active '+
      "FROM users u LEFT JOIN platoons p ON p.id=u.platoon_id WHERE u.role='attendance_officer' "+
      'ORDER BY u.display_name,u.username',
    );
    return {success:true,data:result.rows.map(row=>({...row,user_id:Number(row.user_id),
      platoon_id:row.platoon_id===null?null:Number(row.platoon_id),
      assignment_status:row.platoon_id===null?'pending':'assigned'}))};
  }

  if (method==='POST' && action==='create') {
    const displayName=clean(body.display_name,120);
    const username=clean(body.officer_id || body.username,40);
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) fail('Officer ID must be 3–40 characters and use letters, numbers, dots, underscores, or hyphens.');
    const password=generateTemporaryPassword();
    const passwordHash=await hashPassword(password);
    const saved=await withTransaction(async tx=>{
      const platoon=await activePlatoon(tx,body.platoon_id);
      const existing=await tx.query('SELECT id FROM users WHERE LOWER(username)=LOWER($1) LIMIT 1',[username]);
      if (existing.rows[0]) throw new ApiError('That username is already in use.',409);
      const inserted=await tx.query(
        "INSERT INTO users (username,display_name,password_hash,role,cadet_id,station_id,platoon_id,must_change_password,is_active,created_by) "+
        "VALUES ($1,$2,$3,'attendance_officer',NULL,NULL,$4,TRUE,TRUE,$5) RETURNING id",
        [username,displayName,passwordHash,platoon.id,user.user_id],
      );
      return {id:Number(inserted.rows[0].id),platoon};
    });
    await auditEvent(req,user,'attendance_officer_created','user',saved.id,{username,platoon_id:saved.platoon.id,platoon_name:saved.platoon.name});
    return {success:true,message:'Attendance Officer account created and assigned to a platoon. A random temporary password was generated and must be changed after sign-in.',
      user_id:saved.id,officer_id:username,username,platoon:saved.platoon,temporary_password:password};
  }

  if (method==='POST' && action==='assign-platoon') {
    const id=safeInteger(body.user_id,'officer ID');
    const saved=await withTransaction(async tx=>{
      const platoon=await activePlatoon(tx,body.platoon_id);
      const updated=await tx.query(
        "UPDATE users SET platoon_id=$1,session_version=session_version+1,updated_at=NOW() "+
        "WHERE id=$2 AND role='attendance_officer' RETURNING id,username",
        [platoon.id,id],
      );
      if (!updated.rows[0]) throw new ApiError('Officer account was not found.',404);
      await tx.query('DELETE FROM user_sessions WHERE user_id=$1',[id]);
      return {user:updated.rows[0],platoon};
    });
    await auditEvent(req,user,'attendance_officer_platoon_assigned','user',id,{platoon_id:saved.platoon.id,platoon_name:saved.platoon.name});
    return {success:true,message:'Officer assigned to the selected platoon. The officer must sign in again.',platoon:saved.platoon};
  }

  if (method==='POST' && action==='status') {
    const id=safeInteger(body.user_id,'officer ID');
    const active=Boolean(body.is_active);
    const result=await query("UPDATE users SET is_active=$1,session_version=session_version+1,updated_at=NOW() WHERE id=$2 AND role='attendance_officer' RETURNING id",[active,id]);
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
      await tx.query("UPDATE users SET password_hash=$1,must_change_password=TRUE,session_version=session_version+1,failed_login_count=0,locked_until=NULL,updated_at=NOW() WHERE id=$2 AND role='attendance_officer'",[passwordHash,id]);
      await tx.query('DELETE FROM user_sessions WHERE user_id=$1',[id]);
      return found.rows[0].username;
    });
    await auditEvent(req,user,'attendance_officer_password_reset','user',id);
    return {success:true,message:'Officer login reset. The new temporary password must be changed after sign-in.',username:result,temporary_password:password};
  }

  throw new ApiError('Unsupported officer request.',405);
}
