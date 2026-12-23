# Node API Porting Matrix

Branch: `migration/node-supabase-audit`
Baseline: V5.3.3 PHP API on `main`
Purpose: route-by-route implementation checklist. This is a source inventory, not a claim that the Node routes are implemented.

## Compatibility rule

Keep the current frontend route URLs and JSON response contracts during the backend transition. The Vercel catch-all currently proxies `/api/{name}.php` to the PHP host. Do not change that proxy until the corresponding Node route is implemented and passes its contract tests.

## Route inventory

| PHP route | Main responsibilities | Core data dependencies | Node port priority |
|---|---|---|---|
| `auth.php` | login, logout, current user, password change, health | users, cadets, stations, login_attempts, audit_logs, sessions | 1 |
| `cadets.php` | cadet CRUD, bulk import, account status/reset, archive/restore, formation history, QR issue | cadets, users, platoons, formations, cadet_formation_history | 2 |
| `platoons.php` | platoon CRUD and assignment checks | platoons, formations, cadets | 2 |
| `officers.php` | station management, attendance officer accounts, status and password reset | stations, users, login_attempts, audit_logs | 2 |
| `schedules.php` | session CRUD, roster scope, snapshot, open/close/cancel | training_sessions, training_session_platoons, session_roster, cadets, platoons, attendance, attendance_events | 3 |
| `attendance.php` | roster, scan, IN/OUT, manual marks, corrections, event history, offline queue/sync | training_sessions, session_roster, attendance, attendance_events, cadets, platoons, formations, users | 4 |
| `correction-requests.php` | cadet correction requests and admin review | attendance_correction_requests, attendance, training_sessions, cadets, users | 5 |
| `announcements.php` | targeting, publication, reads, archive and CRUD | announcements, announcement_formations, announcement_platoons, announcement_cadets, announcement_reads, formations, platoons, cadets, users | 5 |
| `dashboard.php` | overview counts, selected session, attendance breakdown, recent scans, stations, announcements | cadets, platoons, formations, training_sessions, session_roster, attendance, attendance_events, users, stations, announcements | 6 |
| `my.php` | cadet profile, QR display, personal schedules/attendance, announcement unread count | cadets, platoons, training_sessions, session_roster, attendance, attendance_events, announcements and targeting/read tables | 6 |
| `reports.php` | filtered attendance and roster reports | attendance, cadets, training_sessions, session_roster, platoons | 6 |
| `attendance-export.php` | export dispatcher | export data helpers | 7 |
| `attendance-export-data.php` | common attendance export dataset | training_sessions, session_roster, attendance, attendance_events, cadets, platoons | 7 |
| `attendance-export-workbook.php` | workbook export | common export dataset | 7 |
| `attendance-export-xls.php` | legacy spreadsheet export | common export dataset | 7 |
| `attendance-export-docx.php` | Word export | common export dataset | 7 |
| `schedules-export.php` | schedule export | training_sessions, session roster/scope, cadets, platoons | 7 |
| `photo.php` | protected photo retrieval | cadets/photo storage | 8 |
| `cadet-photo.php` | cadet photo endpoint | cadets/photo storage | 8 |
| `system.php` | audit views and backup operations | audit_logs and schema metadata | 8 |
| `search.php` | shared cadet search helper | cadet identity fields | shared library |
| `attendance-flow.php` | pure IN/OUT transition resolver | none | shared library |
| `config.php` | PDO, sessions, CSRF, auth, audit, photo validation, QR signing, schema helpers | all API tables | shared foundation |

## Verified business rules that must not be simplified

### Authentication and account security
- Roles include `admin`, `attendance_officer`, and `cadet`.
- Personnel portal accepts admin and attendance officer; cadet portal accepts cadet only.
- Account must be active.
- Temporary-password accounts must change password before normal use.
- Sessions expire after 30 minutes of inactivity.
- Incrementing `users.session_version` invalidates older sessions.
- Failed login throttling is counted by username and IP over a 15-minute window.
- Existing password hashes need a compatibility test before any conversion.

### Attendance state machine
- Valid direction sequence is IN then OUT, alternating.
- Legacy UI values Present/Late/blank are treated as automatic direction selection.
- Duplicate and conflicting transitions return conflict responses.
- Offline submissions require idempotent replay handling.
- Attendance events are the event history; the attendance row is the session/cadet summary.
- Attendance close/absent processing depends on a session roster snapshot.

### QR
- QR tokens are tied to cadet IDs in V1 through HMAC.
- Stored values are token hashes, not raw tokens.
- Existing legacy hashes may be retained during a transition.
- The V1 signing key has been exposed and must not be reused. See `NODE-SUPABASE-MIGRATION-AUDIT.md` for the reissue requirement.

### File and export behavior
- Photo uploads accept validated JPG/PNG/WEBP raster data, with size/dimension limits.
- PHP writes photos to local disk. Vercel serverless local storage is not durable, so Node migration needs durable object storage and a path compatibility layer.
- Export routes return binary files with content-disposition headers; the frontend uses authenticated fetch/download behavior. Preserve MIME type and filenames.

## Known MySQL-specific constructs to replace

The source includes MySQL/MariaDB-specific behavior such as:
- Backtick-quoted identifiers.
- `SHOW CREATE TABLE`, `SHOW COLUMNS`, and `DATABASE()`.
- `GROUP_CONCAT(... SEPARATOR ...)`.
- `FIELD(...)`.
- `NOW() - INTERVAL ...`.
- `TIME(...)` and MySQL-specific date/time expressions.
- `ON DUPLICATE KEY UPDATE`.
- `INSERT IGNORE`.
- `FOR UPDATE` transaction patterns.
- Runtime `ALTER TABLE` and `CREATE TABLE IF NOT EXISTS` schema mutation.

Translate each query intentionally to PostgreSQL. Runtime API requests should not silently mutate production schema; schema changes belong in reviewed, versioned migrations.

## Required test suites before cutover

1. Auth: role portal selection, inactive users, forced password change, logout, CSRF, session expiry/version invalidation, rate limits.
2. Cadets: create/edit/archive/restore, bulk import, duplicate identifiers, account link, QR reissue, history.
3. Schedules: all-cadet and selected-platoon scopes, roster snapshot stability, open/close/cancel and historical protections.
4. Attendance: IN/OUT transitions, duplicate scans, grace period, absent/excused, officer permissions, offline idempotency/retry, event ordering.
5. Announcements: audience targeting, publication/expiry, unread/read receipts, archive.
6. Corrections: request, approve, reject, audit trail.
7. Dashboard/reports: counts and filters compared against the old system.
8. Exports: XLS/XLSX/DOCX data, formatting, filenames, authenticated downloads.
9. Photos: upload validation, private retrieval, path migration, persistence after redeploy.
10. QR: token verification, compromised V1 retirement, new-token issuance and card reprint.
11. Reconciliation: row counts, primary IDs, foreign keys, event counts and historical report totals.

## Current status

- [x] Separate branch created.
- [x] Initial schema mismatch audit committed.
- [x] QR key exposure and reissue requirement documented.
- [x] PHP endpoint inventory and porting priorities documented.
- [ ] PostgreSQL schema translation reviewed.
- [ ] Node database/session foundation implemented.
- [ ] Route handlers ported and contract-tested.
- [ ] Staging data migration rehearsed.
- [ ] Vercel cutover approved.
