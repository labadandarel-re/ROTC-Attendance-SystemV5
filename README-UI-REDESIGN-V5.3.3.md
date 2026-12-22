# ADSSU ROTC V5.3.3 - Full React UX/UI redesign

This update refreshes the shared React interface across the Admin/S1, Attendance Officer, and Cadet workspaces. It is a presentation and responsive-interaction update; PHP endpoint contracts, MariaDB schema, existing attendance data, permanent QR tokens, and the IndexedDB offline queue are preserved.

## Main UI changes

- Unified Army-inspired olive, khaki, and brass design tokens for light and dark themes.
- Reworked application shell, desktop sidebar, page hierarchy, cards, metric strips, buttons, form controls, tables, notices, loading and empty states.
- Improved scanner station layout, camera preview proportions, selected IN/OUT controls, scan result identity cards, and attendance tally readability.
- Improved cadet profile facts and QR card containers, announcement cards, and reports layouts.
- Added a truthful database/offline-access indicator to the mobile header.
- Enabled role-aware bottom navigation on phone and tablet widths, with the complete navigation in the More drawer.
- Improved safe-area spacing, mobile table-to-card conversion, landscape layout, keyboard focus, and reduced-motion behavior.
- Bumped service-worker shell version so a new installation precaches the rebuilt lazy-loaded screen chunks; the private cadet-photo cache name is retained.
- Kept ID card print artwork and dimensions unchanged.

## Run locally

Requires Node.js 26.x, npm, and XAMPP Apache/MySQL for the existing PHP API. From the project root:

```powershell
npm ci
npm test
npm run test:php
npm run build
npm run dev
```

Open `http://localhost:5173/` with Apache and MySQL running. The Vite proxy routes `/api/*` to the existing `http://localhost/rotc/api/*`.

## Safe update process

1. Extract this release to a new folder. Do not extract over the current source project or `C:\xampp\htdocs\rotc`.
2. Back up the `adssu_rotc_v3` database, current `htdocs\rotc` folder, uploads, and `C:\xampp\rotc-private\cadet-qr.key`.
3. Run tests and a production build in the new folder.
4. Test each role at phone, tablet, and desktop widths. Do not use a real attendance session for first-pass UI testing.
5. Only then run the included XAMPP installer and verify the site. It must not import a fresh-install SQL file into the existing database.

## What this update does not do

- It does not migrate MariaDB to Supabase/PostgreSQL.
- It does not deploy to GitHub or Vercel accounts.
- It does not change attendance rules, QR tokens, or the server API.
- It does not prove physical-device camera or offline-reconnect behavior; those acceptance tests remain required.


## V5.3.3 scanner and photo reliability update

- QR scan verification is rendered above the scanner workspace and automatically scrolls into view after each scan if it is not visible.
- The verification state clearly says whether the QR was recognized, whether attendance was recorded, whether a scan was a duplicate, or whether an offline record is pending sync.
- The selected IN/OUT direction is displayed with each result and remains controlled by the officer's explicit selection.
- The current session's configured attendance window is shown in Philippine Time. A closed window is not bypassed; a recognized cadet is shown as verified but not recorded.
- The default session chooser prefers a session whose attendance window is currently open, then the next upcoming open session.
- The photo endpoint accepts legacy `cadet_<id>.jpg` names and newer uniquely suffixed names only inside `uploads/cadet-photos`, still validating image MIME and real path.
- ID photo verification uses an authenticated no-store fetch and reports actual HTTP/API errors rather than a generic image-load message.
