-- ADDITIVE, IDEMPOTENT MIGRATION. TARGET IS STAGING SCHEMA ONLY.
-- Do not run against rotc_v5_prod or any Production database.
-- This migration adds only users.platoon_id plus FK/index and a unique station-name backfill.
-- It never deletes stations, officers, sessions, cadets, photos, or attendance rows.
-- The FK uses ON DELETE RESTRICT; deleting a referenced platoon is blocked.

BEGIN;
ALTER TABLE rotc_v5_stage.users ADD COLUMN IF NOT EXISTS platoon_id BIGINT;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='users_platoon_id_fkey'
       AND conrelid='rotc_v5_stage.users'::regclass
  ) THEN
    ALTER TABLE rotc_v5_stage.users
      ADD CONSTRAINT users_platoon_id_fkey
      FOREIGN KEY (platoon_id) REFERENCES rotc_v5_stage.platoons(id)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END;
$constraint$;

CREATE INDEX IF NOT EXISTS users_platoon_id_idx ON rotc_v5_stage.users(platoon_id);

WITH candidates AS (
  SELECT u.id AS user_id,COUNT(p.id) AS match_count,MIN(p.id) AS matched_platoon_id
    FROM rotc_v5_stage.users u
    LEFT JOIN rotc_v5_stage.stations s ON s.id=u.station_id
    LEFT JOIN rotc_v5_stage.platoons p
      ON LOWER(BTRIM(p.name))=LOWER(BTRIM(s.name)) AND p.is_active=TRUE
   WHERE u.role='attendance_officer' AND u.platoon_id IS NULL
   GROUP BY u.id
)
UPDATE rotc_v5_stage.users u SET platoon_id=c.matched_platoon_id
  FROM candidates c
 WHERE u.id=c.user_id AND c.match_count=1 AND u.platoon_id IS NULL;

COMMIT;

-- Verify assignment totals after the additive migration.
SELECT COUNT(*) FILTER (WHERE platoon_id IS NOT NULL)::int AS assigned_officers,
       COUNT(*) FILTER (WHERE platoon_id IS NULL)::int AS pending_assignment_officers
  FROM rotc_v5_stage.users WHERE role='attendance_officer';
