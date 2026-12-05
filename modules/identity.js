'use strict';
// Email verification, phone (SMS OTP via Twilio Verify) sign-up/sign-in, and Google sign-in (OAuth 2.0 authorization-code flow). Each is inactive until configured.
const crypto = require('node:crypto');
module.exports = (kit) => {
  const { route, db, A, bad, HttpError, SECURE } = kit;
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const base = (req) => kit.baseUrl(req);
  // ---- configuration flags (no secrets leave the server) ----
  const phoneOn = () => !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_VERIFY_SERVICE_SID);
  const googleOn = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  kit.features.phone = phoneOn; kit.features.google = googleOn;
  kit.integrations.phone = () => ({ configured: phoneOn(), provider: 'Twilio Verify' });
  kit.integrations.google = () => ({ configured: googleOn(), redirect_uri_hint: (process.env.PUBLIC_URL || 'https://YOUR-DOMAIN') + '/api/auth/google/callback' });
  route('GET', '/api/auth/providers', { auth: false }, () => ({ email_verification: !!kit.mailOn(), phone: phoneOn(), google: googleOn() }));

  // ---- phone numbers: E.164 only ----
  const normalizePhone = (raw) => { let s = String(raw || '').replace(/[\s()-]/g, ''); if (!s.startsWith('+')) return null; if (!/^\+[1-9][0-9]{7,14}$/.test(s)) return null; return s; };
  kit.normalizePhone = normalizePhone;
  kit.phoneOn = () => phoneOn();

  // ---- email verification ----
  kit.sendVerification = async (userId, req) => {
    if (!kit.mailOn()) return false;
    const u = db.prepare('SELECT id,email,full_name,email_verified FROM users WHERE id=?').get(userId); if (!u || u.email_verified || /@phone\.invalid$/.test(u.email)) return false;
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO email_verifications(user_id,email,token_hash,expires_at) VALUES (?,?,?,unixepoch()+86400)').run(u.id, u.email, sha(token));
    await kit.sendMail(u.email, 'Verify your TopChat email', `Hi ${u.full_name},\n\nConfirm your email address within 24 hours:\n${base(req)}/verify-email?token=${token}\n\nIf you did not create a TopChat account, ignore this email.`);
    return true;
  };
  route('POST', '/api/auth/verify-email/send', async (c) => {
    if (!kit.mailOn()) throw new HttpError(503, 'Email delivery is not configured on this server, so verification emails cannot be sent. The administrator must set RESEND_API_KEY and EMAIL_FROM.');
    if (!A.rateLimit('vsend:' + c.user.id, 3, 3600e3)) throw new HttpError(429, 'Please wait before requesting another email.');
    if (db.prepare('SELECT email_verified FROM users WHERE id=?').get(c.user.id).email_verified) return { ok: true, already: true };
    const sent = await kit.sendVerification(c.user.id, c.req).catch(() => false); if (!sent) throw new HttpError(502, 'The email could not be sent. Try again later.'); return { ok: true };
  });
  route('POST', '/api/auth/verify-email', { auth: false }, (c) => {
    if (!A.rateLimit('vcheck:' + c.ip, 20, 3600e3)) throw new HttpError(429, 'Too many attempts.');
    const t = String(c.body.token || ''); if (!t) throw bad('Missing token.');
    const r = db.prepare('SELECT * FROM email_verifications WHERE token_hash=? AND used_at IS NULL AND expires_at > unixepoch()').get(sha(t)); if (!r) throw bad('This link is invalid or has expired.');
    const u = db.prepare('SELECT email FROM users WHERE id=?').get(r.user_id); if (!u || u.email.toLowerCase() !== r.email.toLowerCase()) throw bad('This link is for a different email address.');
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(r.user_id); db.prepare('UPDATE email_verifications SET used_at=unixepoch() WHERE id=?').run(r.id); return { ok: true };
  });

  // ---- SMS OTP through Twilio Verify (documented REST API: /v2/Services/{sid}/Verifications and /VerificationCheck) ----
  const twBase = () => (process.env.TWILIO_VERIFY_BASE || 'https://verify.twilio.com').replace(/\/+$/, '');
  async function twilio(path, form) {
    const auth = Buffer.from(process.env.TWILIO_ACCOUNT_SID + ':' + process.env.TWILIO_AUTH_TOKEN).toString('base64');
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15000);
    try { const r = await fetch(`${twBase()}/v2/Services/${encodeURIComponent(process.env.TWILIO_VERIFY_SERVICE_SID)}/${path}`, { method: 'POST', signal: ac.signal, headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
      const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, body: j }; } catch { throw new HttpError(504, 'The SMS service could not be reached.'); } finally { clearTimeout(t); }
  }
  const needPhone = () => { if (!phoneOn()) throw new HttpError(503, 'Phone verification is not configured on this server. The administrator must set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SERVICE_SID.'); };
  async function sendOtp(c, phone) {
    if (!A.rateLimit('otp-ip:' + c.ip, 10, 3600e3) || !A.rateLimit('otp:' + phone, 3, 3600e3)) throw new HttpError(429, 'Too many codes requested. Try again later.');
    const r = await twilio('Verifications', { To: phone, Channel: 'sms' }); if (!r.ok) throw new HttpError(r.status === 429 ? 429 : 502, 'The code could not be sent. Check the number and try again.'); }
  async function checkOtp(phone, code) {
    if (!/^[0-9]{4,10}$/.test(String(code || ''))) throw bad('Enter the code from the SMS.');
    if (!A.rateLimit('otpcheck:' + phone, 8, 900e3)) throw new HttpError(429, 'Too many wrong codes. Wait 15 minutes.');
    const r = await twilio('VerificationCheck', { To: phone, Code: String(code) }); if (!r.ok || r.body.status !== 'approved') throw bad('That code is wrong or has expired.'); }

  kit.sendOtp = (c, phone) => sendOtp(c, phone); kit.checkOtp = (phone, code) => checkOtp(phone, code);
  route('POST', '/api/auth/phone/start', { auth: false }, async (c) => { needPhone(); const phone = normalizePhone(c.body.phone); if (!phone) throw bad('Enter the number with country code, e.g. +250788123456.');
    if (db.prepare('SELECT 1 FROM users WHERE phone=? AND phone_verified=1').get(phone)) throw new HttpError(409, 'That phone number is already registered. Log in instead.');
    await sendOtp(c, phone); return { ok: true }; });
  route('POST', '/api/auth/phone/register', { auth: false }, async (c) => {
    needPhone(); const b = c.body; const phone = normalizePhone(b.phone); if (!phone) throw bad('Enter the number with country code.');
    if (db.prepare("SELECT value FROM platform_settings WHERE key='registration_open'").get().value !== '1') throw kit.forbidden('Registration is currently closed.');
    const username = String(b.username || '').trim(); if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) throw bad('Username: 3–24 letters, numbers or underscores.');
    const full = String(b.full_name || '').trim().slice(0, 50); if (!full) throw bad('Full name is required.'); const pw = A.passwordProblem(b.password, false); if (pw) throw bad(pw);
    if (b.accept_terms !== true) throw bad('You must accept the Terms and Privacy Policy.');
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username) || db.prepare('SELECT 1 FROM users WHERE phone=? AND phone_verified=1').get(phone)) throw new HttpError(409, 'Username or phone number already in use.');
    await checkOtp(phone, b.code);
    const email = 'p' + phone.slice(1) + '@phone.invalid';
    const r = db.prepare('INSERT INTO users(email,username,full_name,password_hash,phone,phone_verified) VALUES (?,?,?,?,?,1)').run(email, username, full, A.hashPassword(b.password), phone);
    kit.getPrefs(Number(r.lastInsertRowid)); const s = A.createSession(Number(r.lastInsertRowid), { ua: c.req.headers['user-agent'] }); c.setCookie = A.cookie('tc_session', s.id, { maxAge: s.ttl, secure: SECURE }); return { ok: true };
  });
  // add + verify a phone number on an existing account (needed before you can sign in with it)
  route('POST', '/api/me/phone/start', async (c) => { needPhone(); const phone = normalizePhone(c.body.phone); if (!phone) throw bad('Enter the number with country code, e.g. +250788123456.');
    if (db.prepare('SELECT 1 FROM users WHERE phone=? AND phone_verified=1 AND id<>?').get(phone, c.user.id)) throw new HttpError(409, 'That phone number belongs to another account.'); await sendOtp(c, phone); return { ok: true }; });
  route('POST', '/api/me/phone/verify', async (c) => { needPhone(); const phone = normalizePhone(c.body.phone); if (!phone) throw bad('Enter the number with country code.');
    if (db.prepare('SELECT 1 FROM users WHERE phone=? AND id<>?').get(phone, c.user.id)) throw new HttpError(409, 'That phone number belongs to another account.');
    await checkOtp(phone, c.body.code); db.prepare('UPDATE users SET phone=?, phone_verified=1 WHERE id=?').run(phone, c.user.id); return { ok: true, phone }; });

  // ---- Google sign-in (server-side authorization-code flow) ----
  const gAuth = () => process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
  const gTok = () => process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  const redirectUri = (req) => process.env.GOOGLE_REDIRECT_URI || base(req) + '/api/auth/google/callback';
  route('GET', '/api/auth/google/start', { auth: false }, (c) => {
    if (!googleOn()) throw new HttpError(503, 'Google sign-in is not configured. The administrator must set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
    const state = crypto.randomBytes(24).toString('base64url');
    const q = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(c.req), response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
    c.res.writeHead(302, { ...kit.SEC_HEADERS, Location: gAuth() + '?' + q, 'Set-Cookie': A.cookie('tc_gstate', state, { maxAge: 600, secure: SECURE }) }); c.res.end(); return null;
  });
  const back = (c, msg) => { c.res.writeHead(302, { ...kit.SEC_HEADERS, Location: '/login?error=' + encodeURIComponent(msg), 'Set-Cookie': A.cookie('tc_gstate', '', { maxAge: 0, secure: SECURE }) }); c.res.end(); return null; };
  route('GET', '/api/auth/google/callback', { auth: false }, async (c) => {
    if (!googleOn()) return back(c, 'Google sign-in is not configured.');
    if (!A.rateLimit('gcb:' + c.ip, 30, 600e3)) return back(c, 'Too many attempts. Try again later.');
    const cookies = A.parseCookies(c.req.headers.cookie); const state = c.query.get('state'), code = c.query.get('code');
    if (c.query.get('error') || !code || !state || !cookies.tc_gstate || state !== cookies.tc_gstate) return back(c, 'Google sign-in was cancelled or could not be verified.');
    let claims;
    try {
      const r = await fetch(gTok(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri(c.req), grant_type: 'authorization_code' }).toString() });
      const j = await r.json(); if (!r.ok || !j.id_token) throw new Error('token');
      // The id_token came straight from Google's token endpoint over TLS (documented as acceptable without extra signature checks); we still validate audience and expiry.
      claims = JSON.parse(Buffer.from(j.id_token.split('.')[1], 'base64url').toString('utf8'));
      if (claims.aud !== process.env.GOOGLE_CLIENT_ID || !claims.sub || (claims.exp && claims.exp * 1000 < Date.now())) throw new Error('claims');
    } catch { return back(c, 'Google sign-in failed. Please try again.'); }
    if (!claims.email || claims.email_verified !== true) return back(c, 'Your Google email address is not verified.');
    const email = String(claims.email).toLowerCase();
    let u = db.prepare("SELECT * FROM users WHERE google_sub=? AND role<>'admin'").get(claims.sub) || db.prepare("SELECT * FROM users WHERE email=? AND role<>'admin'").get(email);
    if (u && u.status === 'suspended') return back(c, 'This account is suspended.');
    if (u) db.prepare('UPDATE users SET google_sub=COALESCE(google_sub,?), email_verified=1, status=CASE WHEN status=\'deactivated\' THEN \'active\' ELSE status END WHERE id=?').run(claims.sub, u.id);
    else {
      if (db.prepare("SELECT value FROM platform_settings WHERE key='registration_open'").get().value !== '1') return back(c, 'Registration is currently closed.');
      let name = email.split('@')[0].replace(/[^A-Za-z0-9_]/g, '_').slice(0, 18); if (name.length < 3) name = 'user' + name; let uname = name, n = 0;
      while (db.prepare('SELECT 1 FROM users WHERE username=?').get(uname) || kit.RESERVED_HAS(uname)) uname = name + (++n);
      const r = db.prepare('INSERT INTO users(email,username,full_name,password_hash,google_sub,email_verified) VALUES (?,?,?,?,?,1)').run(email, uname, String(claims.name || uname).slice(0, 50), A.hashPassword(crypto.randomBytes(24).toString('base64url') + 'aA1!'), claims.sub);
      u = { id: Number(r.lastInsertRowid) }; kit.getPrefs(u.id);
    }
    const s = A.createSession(u.id, { ua: c.req.headers['user-agent'] });
    c.res.writeHead(302, { ...kit.SEC_HEADERS, Location: '/home', 'Set-Cookie': [A.cookie('tc_session', s.id, { maxAge: s.ttl, secure: SECURE }), A.cookie('tc_gstate', '', { maxAge: 0, secure: SECURE })] }); c.res.end(); return null;
  });
};
