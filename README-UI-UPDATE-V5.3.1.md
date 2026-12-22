# ADSSU ROTC V5.3.1 Responsive React UI Update

This update builds on the V5.3.0 PHP/MariaDB application. It modernizes the React experience for phones, tablets, and desktop monitors while preserving the Army olive, khaki, and brass visual direction and the existing application/backend contracts.

## What changed

- Added a role-aware mobile quick-navigation dock for Admin, Attendance Officer, and Cadet accounts. The existing sidebar remains available through **More** for secondary pages.
- Added responsive spacing, clearer page hierarchy, larger mobile controls, improved small-screen table presentation, and safe-area spacing for devices with notches and gesture bars.
- Added a visible workspace loading state for lazily loaded React pages.
- Lazy-loaded major dashboard and management screens to reduce the amount of JavaScript required on the initial page load.
- Configured Vite to emit its build manifest and updated the service worker to precache first-party lazy-loaded JavaScript and CSS chunks. This is important because a page opened for the first time while offline must not depend on downloading its React chunk.
- Preserved the current theme palette and the existing API/backend/database implementation.

## Requirements

- Windows 10/11 with XAMPP for the existing PHP/MariaDB backend.
- PHP with `PDO`, `pdo_mysql`, and `mbstring` enabled.
- Node.js **26.x** and npm, matching `.nvmrc` and `package.json`.
- A modern browser. Camera access and Web Crypto require HTTPS or `localhost`.

## Safe local test

1. Keep your currently working V5.3.0 folder and XAMPP installation as a rollback copy.
2. Back up the existing `adssu_rotc_v3` database, `C:\xampp\htdocs\rotc`, `C:\xampp\htdocs\rotc\uploads`, and the exact QR signing key at `C:\xampp\rotc-private\cadet-qr.key`.
3. Extract this package into a **new folder**. Do not extract over your current project or the live `htdocs\rotc` directory.
4. Open PowerShell in the new project root and confirm Node 26:

   ```powershell
   node -v
   ```

   The version should start with `v26.`.

5. Install dependencies and run the checks:

   ```powershell
   npm install
   npm test
   npm run test:php
   npm run build
   ```

6. For a local development preview, start Apache and MySQL in XAMPP, then run:

   ```powershell
   npm run dev
   ```

   Open `http://localhost:5173/`. The Vite development proxy sends `/api/*` to the existing `http://localhost/rotc/api/*` PHP API. Keep the terminal window open while testing.

7. Test the interface at phone and desktop widths. Sign in with test accounts for each role, navigate through the quick links and **More**, and verify that account restrictions still apply. Do not use a real attendance session for initial UI checks.

## Install into the local XAMPP website

Only after backups and the local build/tests pass:

1. Start Apache and MySQL.
2. Run `INSTALL-FINAL-V5.3.bat` from the extracted project root.
3. Follow the installer's result and backup messages.
4. Run `VERIFY-FINAL-V5.3.bat`.
5. Open `http://localhost/rotc/` and repeat the role and responsive checks.

The installer is intended to stage the frontend and preserve the current PHP API, uploads, and QR key. The installer was **not executed in this build environment**, so read its output carefully and keep the pre-update backup. The website installer does not replace a proper SQL backup.

## Offline/PWA test notes

- The app needs one successful online load after deployment so the updated service worker can install and cache the generated route chunks.
- For offline attendance, sign in as an authorized Attendance Officer while online and use the scanner's **Prepare this session for offline scanning** action before losing connectivity.
- Then test using a dedicated test session and test cadets. Confirm the scanner can open offline and queued scans show as pending until the server accepts them after reconnection.
- Browser background sync is best-effort. Keep the app open or reopen it online until the queue shows no pending scans.
- Do not clear browser site data during an offline training session. Do not assume a local pending scan has been accepted by the server until it displays as synchronized.

## Data and deployment boundaries

- This is a React UX update. It does not convert MariaDB to PostgreSQL and does not connect Supabase.
- No fresh-install SQL file should be imported into the existing `adssu_rotc_v3` database.
- The PHP API remains a separately hosted service. Vercel can host the React/PWA frontend and proxy, but it does not host the existing PHP/MariaDB backend by itself.
- Do not commit `.env` files, SQL dumps, student records, uploads, password hashes, QR keys, or other credentials to GitHub.
- Do not deploy publicly until the Node 26 build, GitHub CI, local role checks, HTTPS camera test, and offline queue/reconnect test have passed.
