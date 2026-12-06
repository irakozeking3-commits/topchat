-- TopChat: two administrator accounts, created directly in Supabase. Run once in Supabase -> SQL Editor. Safe to re-run (it resets these two admins).
-- Sign in at /tc-control with the email + password. The first sign-in asks each admin to scan an authenticator (TOTP) QR code.
DO $$
DECLARE
  a RECORD; uid BIGINT; owner_exists BOOLEAN; first BOOLEAN := true;
BEGIN
  SELECT EXISTS (SELECT 1 FROM users WHERE is_owner = 1) INTO owner_exists;
  FOR a IN SELECT * FROM (VALUES ('boss@example.com', 'bossone', 'Boss One', 'scrypt$1ee752ad534258421b2242168f76c9cf$974d96bc79135f1da373e1af48f4703a1957d43447b6e13a2dd7f7f2f7e8f34560c19897c20eeed0dc6915c32402ed9cc0bce884df8818bb1de142229ab2610c'), ('two@example.com', 'admintwo', 'admintwo', 'scrypt$a8fc024a3c9f09f0cc3ce9c734b13d8f$4654adabff77cde74a5962fb7171434bedc1a6887542c0f765409031a4252f9043262b87c95c8c3a5791656a56993c8048228cc295f22a7ed0d7b06a454b3491')) AS t(email, username, full_name, password_hash) LOOP
    SELECT id INTO uid FROM users WHERE lower(email) = a.email OR lower(username) = a.username LIMIT 1;
    IF uid IS NULL THEN
      INSERT INTO users (email, username, full_name, password_hash, role, status, must_change_password, email_verified, verified_admin, is_owner)
      VALUES (a.email, a.username, a.full_name, a.password_hash, 'admin', 'active', 0, 1, 1, CASE WHEN first AND NOT owner_exists THEN 1 ELSE 0 END)
      RETURNING id INTO uid;
    ELSE
      UPDATE users SET email = a.email, password_hash = a.password_hash, role = 'admin', status = 'active', must_change_password = 0, email_verified = 1,
        verified_admin = 1, verified_block = 0, totp_secret = NULL, totp_enabled = 0 WHERE id = uid;
      DELETE FROM sessions WHERE user_id = uid;
    END IF;
    IF first AND NOT owner_exists THEN
      UPDATE users SET is_owner = 1 WHERE id = uid AND NOT EXISTS (SELECT 1 FROM users WHERE is_owner = 1 AND id <> uid);
      owner_exists := true;
    END IF;
    first := false;
  END LOOP;
  -- close the one-time public "Create owner account" setup, so nobody else can claim ownership
  INSERT INTO admin_setup_state (id, owner_id) SELECT 1, id FROM users WHERE is_owner = 1 ON CONFLICT (id) DO NOTHING;
END $$;
