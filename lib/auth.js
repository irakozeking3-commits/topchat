'use strict';
const crypto = require('node:crypto');
const db = require('./db');

// ---- passwords (scrypt, per-user salt, constant-time compare) ----
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hashHex, 'hex');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}
function passwordProblem(pw, strict) {
  if (typeof pw !== 'string' || pw.length < (strict ? 14 : 8)) return `Password must be at least ${strict ? 14 : 8} characters.`;
  if (strict && !(/[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)))
    return 'Admin passwords need upper, lower, digit and symbol characters.';
  return null;
}

// ---- sessions ----
const USER_TTL = 60 * 60 * 24 * 365; // persistent account: stays signed in for a year (renewed daily while in use) until the person logs out
const ADMIN_TTL = 60 * 60 * 2;
function createSession(userId, { kind = 'user', ua = '' } = {}) {
  const id = crypto.randomBytes(32).toString('base64url');
  const ttl = kind === 'admin' ? ADMIN_TTL : USER_TTL;
  db.prepare('INSERT INTO sessions(id,user_id,kind,expires_at,user_agent) VALUES (?,?,?,?,?)')
    .run(id, userId, kind, Math.floor(Date.now() / 1000) + ttl, String(ua).slice(0, 200));
  return { id, ttl };
}
function getSession(id, kind = 'user') {
  if (!id) return null;
  const row = db.prepare(`SELECT s.id sid, s.mfa_ok, s.kind, s.expires_at sexp, u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND s.kind = ? AND s.expires_at > unixepoch()`).get(id, kind);
  if (!row || row.status === 'suspended' || row.status === 'deactivated') return null;
  // Sliding expiry: an active session never times out under the user. Renewed at most once a day (users) / every 5 minutes (admins, who still
  // time out after 2 idle hours); `renewTtl` tells the server to refresh the browser cookie too.
  const ttl = kind === 'admin' ? ADMIN_TTL : USER_TTL; const now = Math.floor(Date.now() / 1000); const step = kind === 'admin' ? 300 : 86400;
  if (row.sexp - now < ttl - step) { db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(now + ttl, id); row.renewTtl = ttl; }
  return row;
}
function destroySession(id) { db.prepare('DELETE FROM sessions WHERE id = ?').run(id); }

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function cookie(name, value, { maxAge, path = '/', secure } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; SameSite=Strict`;
  if (maxAge !== undefined) c += `; Max-Age=${maxAge}`;
  if (secure) c += '; Secure';
  return c;
}

// ---- rate limiting (DB-backed so it survives restarts) ----
function tooManyFailures(scope, identifier, max, windowSec) {
  const r = db.prepare('SELECT COUNT(*) n FROM login_attempts WHERE scope=? AND identifier=? AND success=0 AND created_at > unixepoch() - ?')
    .get(scope, identifier, windowSec);
  return r.n >= max;
}
function recordAttempt(scope, identifier, ip, success) {
  db.prepare('INSERT INTO login_attempts(scope,identifier,ip,success) VALUES (?,?,?,?)').run(scope, identifier, ip || '', success ? 1 : 0);
}
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const b = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (b.length >= max) { buckets.set(key, b); return false; }
  b.push(now); buckets.set(key, b);
  if (buckets.size > 20000) buckets.clear();
  return true;
}

// ---- TOTP (RFC 6238, SHA-1, 30s, 6 digits) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function unbase32(s) {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totpAt(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
function newTotpSecret() { return base32(crypto.randomBytes(20)); }
function verifyTotp(secret, code, now = Date.now()) {
  const c = Math.floor(now / 30000);
  const given = Buffer.from(String(code || '').trim());
  for (const d of [-1, 0, 1]) {
    const exp = Buffer.from(totpAt(secret, c + d));
    if (given.length === exp.length && crypto.timingSafeEqual(given, exp)) return true;
  }
  return false;
}

function audit(adminId, action, target, detail, ip) {
  db.prepare('INSERT INTO audit_logs(admin_id,action,target,detail,ip) VALUES (?,?,?,?,?)')
    .run(adminId, action, target || null, detail ? String(detail).slice(0, 500) : null, ip || null);
}

module.exports = {
  hashPassword, verifyPassword, passwordProblem, createSession, getSession, destroySession,
  parseCookies, cookie, tooManyFailures, recordAttempt, rateLimit,
  newTotpSecret, verifyTotp, totpAt, audit,
};
