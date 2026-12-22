# ADSSU ROTC Management System V5.3.3

V5.3.3 is the full shared React UX/UI redesign built on the V5.3.1 responsive workspace and V5.3 offline-attendance release. It unifies the Admin/S1, Attendance Officer, and Cadet interfaces, improves phone/tablet/desktop layouts, refines scanner and data-entry presentation, displays QR verification immediately after each scan, improves session-window guidance, and repairs protected cadet-photo compatibility and diagnostics while preserving the Army olive, khaki, and brass design. Existing PHP/MariaDB integration, permanent QR behavior, and offline attendance queue are retained.

See `README-UI-REDESIGN-V5.3.3.md` and `README-V5.3.3-SCANNER-PHOTO-FIXES.md` for the redesign and scan/photo fixes, `README-V5.3-FINAL.md` for the V5.3 architecture and installation guide, and `CHANGELOG.md` for release history.

## V5.3.0 Architecture and Deployment

V5.3 adds a Progressive Web App shell and an offline attendance queue to the V5.2 audited PHP/MariaDB application. The existing permanent HMAC QR design is preserved. The package includes a GitHub Actions verification workflow and a Vercel frontend/API bridge for an independently hosted PHP service.

## Important deployment status

- **Local XAMPP/PHP/MariaDB:** supported by the included installer, subject to the live test checklist below.
- **GitHub:** source repository and CI workflow are included.
- **Vercel:** React/PWA frontend plus serverless proxy is included. It requires a separate public HTTPS host for the existing PHP API and MariaDB. Vercel does not become the PHP/MariaDB host.
- **Supabase:** not connected in this release. Supabase uses PostgreSQL, while the current API uses PHP PDO/MySQL SQL. A complete PHP/API and schema migration is not part of this package. Do not point the live system at a new database or import a guessed conversion.

This is a source release with deployment configuration. It is not already published to the user's GitHub, Vercel, or Supabase accounts. No account credentials were supplied, and no live external deployment was performed.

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

## Vercel setup

Vercel will host the React/PWA frontend and proxy only. You must first host the existing PHP application and MariaDB on a separate publicly reachable HTTPS-capable PHP host. A PHP service running only on your own PC at `localhost` cannot be reached by Vercel or external cadet phones.

1. Import the private GitHub repository into Vercel.
2. Use the repository root, build command `npm run build`, and output directory `dist` (already configured in `vercel.json`).
3. Add these Vercel environment variables for the Production environment:
   - `ROTC_PHP_APP_ORIGIN` = the HTTPS public root of the PHP application, e.g. `https://your-host.example/rotc` (no trailing slash).
   - `VITE_ROTC_MEDIA_PROXY` = `true`.
4. Redeploy after changing environment variables.
5. Confirm `/api/auth.php?action=health` reaches the PHP backend and that login/session cookies work through the proxy. Then verify authenticated cadet photo access through `/api/cadet-photo.php?id=...`. Direct static access to the cadet-photo folder is denied; the API checks the signed-in role and cadet ownership.
6. Restrict the PHP host so it is not publicly writable and use HTTPS. Keep DB credentials, QR keys, and PHP configuration only on the PHP host. Do not put secrets in `VITE_` variables.

**Upload-size note:** Vercel Functions accept request bodies up to 4.5 MB by default. A 20 MiB option is currently public beta for eligible Pro/Enterprise Node.js projects using Fluid compute and 4 GB Performance memory, with `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`. See the [Vercel Functions limits](https://vercel.com/docs/functions/limitations). For larger cadet photos or bulk imports, use a direct authenticated upload to the PHP host or a separately reviewed direct-storage upload flow rather than assuming the proxy accepts an unlimited file size.

Configure `ROTC_DB_HOST`, `ROTC_DB_NAME`, `ROTC_DB_USER`, and `ROTC_DB_PASS` in the PHP host environment. Use a dedicated database account with only the privileges needed by the application and the separately approved one-time schema migration. Do not place database credentials in Vercel frontend variables.

The PHP app's session and CSRF mechanisms remain authoritative. The Vercel proxy forwards the session cookie and CSRF header. Do not remove those backend protections to make deployment easier.

## Supabase migration status

No Supabase project URL, keys, schema conversion, data migration, or PostgreSQL API rewrite is included. The live app uses MySQL/MariaDB-specific SQL and stored procedures/queries in PHP. A safe migration requires a full PostgreSQL schema conversion, backend query rewrite, RLS policy design, import verification, and parallel comparison against a backup. Until that work is separately implemented and tested, keep MariaDB as the system of record. Never export the live database into an unreviewed migration or switch production credentials to Supabase.

## Security / data protection

- Do not regenerate `C:\\xampp\\rotc-private\\cadet-qr.key`. If lost, restore the exact original key from backup.
- Store SQL and file backups outside the public web root and restrict access.
- Do not commit `.env`, SQL backups, cadet photos, real student records, password hashes, QR signing keys, or API secrets. Keep `ROTC_DB_*` environment values on the PHP host only, never in Vercel or a `VITE_` variable.
- Offline access is cached only for Attendance Officer accounts that have completed their required password change. Logging out clears the cached offline identity but keeps the pending attendance queue.
- A successful offline scan is labelled pending until the PHP server confirms it.

## Verification

See `VERIFICATION-REPORT-V5.3.txt`. Automated source tests are not a substitute for the live checklist:

- Verify login and forced password change with a test account.
- Verify that the same cadet QR token is returned every time and after reprinting.
- Prepare a training session on one HTTPS phone/tablet, then switch off connectivity and scan a test cadet IN and OUT.
- Reconnect using the same Attendance Officer account and confirm records synchronize once, with no duplicate attendance events.
- Test a revoked QR, inactive cadet, wrong session roster, expired session window, and duplicate UUID in a staging database.
- Verify a conflict stays in the queue for review.
- Test actual camera permission, photos, mobile navigation, import, reports, backups, and restore in a separate test database.

Until these live checks pass, treat the build as a deployment candidate, not a production-verified service.
