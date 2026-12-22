## Tactical photo preview hotfix — 2026-12-22
- Fixed the Cadet Portal saved-photo preview to load the image through the authenticated `cadet-photo.php` endpoint instead of using the protected database-relative `photo_path` as a browser URL.
- Applied the endpoint URL consistently when loading the profile, after a successful upload, when cancelling profile edits, and when the ID card modal reports an updated cadet record.
- No PHP, SQL, photo storage helper, access-control rule, or API payload was changed.
- Validation: all PHP test scripts passed; 7 JavaScript tests passed; JS/JSX/TS parser passed. The Philippine-time Node test and Vite build could not run under the available Node 22.16.0 runtime because Node cannot directly load the imported `.ts` module and Vite dependencies are unavailable.

# ADSSU ROTC Management System

## V5.3.3 - QR verification visibility and cadet photo compatibility
- Moved the scan-verification panel above the scanner workspace and made it sticky, with automatic scrolling into view when a result is outside the viewport.
- Clearly distinguishes QR identity verification, successful attendance recording, duplicate scans, offline pending synchronization, and attendance rejections.
- Displays the configured attendance window in Philippine Time and explains closed-window rejections without bypassing server-side time rules.
- Selects an active attendance session by default, then the nearest upcoming open session where available.
- Supports older and current secure cadet-photo filenames while keeping file-path containment and image-type validation.
- Replaces generic ID-photo display errors with authenticated HTTP/API diagnostics and keeps the saved server path visible for troubleshooting.
- Bumps the PWA shell cache version while retaining the private cadet-photo cache.
- Adds regression coverage for scanner feedback, window messaging, photo compatibility, and upload verification.

## V5.3.2 - Full React UX/UI redesign
- Reworked the shared design layer across Admin/S1, Attendance Officer, and Cadet views for a consistent Army olive, khaki, and brass interface.
- Refined desktop sidebar and workspace layout, panel hierarchy, dashboard metrics, forms, data tables, statuses, dialogs, and feedback states.
- Improved phone and tablet navigation with a role-aware bottom dock and a More drawer for secondary pages.
- Improved mobile table cards, scanner/result presentation, cadet QR panel layout, landscape support, safe areas, and touch targets.
- Added an accurate mobile database/offline-access state indicator.
- Versioned the service-worker shell to ensure the refreshed build manifest and lazy-loaded screen chunks are precached after update; kept the private photo cache intact.
- No PHP API, MariaDB schema, attendance data, offline queue format, or permanent QR token behavior was intentionally changed.

## V5.3.1 – Responsive React workspace refresh
- Added role-aware fixed quick navigation for phone screens, with a More action for the complete navigation drawer.
- Added a keyboard-accessible skip-to-content link and a Suspense loading state for asynchronously loaded workspaces.
- Lazy-loaded major dashboards and management modules to reduce the initial React bundle and load scanner/admin tools only when opened.
- Tuned desktop sidebar/content proportions, page width, headings, cards, tables, form sizing, and touch targets while preserving the Army olive, khaki, and brass theme.
- Added mobile safe-area padding for top and bottom navigation and retained the responsive table-to-card layout.
- Enabled Vite build manifest output and updated the service worker to pre-cache all emitted dynamic JavaScript/CSS chunks so lazy-loaded screens remain available offline after the first app installation.
- Existing PHP/MariaDB endpoints, QR signing, offline attendance queue, and database schema are unchanged by this interface update.
- Validation: Node source tests and PHP feature/regression tests pass in the editing environment. Production Vite build must be run with the project's required Node.js 26 runtime.

# ADSSU ROTC Management System

## V5.3.0 – Offline attendance and deployment preparation

