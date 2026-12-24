import { query, withTransaction } from './db.js';
import { ApiError, fail, safeInteger } from './http.js';
import { requireRole } from './sessions.js';
import { assertCadetInOfficerPlatoon } from './officer-scope.js';
import { auditEvent } from './audit.js';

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

async function archiveCurrentPhoto(tx,cadetId) {
  const current=await tx.query(
    `SELECT c.cadet_number AS student_id,
            COALESCE(NULLIF(BTRIM(CONCAT_WS(' ',c.first_name,c.middle_name,c.last_name)),''),'Unknown cadet') AS cadet_name,
            p.content_type,p.image_data,p.byte_size,p.updated_at
       FROM cadets c JOIN cadet_photos p ON p.cadet_id=c.id
      WHERE c.id=$1 FOR UPDATE OF c,p`,
    [cadetId],
  );
  const row=current.rows[0];
  if(!row||!row.image_data||!ALLOWED.has(row.content_type))return false;
  const bytes=Buffer.isBuffer(row.image_data)?row.image_data:Buffer.from(row.image_data);
  if(!bytes.length||bytes.length!==Number(row.byte_size)||bytes.length>MAX_PHOTO_BYTES)throw new ApiError('The current ID photo failed its archive integrity check. No replacement was made.',415);
  await tx.query(
    `INSERT INTO cadet_photo_history(cadet_id,student_id,cadet_name,content_type,image_data,byte_size,saved_at)
     SELECT $1,$2,$3,$4,$5,$6,COALESCE($7,NOW())
      WHERE NOT EXISTS(SELECT 1 FROM cadet_photo_history h WHERE h.cadet_id=$1 AND h.image_data=$5)`,
    [cadetId,row.student_id||('CADET-'+cadetId),row.cadet_name,row.content_type,bytes,bytes.length,row.updated_at],
  );
  return true;
}

export async function saveCadetPhoto(tx,cadetId,dataUrl) {
  if(!dataUrl)return null;
  const {bytes,contentType}=decodeCadetPhoto(dataUrl);
  const archivedCurrent=await archiveCurrentPhoto(tx,cadetId);
  await tx.query(
    `INSERT INTO cadet_photos(cadet_id,content_type,image_data,byte_size,updated_at)
     VALUES($1,$2,$3,$4,NOW())
     ON CONFLICT(cadet_id) DO UPDATE SET content_type=EXCLUDED.content_type,image_data=EXCLUDED.image_data,
       byte_size=EXCLUDED.byte_size,updated_at=NOW()`,
    [cadetId,contentType,bytes,bytes.length],
  );
  const photoPath='cadet-photo.php?id='+Number(cadetId);
  // Update the cadet pointer only after the new photo row has been written successfully.
  await tx.query('UPDATE cadets SET photo_path=$1,updated_at=NOW() WHERE id=$2',[photoPath,cadetId]);
  return {photoPath,archivedCurrent};
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.filename, 'utf8');
    const data = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content);
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, end]);
}

function safeFilenamePart(value, fallback) {
  const cleaned = String(value || '').normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return cleaned || fallback;
}

function photoExtension(contentType) {
  return contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : 'webp';
}

function versionTimestamp(value) {
  const parsed=new Date(value||Date.now());
  const safe=Number.isNaN(parsed.getTime())?new Date():parsed;
  return safe.toISOString().replace(/[^0-9]/g,'').slice(0,14);
}

