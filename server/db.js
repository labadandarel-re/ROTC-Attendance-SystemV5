import pg from 'pg';
import { databasePoolConfig } from './db-config.js';

const { Pool } = pg;
let pool;

function createPool() {
  return new Pool(databasePoolConfig());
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
  return Number(result.rows[0]?.connected) === 1;
}

export async function closePool() {
  if (!pool) return;
  const current = pool;
  pool = undefined;
  await current.end();
}