### Offline attendance and PWA
- Added an IndexedDB roster cache and persistent attendance queue for Attendance Officer accounts.
- Added an offline preparation action for open sessions, cached QR-token hashes and cached cadet photos.
- Added local SHA-256 QR matching, explicit IN/OUT mode, local duplicate/transition checks, UUID idempotency, and online retry.
- Added foreground synchronization on network return, app focus, and app reopen; Background Sync is best-effort only.
- Added server-side offline sync checks for the original officer account, current QR hash, active cadet, saved session roster, attendance window, clock sanity, event sequence, and duplicate request IDs.
- Failed/conflicting events remain in local storage for review. Offline events are provisional until server acceptance.
- Added PWA manifest, app shell service worker, and correctly sized install icons. External web fonts were removed from the main app shell to reduce offline network dependencies.

### Interface and scanner
- Applied the Army olive, khaki, and brass palette to the main application themes.
- Kept system administration under Settings rather than the primary operations navigation.
- Scanner direction is explicit IN or OUT; AUTO mode is removed from the officer scanning screen.

### Deployment preparation
- Added GitHub Actions CI for Node 24, PHP syntax, source tests, and frontend build.
- Added Vercel static frontend configuration, same-origin PHP API proxy, and authenticated ID-photo endpoint. Direct public access to cadet photo files is denied.
- Added local V5.3 installer and verification scripts. The installer retains the existing MariaDB data, uploads, and permanent QR key.
- Supabase/PostgreSQL migration is explicitly not included; existing MariaDB remains the source of truth until a separate verified migration is completed.


## V5.2.0 – Consolidated audit repair

### Security and accounts
- Student ID remains the cadet username; Officer ID remains the officer username.
- New and reset accounts receive random temporary passwords shown once to Admin/S1.
- Protected API access is blocked until the temporary password is changed.
- 30-minute idle timeout and session-version invalidation.
- Login attempt limits by username/IP and IP.
- Login portal selector removed; the server determines the account role.

### Permanent QR and scanning
- Stable HMAC QR per immutable cadet database ID, protected by a private key outside `htdocs`.
- Self-service QR refresh removed; ID card/portal opens return the same code.
- Existing legacy QR hashes are retained and accepted during migration.
- Fast automatic camera decoding, scan lock while the same code remains visible, and 120-second same-direction duplicate protection.
- Scanner displays the saved cadet photo and identity even when an attendance rule rejects the attendance event.
- Attendance Officer can select IN, OUT, or AUTO; invalid transitions return conflict responses instead of generic server errors.

### Cadet administration
- Middle Initial accepted by Excel and Word import.
- All CSV/XLSX/DOCX import validation errors are listed, including errors beyond the first eight preview rows.
- Only Admin/S1 can make an initial platoon assignment. Once assigned, a cadet cannot be moved or unassigned under the configured unit policy.

### Training and announcements
- Announcement targeting by platoon uses a dedicated mapping table.
- Training-session audience (`all` or selected platoons) is persisted separately from roster membership.
- Opening/reopening a session refreshes eligible active cadets from the saved audience.
- Scheduled sessions can be cancelled; closed sessions can be reopened; archived cadets are not marked absent on close.
- Attendance opens earlier by default in the UI; Admin can change the window.

### Administration and backup
- Readable audit action labels and detail summaries; repetitive QR issuance events are omitted from the activity view while retained in the database.
- SQL backup contains table DDL and rows and is saved outside the web root.
- File backup script includes `uploads/` and the permanent QR key.
- Safe restore guide requires restore testing in a separate empty database.
- Initial Admin setup helper is included for a new empty V3 database only.
- Officers screen allows Admin/S1 to create a station and assign officers to it.

### Still requiring separate implementation / live validation
- Excuse/leave filing with attachments.
- Scheduled automatic backup jobs.
- Bulk A4 ID printing and bulk photo import.
- Attendance percentage/summary reports.
- Scanner beep/vibration enhancements and full physical-device validation of the offline scanner.
- Full URL routing, comprehensive server-side pagination/lazy loading, and full Formations management.
- Automatic session reminders and auto-close.
- Full end-to-end verification with the actual Windows browser, camera, printer, live MariaDB, and a separate-database restore drill.


### V5.3.0 follow-up hardening
- Unified the private cadet-photo cache name across scanner preloading, service-worker retrieval, and logout cleanup.
- Added a regression check to prevent cache-name drift.
