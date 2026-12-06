'use strict';
// Creates the SQL that puts TWO administrator accounts straight into Supabase (run the output in Supabase -> SQL Editor).
// Passwords are asked for here and only their scrypt hash goes into the SQL; nothing is stored in the project.
//   npm run admin:sql
// Non-interactive (CI): ADMIN1_EMAIL ADMIN1_USERNAME ADMIN1_NAME ADMIN1_PASSWORD, same with ADMIN2_*.
const crypto = require('node:crypto'); const fs = require('node:fs'); const path = require('node:path'); const readline = require('node:readline');
const hash = (pw) => { const salt = crypto.randomBytes(16); const h = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }); return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`; };
const lit = (s) => "'" + String(s).replace(/'/g, "''") + "'";
function ask(q, hidden) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) { rl._writeToOutput = (t) => { if (t.includes(q)) process.stdout.write(q); }; }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); res(a.trim()); });
  });
}
(async () => {
  const admins = [];
  for (const n of [1, 2]) {
    const g = async (k, label, hidden) => process.env[`ADMIN${n}_${k}`] || (process.stdin.isTTY ? ask(`Admin ${n} ${label}: `, hidden) : '');
    const email = (await g('EMAIL', 'email')).toLowerCase(); const username = (await g('USERNAME', 'username (letters, numbers, _ .)')).toLowerCase(); const name = (await g('NAME', 'full name')) || username; const pw = await g('PASSWORD', 'password (min 12 chars)', true);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`Admin ${n}: invalid email`);
    if (!/^[a-z0-9_.]{3,30}$/.test(username)) throw new Error(`Admin ${n}: username must be 3-30 letters, numbers, _ or .`);
    if (pw.length < 12) throw new Error(`Admin ${n}: password must be at least 12 characters`);
    admins.push({ email, username, name, hash: hash(pw) });
  }
  if (admins[0].email === admins[1].email || admins[0].username === admins[1].username) throw new Error('The two admins must have different emails and usernames.');
  const row = (a) => `(${lit(a.email)}, ${lit(a.username)}, ${lit(a.name)}, ${lit(a.hash)})`;
  const sql = `-- TopChat: two administrator accounts, created directly in Supabase. Run once in Supabase -> SQL Editor. Safe to re-run (it resets these two admins).
-- Sign in at /tc-control with the email + password. The first sign-in asks each admin to scan an authenticator (TOTP) QR code.
DO $$
DECLARE
  a RECORD; uid BIGINT; owner_exists BOOLEAN; first BOOLEAN := true;
BEGIN
  SELECT EXISTS (SELECT 1 FROM users WHERE is_owner = 1) INTO owner_exists;
  FOR a IN SELECT * FROM (VALUES ${admins.map(row).join(', ')}) AS t(email, username, full_name, password_hash) LOOP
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
`;
  const out = path.join(__dirname, '..', 'supabase', 'admin-accounts.generated.sql'); fs.writeFileSync(out, sql, { mode: 0o600 });
  console.log('\nWritten to supabase/admin-accounts.generated.sql (contains password HASHES only). Paste it into Supabase -> SQL Editor -> Run, then delete the file.\nThen sign in at /tc-control.');
})().catch((e) => { console.error('Error:', e.message); process.exit(1); });
