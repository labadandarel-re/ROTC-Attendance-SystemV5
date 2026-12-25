-- Staging migration: preserve each cadet ID photo with a stable identity label.
SET search_path TO rotc_v5_stage, public;

CREATE TABLE IF NOT EXISTS cadet_photo_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cadet_id bigint NOT NULL,
  student_id varchar(64),
  cadet_name varchar(240),
  content_type varchar(40) NOT NULL,
  image_data bytea NOT NULL,
  byte_size integer NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cadet_photo_history
  ADD COLUMN IF NOT EXISTS student_id varchar(64),
  ADD COLUMN IF NOT EXISTS cadet_name varchar(240);

UPDATE cadet_photo_history h
   SET student_id = COALESCE(c.cadet_number, 'CADET-' || h.cadet_id::text),
       cadet_name = COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', c.first_name, c.middle_name, c.last_name)), ''), 'Unknown cadet')
  FROM cadets c
 WHERE c.id = h.cadet_id
   AND (h.student_id IS NULL OR h.cadet_name IS NULL);

UPDATE cadet_photo_history
   SET student_id = COALESCE(student_id, 'CADET-' || cadet_id::text),
       cadet_name = COALESCE(cadet_name, 'Unknown cadet')
 WHERE student_id IS NULL OR cadet_name IS NULL;

ALTER TABLE cadet_photo_history
  ALTER COLUMN student_id SET NOT NULL,
  ALTER COLUMN cadet_name SET NOT NULL;

DO $constraints$
BEGIN
  ALTER TABLE cadet_photo_history
    ADD CONSTRAINT cadet_photo_history_content_type_check
    CHECK (content_type IN ('image/jpeg','image/png','image/webp'));
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$constraints$;

DO $constraints$
BEGIN
  ALTER TABLE cadet_photo_history
    ADD CONSTRAINT cadet_photo_history_byte_size_check CHECK (byte_size > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$constraints$;

DO $constraints$
BEGIN
  ALTER TABLE cadet_photo_history
    ADD CONSTRAINT cadet_photo_history_image_length_check CHECK (octet_length(image_data) = byte_size);
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$constraints$;

CREATE INDEX IF NOT EXISTS cadet_photo_history_cadet_idx
  ON cadet_photo_history(cadet_id, saved_at DESC);

CREATE OR REPLACE FUNCTION rotc_v5_stage.archive_cadet_photo_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, rotc_v5_stage
AS $function$
DECLARE
  v_student_id varchar(64);
  v_cadet_name varchar(240);
BEGIN
  -- Archive OLD first on updates and deletes, so the replaced image is never lost.
  IF TG_OP IN ('UPDATE','DELETE') THEN
    SELECT COALESCE(c.cadet_number,'CADET-'||OLD.cadet_id::text),
           COALESCE(NULLIF(BTRIM(CONCAT_WS(' ',c.first_name,c.middle_name,c.last_name)),''),'Unknown cadet')
      INTO v_student_id,v_cadet_name
      FROM rotc_v5_stage.cadets c WHERE c.id=OLD.cadet_id;
    INSERT INTO rotc_v5_stage.cadet_photo_history(cadet_id,student_id,cadet_name,content_type,image_data,byte_size,saved_at)
    SELECT OLD.cadet_id,COALESCE(v_student_id,'CADET-'||OLD.cadet_id::text),COALESCE(v_cadet_name,'Unknown cadet'),
           OLD.content_type,OLD.image_data,OLD.byte_size,COALESCE(OLD.updated_at,NOW())
     WHERE OLD.image_data IS NOT NULL AND NOT EXISTS(
       SELECT 1 FROM rotc_v5_stage.cadet_photo_history h WHERE h.cadet_id=OLD.cadet_id AND h.image_data=OLD.image_data
     );
  END IF;

  -- Also retain the new current image after inserts and updates, so the latest version is visible.
  IF TG_OP <> 'DELETE' THEN
    SELECT COALESCE(c.cadet_number,'CADET-'||NEW.cadet_id::text),
           COALESCE(NULLIF(BTRIM(CONCAT_WS(' ',c.first_name,c.middle_name,c.last_name)),''),'Unknown cadet')
      INTO v_student_id,v_cadet_name
      FROM rotc_v5_stage.cadets c WHERE c.id=NEW.cadet_id;
    INSERT INTO rotc_v5_stage.cadet_photo_history(cadet_id,student_id,cadet_name,content_type,image_data,byte_size,saved_at)
    SELECT NEW.cadet_id,COALESCE(v_student_id,'CADET-'||NEW.cadet_id::text),COALESCE(v_cadet_name,'Unknown cadet'),
           NEW.content_type,NEW.image_data,NEW.byte_size,COALESCE(NEW.updated_at,NOW())
     WHERE NEW.image_data IS NOT NULL AND NOT EXISTS(
       SELECT 1 FROM rotc_v5_stage.cadet_photo_history h WHERE h.cadet_id=NEW.cadet_id AND h.image_data=NEW.image_data
     );
    RETURN NEW;
  END IF;

  RETURN OLD;
END;
$function$;

REVOKE ALL ON FUNCTION rotc_v5_stage.archive_cadet_photo_version() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cadet_photo_version_trigger ON rotc_v5_stage.cadet_photos;
CREATE TRIGGER cadet_photo_version_trigger
AFTER INSERT OR UPDATE OR DELETE ON rotc_v5_stage.cadet_photos
FOR EACH ROW EXECUTE FUNCTION rotc_v5_stage.archive_cadet_photo_version();

REVOKE ALL ON FUNCTION rotc_v5_stage.archive_cadet_photo_version() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cadet_photo_version_trigger ON cadet_photos;
CREATE TRIGGER cadet_photo_version_trigger
AFTER INSERT OR UPDATE OR DELETE ON cadet_photos
FOR EACH ROW EXECUTE FUNCTION rotc_v5_stage.archive_cadet_photo_version();

INSERT INTO cadet_photo_history
  (cadet_id, student_id, cadet_name, content_type, image_data, byte_size, saved_at)
SELECT p.cadet_id,
       COALESCE(c.cadet_number, 'CADET-' || p.cadet_id::text),
       COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', c.first_name, c.middle_name, c.last_name)), ''), 'Unknown cadet'),
       p.content_type, p.image_data, p.byte_size, p.updated_at
  FROM cadet_photos p
  LEFT JOIN cadets c ON c.id = p.cadet_id
 WHERE NOT EXISTS (
   SELECT 1 FROM cadet_photo_history h
    WHERE h.cadet_id = p.cadet_id AND h.image_data = p.image_data
 );

REVOKE ALL ON cadet_photo_history FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON cadet_photo_history FROM rotc_v5_app;
GRANT SELECT ON cadet_photo_history TO rotc_v5_app;
