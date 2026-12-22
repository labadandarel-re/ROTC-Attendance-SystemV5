# Supabase migration status for V5.3

**Status: Not implemented. Do not switch production to Supabase.**

The current V5.3 application continues to use PHP PDO with MySQL/MariaDB (`adssu_rotc_v3`). Supabase provides PostgreSQL. This repository does not contain a completed PostgreSQL schema port, converted PHP/Node API, Row Level Security policies, data migration scripts, or reconciliation tests.

A future migration must:

1. Take a verified MariaDB backup and build a separate staging PostgreSQL project.
2. Port every table, key, index, constraint, trigger, and relevant query, including attendance event ordering and idempotency.
3. Rewrite the API to use PostgreSQL safely, or use a reviewed Supabase Edge Function architecture.
4. Design and test RLS for cadets, officers, Admin/S1, sessions, attendance, photos, and audit history.
5. Migrate data without changing cadet primary identifiers, permanent QR associations, attendance history, or audit records.
6. Compare row counts, foreign-key relationships, login behavior, exports, and attendance reports against the source backup.
7. Run a parallel acceptance period before switching production traffic.

Do not upload the live SQL backup, personal data, password hashes, or QR signing key to a public repository. Secrets belong in private server-side environment variables.
