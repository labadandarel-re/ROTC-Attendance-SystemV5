import { query, withTransaction } from '../db.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail, safeInteger, normalizeStatus } from '../http.js';
import { requireRole } from '../sessions.js';

function audienceCondition(a, cadet, platoon) {
  return "((" +
    "NOT EXISTS (SELECT 1 FROM announcement_formations af0 WHERE af0.announcement_id=" + a + ".id) " +
    "AND NOT EXISTS (SELECT 1 FROM announcement_platoons ap0 WHERE ap0.announcement_id=" + a + ".id) " +
    "AND NOT EXISTS (SELECT 1 FROM announcement_cadets ac0 WHERE ac0.announcement_id=" + a + ".id)) " +
    "OR EXISTS (SELECT 1 FROM announcement_cadets ac WHERE ac.announcement_id=" + a + ".id AND ac.cadet_id=" + cadet + ".id) " +
    "OR EXISTS (SELECT 1 FROM announcement_platoons ap WHERE ap.announcement_id=" + a + ".id AND ap.platoon_id=" + platoon + ".id) " +
    "OR EXISTS (SELECT 1 FROM announcement_formations af WHERE af.announcement_id=" + a + ".id AND af.formation_id=" + platoon + ".formation_id))";
}

// datetime-local has no offset: interpret it as Philippine Standard Time.
function parseAnnouncementDate(value) {
  if (!value) return null;
  const raw = String(value);
  return new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw) ? `${raw}+08:00` : raw);
}

function displayStatus(row) {
  if (row.expires_at && new Date(row.expires_at) <= new Date()) return 'Archived';
  if (!row.is_published) return 'Draft';
  if (row.publish_at && new Date(row.publish_at) > new Date()) return 'Scheduled';
  return 'Published';
}

async function getAdminDetail(id) {
  const base = await query(
    "SELECT a.id AS announcement_id,a.title,a.body AS message,a.priority," +
    "a.published_at AS publish_at,a.expires_at,a.created_at,a.is_published " +
    "FROM announcements a WHERE a.id=$1",
    [id],
  );
  const row = base.rows[0];
  if (!row) throw new ApiError('Announcement not found.', 404);
  const [formations, platoons, cadets, readers, counts] = await Promise.all([
    query('SELECT formation_id FROM announcement_formations WHERE announcement_id=$1 ORDER BY formation_id', [id]),
    query('SELECT platoon_id FROM announcement_platoons WHERE announcement_id=$1 ORDER BY platoon_id', [id]),
    query('SELECT cadet_id FROM announcement_cadets WHERE announcement_id=$1 ORDER BY cadet_id', [id]),
    query(
      'SELECT r.read_at,c.cadet_number AS student_id,c.first_name,c.last_name,p.name AS platoon_name ' +
      'FROM announcement_reads r JOIN cadets c ON c.id=r.cadet_id LEFT JOIN platoons p ON p.id=c.platoon_id ' +
      'WHERE r.announcement_id=$1 ORDER BY r.read_at DESC',
      [id],
    ),
    query(
      "SELECT COUNT(DISTINCT c.id)::int AS recipient_count," +
      "COUNT(DISTINCT ar.cadet_id)::int AS read_count " +
      "FROM announcements a JOIN cadets c ON c.is_active=TRUE AND c.archived_at IS NULL " +
      "LEFT JOIN platoons p ON p.id=c.platoon_id " +
      "LEFT JOIN announcement_reads ar ON ar.cadet_id=c.id AND ar.announcement_id=a.id " +
      "WHERE a.id=$1 AND " + audienceCondition('a','c','p'),
      [id],
    ),
  ]);
  row.formation_ids = formations.rows.map(x => Number(x.formation_id));
  row.platoon_ids = platoons.rows.map(x => Number(x.platoon_id));
  row.cadet_ids = cadets.rows.map(x => Number(x.cadet_id));
  row.readers = readers.rows;
  row.recipient_count = counts.rows[0]?.recipient_count || 0;
  row.read_count = counts.rows[0]?.read_count || 0;
  row.audience_type = row.cadet_ids.length ? 'cadets' : row.platoon_ids.length ? 'platoons' : row.formation_ids.length ? 'formations' : 'all';
  row.status = displayStatus(row);
  return row;
}

