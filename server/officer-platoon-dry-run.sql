-- READ-ONLY DRY RUN. This file performs SELECT statements only.
-- Verify the target schema belongs to a dedicated, non-Production Preview database before running.
-- Change the schema only after independent Preview isolation verification.
SET search_path TO rotc_v5_stage, public;

WITH candidates AS (
  SELECT u.id AS user_id,
         COUNT(p.id) AS match_count,
         MIN(p.id) AS matched_platoon_id
    FROM users u
    LEFT JOIN stations s ON s.id=u.station_id
    LEFT JOIN platoons p
      ON LOWER(BTRIM(p.name))=LOWER(BTRIM(s.name)) AND p.is_active=TRUE
   WHERE u.role='attendance_officer'
   GROUP BY u.id
)
SELECT COUNT(*) FILTER (WHERE match_count=1)::int AS matched_officers,
       COUNT(*) FILTER (WHERE match_count=0)::int AS unmatched_officers,
       COUNT(*) FILTER (WHERE match_count>1)::int AS ambiguous_officers,
       COUNT(*)::int AS total_officers
  FROM candidates;

WITH candidates AS (
  SELECT u.id AS user_id,u.username,u.display_name,s.name AS former_station,
         COUNT(p.id) AS match_count,
         COALESCE(STRING_AGG(DISTINCT p.name,', ' ORDER BY p.name),'') AS candidate_platoons
    FROM users u
    LEFT JOIN stations s ON s.id=u.station_id
    LEFT JOIN platoons p
      ON LOWER(BTRIM(p.name))=LOWER(BTRIM(s.name)) AND p.is_active=TRUE
   WHERE u.role='attendance_officer'
   GROUP BY u.id,u.username,u.display_name,s.name
)
SELECT user_id,username,display_name,former_station,candidate_platoons,
       CASE WHEN match_count=0 THEN 'UNMATCHED' ELSE 'AMBIGUOUS' END AS migration_status
  FROM candidates WHERE match_count<>1 ORDER BY display_name,username;
