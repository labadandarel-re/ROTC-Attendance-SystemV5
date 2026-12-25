-- Add private server-side storage for cadet ID photos.
-- Apply to rotc_v5_stage only. The bucket is not exposed through the Supabase Data API.
CREATE TABLE IF NOT EXISTS rotc_v5_stage.cadet_photos (
  cadet_id bigint PRIMARY KEY REFERENCES rotc_v5_stage.cadets(id) ON DELETE CASCADE,
  content_type varchar(32) NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
  image_data bytea NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 3145728),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE rotc_v5_stage.cadet_photos ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='rotc_v5_stage'
      AND tablename='cadet_photos'
      AND policyname='rotc_v5_app_server_access'
  ) THEN
    CREATE POLICY rotc_v5_app_server_access
      ON rotc_v5_stage.cadet_photos
      FOR ALL TO rotc_v5_app
      USING (true) WITH CHECK (true);
  END IF;
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON rotc_v5_stage.cadet_photos TO rotc_v5_app;
