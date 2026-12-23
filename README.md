# ADSSU ROTC Management System V5.3.3 — Node.js / Supabase migration candidate

This repository contains the ADSSU ROTC V5 application and its staged migration from the legacy PHP/MariaDB backend to Node.js and Supabase PostgreSQL.

**Production status:** the live Production deployment remains on the legacy `main` branch and PHP/MariaDB backend. The Node.js + Supabase implementation is isolated on `feature/node-supabase-backend` and is available as a Vercel Preview only. It has not been approved for Production cutover.

The migration branch preserves the React UI and PHP-style `/api/*.php` request paths while routing them to a Node.js serverless API. It includes a dedicated staging schema (`rotc_v5_stage`), role-scoped RLS policies, QR attendance, offline sync, and private cadet-photo storage.

See `docs/deployment/SUPABASE-MIGRATION-STATUS.md` for the verified migration state and release blockers. See the V5.3 UI/scanner README files for legacy design and offline-workflow background.
## V5.3.0 Architecture and Deployment

V5.3 adds a Progressive Web App shell and an offline attendance queue to the V5.2 audited PHP/MariaDB application. The existing permanent HMAC QR design is preserved. The package includes a GitHub Actions verification workflow and a Vercel frontend/API bridge for an independently hosted PHP service.

## Important deployment status

- **Legacy local installation:** the included XAMPP/PHP/MariaDB installer remains for the legacy application. It is not the Node API runtime.
- **Production:** still runs the existing PHP/MariaDB service from `main`. Do not replace its environment variables, data, domain alias, QR key, or database as part of Preview testing.
- **Migration Preview:** the branch `feature/node-supabase-backend` builds on Vercel and connects to the isolated Supabase staging schema when the Preview database secret is configured.
- **Supabase staging:** 24 tables are prepared with RLS. Staging currently has no live cadet, user, attendance, or photo data.
- **Not yet Production-ready:** Preview `DATABASE_URL` and the dedicated Preview QR V2 key are not configured, so an authenticated Node-to-PostgreSQL runtime test has not passed. End-to-end acceptance tests and the data migration rehearsal are also outstanding.

A green CI run or a Vercel deployment marked READY confirms the build, not the database connection or live feature behavior.


## Requirements

- Windows + XAMPP, PHP 8.1+ with `PDO`, `pdo_mysql`, and `mbstring`.
- MariaDB database `adssu_rotc_v3` for the current installation.
- Node.js 26 LTS and npm for production builds and tests.
- A supported modern browser. Camera and Web Crypto require HTTPS or `localhost`.

## Safe local upgrade

1. Stop before changing anything if the original QR key is missing. The key at `C:\\xampp\\rotc-private\\cadet-qr.key` must be preserved exactly.
2. Start Apache and MySQL in XAMPP, then create a separate SQL backup and back up `C:\\xampp\\htdocs\\rotc\\uploads` plus the private QR key.
3. Extract the release into a new folder. Do not extract it over the live `htdocs\\rotc` folder.
4. Run `INSTALL-FINAL-V5.3.bat` from the extracted package.
5. The installer stages a frontend build, preserves the existing PHP API and uploads, and keeps a website backup. It does not import SQL, drop tables, truncate records, or replace the QR signing key.
6. On first use of the attendance API, the offline feature adds three nullable/flag columns to `attendance_events` if they are missing and creates a unique index on `idempotency_key` after checking for duplicates. This is an **additive schema change**. Back up first. If duplicate keys are detected, offline preparation/sync remains disabled and online attendance continues working; the API does not add the unique index or alter existing event rows.
7. Run `VERIFY-FINAL-V5.3.bat`, open `http://localhost/rotc/`, and complete the real-device checklist before relying on attendance data.

The installer requires Node.js 26 LTS and rebuilds the frontend on the Windows machine. It preserves the previous website if staging or syntax checks fail. The database itself is not automatically backed up by the installer.

## Offline attendance workflow

1. An Attendance Officer signs in while online.
2. The officer selects an open training session and presses **Prepare this session for offline scanning**.
3. The browser saves the session details and eligible roster's SHA-256 QR-token hashes in IndexedDB. The service worker pre-caches the built app JavaScript, CSS, manifest, icons, and app shell during installation, and it attempts to cache cadet photos.
4. Offline, the scanner hashes the scanned permanent QR value with Web Crypto and matches it against that session's cached roster. The queue stores the hash, session/cadet/officer IDs, explicit IN or OUT, device timestamp, and a random UUID. It does not store the raw QR token or HMAC signing key.
5. When connectivity returns, the open app retries pending scans. Opening the scanner online, reopening the app, returning to its tab, or restoring it from the background also triggers synchronization. The browser's Background Sync API is used as a best-effort wake-up signal; browsers do not guarantee background sync, so keep the app open or reopen it online until the queue shows zero pending.
6. The PHP API checks that the officer is signed in as the same Attendance Officer, the QR hash is still current, the cadet is active and in the saved session roster, the timestamp is within the session window and allowed age, the attendance sequence is valid, and the UUID has not already been applied.
7. Conflicts and rejected records remain in the local queue with an error for officer/admin review. They are not silently discarded.

Offline preparation only counts cadets whose current permanent QR token hash can be cached. Historical QR values that are still accepted by the online legacy-compatibility check may not be verifiable offline; review the ready count before training and resolve any missing QR entries while connected. Do not regenerate or casually replace permanent QR codes.

