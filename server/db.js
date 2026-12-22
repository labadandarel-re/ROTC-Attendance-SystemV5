import pg from 'pg';

const { Pool } = pg;
let pool;

function createPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required for the Node.js API.');
  }

  const sslMode = String(process.env.PGSSL || 'require').toLowerCase();
  const ssl = sslMode === 'disable'
    ? false
    : { rejectUnauthorized: sslMode !== 'no-verify' };

  return new Pool({
    connectionString,
    ssl,
    max: Number.parseInt(process.env.PG_POOL_MAX || '5', 10),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    application_name: 'adssu-rotc-api',
  });
}

export function getPool() {
  if (!pool) pool = createPool();
  return pool;
}

export async function query(text, values = []) {
  return getPool().query(text, values);
}

export async function withTransaction(callback) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original transaction error.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function checkDatabase() {
  const result = await query('SELECT 1 AS connected');
  return result.rows[0]?.connected === 1;
}

export async function closePool() {
  if (!pool) return;
  const current = pool;
  pool = undefined;
  await current.end();
}
