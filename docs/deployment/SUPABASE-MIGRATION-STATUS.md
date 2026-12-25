# ROTC V5 Node.js / Supabase migration status

**Status: staging implementation branch only. Not production-ready. Do not merge or promote yet.**

Last verified: 2026-12-23. Latest source commit checked: `e185a387bcbcc94724fa881423285c410cf6598c`. This document distinguishes source/build checks from application runtime tests.

## Supabase staging state

Project: `ROTC` (`mhfifeyqgczdkyljdskd`), region `us-east-1`, PostgreSQL 17.

- Isolated `rotc_v5_stage` schema contains **24 tables**.
- RLS is enabled on all 24 tables; all have the `rotc_v5_app` server policy.
- `rotc_v5_app` is LOGIN-enabled, has no `BYPASSRLS`, has schema USAGE, and has the intended table grants (SELECT/INSERT on 24; UPDATE/DELETE on 22).
- `anon`, `authenticated`, and `service_role` have no schema USAGE on `rotc_v5_stage`.
- Audit and attendance-event history are protected against app-role update/delete.
- Node PostgreSQL connections explicitly send `options=-c search_path=rotc_v5_stage,public`; the role does not rely on a persistent search_path setting.
- Existing `public` schema and its 11 legacy tables were not changed by the staging work.
- Staging contains no migrated live users, cadets, QR assignments, attendance, or photos. `cadet_photos` is empty.

Recorded stage migrations:

- `20261223084556_create_rotc_v5_stage_schema_foundation`
- `20261223084642_add_rotc_v5_stage_foreign_key_indexes`
- `20261223084745_protect_rotc_v5_stage_event_history`
- `20261223092011_add_private_cadet_photo_storage`
- `20261223093600_document_v2_cadet_qr_token_storage`

Cadet photos are stored in a private RLS-protected table, not a public bucket.

## Vercel Preview configuration

Branch-scoped Preview variables currently present:

- `SESSION_SECRET` (sensitive)
- `PGSSL=require`
- `PG_POOL_MAX=1`

**Missing from Preview:** `DATABASE_URL` and `CADET_QR_SECRET_V2_BASE64`.

The required database URL format is:

```text
postgresql://rotc_v5_app.mhfifeyqgczdkyljdskd:<PASSWORD>@aws-2-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require
```

Use Supabase's shared transaction pooler on port 6543 and the restricted `rotc_v5_app` role. Configure the password and URL directly in the Supabase/Vercel dashboards; never paste secrets into chat, GitHub, source files, logs, or this document. Do not use the broad `postgres` superuser as the application login and do not put staging credentials into Production.

The Preview code can derive an isolated temporary V2 QR key from its branch-scoped session secret when the dedicated Preview key is absent. Production does **not** allow this fallback. The original Production `CADET_QR_SECRET_BASE64` key is never read by the V2 QR signer.

## Implemented in the migration branch

The React frontend continues to use its existing PHP-style `/api/*.php` URLs, now routed to the Node handler.

- Login/logout, database sessions, CSRF, inactivity timeout, temporary-password changes, scrypt hashes, and legacy PHP `$2y$` bcrypt verification with one-way upgrade to scrypt after a successful login.
- Cadet registration, list/edit/archive/restore, linked cadet credentials, bulk import, permanent V2 QR tokens, private photo upload/display.
- Platoons, attendance officers/stations, training sessions, and saved roster snapshots.
- QR IN/OUT, manual attendance events, attendance summaries, offline roster and idempotent offline sync.
- Attendance corrections, targeted announcements and read receipts.
- Dashboard, reports, CSV, Word and Excel-compatible HTML exports, and audit log reads.

Implemented: real multi-sheet XLSX attendance workbook with Class Record, per-platoon, and IN/OUT Log sheets. Database backup download/restore remains unavailable.

## Verification completed

Latest migration commit checked: `e185a387bcbcc94724fa881423285c410cf6598c`.

- GitHub Actions run **51306178982** completed successfully: locked install, frontend tests, Node API syntax checks, Node backend tests (including XLSX package tests, export sanitization, and request replay tests), PHP feature/schema-safety tests, PHP lint, and Vite production build.
- The generated XLSX file was independently validated: `unzip -t` reported no compressed-data errors and `openpyxl` opened it and read the `Class Record`, `Alpha Platoon`, and `IN OUT Log` worksheets.
- The last successful Vercel Preview deployment is **dpl_5JHjm1sDtHx8ShUv5viHXh45vrUf** (READY) for commit `f04420bfbf90604b99dadab17f46dac916a0a48d`. A newer deployment check is currently failing with Vercel's build-rate-limit status, so the newest commit does not yet have its own successful Preview build.
- Independent sandbox run: 13 frontend tests passed, 25 Node backend tests passed, PHP feature tests passed, PHP syntax checks passed for all 24 API PHP files, and Vite production build passed. The sandbox runtime was Node 24 (the repo requires Node 26); GitHub CI is the authoritative Node 26 run.
- Read-query SQL was checked with `EXPLAIN` against the actual staging schema for schedules, attendance roster, cadet session history, cadet announcement feed, dashboard totals, auth sessions, cadet search, officers/stations, corrections, reports, photos, and audit log.
- Write statement shapes were checked with `EXPLAIN` (no inserts executed) for cadets, users, training sessions, attendance, attendance events, correction requests, announcements, and photo upsert.
- Schema/security checks: 24/24 tables have RLS; all 24 have app policies; app privileges and event/audit protections were verified.

These are build, syntax, unit, and SQL-shape checks—not a successful application-to-database runtime test.

## Remaining release blockers

1. Add the missing encrypted Preview `DATABASE_URL` and a dedicated Preview `CADET_QR_SECRET_V2_BASE64`.
2. Run the Preview health endpoint and verify it reports `rotc_v5_stage`; then exercise login, session/CSRF, roles, CRUD, QR scans, offline replay, photos, corrections, announcements, dashboard and exports with synthetic data.
3. Test bcrypt-to-scrypt upgrade against the actual staging database role.
4. Rehearse migration from a verified MariaDB backup and reconcile counts/hashes before migrating any live data.
5. Implement or approve a secure database backup/restore workflow before claiming full feature parity.

## Production safety

- Production remains on the existing `main` deployment and legacy backend.
- PR #2 remains draft and unmerged.
- No Production DATABASE_URL, session secret, V2 QR key, domain alias, or live database data has been changed by this migration work.
- Do not merge, promote, or assign the Production domain until every release blocker above passes.
- Do not import destructive MariaDB fresh-install SQL into the existing production database or Supabase staging.
