# Node.js + Supabase Migration Audit

Branch: `migration/node-supabase-audit`
Source baseline: `main` (V5.3.3)
Status: audit only; no production data or schema changed.

## Confirmed application architecture

- React/Vite frontend is under `source-react/`.
- The current Vercel catch-all `api/[...path].js` delegates to `vercel-lib/proxy.js`, which proxies requests to the PHP API.
- The current `package.json` contains React/Vite/Zxing dependencies only. It does not include a PostgreSQL driver or a Node API framework.
- The PHP API is the active backend. The frontend's API helper expects PHP-style route names and JSON responses with a `success` field.
- The Vite development configuration currently proxies API calls to Apache/XAMPP.

## Critical schema mismatch

The current PHP backend expects the V3 schema, while the Supabase schema supplied for this audit is an older, simpler schema. The names below are not interchangeable without a deliberate compatibility layer and data migration.

| Feature | PHP V5.3.3 expects | Supabase schema supplied | Assessment |
|---|---|---|---|
| Users | `users.id`, `display_name`, `password_hash`, `role`, `cadet_id`, `station_id`, `is_active`, `must_change_password`, `session_version` | `users.user_id`, `username`, `password_hash`, `role`, `cadet_id`, `must_change_password` | ID and required account/security fields differ or are absent |
| Cadets | `cadets.id`, `cadet_number`, names, `course`, `year_level`, `platoon_id`, `qr_token_hash`, `is_active`, `archived_at` | `cadets.cadet_id`, `student_id`, names, `course`, `year_level`, `platoon_id`, `qr_code` plus contact/photo fields | ID and permanent QR representation differ; lifecycle/security fields absent |
| Platoons | `platoons.id`, `name`, `formation_id`, `is_active` | `platoons.platoon_id`, `platoon_name`, `description` | ID/name mapping plus formation and active state missing |
| Formations | `formations.id`, `name` | No table reported | Missing |
| Training sessions | `training_sessions` with session dates, start/end timestamps, attendance windows, grace period and status | `training_schedules` with date/time, location and optional platoon | Not a direct rename; session workflow fields and session identity semantics missing |
| Session roster | `session_roster` with cadet/session snapshots and eligibility | No table reported | Missing; required for historical roster accuracy |
| Attendance | `attendance.id`, `session_id`, `cadet_id`, status, method, first IN and last OUT | `attendance.attendance_id`, `schedule_id`, `cadet_id`, status, method, `time_recorded` | Mapping is incomplete; IN/OUT state and session relationship differ |
| Attendance events | `attendance_events` with event type, source, officer/station, outcome, idempotency key and occurred time | `attendance_logs` with event type, source, recorded time/by, client event ID | Partial conceptual overlap, not feature-equivalent |
| Corrections | `attendance_correction_requests` | No table reported | Missing |
| Announcements | Priority, creator, targeting tables and read receipts | Basic announcement row with title/body/audience/link/publication | Missing targeting and read-history relations |
| Audit | `audit_logs.id`, `actor_id`, details and metadata | `audit_logs.audit_id`, `user_id`, `details_json` | Column mapping needed; inspect all consumers |
| Login throttling | `login_attempts.succeeded` | `login_attempts.success` | Boolean field mapping needed |
| Sessions | PHP session storage plus V3 user session/version controls | `php_sessions` | Existing PHP session data cannot simply be reused as Node sessions |
| Stations | `stations` and user/station relationships | No table reported | Missing |

This matrix is based on the PHP source inspected and the Supabase column/constraint inventory supplied in the project conversation. The live database must be re-introspected read-only before writing migration SQL.

## API compatibility requirements

The Node API must preserve the existing route contract while replacing the PHP implementation. The frontend currently uses paths such as `auth.php?action=me`; do not force a frontend redesign or change component behavior as part of the backend migration.

Required compatibility:
- JSON response shape, including `success`, `message`, and endpoint-specific payload keys.
- Authenticated requests and role checks.
- CSRF protection for state-changing requests.
- Secure session rotation, expiry, and account session-version invalidation.
- Authenticated file downloads and photo delivery.
- Existing QR payload validation and permanent QR association.
- Attendance IN/OUT ordering, duplicate-scan handling, offline idempotency, and sync outcomes.
- Export formats and filenames.
- Philippine time-zone handling.

## High-risk migration areas

1. **Attendance history:** preserve every existing record and event. Do not collapse IN/OUT events into a single timestamp.
2. **Roster snapshots:** historical reports depend on the roster and platoon/formation membership at the time of a session.
3. **QR codes:** do not replace `qr_code` or `qr_token_hash` until the PHP QR generation/verification format and printed-code compatibility have been traced. The signing key previously shared in chat must be treated as compromised; do not reuse it as a production secret.
4. **Passwords:** retain compatibility with existing password hashes and test verification before any account migration.
5. **Sessions:** PHP session IDs/data are not automatically compatible with Node cookie/session middleware. Plan a safe sign-in transition.
6. **Photos:** local XAMPP file paths will not exist on Vercel. Migrate photo objects to durable private/object storage and preserve the database references.
7. **Database constraints:** inspect actual unique constraints before designing attendance keys. The supplied constraint report appeared to show unexpected uniqueness on attendance columns; verify constraint definitions rather than assuming.

## Safe implementation sequence

1. Finish read-only inspection of every PHP route, shared helpers, QR code functions, export endpoints, frontend API calls, and current Vercel proxy.
2. Re-introspect the Supabase schema and constraints using read-only SQL.
3. Design a versioned, additive PostgreSQL migration and explicit old-to-new ID/column mapping. Do not drop or rename existing tables.
4. Implement Node route handlers behind the existing route paths, with PostgreSQL transactions and tests.
5. Implement session/auth, CSRF, rate limiting, QR compatibility, file storage and offline attendance semantics.
6. Run migration rehearsal on a separate staging database using a verified backup.
7. Compare row counts, identifiers, attendance timelines, QR verification, role access, reports, exports and offline sync.
8. Switch Vercel only after acceptance tests pass.

## Safety boundary

No production Supabase SQL was executed. No existing tables or records were changed. No secrets, password hashes, QR signing keys, or personal records belong in this repository.