export async function handleAnnouncements(req, res, url, user, body) {
  const method = req.method || 'GET';
  const action = url.searchParams.get('action') || '';
  const id = url.searchParams.get('id') ? safeInteger(url.searchParams.get('id'), 'announcement ID') : null;
  const isAdmin = user.role === 'admin';

  if (method === 'GET' && !isAdmin) {
    requireRole(user, ['cadet']);
    if (!user.cadet_id) throw new ApiError('Your account is not linked to a cadet record.', 403);
    const visible = audienceCondition('a','c','p');
    const result = await query(
      "SELECT a.id AS announcement_id,a.title,a.body AS message,a.priority," +
      "a.published_at AS publish_at,a.expires_at,a.created_at," +
      "CASE WHEN ar.announcement_id IS NULL THEN 0 ELSE 1 END AS is_read,ar.read_at," +
      "'Published' AS status " +
      "FROM announcements a JOIN cadets c ON c.id=$1 LEFT JOIN platoons p ON p.id=c.platoon_id " +
      "LEFT JOIN announcement_reads ar ON ar.announcement_id=a.id AND ar.cadet_id=c.id " +
      "WHERE a.is_published=TRUE AND (a.published_at IS NULL OR a.published_at<=NOW()) " +
      "AND (a.expires_at IS NULL OR a.expires_at>NOW()) " +
      "AND c.is_active=TRUE AND c.archived_at IS NULL AND " + visible +
      " ORDER BY CASE a.priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END," +
      "a.published_at DESC NULLS LAST,a.created_at DESC LIMIT 300",
      [user.cadet_id],
    );
    return { success: true, data: result.rows };
  }

  if (method === 'POST' && !isAdmin && action === 'read') {
    requireRole(user, ['cadet']);
    if (!id || !user.cadet_id) throw new ApiError('Announcement not found.', 404);
    const visible = audienceCondition('a','c','p');
    const check = await query(
      "SELECT a.id FROM announcements a JOIN cadets c ON c.id=$2 " +
      "LEFT JOIN platoons p ON p.id=c.platoon_id " +
      "WHERE a.id=$1 AND a.is_published=TRUE " +
      "AND (a.published_at IS NULL OR a.published_at<=NOW()) " +
      "AND (a.expires_at IS NULL OR a.expires_at>NOW()) " +
      "AND c.is_active=TRUE AND c.archived_at IS NULL AND " + visible + " LIMIT 1",
      [id,user.cadet_id],
    );
    if (!check.rows[0]) throw new ApiError('Announcement is not available to this account.',404);
    await query(
      'INSERT INTO announcement_reads (announcement_id,cadet_id) VALUES ($1,$2) ON CONFLICT (announcement_id,cadet_id) DO NOTHING',
      [id,user.cadet_id],
    );
    return { success: true, message: 'Announcement marked as read.' };
  }

  requireRole(user, ['admin']);

  if (method === 'GET') {
    if (id) return { success: true, data: await getAdminDetail(id) };
    const result = await query(
      "SELECT a.id AS announcement_id,a.title,a.body AS message,a.priority," +
      "a.published_at AS publish_at,a.expires_at,a.created_at,a.is_published," +
      "CASE WHEN a.expires_at IS NOT NULL AND a.expires_at<=NOW() THEN 'Archived' " +
      "WHEN NOT a.is_published THEN 'Draft' WHEN a.published_at>NOW() THEN 'Scheduled' ELSE 'Published' END AS status," +
      "CASE WHEN EXISTS(SELECT 1 FROM announcement_cadets ac WHERE ac.announcement_id=a.id) THEN 'cadets' " +
      "WHEN EXISTS(SELECT 1 FROM announcement_platoons ap WHERE ap.announcement_id=a.id) THEN 'platoons' " +
      "WHEN EXISTS(SELECT 1 FROM announcement_formations af WHERE af.announcement_id=a.id) THEN 'formations' ELSE 'all' END AS audience_type," +
      "(SELECT COUNT(*)::int FROM announcement_reads ar WHERE ar.announcement_id=a.id) AS read_count " +
      "FROM announcements a ORDER BY a.created_at DESC LIMIT 300",
    );
    return { success: true, data: result.rows };
  }

  if (method === 'POST' && action === 'archive') {
    if (!id) fail('Missing announcement ID.');
    const result = await query(
      'UPDATE announcements SET expires_at=GREATEST(NOW(),created_at + INTERVAL '1 second',COALESCE(published_at,created_at) + INTERVAL '1 second'),updated_at=NOW() WHERE id=$1 AND (expires_at IS NULL OR expires_at>NOW()) RETURNING id',
      [id],
    );
    if (!result.rows[0]) throw new ApiError('Announcement not found or already archived.', 404);
    await auditEvent(req,user,'announcement_archived','announcement',id);
    return { success: true, message: 'Announcement archived. Read receipts and history were preserved.' };
  }

  if (method === 'POST' || method === 'PUT') {
    if (method === 'PUT' && !id) fail('Missing announcement ID.');
    const title = String(body.title || '').trim();
    const message = String(body.message || body.body || '').trim();
    const priority = normalizeStatus(body.priority || 'normal');
    const status = normalizeStatus(body.status || 'published');
    const audience = normalizeStatus(body.audience_type || 'all');
    const publishAt = parseAnnouncementDate(body.publish_at);
    const expiresAt = parseAnnouncementDate(body.expires_at);
    if (status !== 'published' && publishAt && Number.isNaN(publishAt.getTime())) fail('Enter a valid publish date.');
    if (status === 'scheduled' && !publishAt) fail('Choose a publish date and time for a scheduled announcement.');
    if (expiresAt && Number.isNaN(expiresAt.getTime())) fail('Enter a valid expiry date.');
    if (!title || title.length > 180) fail('Enter an announcement title up to 180 characters.');
    if (!message || message.length > 10000) fail('Enter an announcement message up to 10,000 characters.');
    if (!['normal','important','urgent'].includes(priority)) fail('Choose a valid announcement priority.');
    if (!['draft','scheduled','published'].includes(status)) fail('Choose Draft, Scheduled, or Published.');
    if (!['all','platoons','cadets','formations'].includes(audience)) fail('Choose a valid announcement audience.');
    const platoonIds = [...new Set((Array.isArray(body.platoon_ids) ? body.platoon_ids : []).map(Number).filter(x => Number.isSafeInteger(x) && x > 0))];
    const cadetIds = [...new Set((Array.isArray(body.cadet_ids) ? body.cadet_ids : []).map(Number).filter(x => Number.isSafeInteger(x) && x > 0))];
    const formationIds = [...new Set((Array.isArray(body.formation_ids) ? body.formation_ids : []).map(Number).filter(x => Number.isSafeInteger(x) && x > 0))];
    if (audience === 'platoons' && !platoonIds.length) fail('Choose at least one platoon.');
    if (audience === 'cadets' && !cadetIds.length) fail('Choose at least one cadet.');
    if (audience === 'formations' && !formationIds.length) fail('Choose at least one formation.');
    const isPublished = status !== 'draft';
    // Explicit Published always overrides any stale/future scheduling field.
    // Scheduled retains its supplied time; Draft is never visible to cadets.
    const publishValue = status === 'published' ? new Date() : publishAt;
    if (expiresAt && publishValue && expiresAt <= publishValue) fail('The expiry time must be later than the publish time.');

    const savedId = await withTransaction(async tx => {
      if (platoonIds.length) {
        const valid = await tx.query('SELECT COUNT(*)::int AS n FROM platoons WHERE is_active=TRUE AND id=ANY($1::bigint[])', [platoonIds]);
        if (valid.rows[0].n !== platoonIds.length) fail('One or more selected platoons are unavailable.');
      }
      if (cadetIds.length) {
        const valid = await tx.query('SELECT COUNT(*)::int AS n FROM cadets WHERE is_active=TRUE AND archived_at IS NULL AND id=ANY($1::bigint[])', [cadetIds]);
        if (valid.rows[0].n !== cadetIds.length) fail('One or more selected cadets are unavailable.');
      }
      if (formationIds.length) {
        const valid = await tx.query('SELECT COUNT(*)::int AS n FROM formations WHERE is_active=TRUE AND id=ANY($1::bigint[])', [formationIds]);
        if (valid.rows[0].n !== formationIds.length) fail('One or more selected formations are unavailable.');
      }
      let announcementId = id;
      if (method === 'POST') {
        const inserted = await tx.query(
          'INSERT INTO announcements (title,body,priority,published_at,expires_at,is_published,created_by) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
          [title,message,priority,publishValue,expiresAt,isPublished,user.user_id],
        );
        announcementId = Number(inserted.rows[0].id);
      } else {
        const updated = await tx.query(
          'UPDATE announcements SET title=$1,body=$2,priority=$3,published_at=$4,expires_at=$5,is_published=$6,updated_at=NOW() WHERE id=$7 RETURNING id',
          [title,message,priority,publishValue,expiresAt,isPublished,id],
        );
        if (!updated.rows[0]) throw new ApiError('Announcement not found.',404);
        await tx.query('DELETE FROM announcement_formations WHERE announcement_id=$1',[id]);
        await tx.query('DELETE FROM announcement_platoons WHERE announcement_id=$1',[id]);
        await tx.query('DELETE FROM announcement_cadets WHERE announcement_id=$1',[id]);
      }
      if (audience === 'platoons') {
        for (const pid of platoonIds) await tx.query('INSERT INTO announcement_platoons (announcement_id,platoon_id) VALUES ($1,$2)',[announcementId,pid]);
      }
      if (audience === 'cadets') {
        for (const cid of cadetIds) await tx.query('INSERT INTO announcement_cadets (announcement_id,cadet_id) VALUES ($1,$2)',[announcementId,cid]);
      }
      if (audience === 'formations') {
        for (const fid of formationIds) await tx.query('INSERT INTO announcement_formations (announcement_id,formation_id) VALUES ($1,$2)',[announcementId,fid]);
      }
      return announcementId;
    });
    await auditEvent(req,user,method==='POST'?'announcement_created':'announcement_updated','announcement',savedId,{title,audience_type:audience,priority,status});
    return { success:true,message:method==='POST'?'Announcement created successfully.':'Announcement updated successfully.',announcement_id:savedId };
  }

  throw new ApiError('Unsupported announcement request.',405);
}
