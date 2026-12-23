export function databasePoolConfig(env = process.env) {
  const connectionString = env.DATABASE_URL;
  if (typeof connectionString !== 'string' || connectionString.trim() === '') {
    throw new Error('DATABASE_URL is required for the Node.js API.');
  }

  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must use the PostgreSQL protocol.');
  }

  const max = Number.parseInt(env.PG_POOL_MAX || '1', 10);
  if (!Number.isInteger(max) || max < 1 || max > 5) {
    throw new Error('PG_POOL_MAX must be a whole number between 1 and 5.');
  }

  const sslMode = String(env.PGSSL || 'require').toLowerCase();
  if (!['require', 'verify-full', 'no-verify', 'disable'].includes(sslMode)) {
    throw new Error('PGSSL must be require, verify-full, no-verify, or disable.');
  }

  // Vercel functions must use Supabase's shared transaction pooler and the
  // restricted application login, not a broad postgres/superuser connection.
  if (env.VERCEL === '1') {
    if (!url.hostname.endsWith('.pooler.supabase.com') || url.port !== '6543') {
      throw new Error('Vercel must use the Supabase shared transaction pooler on port 6543.');
    }
    const username = decodeURIComponent(url.username);
    if (!username.startsWith('rotc_v5_app.')) {
      throw new Error('Vercel DATABASE_URL must use the restricted rotc_v5_app database role.');
    }
    if (sslMode === 'disable') {
      throw new Error('TLS cannot be disabled for the Vercel database connection.');
    }
  }

  const ssl = sslMode === 'disable'
    ? false
    : { rejectUnauthorized: sslMode !== 'no-verify' };

  return {
    connectionString,
    ssl,
    max,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    application_name: 'adssu-rotc-api',
    // Set this per connection so every unqualified query is confined to the isolated V5 staging schema.
    options: '-c search_path=rotc_v5_stage,public',
    keepAlive: true,
  };
}
