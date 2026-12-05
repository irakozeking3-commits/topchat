'use strict';
// Creates the owner account, or resets its email/password and 2FA, from TOPCHAT_ADMIN_EMAIL / TOPCHAT_ADMIN_PASSWORD (.env).
// Requires access to this machine's files, so only the server owner can run it.
const crypto = require('node:crypto');
const db = require('../lib/db');
const A = require('../lib/auth');

const email = (process.env.TOPCHAT_ADMIN_EMAIL || '').trim().toLowerCase();
const pw = process.env.TOPCHAT_ADMIN_PASSWORD || '';
const fail = (m) => { console.error('\n[reset-admin] FAILED: ' + m + '\n'); process.exit(1); };

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('TOPCHAT_ADMIN_EMAIL is missing or not a valid email. Check your .env file is named exactly ".env" and sits next to server.js.');
const problem = A.passwordProblem(pw, true);
if (problem) fail(problem + ` (I read ${pw.length} characters. If that is fewer than you typed, you used the "#" character: remove it, or keep the double quotes around the password.)`);

const hash = A.hashPassword(pw);
const existing = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get();
if (existing) {
  const clash = db.prepare("SELECT 1 FROM users WHERE email=? AND id<>?").get(email, existing.id);
  if (clash) fail('That email is already used by a normal user account. Use a different email for the owner.');
  db.prepare("UPDATE users SET email=?, password_hash=?, totp_secret=NULL, totp_enabled=0, status='active', must_change_password=1 WHERE id=?").run(email, hash, existing.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(existing.id);
  A.audit(existing.id, 'admin.reset', email, 'owner credentials reset from server console', null);
  console.log('\n[reset-admin] Owner account UPDATED. Email: ' + email + '\n  Password: set from .env. 2FA was cleared: you will set it up again at next login.');
} else {
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) fail('That email is already used by a normal user account. Use a different email for the owner.');
  const r = db.prepare("INSERT INTO users(email,username,full_name,password_hash,role,is_owner,must_change_password) VALUES (?,?,?,?, 'admin',1,1)")
    .run(email, 'owner_' + crypto.randomBytes(4).toString('hex'), 'Platform Owner', hash);
  db.prepare('INSERT OR IGNORE INTO admin_setup_state(id, owner_id) VALUES (1, ?)').run(Number(r.lastInsertRowid));
  A.audit(Number(r.lastInsertRowid), 'admin.bootstrap', email, 'owner created from server console', null);
  console.log('\n[reset-admin] Owner account CREATED. Email: ' + email);
}
db.prepare("DELETE FROM login_attempts WHERE scope IN ('admin','admin-mfa')").run();
console.log('\nNext: npm run dev  ->  open /terms  ->  click "Platform" 7 times  ->  sign in at /tc-control with this email and your password.\n');
