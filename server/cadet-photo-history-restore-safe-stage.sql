-- Staging-only photo history hardening. Does not run against Production.
SET search_path TO rotc_v5_stage, public;

CREATE OR REPLACE FUNCTION rotc_v5_stage.archive_cadet_photo_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, rotc_v5_stage
AS $function$
DECLARE
  v_student_id varchar(64);
  v_cadet_name varchar(240);
  v_cadet_id bigint;
  v_content_type varchar(40);
  v_image_data bytea;
  v_byte_size integer;
  v_saved_at timestamptz;
BEGIN
  IF TG_OP='UPDATE' AND OLD.image_data IS NOT DISTINCT FROM NEW.image_data THEN
    RETURN NEW;
  END IF;

  IF TG_OP IN ('UPDATE','DELETE') THEN
    v_cadet_id:=OLD.cadet_id;
    v_content_type:=OLD.content_type;
    v_image_data:=OLD.image_data;
    v_byte_size:=OLD.byte_size;
    v_saved_at:=COALESCE(OLD.updated_at,NOW());
    SELECT COALESCE(c.cadet_number,'CADET-'||v_cadet_id::text),
           COALESCE(NULLIF(BTRIM(CONCAT_WS(' ',c.first_name,c.middle_name,c.last_name)),''),'Unknown cadet')
      INTO v_student_id,v_cadet_name
      FROM rotc_v5_stage.cadets c WHERE c.id=v_cadet_id;
    v_student_id:=COALESCE(v_student_id,'CADET-'||v_cadet_id::text);
    v_cadet_name:=COALESCE(v_cadet_name,'Unknown cadet');
    INSERT INTO rotc_v5_stage.cadet_photo_history(cadet_id,student_id,cadet_name,content_type,image_data,byte_size,saved_at)
    SELECT v_cadet_id,v_student_id,v_cadet_name,v_content_type,v_image_data,v_byte_size,v_saved_at
     WHERE NOT EXISTS(SELECT 1 FROM rotc_v5_stage.cadet_photo_history h WHERE h.cadet_id=v_cadet_id AND h.image_data=v_image_data);
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  END IF;

  v_cadet_id:=NEW.cadet_id;
  v_content_type:=NEW.content_type;
  v_image_data:=NEW.image_data;
  v_byte_size:=NEW.byte_size;
  v_saved_at:=COALESCE(NEW.updated_at,NOW());
  SELECT COALESCE(c.cadet_number,'CADET-'||v_cadet_id::text),
         COALESCE(NULLIF(BTRIM(CONCAT_WS(' ',c.first_name,c.middle_name,c.last_name)),''),'Unknown cadet')
    INTO v_student_id,v_cadet_name
    FROM rotc_v5_stage.cadets c WHERE c.id=v_cadet_id;
  v_student_id:=COALESCE(v_student_id,'CADET-'||v_cadet_id::text);
  v_cadet_name:=COALESCE(v_cadet_name,'Unknown cadet');
  INSERT INTO rotc_v5_stage.cadet_photo_history(cadet_id,student_id,cadet_name,content_type,image_data,byte_size,saved_at)
  SELECT v_cadet_id,v_student_id,v_cadet_name,v_content_type,v_image_data,v_byte_size,v_saved_at
   WHERE NOT EXISTS(SELECT 1 FROM rotc_v5_stage.cadet_photo_history h WHERE h.cadet_id=v_cadet_id AND h.image_data=v_image_data);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION rotc_v5_stage.archive_cadet_photo_version() FROM PUBLIC,anon,authenticated;

DO $trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='cadet_photo_version_trigger' AND tgrelid='rotc_v5_stage.cadet_photos'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER cadet_photo_version_trigger AFTER INSERT OR UPDATE OR DELETE ON rotc_v5_stage.cadet_photos
    FOR EACH ROW EXECUTE FUNCTION rotc_v5_stage.archive_cadet_photo_version();
  END IF;
END;
$trigger$;