export async function handlePhotos(req,res,url,user,body) {
  const method=req.method || 'GET';
  const role=user?.role;
  const action=url.searchParams.get('action') || '';

  if (method === 'POST') {
    if (body.action === 'restore') {
      requireRole(user,['admin']);
      const cadetId=safeInteger(body.cadet_id,'cadet ID');
      const versionId=safeInteger(body.version_id,'photo version ID');
      const restored=await withTransaction(async tx => {
        const cadetResult=await tx.query('SELECT id,cadet_number,first_name,middle_name,last_name FROM cadets WHERE id=$1 FOR UPDATE',[cadetId]);
        const cadet=cadetResult.rows[0];
        if(!cadet)throw new ApiError('Cadet record not found.',404);
        const historyResult=await tx.query('SELECT content_type,image_data,byte_size FROM cadet_photo_history WHERE id=$1 AND cadet_id=$2 LIMIT 1',[versionId,cadetId]);
        const version=historyResult.rows[0];
        if(!version||!ALLOWED.has(version.content_type))throw new ApiError('The selected photo version was not found.',404);
        const bytes=Buffer.isBuffer(version.image_data)?version.image_data:Buffer.from(version.image_data);
        if(!bytes.length||bytes.length!==Number(version.byte_size)||bytes.length>MAX_PHOTO_BYTES)throw new ApiError('The saved photo version failed its integrity check.',415);
        const archivedCurrent=await archiveCurrentPhoto(tx,cadetId);
        await tx.query(
          'INSERT INTO cadet_photos(cadet_id,content_type,image_data,byte_size,updated_at) VALUES($1,$2,$3,$4,NOW()) ON CONFLICT(cadet_id) DO UPDATE SET content_type=EXCLUDED.content_type,image_data=EXCLUDED.image_data,byte_size=EXCLUDED.byte_size,updated_at=NOW()',
          [cadetId,version.content_type,bytes,bytes.length],
        );
        const path='cadet-photo.php?id='+Number(cadetId);
        await tx.query('UPDATE cadets SET photo_path=$1,updated_at=NOW() WHERE id=$2',[path,cadetId]);
        return {path,archivedCurrent,studentId:cadet.cadet_number,name:[cadet.first_name,cadet.middle_name,cadet.last_name].filter(Boolean).join(' ')};
      });
      await auditEvent(req,user,'cadet_photo_restored','cadet',cadetId,{version_id:versionId,archived_current:restored.archivedCurrent,student_id:restored.studentId});;
      return {
        success:true,
        file_verified:true,
        restored:true,
        message:'The selected photo was restored. The photo that was replaced remains in history.',
        cadet:{cadet_id:cadetId,photo_path:restored.path},
        photo_path:restored.path,
      };
    }

    requireRole(user,['admin','cadet']);
    const cadetId=role==='cadet'
      ? safeInteger(user.cadet_id,'cadet ID')
      : safeInteger(body.cadet_id,'cadet ID');
    if (role==='cadet' && body.cadet_id && Number(body.cadet_id)!==cadetId) {
      throw new ApiError('Cadets may only upload their own ID photo.',403);
    }
    const exists=await query('SELECT id,is_active,archived_at FROM cadets WHERE id=$1 LIMIT 1',[cadetId]);
    const cadet=exists.rows[0];
    if (!cadet || (role==='cadet' && (!cadet.is_active || cadet.archived_at))) {
      throw new ApiError('Cadet record not found or inactive.',404);
    }
    const dataUrl=String(body.photo_data || '');
    if (!dataUrl) fail('Choose an ID photo before uploading.');
    const photoSaved=await withTransaction(tx=>saveCadetPhoto(tx,cadetId,dataUrl));
    await auditEvent(req,user,'cadet_photo_uploaded','cadet',cadetId,{archived_current:photoSaved.archivedCurrent});
    return {
      success:true,
      file_verified:true,
      message:'ID photo uploaded and verified. A labeled history version was saved automatically.',
      cadet:{cadet_id:cadetId,photo_path:photoSaved.photoPath},
      photo_path:photoSaved.photoPath,
    };
  }

  if (method === 'GET') {
    if (action === 'history') {
      requireRole(user,['admin']);
      const cadetId=safeInteger(url.searchParams.get('id'),'cadet ID');
      const result=await query(
        'SELECT h.id AS version_id,h.cadet_id,h.student_id,h.cadet_name,h.saved_at,h.content_type,h.byte_size,COALESCE(p.image_data=h.image_data,FALSE) AS is_current FROM cadet_photo_history h LEFT JOIN cadet_photos p ON p.cadet_id=h.cadet_id WHERE h.cadet_id=$1 ORDER BY h.saved_at DESC,h.id DESC LIMIT 101',
        [cadetId],
      );
      return {
        success:true,
        cadet_id:cadetId,
        truncated:result.rows.length>100,
        photos:result.rows.slice(0,100).map(row=>({...row,version_id:Number(row.version_id),cadet_id:Number(row.cadet_id),byte_size:Number(row.byte_size)})),
      };
    }

    if (action === 'version' || action === 'download-version') {
      requireRole(user,['admin']);
      const versionId=safeInteger(url.searchParams.get('version'),'photo version ID');
      const result=await query(
        'SELECT h.cadet_id,h.student_id,h.cadet_name,h.content_type,h.image_data,h.byte_size,h.saved_at FROM cadet_photo_history h WHERE h.id=$1 LIMIT 1',
        [versionId],
      );
      const row=result.rows[0];
      if (!row || !ALLOWED.has(row.content_type)) throw new ApiError('The saved photo version was not found.',404);
      const bytes=Buffer.isBuffer(row.image_data)?row.image_data:Buffer.from(row.image_data);
      if (!bytes.length || bytes.length!==Number(row.byte_size) || bytes.length>MAX_PHOTO_BYTES) {
        throw new ApiError('The saved photo version failed its integrity check.',415);
      }
      const sid=safeFilenamePart(row.student_id,'CADET');
      const name=safeFilenamePart(row.cadet_name,'UNKNOWN');
      const ext=photoExtension(row.content_type);
      const filename='ROTC-'+sid+'-'+name+'-cadet-'+Number(row.cadet_id)+'-photo-'+versionTimestamp(row.saved_at)+'-v'+versionId+'.'+ext;
      if (action === 'download-version') {
        return {__download:{filename,contentType:row.content_type,content:bytes}};
      }
      return {__binary:{filename,contentType:row.content_type,content:bytes}};
    }

    if (action === 'export-all') {
      requireRole(user,['admin']);
      const result=await query(
        'SELECT id,cadet_id,student_id,cadet_name,content_type,image_data,byte_size,saved_at FROM cadet_photo_history ORDER BY cadet_id,saved_at,id LIMIT 1001',
      );
      if (result.rows.length > 1000) {
        throw new ApiError('There are more than 1,000 saved photo versions. Export by opening each cadet photo history to keep the ZIP within safe download limits.',413);
      }
      const entries=[];
      let totalBytes=0;
      for (const row of result.rows) {
        if (!ALLOWED.has(row.content_type)) continue;
        const bytes=Buffer.isBuffer(row.image_data)?row.image_data:Buffer.from(row.image_data);
        if (!bytes.length || bytes.length!==Number(row.byte_size)) continue;
        totalBytes+=bytes.length;
        if (totalBytes>3_700_000) {
          throw new ApiError('The complete photo archive is larger than one safe download. Download each cadet photo version from the history screen instead.',413);
        }
        const sid=safeFilenamePart(row.student_id,'CADET');
        const name=safeFilenamePart(row.cadet_name,'UNKNOWN');
        const ext=photoExtension(row.content_type);
        entries.push({
          filename:sid+'-'+name+'/ROTC-'+sid+'-'+name+'-cadet-'+Number(row.cadet_id)+'-photo-'+versionTimestamp(row.saved_at)+'-v'+Number(row.id)+'.'+ext,
          content:bytes,
        });
      }
      if (!entries.length) throw new ApiError('No saved cadet photos are available to export.',404);
      const archive=makeStoredZip(entries);
      return {__download:{filename:'ADSSU-ROTC-Cadet-Photos-'+new Date().toISOString().slice(0,10)+'.zip',contentType:'application/zip',content:archive}};
    }

    if (action) throw new ApiError('Unknown photo action.',400);
    requireRole(user,['admin','attendance_officer','cadet']);
    const cadetId=safeInteger(url.searchParams.get('id'),'cadet ID');
    if (role==='cadet' && Number(user.cadet_id)!==cadetId) {
      throw new ApiError('Cadets may only view their own ID photo.',403);
    }
    const result=await query(
      'SELECT c.id,c.is_active,c.archived_at,c.platoon_id,p.content_type,p.image_data,p.byte_size FROM cadets c LEFT JOIN cadet_photos p ON p.cadet_id=c.id WHERE c.id=$1 LIMIT 1',
      [cadetId],
    );
    const row=result.rows[0];
    if (!row) throw new ApiError('Cadet photo record not found.',404);
    assertCadetInOfficerPlatoon(user,row.platoon_id);
    if (role!=='admin' && (!row.is_active || row.archived_at)) {
      throw new ApiError('Active cadet photo not found.',404);
    }
    if (!row.image_data || !ALLOWED.has(row.content_type)) {
      throw new ApiError('A saved cadet photo was not found.',404);
    }
    const bytes=Buffer.isBuffer(row.image_data)?row.image_data:Buffer.from(row.image_data);
    if (bytes.length!==Number(row.byte_size) || bytes.length>MAX_PHOTO_BYTES) {
      throw new ApiError('The saved cadet photo failed storage integrity checks.',415);
    }
    return {
      __binary:{
        filename:'cadet-'+cadetId+'.'+photoExtension(row.content_type),
        contentType:row.content_type,
        content:bytes,
      },
    };
  }

  throw new ApiError('Use GET to view a cadet photo or POST to upload one.',405);
}
