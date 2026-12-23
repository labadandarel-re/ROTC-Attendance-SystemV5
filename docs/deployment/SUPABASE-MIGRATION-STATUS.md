# ROTC V5 Node.js / Supabase migration status

**Status: migration implementation branch only. Not production-ready. Do not merge or promote yet.**

Last verified: 2026-12-23. This document distinguishes implemented source from tested runtime behavior.

## Supabase staging state

Project: `ROTC` (`mhfifeyqgczdkyljdskd`), region `us-east-1`, PostgreSQL 17.

- The isolated `rotc_v5_stage` schema contains **24 tables**.
- RLS is enabled on all 24 staging tables.
- The `rotc_v5_app` role is LOGIN-enabled and does not have `BYPASSRLS`.
- The application role has schema usage and the required table grants; audit and attendance-event history remain protected against app-role update/delete operations.
- `anon`, `authenticated`, and `service_role` do not have schema usage on `rotc_v5_stage`.
- The application role has no persistent role-level `search_path` setting. The Node pool now explicitly sends `options=-c search_path=rotc_v5_stage,public` for each connection; this still needs a successful runtime connection check.
- The existing `public` schema and its 11 legacy tables were not modified by the staging work.
- The staging schema is empty of migrated live users, cadets, QR assignments, attendance records, and photos. The private photo table is empty too.

Stage migrations recorded:

- `20261223084556_create_rotc_v5_stage_schema_foundation`
- `20261223084642_add_rotc_v5_stage_foreign_key_indexes`
- `20261223084745_protect_rotc_v5_stage_event_history`
- `20261223092011_add_private_cadet_photo_storage`
- `20261223093600_document_v2_cadet_qr_token_storage`

The photo table stores validated JPEG/PNG/WEBP bytes in a private table protected by RLS; there is no public photo bucket.

## Vercel Preview configuration

Preview variables scoped to branch `feature/node-supabase-backend`:

- `PGSSL=require`
- `PG_POOL_MAX=1`
- encrypted `SESSION_SECRET`

**Missing:** `DATABASE_URL`. Also missing from Preview: `CADET_QR_SECRET_V2_BASE64` (Preview temporarily derives a domain-separated key from its branch-scoped `SESSION_SECRET`; Production does not permit this fallback). Therefore the Node API cannot connect to Supabase at runtime yet. The required value must use the dedicated `rotc_v5_app` login through the shared transaction pooler on port `6543`, with TLS. Do not put this staging URL in Production.

Set the connection string directly in Vercel as an encrypted Preview variable. Do not paste it into chat, GitHub, source files, logs, or this document. Do not use the project `postgres` superuser for the app.

## Implemented in the migration branch

The React frontend continues to use its existing PHP-style `/api/*.php` paths. The Node handler is now wired for:

- Login/logout, database sessions, CSRF, temporary-password change and scrypt password hashes.
- Cadet registration/list/edit/archive/restore, linked cadet credentials, bulk import, permanent QR token issuance and private photo upload/display.
- Platoons, attendance-officer accounts and stations, training sessions and saved roster snapshots.
- QR IN/OUT, manual attendance events, attendance summaries, offline roster and idempotent offline sync.
- Attendance correction requests and review, targeted announcements and read receipts.
- Dashboard, filtered reports, CSV and Excel-compatible/Word attendance exports, and audit log reads.

This is an implementation inventory only. A route existing in source is not evidence of successful SQL execution or frontend compatibility.

## Verification still required

