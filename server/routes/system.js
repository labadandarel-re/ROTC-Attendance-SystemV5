import { query } from '../db.js';
import { ApiError } from '../http.js';
import { requireRole } from '../sessions.js';

function actionLabel(action) {
  const labels={
    login_success:'Signed in',password_changed:'Changed password',cadet_created:'Registered cadet',
    cadet_updated:'Updated cadet record',cadet_archived:'Archived cadet',cadet_restored:'Restored cadet',
    cadets_bulk_imported:'Imported cadets',attendance_in:'Recorded attendance IN',
    attendance_out:'Recorded attendance OUT',attendance_manually_corrected:'Corrected attendance',
    training_session_created:'Created training session',training_session_updated:'Updated training session',
    training_session_open:'Opened training session',training_session_close:'Closed training session',
    training_session_cancel:'Cancelled training session',announcement_created:'Created announcement',
    announcement_updated:'Updated announcement',announcement_archived:'Archived announcement',
    attendance_officer_created:'Created attendance officer',attendance_officer_password_reset:'Reset officer password',
    cadet_login_reset:'Reset cadet password',cadet_permanent_qr_assigned:'Initialized permanent cadet QR',
  };
  return labels[action] || String(action||'').replace(/[_-]/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
}
function summary(details) {
  if(!details || typeof details!=='object') return '—';
  const forbidden=new Set(['password','password_hash','temporary_password','token','qr_code','qr_token','secret']);
  const parts=[];
  for(const [key,value] of Object.entries(details)){
    if(forbidden.has(key.toLowerCase()) || value===null || value==='') continue;
    const label=key.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
    const shown=typeof value==='object'?JSON.stringify(value):String(value);
    parts.push(label+': '+shown);
  }
  return parts.length?parts.join(' · '):'—';
}
export async function handleSystem(req,res,url,user) {
  requireRole(user,['admin']);
  if((req.method||'GET')!=='GET') throw new ApiError('Unsupported system action.',405);
  const action=url.searchParams.get('action')||'';
  if(action==='audit'){
    const rows=(await query(
      "SELECT a.id AS audit_id,a.action,a.entity_type,a.entity_id,a.details AS details_json,a.created_at,"+
      "u.username,u.display_name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id "+
      "WHERE a.action NOT IN ('cadet_qr_token_issued','cadet_permanent_qr_assigned') "+
      "ORDER BY a.created_at DESC,a.id DESC LIMIT 500",
    )).rows.map(row=>({
      ...row,action_label:actionLabel(row.action),details_summary:summary(row.details_json),
    })).map(({details_json,...row})=>row);
    return {success:true,data:rows};
  }
  if(action==='backups'){
    return {success:true,data:[],history_supported:false,message:'Database backup downloads are not enabled on the Node migration preview.'};
  }
  if(action==='backup'){
    throw new ApiError('Database backup download is not implemented in the Node migration preview. Use Supabase-managed backups and a verified export workflow.',501);
  }
  throw new ApiError('Unsupported system action.',404);
}
