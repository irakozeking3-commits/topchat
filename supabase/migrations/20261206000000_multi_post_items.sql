-- Multi-item post carousels. Existing single-media posts remain readable through legacy columns.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS post_items JSONB NOT NULL DEFAULT '[]'::jsonb;
NOTIFY pgrst, 'reload schema';