- A real authenticated Vercel Preview connection to the staging schema, with the health endpoint showing `rotc_v5_stage`.
- End-to-end login, session renewal/expiry, CSRF, role permissions, cadet CRUD, QR scan, attendance transitions, offline replay, photos, announcements, corrections, dashboard and exports using synthetic staging fixtures. Include a database-backed bcrypt-to-scrypt upgrade test through `extensions.crypt` as the app role.
- Data migration rehearsal from a verified MariaDB backup and row-count/hash reconciliation before any real data is moved.
- PHP `$2y# ROTC V5 Node.js / Supabase migration status

**Status: migration implementation branch only. Not production-ready. Do not merge or promote yet.**

Last verified: 2026-12-23. This document distinguishes implemented source from tested runtime behavior.

## Supabase staging state

Project: `ROTC` (`mhfifeyqgczdkyljdskd`), region `us-east-1`, PostgreSQL 17.

- The isolated `rotc_v5_stage` schema contains **24 tables**.
- RLS is enabled on all 24 staging tables.
- The `rotc_v5_app` role is LOGIN-enabled and does not have `BYPASSRLS`.
- The application role has schema usage and the required table grants; audit and attendance-event history remain protected against app-role update/delete operations.
- `anon`, `authenticated`, and `service_role` do not have schema usage on `rotc_v5_stage`.
- The application role has no persistent role-level `search_path` setting. The Node pool now explicitly sends `options=-c search_path=rotc_v5_stage,public` for each connection; this still needs a successful runtime connection check.
- The existing `public` schema and its 11 legacy tables were not modified by the staging work.
- The staging schema is empty of migrated live users, cadets, QR assignments, attendance records, and photos. The private photo table is empty too.

Stage migrations recorded:

- `20261223084556_create_rotc_v5_stage_schema_foundation`
- `20261223084642_add_rotc_v5_stage_foreign_key_indexes`
- `20261223084745_protect_rotc_v5_stage_event_history`
- `20261223092011_add_private_cadet_photo_storage`
- `20261223093600_document_v2_cadet_qr_token_storage`

The photo table stores validated JPEG/PNG/WEBP bytes in a private table protected by RLS; there is no public photo bucket.

## Vercel Preview configuration

Preview variables scoped to branch `feature/node-supabase-backend`:

- `PGSSL=require`
- `PG_POOL_MAX=1`
- encrypted `SESSION_SECRET`

**Missing:** `DATABASE_URL`. Also missing from Preview: `CADET_QR_SECRET_V2_BASE64` (Preview temporarily derives a domain-separated key from its branch-scoped `SESSION_SECRET`; Production does not permit this fallback). Therefore the Node API cannot connect to Supabase at runtime yet. The required value must use the dedicated `rotc_v5_app` login through the shared transaction pooler on port `6543`, with TLS. Do not put this staging URL in Production.

Set the connection string directly in Vercel as an encrypted Preview variable. Do not paste it into chat, GitHub, source files, logs, or this document. Do not use the project `postgres` superuser for the app.

## Implemented in the migration branch

The React frontend continues to use its existing PHP-style `/api/*.php` paths. The Node handler is now wired for:

- Login/logout, database sessions, CSRF, temporary-password change and scrypt password hashes.
- Cadet registration/list/edit/archive/restore, linked cadet credentials, bulk import, permanent QR token issuance and private photo upload/display.
- Platoons, attendance-officer accounts and stations, training sessions and saved roster snapshots.
- QR IN/OUT, manual attendance events, attendance summaries, offline roster and idempotent offline sync.
- Attendance correction requests and review, targeted announcements and read receipts.
- Dashboard, filtered reports, CSV and Excel-compatible/Word attendance exports, and audit log reads.

This is an implementation inventory only. A route existing in source is not evidence of successful SQL execution or frontend compatibility.

## Verification still required

- A real authenticated Vercel Preview connection to the staging schema, with the health endpoint showing `rotc_v5_stage`.
- End-to-end login, session renewal/expiry, CSRF, role permissions, cadet CRUD, QR scan, attendance transitions, offline replay, photos, announcements, corrections, dashboard and exports using synthetic staging fixtures.
- Data migration rehearsal from a verified MariaDB backup and row-count/hash reconciliation before any real data is moved.
 bcrypt hashes are verified with Supabase `pgcrypto` and upgraded to scrypt after a successful sign-in; unrecognized legacy hash formats still need a controlled reset. QR V2 uses a separate signing key and never reads the original Production V1 key.
- Complete export parity: the XLSX workbook route remains intentionally unavailable (501) in this branch; only the implemented Word and Excel-compatible CSV/HTML exports are available.
- System backup download remains disabled in the Node branch; use Supabase-managed backup procedures until a secure export/restore workflow is separately implemented and tested.
- Full CI is green on the current migration commit and the Vercel Preview build is READY. These are build checks only; the missing `DATABASE_URL` means the backend has not passed a runtime database test.
- Review of the build artifact, followed by staged acceptance testing.

## Production safety

- Production currently remains on the existing `main` deployment and legacy backend.
- This migration branch is isolated and PR #2 is a draft.
- No production database URL, environment variable, domain alias, or live data has been changed.
- Do not merge, promote, or alias this branch to Production until all verification items above pass.
- Do not import destructive MariaDB fresh-install SQL into Supabase or into the existing production database.
