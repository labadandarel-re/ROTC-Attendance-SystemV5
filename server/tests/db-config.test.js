import test from 'node:test';
import assert from 'node:assert/strict';
import { databasePoolConfig } from '../db-config.js';

const base = {
  DATABASE_URL: 'postgresql://rotc_v5_app.projectref:secret@aws-2-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require',
  VERCEL: '1',
};

test('requires a PostgreSQL connection string', () => {
  assert.throws(() => databasePoolConfig({}), /DATABASE_URL is required/);
  assert.throws(() => databasePoolConfig({ DATABASE_URL: 'not a url' }), /valid PostgreSQL connection URL/);
  assert.throws(() => databasePoolConfig({ DATABASE_URL: 'https://example.test' }), /PostgreSQL protocol/);
});

test('accepts Supabase transaction pooler and restricted app role on Vercel', () => {
  const config = databasePoolConfig(base);
  assert.equal(config.max, 1);
  assert.equal(config.ssl.rejectUnauthorized, false);
  assert.equal(new URL(config.connectionString).searchParams.has('sslmode'), false);
  assert.equal(config.connectionTimeoutMillis, 10_000);
  assert.equal(config.options, '-c search_path=rotc_v5_stage,public');
});

test('supports explicit full certificate verification when requested', () => {
  const config = databasePoolConfig({ ...base, PGSSL: 'verify-full' });
  assert.equal(config.ssl.rejectUnauthorized, true);
});

test('rejects direct or session pooler URLs on Vercel', () => {
  assert.throws(
    () => databasePoolConfig({ ...base, DATABASE_URL: 'postgresql://rotc_v5_app.projectref:secret@aws-2-us-east-1.pooler.supabase.com:5432/postgres' }),
    /transaction pooler on port 6543/,
  );
});

test('rejects a postgres superuser connection for Vercel', () => {
  assert.throws(
    () => databasePoolConfig({ ...base, DATABASE_URL: 'postgresql://postgres.projectref:secret@aws-2-us-east-1.pooler.supabase.com:6543/postgres' }),
    /restricted rotc_v5_app/,
  );
});

test('validates pool size and keeps TLS enabled in production', () => {
  assert.throws(() => databasePoolConfig({ ...base, PG_POOL_MAX: '0' }), /between 1 and 5/);
  assert.throws(() => databasePoolConfig({ ...base, PG_POOL_MAX: '8' }), /between 1 and 5/);
  assert.throws(() => databasePoolConfig({ ...base, PGSSL: 'disable' }), /TLS cannot be disabled/);
});

test('allows local connection settings while retaining a safe pool default', () => {
  const config = databasePoolConfig({
    DATABASE_URL: 'postgresql://localhost:5432/rotc',
    NODE_ENV: 'development',
    PGSSL: 'disable',
  });
  assert.equal(config.max, 1);
  assert.equal(config.ssl, false);
  assert.equal(config.options, '-c search_path=rotc_v5_stage,public');
});
