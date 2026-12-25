export function databaseSchema(env = process.env) {
  const schema = String(env.ROTC_DB_SCHEMA || 'rotc_v5_stage');
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) {
    throw new Error('ROTC_DB_SCHEMA must be a valid lowercase PostgreSQL schema name.');
  }
  return schema;
}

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

  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat']) {
    url.searchParams.delete(key);
  }

  if (env.VERCEL === '1') {
    if (!url.hostname.endsWith('.pooler.supabase.com') || url.port !== '6543') {
      throw new Error('Vercel must use the Supabase shared transaction pooler on port 6543.');
    }
    const expectedRole = String(env.ROTC_DB_ROLE || 'rotc_v5_app');
    if (!/^[a-z_][a-z0-9_]*$/.test(expectedRole)) {
      throw new Error('ROTC_DB_ROLE must be a valid lowercase PostgreSQL role name.');
    }
    const username = decodeURIComponent(url.username);
    if (!username.startsWith(`${expectedRole}.`)) {
      throw new Error(`Vercel DATABASE_URL must use the restricted ${expectedRole} database role.`);
    }
    if (sslMode === 'disable') {
      throw new Error('TLS cannot be disabled for the Vercel database connection.');
    }
  }

  const ssl = sslMode === 'disable'
    ? false
    : { rejectUnauthorized: sslMode === 'verify-full' };

  return {
    connectionString: url.toString(),
    ssl,
    max,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    application_name: 'adssu-rotc-api',
    options: `-c search_path=${databaseSchema(env)},public`,
    keepAlive: true,
  };
}
