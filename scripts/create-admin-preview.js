import { existsSync } from 'node:fs';
import { closePool, withTransaction } from '../server/db.js';
import { generateTemporaryPassword, hashPassword } from '../server/passwords.js';

// Load only the explicitly pulled Preview environment file when DATABASE_URL is not already set.
if (!process.env.DATABASE_URL && existsSync('.env.preview.local')) {
  process.loadEnvFile('.env.preview.local');
}

const username = 'rotcadmin';
const displayName = 'ROTC System Administrator';

function assertPreviewDatabase() {
  if (process.env.ROTC_ADMIN_TARGET !== 'preview') {
    throw new Error('Safety check: set ROTC_ADMIN_TARGET=preview to confirm this is a Preview-only operation.');
  }
  if (process.env.VERCEL === '1') {
    throw new Error('Run this script locally, not inside a deployed Vercel function.');
  }
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('DATABASE_URL is missing. Pull the Preview environment locally first.');
  const url = new URL(raw);
  const dbUser = decodeURIComponent(url.username);
  if (
    !url.hostname.endsWith('.pooler.supabase.com') ||
    url.port !== '6543' ||
    !dbUser.startsWith('rotc_v5_app.')
  ) {
    throw new Error('Safety check failed: DATABASE_URL must use the restricted rotc_v5_app Supabase transaction pooler.');
  }
}

async function main() {
  assertPreviewDatabase();

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);

  const admin = await withTransaction(async (client) => {
    // Serialize this one-time setup so two runs cannot create competing admins.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('rotc_v5_stage:initial-admin'))");

    const existing = await client.query(
      "SELECT id, username, role FROM users WHERE username = $1 OR role = 'admin' LIMIT 1",
      [username],
    );
    if (existing.rowCount) {
      throw new Error('An admin account or the username rotcadmin already exists. No account was created.');
    }

    const inserted = await client.query(
      `INSERT INTO users
        (username, display_name, password_hash, role, cadet_id, station_id, is_active, must_change_password)
       VALUES ($1, $2, $3, 'admin', NULL, NULL, TRUE, TRUE)
       RETURNING id, username, display_name, role, must_change_password`,
      [username, displayName, passwordHash],
    );
    return inserted.rows[0];
  });

  console.log('\nPreview admin account created successfully.');
  console.log(`Username: ${admin.username}`);
  console.log(`Temporary password: ${temporaryPassword}`);
  console.log('Target: Preview database (rotc_v5_stage)');
  console.log('You must change this password immediately after the first login.');
  console.log('Keep this terminal output private; it will not be shown again.\n');
}

main()
  .catch((error) => {
    console.error(`Admin setup failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool().catch(() => {});
  });
