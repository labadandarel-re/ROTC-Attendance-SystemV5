CREATE TABLE IF NOT EXISTS cadet_photo_history (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,cadet_id bigint NOT NULL,content_type varchar(40) NOT NULL,image_data bytea NOT NULL,byte_size integer NOT NULL,saved_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS cadet_photo_history_cadet_idx ON cadet_photo_history(cadet_id,saved_at DESC);
REVOKE ALL ON cadet_photo_history FROM PUBLIC, anon, authenticated;
INSERT INTO cadet_photo_history(cadet_id,content_type,image_data,byte_size,saved_at) SELECT p.cadet_id,p.content_type,p.image_data,p.byte_size,p.updated_at FROM cadet_photos p WHERE NOT EXISTS (SELECT 1 FROM cadet_photo_history h WHERE h.cadet_id=p.cadet_id AND h.image_data=p.image_data);
