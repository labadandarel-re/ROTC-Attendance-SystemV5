# Supabase migration status for V5.3

**Status: staging schema prepared; Node API and production cutover are not complete.**

## Verified Supabase staging state (2026-12-23)

Project: `ROTC` (`mhfifeyqgczdkyljdskd`), region `us-east-1`, PostgreSQL 17.

- The isolated `rotc_v5_stage` schema contains 23 tables.
- RLS is enabled on all 23 staging tables.
- The `rotc_v5_app` role has schema USAGE and table privileges for server-side access. Its RLS policies are scoped to that role.
- The application role is now **LOGIN-enabled** after the owner ran the password-setting SQL in Supabase. The password is intentionally not recorded in this repository. Do not use the default `postgres` account as the application identity.
- The application role does not have `BYPASSRLS`.
- `anon`, `authenticated`, and `service_role` have no schema USAGE on `rotc_v5_stage`.
- The existing `public` schema and its 11 legacy tables were not modified by this staging preparation.
- Staging has no migrated live cadet, user, photo, or attendance data.
- The three staging migrations are recorded:
  - `20261223084556_create_rotc_v5_stage_schema_foundation`
  - `20261223084642_add_rotc_v5_stage_foreign_key_indexes`
  - `20261223084745_protect_rotc_v5_stage_event_history`

## Supabase transaction pooler details

Verified from the project's Connect dialog:

- Connection mode: **Shared pooler — Transaction**
- Host: `aws-2-us-east-1.pooler.supabase.com`
- Port: `6543`
- Database: `postgres`
- Project reference: `mhfifeyqgczdkyljdskd`
- Shared pooler username format is `<database-role>.<project-ref>`; for the dedicated application role use `rotc_v5_app.mhfifeyqgczdkyljdskd`.
- The displayed `[YOUR-DATABASE-PASSWORD]` is a placeholder, not a usable credential.

Supabase recommends transaction mode for serverless functions. Keep the Node connection pool small (one client per warm serverless instance) and do not use named/prepared statements with the shared transaction pooler. See [Supabase connection guidance](https://supabase.com/docs/guides/database/connecting-to-postgres).

## Vercel preview configuration

The following variables have been added to the Vercel **Preview** environment, scoped to Git branch `feature/node-supabase-backend`:

- `PGSSL=require` (plain setting)
- `PG_POOL_MAX=1` (plain setting)
- `SESSION_SECRET` (sensitive, encrypted at rest; a unique random secret of at least 32 bytes)

The following variable is still missing and is required for a database connection:

- `DATABASE_URL`: `postgresql://rotc_v5_app.mhfifeygczdkyljdskd:<URL-SAFE-ROLE-PASSWORD>@aws-2-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`

The role has LOGIN enabled, but the password configured in Supabase is not available to the deployment configuration. Set or rotate a strong password for the dedicated application role in Supabase SQL Editor, then add the matching encrypted `DATABASE_URL` in Vercel Preview. Never paste that value into GitHub, this document, chat, or a source file:

```sql
ALTER ROLE rotc_v5_app WITH LOGIN PASSWORD '<PASTE-NEW-URL-SAFE-PASSWORD-HERE>';
ALTER ROLE rotc_v5_app IN DATABASE postgres
  SET search_path = rotc_v5_stage, public;
```

Then add `DATABASE_URL` and `SESSION_SECRET` as **Encrypted** Vercel environment variables for **Preview only**, scoped to `feature/node-supabase-backend`. Do not add these staging credentials to Production. Do not use the default `postgres` login for the application.

## Application migration status

The current V5.3.3 frontend still calls PHP-compatible endpoints (for example `/api/auth.php`, `/api/cadets.php`, and `/api/attendance.php`). The Vercel catch-all currently proxies those requests to the PHP origin. The Node database helper and security helpers are only an initial foundation; they are not a complete backend.

Not yet implemented or verified:

- PostgreSQL driver dependency and lockfile update.
- Live private runtime database connection from a Vercel preview function.
- Node API router preserving the frontend's existing PHP-compatible paths and response contracts.
- Login, logout, session persistence, CSRF validation and role enforcement.
- Cadet, platoon, officer, schedule, attendance, correction, announcement, report, export and photo routes.
- QR token migration/reissue plan and durable private photo storage.
- Data migration rehearsal and reconciliation against a verified MariaDB backup.
- End-to-end tests against a non-production Supabase dataset.

## Production safety

Do not configure the PHP origin to point at Supabase. Do not change the production alias, remove deployment protection, import the MariaDB fresh-install SQL, copy real cadet records into staging, or disable legacy APIs until route parity and data reconciliation tests pass.

Production must remain on the existing backend until the Node API is complete and tested. The staging schema is currently empty and isolated.