Offline scans are provisional until the server accepts them. The device's local clock is used for offline event time, so devices should have automatic date/time enabled. A QR revocation or roster change made after the device last refreshed cannot be known while offline; the server rechecks it during synchronization. Offline mode is intended for a trusted, screen-locked officer device. Local browser storage is not a substitute for device security.

## GitHub setup

1. Create a **private** repository for unit source code.
2. Add this extracted project as the repository contents, keeping `.env` files, SQL backups, private keys, live uploads, and credentials out of Git.
3. Push the `main` branch. GitHub Actions runs Node 26 tests, PHP checks, and a Vite build.
4. Review the workflow result before merging changes. CI does not test a live XAMPP database, camera hardware, or restore drill.

## Vercel and Supabase setup

Vercel serves the React/PWA frontend and the Node.js API function in the migration branch. The API uses the Supabase PostgreSQL database; it does not proxy requests to the legacy PHP API.

### Preview environment

Configure the following on the **Preview** environment scoped to Git branch `feature/node-supabase-backend`:

- `DATABASE_URL`: encrypted Supabase shared Transaction Pooler URL using the restricted `rotc_v5_app` role and port `6543`.
- `SESSION_SECRET`: sensitive random value of at least 32 bytes.
- `PGSSL=require`.
- `PG_POOL_MAX=1`.
- `CADET_QR_SECRET_V2_BASE64`: dedicated Base64-encoded 32-byte-or-longer QR V2 key. It must be distinct from the original Production V1 QR key.
- `VITE_ROTC_MEDIA_PROXY=true` (public build-time path setting only; never put secrets in a `VITE_` variable).

The connection URL format is:

```text
postgresql://rotc_v5_app.<project-ref>:<PASSWORD>@<shared-pooler-host>:6543/postgres?sslmode=require
```

Use the Supabase dashboard's **Connect → Transaction pooler** details for the project-specific host. Do not use the `postgres` superuser account for the application role. Do not paste passwords or tokens into GitHub, source files, chat, or logs.

The Node PostgreSQL pool explicitly sets `search_path=rotc_v5_stage,public`, so unqualified application SQL is confined to the staging schema. The `rotc_v5_app` role has RLS enabled and does not bypass RLS.

### Production environment

Do not configure or promote the Node API to Production yet. Production needs its own separately generated `DATABASE_URL`, `SESSION_SECRET`, and `CADET_QR_SECRET_V2_BASE64`, plus tested data migration and end-to-end acceptance. The legacy Production QR key `CADET_QR_SECRET_BASE64` is not reused by the V2 signer.

Keep Vercel SSO/deployment protection enabled. Do not promote the Preview deployment, assign the Production domain, or remove access protection to work around a failed Preview health check.

### Health and acceptance checks

After the encrypted Preview `DATABASE_URL` has been configured and a fresh Preview deployment is READY, check:

- `/api/health`
- `/api/auth.php?action=health`

Both should return a healthy database response and identify the staging schema as `rotc_v5_stage`. Then test authentication, CSRF, roles, cadet CRUD, QR IN/OUT, offline sync, photos, announcements, corrections, reports, and exports with synthetic staging records only.

Local XAMPP instructions above apply to the legacy PHP backend, not to the new Node Preview API. The migration branch's API does not use `ROTC_PHP_APP_ORIGIN`.


## Security / data protection

- Do not commit `.env` files, SQL backups, cadet photos, real student records, password hashes, QR signing keys, or API secrets.
- Keep `DATABASE_URL`, `SESSION_SECRET`, and `CADET_QR_SECRET_V2_BASE64` in encrypted/sensitive Vercel server-side environment variables only. Never expose them through `VITE_` variables or browser code.
- The Node application uses the restricted `rotc_v5_app` database role; do not use Supabase's broad `postgres` superuser.
- Cadet photos are stored in the private RLS-protected `cadet_photos` staging table, not a public bucket.
- V2 QR signing uses a key separate from the original Production V1 QR key. Do not regenerate or expose the legacy key.
- Offline scans remain provisional in browser storage until the server accepts the synchronized event. Keep officer devices secured and use the same Attendance Officer account to synchronize.
- Take and verify a full backup before any live data migration. Never import the destructive fresh-install SQL into an existing database.


## Verification

The migration branch CI workflow runs Node 26 frontend/backend tests, Node API syntax checks, legacy PHP feature/schema checks, PHP syntax checks, and the Vite production build. These checks do not prove that Vercel can connect to Supabase or that live data has been migrated.

For the current verified state, staging security posture, Preview status, and outstanding release gates, see `docs/deployment/SUPABASE-MIGRATION-STATUS.md`.

Before Production cutover, require all of the following:

- A successful Preview health check using the restricted staging app role.
- End-to-end tests with synthetic users/cadets for all login, role, attendance, offline sync, photo, announcement, correction, report, and export flows.
- A migration rehearsal from a verified MariaDB backup, with row counts and reconciliation checks.
- A separately generated Production database URL, session secret, and QR V2 key.
- An approved restore and rollback plan.

The Node migration candidate now includes a real multi-sheet XLSX attendance workbook (class record, platoon sheets, and IN/OUT log). Secure database backup download/restore is still not implemented; use Supabase-managed backups. Do not label the migration Production-ready until all remaining feature parity and runtime acceptance checks pass.
