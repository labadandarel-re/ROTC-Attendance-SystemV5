import { query, withTransaction } from './db.js';
import { ApiError, fail, safeInteger } from './http.js';
import { requireRole } from './sessions.js';

const MAX_PHOTO_BYTES = 2_800_000;
const ALLOWED = new Set(['image/jpeg','image/png','image/webp']);

export function decodeCadetPhoto(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > 4_000_000) {
    throw new ApiError('Choose a JPG, PNG, or WEBP photo that fits the upload limit.',413);
  }
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match || !ALLOWED.has(match[1])) fail('Choose a JPG, PNG, or WEBP photo.');
  const bytes = Buffer.from(match[2].replace(/\s/g,''),'base64');
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) {
    throw new ApiError('The cropped ID photo must be smaller than 2.8 MB for a secure serverless upload.',413);
  }
  // Verify the declared MIME type against the image signature. Do not trust
  // the browser-provided file name or Content-Type alone.
  const jpeg = bytes.length >= 3 && bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff;
  const png = bytes.length >= 8 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp = bytes.length >= 12 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP';
  const valid = (match[1]==='image/jpeg' && jpeg) || (match[1]==='image/png' && png) || (match[1]==='image/webp' && webp);
  if (!valid) fail('The uploaded file is not a valid JPEG, PNG, or WEBP image.',415);
  return { bytes, contentType:match[1] };
}

export async function saveCadetPhoto(tx,cadetId,dataUrl) {
  if (!dataUrl) return null;
  const {bytes,contentType}=decodeCadetPhoto(dataUrl);
  await tx.query(
    `INSERT INTO cadet_photos (cadet_id,content_type,image_data,byte_size,updated_at)
     VALUES ($1,$2,$3,$4,NOW())
     ON CONFLICT (cadet_id) DO UPDATE SET
       content_type=EXCLUDED.content_type,image_data=EXCLUDED.image_data,
       byte_size=EXCLUDED.byte_size,updated_at=NOW()`,
    [cadetId,contentType,bytes,bytes.length],
  );
  const photoPath=`cadet-photo.php?id=${Number(cadetId)}`;
  await tx.query('UPDATE cadets SET photo_path=$1,updated_at=NOW() WHERE id=$2',[photoPath,cadetId]);
  return photoPath;
}

export async function handlePhotos(req,res,url,user,body) {
  const method=req.method || 'GET';
  const role=user?.role;
  if(method==='POST') {
    requireRole(user,['admin','cadet']);
    const cadetId=role==='cadet'
      ? safeInteger(user.cadet_id,'cadet ID')
      : safeInteger(body.cadet_id,'cadet ID');
    if(role==='cadet' && body.cadet_id && Number(body.cadet_id)!==cadetId) {
      throw new ApiError('Cadets may only upload their own ID photo.',403);
    }
    const exists=await query(
      'SELECT id,is_active,archived_at FROM cadets WHERE id=$1 LIMIT 1',
      [cadetId],
    );
    const cadet=exists.rows[0];
    if(!cadet || (role==='cadet' && (!cadet.is_active || cadet.archived_at))) {
      throw new ApiError('Cadet record not found or inactive.',404);
    }
    const dataUrl=String(body.photo_data || '');
    if(!dataUrl) fail('Choose an ID photo before uploading.');
    const photoPath=await withTransaction(tx=>saveCadetPhoto(tx,cadetId,dataUrl));
    return {
      success:true,file_verified:true,
      message:'ID photo uploaded and verified.',
      cadet:{cadet_id:cadetId,photo_path:photoPath},
      photo_path:photoPath,
    };
  }

  if(method==='GET') {
    requireRole(user,['admin','attendance_officer','cadet']);
    const cadetId=safeInteger(url.searchParams.get('id'),'cadet ID');
    if(role==='cadet' && Number(user.cadet_id)!==cadetId) {
      throw new ApiError('Cadets may only view their own ID photo.',403);
    }
    const result=await query(
      `SELECT c.id,c.is_active,c.archived_at,p.content_type,p.image_data,p.byte_size
         FROM cadets c LEFT JOIN cadet_photos p ON p.cadet_id=c.id
        WHERE c.id=$1 LIMIT 1`,
      [cadetId],
    );
    const row=result.rows[0];
    if(!row) throw new ApiError('Cadet photo record not found.',404);
    if(role!=='admin' && (!row.is_active || row.archived_at)) {
      throw new ApiError('Active cadet photo not found.',404);
    }
    if(!row.image_data || !ALLOWED.has(row.content_type)) {
      throw new ApiError('A saved cadet photo was not found.',404);
    }
    const bytes=Buffer.isBuffer(row.image_data)?row.image_data:Buffer.from(row.image_data);
    if(bytes.length!==Number(row.byte_size) || bytes.length>MAX_PHOTO_BYTES) {
      throw new ApiError('The saved cadet photo failed storage integrity checks.',415);
    }
    return {
      __binary:{
        filename:`cadet-${cadetId}.${row.content_type==='image/jpeg'?'jpg':row.content_type==='image/png'?'png':'webp'}`,
        contentType:row.content_type,
        content:bytes,
      },
    };
  }

  throw new ApiError('Use GET to view a cadet photo or POST to upload one.',405);
}
