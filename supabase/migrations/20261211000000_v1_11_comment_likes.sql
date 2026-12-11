-- v1.11: likes on comments (home-feed comment panel). Safe to run more than once.
CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id BIGINT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch from now()))::bigint),
  PRIMARY KEY (comment_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_comment_likes_user ON comment_likes(user_id);
ALTER TABLE comment_likes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON comment_likes FROM anon, authenticated;
NOTIFY pgrst, 'reload schema';
