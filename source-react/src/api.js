// Resolve the API for local PHP development and the deployed Vercel Node backend.
function getApiBase() {
  if (window.ROTC_API_BASE) return new URL(window.ROTC_API_BASE, window.location.href);

  if (import.meta.env.DEV) {
    // `npm run dev` serves the page from the Vite server (port 5173) while PHP
    // runs on Apache. Calling Apache directly would be cross-origin: the PHP API
    // sends no CORS headers and the session cookie would not be sent, so every
    // request failed with "Cannot connect to Apache". Instead, call the Vite
    // server itself; vite.config.js proxies /api/* to Apache's /rotc/api/*.
    return new URL('/api/', window.location.origin);
  }

  // In production, resolve from the actual built asset (e.g. /rotc/assets/index.js).
  const assetScript = Array.from(document.scripts)
    .map((script) => {
      try { return new URL(script.src, document.baseURI); } catch { return null; }
    })
    .find((url) => url && /\/assets\/[^/]+\.js$/i.test(url.pathname));
  if (assetScript) return new URL('../api/', assetScript);

  // Last-resort support for an app deployed as /rotc or /rotc/.
  const appPath = window.location.pathname.match(/^(.*\/rotc)(?:\/|$)/i);
  if (appPath) return new URL(`${appPath[1]}/api/`, window.location.origin);

  const directory = window.location.pathname.endsWith('/')
    ? window.location.pathname
    : window.location.pathname.slice(0, window.location.pathname.lastIndexOf('/') + 1);
  return new URL(`${directory}api/`, window.location.origin);
}

// Sends an API request, refreshes an expired CSRF token once, and returns JSON.
let csrfToken = '';

async function refreshCsrfToken(apiBase) {
  const response = await fetch(new URL('auth.php?action=me', apiBase).href, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const text = await response.text();
  let result;
  try { result = JSON.parse(text); } catch { throw new Error('Could not refresh the security session. Reload the page and sign in again.'); }
  if (!response.ok || !result.csrf_token) {
    const error = new Error(result.message || 'Could not refresh the security session. Reload the page and sign in again.');
    error.status = response.status;
    throw error;
  }
  csrfToken = result.csrf_token;
  window.ROTC_CSRF_TOKEN = csrfToken;
  return csrfToken;
}

export async function api(path, method = 'GET', body) {
  const endpointUrl = new URL(path, getApiBase());
  const upperMethod = method.toUpperCase();
  const send = () => fetch(endpointUrl.href, {
    method: upperMethod,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(!['GET', 'HEAD', 'OPTIONS'].includes(upperMethod) && csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  let response;
  try {
    response = await send();
  } catch {
    if (import.meta.env.DEV) {
      throw new Error('Cannot connect to the local Apache PHP API. Start Apache in XAMPP and open the local ROTC development URL.');
    }
    throw new Error('Cannot connect to the ROTC server. Check your internet connection and try again.');
  }

  let responseText = await response.text();
  let result = null;
  try { result = JSON.parse(responseText); } catch { /* handled below with server details */ }

  // A stale PHP session token is different from an authorization failure. Refresh
  // the session's CSRF token and retry the same request only once.
  const csrfExpired = response.status === 403 && /session token expired|csrf token/i.test(String(result?.message || ''));
  if (csrfExpired && !['GET', 'HEAD', 'OPTIONS'].includes(upperMethod)) {
    try {
      await refreshCsrfToken(getApiBase());
      response = await send();
      responseText = await response.text();
      result = null;
      try { result = JSON.parse(responseText); } catch { /* handled below */ }
    } catch (error) {
      if (error instanceof TypeError) throw new Error('Could not refresh the security session. Reload the page and sign in again.');
      throw error;
    }
  }

  if (!result) {
    const detail = responseText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (response.status === 404) {
      throw new Error(`ROTC API folder not found (HTTP 404): ${endpointUrl.pathname}. The required files should be under C:\\xampp\\htdocs\\rotc\\api. Open http://localhost/rotc/ and make sure rotc\\index.html and rotc\\api\\auth.php exist.`);
    }
    throw new Error(`Invalid server response (HTTP ${response.status}) from ${endpointUrl.pathname}. ${detail || 'The response was empty.'}`);
  }
  if (result.csrf_token) { csrfToken = result.csrf_token; window.ROTC_CSRF_TOKEN = csrfToken; }
  if (!response.ok || result.success === false) {
    const error = new Error(result.message || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return result;
}

export function formatDate(value) {
  if (!value) return '-';
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatTime(value) {
  if (!value) return '-';
  const [h, m] = String(value).split(':');
  const hour = Number(h);
  return `${((hour + 11) % 12) + 1}:${m} ${hour >= 12 ? 'PM' : 'AM'}`;
}

export function formatDateTime(value) {
  if (!value) return '-';
  const [d, t] = String(value).split(' ');
  return `${formatDate(d)}, ${formatTime(t)}`;
}

export const statuses = ['Present', 'Late', 'Absent', 'Excused'];
export const todayISO = () => new Date().toLocaleDateString('en-CA');


// Authenticated downloads preserve the PHP session cookie and surface JSON errors.
export async function downloadApiFile(path, fallbackName = 'download.docx') {
  const endpointUrl = new URL(path, getApiBase());
  const response = await fetch(endpointUrl.href, { credentials: 'same-origin' });
  if (!response.ok) {
    const bodyText = await response.text();
    let message = 'Could not download the file.';
    try { message = JSON.parse(bodyText).message || message; } catch { /* leave default */ }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const filename = match ? decodeURIComponent(match[1] || match[2]) : fallbackName;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
