# Supabase migration status for V5.3

**Status: staging schema prepared; Node API and production cutover are not complete.**

## Verified Supabase staging state (2026-12-23)

Project: `ROTC` (`mhfifeyqgczdkyljdskd`).

- The isolated `rotc_v5_stage` schema contains 23 tables.
- RLS is enabled on all 23 staging tables.
- The `rotc_v5_app` database role has schema USAGE and table privileges for server-side access.
- The application role is currently **NOLOGIN** and has no password. This is intentional until a verified private connection configuration is ready.
- `anon`, `authenticated`, and `service_role` have no schema USAGE on `rotc_v5_stage`.
- The existing `public` schema and its 11 legacy tables were not modified by this staging preparation.
- The three staging migrations are recorded:
  - `20261223084556_create_rotc_v5_stage_schema_foundation`
  - `20261223084642_add_rotc_v5_stage_foreign_key_indexes`
  - `20261223084745_protect_rotc_v5_stage_event_history`

## Application migration status

The current V5.3.3 frontend still calls PHP-compatible endpoints (for example `/api/auth.php`, `/api/cadets.php`, and `/api/attendance.php`). The Vercel catch-all currently proxies those requests to the PHP origin. The Node database helper and security helpers are only an initial foundation; they are not a complete backend.

Not yet implemented or verified:

- PostgreSQL driver dependency and lockfile update.
- Private runtime database connection and connection-pool configuration.
- Node API router preserving the frontend's existing PHP-compatible paths and response contracts.
- Login, logout, session persistence, CSRF validation and role enforcement.
- Cadet, platoon, officer, schedule, attendance, correction, announcement, report, export and photo routes.
- QR token migration/reissue plan and durable private photo storage.
- Data migration rehearsal and reconciliation against a verified MariaDB backup.
- End-to-end tests against a non-production Supabase dataset.

## Required deployment configuration

Set these only in Vercel server-side environment variables, never in frontend `VITE_*` variables:

- `DATABASE_URL`: private PostgreSQL connection string for the dedicated application login role, using Supabase's transaction pooler for serverless.
- `SESSION_SECRET`: random secret of at least 32 bytes.
- `PGSSL=require`.
- `PG_POOL_MAX`: low pool size appropriate for serverless.

Do not paste credentials into GitHub, source code, issue comments, or chat. Before enabling the app role for login, set its password through a secure administrative path and verify the exact connection host/username from Supabase's Connect panel.

## Production safety

Do not configure the PHP origin to point at Supabase. Do not change the production alias, remove deployment protection, import the MariaDB fresh-install SQL, copy real cadet records into staging, or disable legacy APIs until route parity and data reconciliation tests pass.

Production must remain on the existing backend until the Node API is complete and tested. The staging schema is currently empty and isolated.
