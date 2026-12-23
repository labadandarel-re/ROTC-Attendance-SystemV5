import { query } from '../db.js';
import { auditEvent } from '../audit.js';
import { ApiError, fail, safeInteger } from '../http.js';
import { requireRole } from '../sessions.js';

function label(value, field, max = 80) {
  const result = String(value ?? '').trim();
  if (!result || result.length > max) fail(`Enter a valid ${field}.`);
  return result;
}

async function resolveFormation(body) {
  if (body.formation_id !== null && body.formation_id !== undefined && body.formation_id !== '') {
    const id = safeInteger(body.formation_id, 'formation ID');
    const found = await query('SELECT id FROM formations WHERE id=$1 AND is_active=TRUE', [id]);
    if (!found.rows[0]) fail('Selected formation does not exist or is inactive.');
    return id;
  }
  const name = String(body.formation_name || '').trim();
  if (!name || name.toLowerCase() === 'general') return null;
  const found = await query('SELECT id FROM formations WHERE LOWER(name)=LOWER($1) AND is_active=TRUE', [name]);
  if (!found.rows[0]) fail('The selected formation name does not match an active formation.');
  return Number(found.rows[0].id);
}

export async function handlePlatoons(req, res, url, user, body) {
  requireRole(user, ['admin']);
  const method = req.method || 'GET';
  const action = url.searchParams.get('action') || '';
  const id = url.searchParams.get('id') ? safeInteger(url.searchParams.get('id'), 'platoon ID') : null;

  if (method === 'GET') {
    const inactive = url.searchParams.get('include_inactive') === '1';
    const result = await query(
      `SELECT p.id AS platoon_id,p.name AS platoon_name,p.formation_id,f.name AS formation_name,
              p.description,p.is_active,COUNT(c.id) FILTER (WHERE c.is_active=TRUE AND c.archived_at IS NULL)::int AS cadet_count
         FROM platoons p LEFT JOIN formations f ON f.id=p.formation_id
         LEFT JOIN cadets c ON c.platoon_id=p.id
        ${inactive ? '' : 'WHERE p.is_active=TRUE'}
        GROUP BY p.id,f.name
        ORDER BY f.name NULLS FIRST,p.name`,
    );
    return { success: true, data: result.rows };
  }

  if (method === 'POST' && action === 'restore') {
    if (!id) fail('Missing platoon ID.');
    const result = await query('UPDATE platoons SET is_active=TRUE WHERE id=$1 AND is_active=FALSE RETURNING id', [id]);
    if (!result.rows[0]) throw new ApiError('Platoon not found or already active.', 404);
    await auditEvent(req, user, 'platoon_restored', 'platoon', id);
    return { success: true, message: 'Platoon restored.' };
  }

  if (method === 'POST' || method === 'PUT') {
    const name = label(body.name || body.platoon_name, 'platoon name');
    const description = String(body.description || '').trim() || null;
    if (description && description.length > 500) fail('Description is too long.');
    const formationId = await resolveFormation(body);
    if (method === 'POST') {
      const result = await query(
        'INSERT INTO platoons (formation_id,name,description,is_active) VALUES ($1,$2,$3,TRUE) RETURNING id',
        [formationId, name, description],
      );
      const newId = Number(result.rows[0].id);
      await auditEvent(req, user, 'platoon_created', 'platoon', newId, { name });
      return { success: true, message: 'Platoon created successfully.', platoon_id: newId };
    }
    if (!id) fail('Missing platoon ID.');
    const result = await query(
      'UPDATE platoons SET formation_id=$1,name=$2,description=$3 WHERE id=$4 RETURNING id',
      [formationId, name, description, id],
    );
    if (!result.rows[0]) throw new ApiError('Platoon not found.', 404);
    await auditEvent(req, user, 'platoon_updated', 'platoon', id, { name });
    return { success: true, message: 'Platoon updated successfully.' };
  }

  if (method === 'DELETE') {
    if (!id) fail('Missing platoon ID.');
    const result = await query('UPDATE platoons SET is_active=FALSE WHERE id=$1 AND is_active=TRUE RETURNING id', [id]);
    if (!result.rows[0]) throw new ApiError('Platoon not found or already inactive.', 404);
    await auditEvent(req, user, 'platoon_archived', 'platoon', id);
    return { success: true, message: 'Platoon deactivated. Existing cadet and attendance history was preserved.' };
  }

  throw new ApiError('Unsupported platoon request.', 405);
}
