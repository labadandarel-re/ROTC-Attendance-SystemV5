-- ADSSU ROTC V5.3.0 additive migration for MariaDB 10.11+
-- BACK UP THE DATABASE FIRST. This script adds columns/index only; it does not delete or rewrite attendance rows.
-- The application can perform the same additive check lazily. If database permissions prevent it,
-- normal online attendance remains supported and offline preparation/synchronization stays disabled.

ALTER TABLE attendance_events
  ADD COLUMN IF NOT EXISTS device_recorded_at DATETIME(3) NULL AFTER occurred_at,
  ADD COLUMN IF NOT EXISTS is_offline TINYINT(1) NOT NULL DEFAULT 0 AFTER device_recorded_at,
  ADD COLUMN IF NOT EXISTS synced_at DATETIME(3) NULL AFTER is_offline;

-- If this returns one or more rows, the script below will skip creating the unique index.
SELECT idempotency_key, COUNT(*) AS duplicate_count
FROM attendance_events
WHERE idempotency_key IS NOT NULL
GROUP BY idempotency_key
HAVING COUNT(*) > 1;

SET @adssu_duplicate_count := (
  SELECT COUNT(*) FROM (
    SELECT idempotency_key
    FROM attendance_events
    WHERE idempotency_key IS NOT NULL
    GROUP BY idempotency_key
    HAVING COUNT(*) > 1
  ) AS duplicate_keys
);
SET @adssu_index_sql := IF(
  @adssu_duplicate_count = 0,
  'ALTER TABLE attendance_events ADD UNIQUE INDEX IF NOT EXISTS uq_attendance_events_idempotency (idempotency_key)',
  'SELECT ''Offline sync index skipped: duplicate idempotency keys require administrator review.'' AS migration_status'
);
PREPARE adssu_index_stmt FROM @adssu_index_sql;
EXECUTE adssu_index_stmt;
DEALLOCATE PREPARE adssu_index_stmt;
