import { URL } from 'node:url';
import { query } from './db.js';
import { sendJson, readJsonBody, ApiError } from './http.js';
import { loadSession, requireLogin, requireCsrf } from './sessions.js';
import { handleAuth } from './routes/auth.js';
import { handleCadets } from './routes/cadets.js';
import { handlePlatoons } from './routes/platoons.js';
import { handleSchedules } from './routes/schedules.js';
import { handleAttendance } from './routes/attendance.js';
import { handleCorrections } from './routes/corrections.js';
import { handleAnnouncements } from './routes/announcements.js';
import { handleOfficers } from './routes/officers.js';
import { handleDashboard } from './routes/dashboard.js';
import { handleReports } from './routes/reports.js';
import { handleMy, handleMyQr } from './routes/my.js';
import { handleSystem } from './routes/system.js';
import { handlePhotos } from './photos.js';
import { handleAttendanceExport } from './routes/exports.js';
import { requireOfficerPlatoon } from './officer-scope.js';

const routes = {
  'auth.php': handleAuth,
  'cadets.php': handleCadets,
  'platoons.php': handlePlatoons,
  'schedules.php': handleSchedules,
  'attendance.php': handleAttendance,
  'correction-requests.php': handleCorrections,
  'announcements.php': handleAnnouncements,
  'officers.php': handleOfficers,
  'dashboard.php': handleDashboard,
  'reports.php': handleReports,
  'my.php': handleMy,
  'my-qr.php': handleMyQr,
  'system.php': handleSystem,
  'photo.php': handlePhotos,
  'cadet-photo.php': handlePhotos,
  'attendance-export.php': handleAttendanceExport,
  'attendance-export-docx.php': handleAttendanceExport,
  'attendance-export-xls.php': handleAttendanceExport,
  'attendance-export-data.php': handleAttendanceExport,
  'attendance-export-workbook.php': handleAttendanceExport,
  'schedules-export.php': handleAttendanceExport,
};

function requestPath(req) {
  const raw = req.url || '/api/health';
  const url = new URL(raw, 'https://rotc.internal');
  const rawPath = url.pathname.startsWith('/api/') ? url.pathname.slice(5) : url.pathname;
  const path = rawPath.startsWith('/') ? rawPath.slice(1) : rawPath;
  return { url, path: path || 'health' };
}

function sendBinary(res, descriptor) {
  const filename = String(descriptor.filename || 'cadet-photo');
  res.statusCode = 200;
  res.setHeader('Content-Type', descriptor.contentType || 'application/octet-stream');
  res.setHeader('Content-Length', String(descriptor.content?.length || 0));
  res.setHeader('Content-Disposition', `inline; filename=\"${filename.replace(/[\\r\\n\" ]/g, '_')}\"`);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.end(descriptor.content || Buffer.alloc(0));
}

function sendDownload(res, descriptor) {
  const filename = String(descriptor.filename || 'download.txt').replace(/[\\r\\n"]/g, '_');
  res.statusCode = 200;
  res.setHeader('Content-Type', descriptor.contentType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(descriptor.content || '');
}

export async function handler(req, res) {
  const method = req.method || 'GET';
  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET,POST,PUT,DELETE,OPTIONS');
    return res.end();
  }

  let routeName = '';
  try {
    const { url, path } = requestPath(req);
    routeName = path;
    if (path === 'health' || path === 'health.php') {
      const result = await query("SELECT 1 AS ok, current_database() AS database, current_schema() AS schema");
      return sendJson(res, 200, { success: true, service: 'adssu-rotc-api', database: result.rows[0].database, schema: result.rows[0].schema });
    }

    const route = routes[path];
    if (!route) throw new ApiError('API endpoint not found.', 404);

    const action = url.searchParams.get('action') || '';
    const isPublicAuth = path === 'auth.php' && (
      (method === 'GET' && ['health','me','active-count'].includes(action)) ||
      (method === 'POST' && action === 'login')
    );

    let session = null;
    if (!isPublicAuth) {
      session = await loadSession(req, res);
      if (!session) throw new ApiError('Please sign in to continue.', 401);
      if (!(path === 'auth.php' && ['change-password','logout'].includes(action))) {
        requireLogin(session);
      }
      if (!['GET','HEAD','OPTIONS'].includes(method)) requireCsrf(req, session);
    } else if (path === 'auth.php' && method === 'GET' && action === 'me') {
      session = await loadSession(req, res);
    }

    const body = ['GET','HEAD','OPTIONS'].includes(method) ? {} : await readJsonBody(req, 4 * 1024 * 1024);
    const user = session?.user || null;
    if (user?.role === 'attendance_officer') {
      const accountAction = path === 'auth.php' && ['me','logout','change-password','activity'].includes(action);
      if (!accountAction) {
        requireOfficerPlatoon(user);
        const allowedOfficerRequest =
          (method === 'GET' && path === 'schedules.php') ||
          (path === 'attendance.php' && (
            (method === 'GET' && ['roster','offline_roster'].includes(action)) ||
            (method === 'POST' && ['scan','lookup','event','offline_sync'].includes(action))
          )) ||
          (method === 'GET' && path === 'cadet-photo.php' && action === '');
        if (!allowedOfficerRequest) {
          throw new ApiError('Attendance Officers may only access their assigned platoon attendance station, account security, and authorized cadet photos.',403);
        }
      }
    }
    const result = path === 'auth.php'
      ? await handleAuth(req, res, url, session, body)
      : path === 'my-qr.php'
        ? await handleMyQr(req, res, user)
        : path === 'dashboard.php'
          ? await handleDashboard(req, res, url, user)
          : await route(req, res, url, user, body);

    if (result && result.__binary) return sendBinary(res, result.__binary);
    if (result && result.__download) return sendDownload(res, result.__download);
    return sendJson(res, 200, result || { success: true });
  } catch (error) {
    const dbUnavailable = [
      'ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','EHOSTUNREACH','57P01','57P02','57P03',
    ].includes(error?.code) || /DATABASE_URL is required|password authentication failed|no pg_hba.conf entry/i.test(String(error?.message || ''));
    const status = Number.isInteger(error?.status) ? error.status
      : Number.isInteger(error?.httpStatus) ? error.httpStatus
        : error?.code === '23505' ? 409
          : error?.code === '23503' ? 409
            : error?.code === '23514' ? 400
              : dbUnavailable ? 503
                : 500;
    if (status >= 500) {
      // Never log request bodies, cookies, credentials, or SQL parameters.
      console.error('[ROTC API]', routeName || 'unknown', error?.code || 'error', error?.message || 'Internal error');
    }
    const message = status >= 500
      ? (status === 503 ? 'The ROTC database service is unavailable. Check the database connection.' : 'The server could not complete this request.')
      : (error?.message || 'Request failed.');
    return sendJson(res, status, { success: false, message });
  }
}

export default handler;
