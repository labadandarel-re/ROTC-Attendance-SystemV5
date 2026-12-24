-- ADDITIVE, IDEMPOTENT MIGRATION. DO NOT RUN AGAINST PRODUCTION.
-- Run only after dry-run review and independent confirmation of isolated Preview database.
-- Does not delete or cascade-delete stations, officers, sessions, or attendance history.
-- Officers with zero or multiple station-name matches remain unassigned (fail closed).
SET search_path TO rotc_v5_stage, public;

BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS platoon_id BIGINT;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname='users_platoon_id_fkey' AND conrelid='users'::regclass
  ) THEN
    ALTER TABLE users ADD CONSTRAINT users_platoon_id_fkey
      FOREIGN KEY (platoon_id) REFERENCES platoons(id)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END;
$constraint$;

CREATE INDEX IF NOT EXISTS users_platoon_id_idx ON users(platoon_id);

WITH candidates AS (
  SELECT u.id AS user_id,COUNT(p.id) AS match_count,MIN(p.id) AS matched_platoon_id
    FROM users u
    LEFT JOIN stations s ON s.id=u.station_id
    LEFT JOIN platoons p
      ON LOWER(BTRIM(p.name))=LOWER(BTRIM(s.name)) AND p.is_active=TRUE
   WHERE u.role='attendance_officer' AND u.platoon_id IS NULL
   GROUP BY u.id
)
UPDATE users u SET platoon_id=c.matched_platoon_id
  FROM candidates c
 WHERE u.id=c.user_id AND c.match_count=1 AND u.platoon_id IS NULL;

COMMIT;

SELECT COUNT(*) FILTER (WHERE platoon_id IS NOT NULL)::int AS assigned_officers,
       COUNT(*) FILTER (WHERE platoon_id IS NULL)::int AS pending_assignment_officers
  FROM users WHERE role='attendance_officer';
