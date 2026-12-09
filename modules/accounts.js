'use strict';
// Password change / reset for users, password change for the admin, and the optional email sender (Resend HTTP API).
const crypto = require('node:crypto');

module.exports = (kit) => {
  const { route, db, A, bad, notFound, int, HttpError, notifySystem } = kit;
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const mailOn = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
  kit.features.email = mailOn;
  kit.integrations.email = () => ({ configured: mailOn(), from: process.env.EMAIL_FROM || null });
  const baseUrl = (req) => (process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/+$/, '');

  async function sendMail(to, subject, text) {
    const r = await fetch((process.env.EMAIL_API_BASE || 'https://api.resend.com') + '/emails', { method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text }) });
    if (!r.ok) throw new Error('mail failed ' + r.status);
  }
  kit.sendMail = sendMail; kit.mailOn = mailOn; kit.baseUrl = baseUrl;
  function makeLink(userId, req) {
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare("INSERT INTO password_resets(user_id,kind,token_hash,expires_at) VALUES (?, 'link', ?, unixepoch() + 3600)").run(userId, sha(token));
    return { link: `${baseUrl(req)}/reset?token=${token}`, expires_in: 3600 };
  }

  route('POST', '/api/auth/forgot', { auth: false }, async (c) => {
    const ident = String(c.body.identifier || '').trim().toLowerCase().slice(0, 200); if (!ident) throw bad('Enter your email or username.');
    if (!A.rateLimit('forgot-ip:' + c.ip, 10, 3600e3) || !A.rateLimit('forgot:' + ident, 3, 3600e3)) throw new HttpError(429, 'Too many requests. Try again later.');
    const ph = ident.startsWith('+') && kit.normalizePhone ? kit.normalizePhone(ident) : null;
    const u = db.prepare("SELECT id, email, full_name FROM users WHERE (email=? OR username=? OR (phone IS NOT NULL AND phone=?)) AND role<>'admin' AND status IN ('active','restricted','deactivated')").get(ident, ident, ph || '');
    const canMail = (x) => mailOn() && x && !/@phone\.invalid$/.test(x.email); const mode = canMail(u) || (!u && mailOn()) ? 'email' : 'code'; // no email provider: the user resets with a recovery code, never through an administrator
    if (u) {
      if (canMail(u)) {
        const { link } = makeLink(u.id, c.req);
        sendMail(u.email, 'Reset your Tokpat password', `Hi ${u.full_name},\n\nUse this link within 1 hour to choose a new password:\n${link}\n\nIf you did not ask for this, ignore this email.`).catch((e) => console.error('[topchat] reset email failed:', e.message));
      }
    }
    // Same answer whether or not the account exists, so this cannot be used to discover accounts.
    return { ok: true, mode };
  });
  route('POST', '/api/auth/reset', { auth: false }, (c) => {
    if (!A.rateLimit('reset-ip:' + c.ip, 20, 3600e3)) throw new HttpError(429, 'Too many attempts.');
    const token = String(c.body.token || ''); const pw = c.body.password;
    const bp = A.passwordProblem(pw, false); if (bp) throw bad(bp);
    const row = db.prepare("SELECT * FROM password_resets WHERE token_hash=? AND kind='link' AND used_at IS NULL AND expires_at > unixepoch()").get(sha(token));
    if (!row) throw bad('This reset link is invalid or has expired. Request a new one.');
    db.exec('BEGIN');
    try {
      db.prepare("UPDATE users SET password_hash=?, status=CASE WHEN status='deactivated' THEN 'active' ELSE status END WHERE id=? AND role<>'admin'").run(A.hashPassword(pw), row.user_id);
      db.prepare('UPDATE password_resets SET used_at=unixepoch() WHERE id=?').run(row.id);
      db.prepare("UPDATE password_resets SET fulfilled_at=unixepoch() WHERE user_id=? AND kind='request' AND fulfilled_at IS NULL").run(row.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    notifySystem(row.user_id, 'security', 'Your password was changed. If this was not you, reset it again now.', '/settings');
    return { ok: true };
  });

  // ---- recovery codes: self-service reset when email delivery is not available (no administrator involved) ----
  const newCode = () => { const b = crypto.randomBytes(8).toString('hex'); return b.slice(0, 5) + '-' + b.slice(5, 10) + '-' + b.slice(10, 15); };
  route('GET', '/api/me/recovery-codes', (c) => ({ remaining: db.prepare('SELECT COUNT(*) n FROM recovery_codes WHERE user_id=? AND used_at IS NULL').get(c.user.id).n }));
  route('POST', '/api/me/recovery-codes', (c) => {
    if (!A.rateLimit('rc:' + c.user.id, 5, 3600e3)) throw new HttpError(429, 'Too many attempts.');
    const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(c.user.id); if (!A.verifyPassword(String(c.body.password || ''), u.password_hash)) throw new HttpError(403, 'Your password is incorrect.');
    const codes = Array.from({ length: 8 }, newCode);
    db.exec('BEGIN'); try { db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(c.user.id); for (const x of codes) db.prepare('INSERT INTO recovery_codes(user_id,code_hash) VALUES (?,?)').run(c.user.id, sha(x)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    notifySystem(c.user.id, 'security', 'New recovery codes were created for your account. Older codes no longer work.', '/settings');
    return { codes }; // shown once; only hashes are stored
  });
  route('POST', '/api/auth/reset-with-code', { auth: false }, (c) => {
    const ident = String(c.body.identifier || '').trim().toLowerCase().slice(0, 200); const code = String(c.body.code || '').trim().toLowerCase();
    if (!A.rateLimit('rcuse-ip:' + c.ip, 15, 3600e3) || !A.rateLimit('rcuse:' + ident, 8, 3600e3)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const bp = A.passwordProblem(c.body.password, false); if (bp) throw bad(bp);
    const ph = ident.startsWith('+') && kit.normalizePhone ? kit.normalizePhone(ident) : null;
    const u = db.prepare("SELECT id FROM users WHERE (email=? OR username=? OR (phone IS NOT NULL AND phone=?)) AND role<>'admin' AND status IN ('active','restricted','deactivated')").get(ident, ident, ph || '');
    const row = u && db.prepare('SELECT id FROM recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL').get(u.id, sha(code));
    if (!row) throw bad('That account or recovery code is not valid.');
    db.exec('BEGIN'); try {
      db.prepare("UPDATE users SET password_hash=?, status=CASE WHEN status='deactivated' THEN 'active' ELSE status END WHERE id=?").run(A.hashPassword(c.body.password), u.id);
      db.prepare('UPDATE recovery_codes SET used_at=unixepoch() WHERE id=?').run(row.id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id); db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    notifySystem(u.id, 'security', 'Your password was reset with a recovery code. If this was not you, reset it again now.', '/settings'); return { ok: true };
  });
  route('POST', '/api/auth/change-password', (c) => {
    if (!A.rateLimit('chpw:' + c.user.id, 10, 3600e3)) throw new HttpError(429, 'Too many attempts.');
    const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(c.user.id);
    if (!A.verifyPassword(String(c.body.current || ''), u.password_hash)) throw new HttpError(403, 'Your current password is incorrect.');
    const bp = A.passwordProblem(c.body.next, false); if (bp) throw bad(bp);
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(A.hashPassword(c.body.next), c.user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(c.user.id, c.user.sid); // sign out other devices
    return { ok: true };
  });

  // ---- admin side ----
  route('GET', '/api/tc/reset-requests', { admin: true }, () => ({ requests: db.prepare(`SELECT r.id, r.created_at, u.id user_id, u.username, u.email FROM password_resets r JOIN users u ON u.id=r.user_id
    WHERE r.kind='request' AND r.fulfilled_at IS NULL ORDER BY r.id DESC LIMIT 50`).all() }));
  route('POST', '/api/tc/users/:id/reset-link', { admin: true }, (c) => {
    const id = int(c.params.id); const u = db.prepare("SELECT id, username FROM users WHERE id=? AND role<>'admin'").get(id); if (!u) throw notFound('User not found');
    const l = makeLink(id, c.req); A.audit(c.admin.id, 'user.reset_link', '@' + u.username, null, c.ip);
    return { ...l, username: u.username };
  });
  route('POST', '/api/tc/password', { admin: true, pwchange: true }, (c) => {
    if (!A.rateLimit('tc-pw:' + c.admin.id, 5, 3600e3)) throw new HttpError(429, 'Too many attempts.');
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(c.admin.id);
    if (!A.verifyPassword(String(c.body.current || ''), u.password_hash)) { A.audit(u.id, 'admin.password.failed', null, 'wrong current password', c.ip); throw new HttpError(401, 'Your current password is incorrect.'); }
    if (u.totp_enabled && !A.verifyTotp(u.totp_secret, c.body.code)) { A.audit(u.id, 'admin.password.failed', null, 'wrong 2FA code', c.ip); throw new HttpError(401, 'The authenticator code is incorrect.'); }
    const bp = A.passwordProblem(c.body.next, true); if (bp) throw bad(bp);
    if (A.verifyPassword(String(c.body.next), u.password_hash)) throw bad('Choose a password different from the current one.');
    db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(A.hashPassword(c.body.next), u.id);
    db.prepare("DELETE FROM sessions WHERE user_id=? AND id<>?").run(u.id, c.admin.sid);
    A.audit(u.id, 'admin.password.changed', u.email, null, c.ip); return { ok: true };
  });
};
