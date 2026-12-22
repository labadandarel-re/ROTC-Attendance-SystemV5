export function normalizeFacebookUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || /\s/.test(raw)) return '';
  let candidate = raw;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = /^(?:www\.|m\.)?(?:facebook\.com|fb\.com|fb\.me)\//i.test(candidate)
      ? `https://${candidate}`
      : /^[A-Za-z0-9.]{3,100}$/.test(candidate) ? `https://www.facebook.com/${encodeURIComponent(candidate)}` : '';
  }
  if (!candidate) return '';
  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase();
    if (!['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com', 'www.fb.com', 'fb.me'].includes(host) || !url.pathname || url.username || url.password) return '';
    const safe = new URL(`https://www.facebook.com${url.pathname}`);
    if (url.pathname.toLowerCase() === '/profile.php' && /^\d{5,30}$/.test(url.searchParams.get('id') || '')) safe.searchParams.set('id', url.searchParams.get('id'));
    return safe.href;
  } catch {
    return '';
  }
}
