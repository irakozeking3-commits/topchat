-- v1.6/v1.7: story studio columns (music, mute, text style, photo text). Safe to re-run; no-op on a fresh database
-- (the initial schema already contains them) and the upgrade path for databases created from the v1.5 schema.
ALTER TABLE stories ADD COLUMN IF NOT EXISTS music_url TEXT;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS music_title TEXT;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS music_artist TEXT;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS muted BIGINT NOT NULL DEFAULT 0;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS text_color TEXT;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS font_size BIGINT;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS overlay_text TEXT;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS overlay_y BIGINT;

-- Timestamps: SQLite's unixepoch() truncates to whole seconds, while ::bigint rounds. Make the defaults truncate too
-- (the app compares them with its own clock). Only touches columns still using the rounding form.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT table_name, column_name FROM information_schema.columns
           WHERE table_schema = current_schema() AND column_default ILIKE '%extract(epoch from now())%' AND column_default NOT ILIKE '%floor%' LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET DEFAULT (floor(extract(epoch from now()))::bigint)', r.table_name, r.column_name);
  END LOOP;
END $$;
