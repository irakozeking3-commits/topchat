'use strict';
// One-time owner setup for /tc-control, administrator password recovery and protected admin role management.
// Security model:
//  - Setup is possible exactly once. The server-side state row (admin_setup_state, id=1) and a UNIQUE partial index on users(is_owner)
//    enforce this in the database, and setup runs inside a BEGIN IMMEDIATE transaction so two simultaneous requests cannot both win.
//  - Setup needs (1) the owner email configured on the server (TOPCHAT_ADMIN_EMAIL) and (2) a setup code that only someone with access
//    to the server can know: TOPCHAT_SETUP_CODE from the environment, or a random code printed to the server console at start-up.
//  - No password is ever stored in source, seed files or config. The owner must change the first password at first sign-in.
const crypto = require('node:crypto');

module.exports = (kit) => {
  const { route, db, A, bad, forbidden, notFound, int, HttpError } = kit;
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const done = () => !!db.prepare('SELECT 1 FROM admin_setup_state WHERE id=1').get();
  const ownerEmail = () => (process.env.TOPCHAT_ADMIN_EMAIL || '').trim().toLowerCase();

  let setupCode = (process.env.TOPCHAT_SETUP_CODE || '').trim();
  if (!done()) {
    if (!setupCode) {
      setupCode = crypto.randomBytes(5).toString('hex').toUpperCase();
      console.log(`[topchat] FIRST-TIME OWNER SETUP is open. Setup code (valid until restart): ${setupCode}\n          Open /tc-control and use "Create owner account" with ${ownerEmail() || '(set TOPCHAT_ADMIN_EMAIL first)'}.`);
    } else console.log('[topchat] First-time owner setup is open (using TOPCHAT_SETUP_CODE).');
  }
  const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  route('GET', '/api/tc/setup-status', { auth: false }, () => ({ needed: !done(), email_configured: !!ownerEmail(), owner_email: done() ? undefined : ownerEmail() || undefined }));

  route('POST', '/api/tc/setup', { auth: false }, (c) => {
    if (!A.rateLimit('tc-setup:' + c.ip, 8, 900e3)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    if (done()) { A.audit(null, 'admin.setup.rejected', null, 'setup already completed', c.ip); throw forbidden('Administrator setup has already been completed and is permanently disabled.'); }
    const email = String(c.body.email || '').trim().toLowerCase().slice(0, 200);
    if (!ownerEmail()) throw bad('The owner email is not configured on this server. Set TOPCHAT_ADMIN_EMAIL in .env and restart.');
    if (email !== ownerEmail()) { A.audit(null, 'admin.setup.rejected', email, 'email is not the configured owner email', c.ip); throw forbidden('That email is not authorised for owner setup.'); }
    if (!eq(String(c.body.setup_code || '').trim().toUpperCase(), setupCode.toUpperCase())) { A.audit(null, 'admin.setup.rejected', email, 'wrong setup code', c.ip); throw forbidden('Wrong setup code.'); }
    const pw = String(c.body.password || '');
    if (pw !== String(c.body.confirm || '')) throw bad('The two passwords do not match.');
    const problem = A.passwordProblem(pw, true); if (problem) throw bad(problem);
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('That email already belongs to a normal user account. Use a different owner email.');
    let uid;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (done()) throw forbidden('Administrator setup has already been completed and is permanently disabled.');
      uid = Number(db.prepare("INSERT INTO users(email,username,full_name,password_hash,role,is_owner,must_change_password) VALUES (?,?,?,?, 'admin',1,1)")
        .run(email, 'owner_' + crypto.randomBytes(4).toString('hex'), 'Platform Owner', A.hashPassword(pw)).lastInsertRowid);
      db.prepare('INSERT INTO admin_setup_state(id, owner_id) VALUES (1, ?)').run(uid);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); if (e instanceof HttpError) throw e; throw forbidden('Administrator setup has already been completed and is permanently disabled.'); }
    setupCode = crypto.randomBytes(16).toString('hex'); // burn the code
    A.audit(uid, 'admin.setup.completed', email, 'owner account created via first-time setup', c.ip);
    return { ok: true };
  });

  // ---- recovery by email (the link goes only to the owner/admin email on file) ----
  route('POST', '/api/tc/forgot', { auth: false }, async (c) => {
    const email = String(c.body.email || '').trim().toLowerCase().slice(0, 200);
    if (!A.rateLimit('tc-forgot-ip:' + c.ip, 6, 3600e3) || !A.rateLimit('tc-forgot:' + email, 3, 3600e3)) throw new HttpError(429, 'Too many requests. Try again later.');
    const u = db.prepare("SELECT id, email FROM users WHERE email=? AND role='admin' AND status='active'").get(email);
    const mailOn = kit.mailOn && kit.mailOn();
    if (u && mailOn) {
      const token = crypto.randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO admin_password_resets(user_id,token_hash,expires_at) VALUES (?,?, unixepoch() + 1800)').run(u.id, sha(token));
      A.audit(u.id, 'admin.recovery.requested', email, 'reset link emailed', c.ip);
      kit.sendMail(u.email, 'TopChat administrator password reset', `Use this link within 30 minutes to choose a new administrator password:\n${kit.baseUrl(c.req)}/tc-control?reset=${token}\n\nYour authenticator code is still required to sign in. If you did not ask for this, ignore this email and consider changing your password.`)
        .catch((e) => console.error('[topchat] admin reset email failed:', e.message));
    } else if (u) A.audit(u.id, 'admin.recovery.requested', email, 'email not configured; console recovery required', c.ip);
    // Same answer whether or not the account exists.
    return { ok: true, mode: mailOn ? 'email' : 'console' };
  });
  route('POST', '/api/tc/reset', { auth: false }, (c) => {
    if (!A.rateLimit('tc-reset-ip:' + c.ip, 10, 3600e3)) throw new HttpError(429, 'Too many attempts.');
    const pw = String(c.body.password || ''); const problem = A.passwordProblem(pw, true); if (problem) throw bad(problem);
    if (pw !== String(c.body.confirm || '')) throw bad('The two passwords do not match.');
    const row = db.prepare('SELECT * FROM admin_password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at > unixepoch()').get(sha(String(c.body.token || '')));
    if (!row) throw bad('This reset link is invalid or has expired. Request a new one.');
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE admin_password_resets SET used_at=unixepoch() WHERE id=?').run(row.id);
      db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(A.hashPassword(pw), row.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    A.audit(row.user_id, 'admin.recovery.completed', null, 'password reset via email link', c.ip);
    return { ok: true };
  });

  // ---- MFA management when MFA is optional ----
  route('POST', '/api/tc/mfa/disable', { admin: true, pwchange: true }, (c) => {
    if (String(process.env.TOPCHAT_ADMIN_MFA || '').toLowerCase() !== 'optional') throw forbidden('MFA is mandatory on this server.');
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(c.admin.id);
    if (!A.verifyPassword(String(c.body.password || ''), u.password_hash)) throw new HttpError(401, 'Password incorrect.');
    if (u.totp_enabled && !A.verifyTotp(u.totp_secret, c.body.code)) throw new HttpError(401, 'Invalid code.');
    db.prepare('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?').run(u.id);
    A.audit(u.id, 'admin.mfa.disabled', u.email, null, c.ip); return { ok: true };
  });

  // ---- protected admin role management (owner only; the public cannot create administrators) ----
  const owner = (c) => { const u = db.prepare('SELECT is_owner FROM users WHERE id=?').get(c.admin.id); if (!u || !u.is_owner) throw forbidden('Only the owner can manage administrators.'); };
  route('GET', '/api/tc/admins', { admin: true }, (c) => ({ admins: db.prepare("SELECT id, email, username, is_owner, status, created_at FROM users WHERE role='admin' ORDER BY is_owner DESC, id").all(), can_manage: !!db.prepare('SELECT is_owner FROM users WHERE id=?').get(c.admin.id)?.is_owner }));
  route('POST', '/api/tc/admins', { admin: true }, (c) => {
    owner(c);
    const email = String(c.body.email || '').trim().toLowerCase(); const pw = String(c.body.password || '');
    const problem = A.passwordProblem(pw, true); if (problem) throw bad(problem);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email address.');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('That email is already in use.');
    const id = Number(db.prepare("INSERT INTO users(email,username,full_name,password_hash,role,must_change_password) VALUES (?,?,?,?, 'admin',1)")
      .run(email, 'admin_' + crypto.randomBytes(4).toString('hex'), 'Administrator', A.hashPassword(pw)).lastInsertRowid);
    A.audit(c.admin.id, 'admin.created', email, 'by owner', c.ip); return { id };
  });
  route('POST', '/api/tc/admins/:id/revoke', { admin: true }, (c) => {
    owner(c); const id = int(c.params.id); const t = db.prepare("SELECT * FROM users WHERE id=? AND role='admin'").get(id); if (!t) throw notFound('Administrator not found');
    if (t.is_owner) throw forbidden('The owner account cannot be revoked.');
    db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
    A.audit(c.admin.id, 'admin.revoked', t.email, null, c.ip); return { ok: true };
  });
};
