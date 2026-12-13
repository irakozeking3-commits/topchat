'use strict';
require('./lib/supabase-env');
// Tokpat server — zero runtime dependencies (Node >= 22.13: node:sqlite, node:crypto, node:http).
// Load the project .env before importing lib/db: the database driver is selected at require-time.
// `npm start` already supplies --env-file-if-exists; this also makes direct `node server.js` safe.
if (typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile('.env'); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
}
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./lib/db');
const A = require('./lib/auth');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const seo = require('./lib/seo');
const SECURE = process.env.NODE_ENV === 'production';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const MAX_BODY = 64 * 1024;

// ---------- helpers ----------
const now = () => Math.floor(Date.now() / 1000);
const RESERVED = new Set(['admin', 'login', 'signup', 'home', 'explore', 'reels', 'messages', 'notifications', 'marketplace',
  'communities', 'c', 'profile', 'settings', 'terms', 'privacy', 'api', 'u', 'post', 'tc-control', 'support', 'help', 'topchat']);
class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; if (extra) this.extra = extra; } }
const bad = (m) => new HttpError(400, m);
const forbidden = (m = 'Forbidden') => new HttpError(403, m);
const notFound = (m = 'Not found') => new HttpError(404, m);
const kit = {}; // shared helpers for feature modules (assigned near the bottom)
const BG_PRESETS = require('./public/bgcatalog.js').ids;

function clip(v, max, name) {
  if (typeof v !== 'string') throw bad(`${name} is required.`);
  const s = v.trim();
  if (!s) throw bad(`${name} is required.`);
  if (s.length > max) throw bad(`${name} is too long (max ${max}).`);
  return s;
}
function ipOf(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new HttpError(413, 'Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const j = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(j && typeof j === 'object' ? j : {}); }
      catch { reject(bad('Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}
const SB_ORIGIN = (() => { try { return process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL).origin : ''; } catch { return ''; } })();
const GA = /^[A-Za-z0-9-]{4,30}$/.test(process.env.GOOGLE_ANALYTICS_ID || '');
const ADS_ORIGINS = String(process.env.ADS_PROVIDER_ORIGINS || '').split(/[\s,]+/).filter((o) => /^https:\/\/[\w.*-]+(:\d+)?$/.test(o)).join(' '); // external ads provider (public/ads.js)
const CSP = `default-src 'self'; img-src 'self' data: blob: ${SB_ORIGIN} ${ADS_ORIGINS}${GA ? ' https://www.google-analytics.com' : ''}; media-src 'self' blob: ${SB_ORIGIN} https://*.jamendo.com ${ADS_ORIGINS}; style-src 'self' 'unsafe-inline'; script-src 'self'${GA ? ' https://www.googletagmanager.com' : ''} ${ADS_ORIGINS}; connect-src 'self' ${SB_ORIGIN} ${ADS_ORIGINS}${GA ? ' https://www.google-analytics.com https://region1.google-analytics.com' : ''}; worker-src 'self'; manifest-src 'self'; frame-src ${ADS_ORIGINS || "'none'"}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)',
  ...(process.env.NODE_ENV === 'production' ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  'Content-Security-Policy': CSP,
};
function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SEC_HEADERS, ...headers });
  res.end(body);
}
// Every user-shaped object in any response gets a `verified` flag (blue tick) from one place, so no screen can forget it.
const withTick = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) && Number.isInteger(v.id) && typeof v.username === 'string' && typeof v.full_name === 'string' && v.verified === undefined && v.user_id === undefined && v.actor_id === undefined && v.body === undefined && kit.isVerified ? { ...v, verified: !!kit.isVerified(v.id) } : v);
function json(res, status, obj, headers = {}) {
  const body = Buffer.from(JSON.stringify(obj, withTick), 'utf8'); const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers };
  const ae = String((res.req && res.req.headers['accept-encoding']) || '');
  if (body.length > 1024 && /\bgzip\b/.test(ae) && !h['Content-Encoding']) { h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; return send(res, status, require('node:zlib').gzipSync(body, { level: 4 }), h); }
  send(res, status, body, h);
}

// ---------- real-time (Server-Sent Events) ----------
const streams = new Map(); // userId -> Set<res>
function push(userId, event, data) {
  const set = streams.get(userId);
  if (!set) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const r of set) r.write(payload);
}
const isOnline = (id) => (streams.get(id)?.size || 0) > 0;
setInterval(() => { for (const set of streams.values()) for (const r of set) r.write(': ping\n\n'); }, 25000).unref();

// ---------- domain queries ----------
const userCols = 'u.id, u.username, u.full_name, u.avatar_url, u.cover_url, u.bio, u.role, u.is_private, u.status, u.created_at';
function publicUser(u) {
  return { id: u.id, username: u.username, full_name: u.full_name, avatar_url: u.avatar_url || null };
}
function isBlockedEitherWay(a, b) {
  return !!db.prepare('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(a, b, b, a);
}
function follows(a, b) { return !!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND followee_id=?').get(a, b); }

const POST_SELECT = `SELECT p.id, p.body, p.image_url, p.media_kind, p.is_reel, p.post_bg, p.text_color, p.font_size, p.music_url, p.music_title, p.music_artist, p.post_items, p.created_at, p.edited_at, p.user_id, u.username, u.full_name, u.avatar_url, u.is_private,
  (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes, p.view_count,
  (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comments,
  EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=@me) liked,
  EXISTS(SELECT 1 FROM saves s WHERE s.post_id=p.id AND s.user_id=@me) saved,
  (SELECT COUNT(*) FROM reposts rp WHERE rp.post_id=p.id) reposts,
  EXISTS(SELECT 1 FROM reposts rp WHERE rp.post_id=p.id AND rp.user_id=@me) reposted,
  EXISTS(SELECT 1 FROM follows ff WHERE ff.follower_id=@me AND ff.followee_id=p.user_id) author_following, (p.user_id=@me) author_is_me,
  p.allow_repost, COALESCE((SELECT up.allow_repost FROM user_preferences up WHERE up.user_id=p.user_id),1) author_allow
  FROM posts p JOIN users u ON u.id=p.user_id`;
const VISIBLE = `p.status='published' AND u.status IN ('active','restricted')
  AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=@me AND b.blocked_id=p.user_id) OR (b.blocker_id=p.user_id AND b.blocked_id=@me))
  AND (u.is_private=0 OR p.user_id=@me OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=@me AND f.followee_id=p.user_id))`;
function shapePost(r) {
  let items = [];
  try { items = typeof r.post_items === 'string' ? JSON.parse(r.post_items || '[]') : (r.post_items || []); } catch { items = []; }
  if (!Array.isArray(items) || !items.length) items = r.image_url ? [{ type: 'media', url: r.image_url, kind: r.media_kind || 'image' }] : [];
  items = items.map((x) => x.type === 'media' ? { type: 'media', url: x.url, kind: x.kind } : { type: 'text', text: x.text, bg: x.bg || null, text_color: x.text_color || null, font_size: x.font_size || null });
  return { id: r.id, body: r.body, items, media: r.image_url ? { url: r.image_url, kind: r.media_kind || 'image' } : null, is_reel: !!r.is_reel, post_bg: r.post_bg || null, text_color: r.text_color || null, font_size: r.font_size || null, music: r.music_url ? { url: r.music_url, title: r.music_title || 'Music', artist: r.music_artist || '' } : null, created_at: r.created_at, edited_at: r.edited_at,
    author: { id: r.user_id, username: r.username, full_name: r.full_name, avatar_url: r.avatar_url || null, is_following: !!r.author_following, is_me: !!r.author_is_me },
    likes: r.likes, views: r.view_count || 0, comments: r.comments, liked: !!r.liked, saved: !!r.saved,
    reposts: r.reposts, reposted: !!r.reposted, can_repost: !!((r.image_url || items.some((x) => x.type === 'media')) && r.allow_repost && r.author_allow && !r.is_private), allow_repost: !!r.allow_repost };
}
function getVisiblePost(id, me) {
  const r = db.prepare(`${POST_SELECT} WHERE p.id=@id AND ${VISIBLE}`).get({ id, me });
  return r ? shapePost(r) : null;
}
function notify(userId, actorId, type, postId) {
  if (userId === actorId) return;
  const dup = db.prepare('SELECT 1 FROM notifications WHERE user_id=? AND actor_id=? AND type=? AND IFNULL(post_id,0)=IFNULL(?,0) AND read=0').get(userId, actorId, type, postId ?? null);
  if (dup) return;
  const prefs = db.prepare('SELECT quiet_mode FROM user_preferences WHERE user_id=?').get(userId);
  const r = db.prepare('INSERT INTO notifications(user_id,actor_id,type,post_id) VALUES (?,?,?,?)').run(userId, actorId, type, postId ?? null);
  if (!prefs?.quiet_mode) {
    const actor = db.prepare('SELECT username, full_name FROM users WHERE id=?').get(actorId);
    push(userId, 'notification', { id: Number(r.lastInsertRowid), type, post_id: postId ?? null, actor });
    if (kit.webpush) { const who = actor ? (actor.full_name || actor.username) : 'Someone'; const T = { like: 'liked your post', comment: 'commented on your post', reply: 'replied to your comment', follow: 'started following you', mention: 'mentioned you', share: 'shared your post', repost: 'reposted your post', follow_request: 'requested to follow you', story_like: 'liked your story', story_reply: 'replied to your story' }; kit.webpush.notify(userId, { title: 'Tokpat', body: who + ' ' + (T[type] || 'sent you a notification'), url: postId ? '/post/' + postId : (type.startsWith('follow') && actor ? '/u/' + actor.username : '/notifications'), tag: 'n-' + type + '-' + (postId || 0) }); }
  }
}
function notifySystem(userId, type, message, url) {
  const r = db.prepare('INSERT INTO notifications(user_id,type,message,url) VALUES (?,?,?,?)').run(userId, type, String(message).slice(0, 200), url || null);
  if (!getPrefs(userId).quiet_mode) { push(userId, 'notification', { id: Number(r.lastInsertRowid), type, message: String(message).slice(0, 200), url: url || null, post_id: null, actor: null }); if (kit.webpush) kit.webpush.notify(userId, { title: 'Tokpat', body: String(message).slice(0, 160), url: url || '/notifications', tag: 's-' + type }); }
}
function getPrefs(userId) {
  let p = db.prepare('SELECT * FROM user_preferences WHERE user_id=?').get(userId);
  if (!p) { db.prepare('INSERT INTO user_preferences(user_id) VALUES (?)').run(userId); p = db.prepare('SELECT * FROM user_preferences WHERE user_id=?').get(userId); }
  return p;
}
function requireConv(convId, userId) {
  const row = db.prepare('SELECT 1 FROM conversation_participants WHERE conversation_id=? AND user_id=?').get(convId, userId);
  if (!row) throw notFound('Conversation not found'); // 404 (not 403) so IDs are not enumerable
}
const ATT_LABEL = { image: '📷 Photo', video: '🎬 Video', audio: '🎤 Voice message', file: '📎 File', product: '🛍️ Product' };
const safeJson = (t) => { try { return JSON.parse(t); } catch { return null; } };
function buildAttachment(b, user) {
  if (b.media_id) { const m = kit.readyMedia(int(b.media_id, 'media'), user.id, null); return { kind: m.kind, url: m.url, name: String(b.file_name || '').slice(0, 120) || null, size: m.size, mime: m.mime }; }
  if (b.product_id) return kit.productCard(int(b.product_id, 'product'));
  return null;
}
function shapeMessage(m) {
  return { id: m.id, conversation_id: m.conversation_id, sender_id: m.sender_id, body: m.body, reply_to_id: m.reply_to_id,
    client_id: m.client_id, created_at: m.created_at, reactions: m.reactions || [], attachment: m.attachment ? safeJson(m.attachment) : null };
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, opts, handler) => {
  if (typeof opts === 'function') { handler = opts; opts = {}; }
  const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, ...opts });
};
const int = (v, name = 'id') => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw bad(`Invalid ${name}.`); return n; };

// --- auth ---
const crypto = require('node:crypto');
const DEMO = require('./lib/countries');
const minAgeFor = (code) => { const o = db.prepare('SELECT min_age FROM country_rules WHERE code=?').get(code); return o ? o.min_age : DEMO.minAgeDefault(code); };
kit.minAgeFor = minAgeFor;
function validateDemographics(b) {
  const country = String(b.country || '').toUpperCase(); if (!DEMO.BY.has(country)) throw bad('Select your country.');
  const gender = String(b.gender || ''); if (!DEMO.GENDERS.includes(gender)) throw bad('Select your gender.');
  const by = Number(b.birth_year), bm = Number(b.birth_month);
  if (!Number.isInteger(by) || by < 1900 || by > new Date().getUTCFullYear()) throw bad('Select your birth year.');
  if (!Number.isInteger(bm) || bm < 1 || bm > 12) throw bad('Select your birth month.');
  const age = DEMO.ageFrom(by, bm); if (age < 0) throw bad('Birth date cannot be in the future.');
  const min = minAgeFor(country); if (age < min) throw bad(`You must be at least ${min} years old to create an account in ${DEMO.BY.get(country).name}.`);
  if (age > 120) throw bad('Enter a valid birth year.');
  return { country, gender, by, bm };
}
route('POST', '/api/auth/signup', { auth: false }, async (c) => {
  if (!A.rateLimit('signup:' + c.ip, Number(process.env.SIGNUP_LIMIT_PER_HOUR || 10), 3600e3)) throw new HttpError(429, 'Too many sign-ups from this network. Try later.');
  if (db.prepare("SELECT value FROM platform_settings WHERE key='registration_open'").get().value !== '1') throw forbidden('Registration is currently closed.');
  const b = c.body; const byPhone = b.method === 'phone' || (!b.email && !!b.phone);
  const display = clip(b.full_name !== undefined ? b.full_name : b.display_name, 50, 'Full name');
  const username = clip(b.username, 24, 'Username');
  const problem = usernameProblem(username, 0); if (problem) { const e = new HttpError(/taken|recently/.test(problem) ? 409 : 400, problem); e.suggestions = suggestUsernames(username, display); throw e; }
  const demo = validateDemographics(b); const lang = require('./lib/languages').BY.has(String(b.language || '')) ? String(b.language) : 'en';
  if (b.password_confirm !== undefined && b.password_confirm !== b.password) throw bad('Passwords do not match.');
  const pwProblem = A.passwordProblem(b.password, false); if (pwProblem) throw bad(pwProblem);
  if (b.accept_terms !== true) throw bad('You must accept the Terms and Privacy Policy.');
  let email, phone = null, phoneVerified = 0;
  if (byPhone) {
    phone = kit.normalizePhone && kit.normalizePhone(b.phone); if (!phone) throw bad('Enter a valid phone number.');
    const dial = DEMO.BY.get(demo.country).dial; if (!phone.startsWith(dial)) throw bad(`The phone number must start with ${dial} for ${DEMO.BY.get(demo.country).name}.`);
    if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(phone)) throw new HttpError(409, 'That phone number is already registered. Log in instead.');
    if (kit.phoneOn && kit.phoneOn()) { await kit.checkOtp(phone, b.code); phoneVerified = 1; }
    email = 'p' + phone.slice(1) + '@phone.invalid';
  } else {
    email = clip(b.email, 200, 'Email').toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email address.');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409, 'Email already in use.');
  }
  if (db.prepare('SELECT 1 FROM users WHERE username=? COLLATE NOCASE').get(username)) throw new HttpError(409, 'That username is already taken.');
  const r = db.prepare('INSERT INTO users(email,username,full_name,password_hash,phone,phone_verified,country,gender,birth_year,birth_month,language) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(email, username, display, A.hashPassword(b.password), phone, phoneVerified, demo.country, demo.gender, demo.by, demo.bm, lang);
  const uid = Number(r.lastInsertRowid);
  getPrefs(uid);
  if (!byPhone && kit.sendVerification) kit.sendVerification(uid, c.req).catch((e) => console.error('[topchat] verification email failed:', e.message));
  const s = A.createSession(uid, { ua: c.req.headers['user-agent'] });
  c.setCookie = A.cookie('tc_session', s.id, { maxAge: s.ttl, secure: SECURE });
  return { user: meOf(uid) };
});
function suggestUsernames(wanted, full) {
  const clean = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  const bases = [...new Set([clean(wanted), clean(String(full || '').split(/\s+/)[0]), clean(String(full || '').replace(/\s+/g, '_')), clean(String(full || '').replace(/\s+/g, '.'))].filter((x) => x.length >= 3))];
  const yr = String(new Date().getUTCFullYear()).slice(2); const out = []; const seen = new Set();
  const tryName = (n) => { n = n.slice(0, 24); if (n.length < 3 || seen.has(n)) return; seen.add(n); if (!usernameProblem(n, 0)) out.push(n); };
  for (const base of bases) { for (const suf of ['_' + yr, '_official', '_tc']) tryName(base.slice(0, 20) + suf); }
  for (let i = 0; i < 40 && out.length < 5; i++) { const base = bases[i % Math.max(1, bases.length)] || 'user'; tryName(base.slice(0, 20) + (10 + crypto.randomInt(0, 9990))); }
  return out.slice(0, 5);
}
kit.suggestUsernames = suggestUsernames;
route('POST', '/api/auth/login', { auth: false }, (c) => {
  const ident = clip(c.body.identifier, 200, 'Email or username').toLowerCase();
  if (!A.rateLimit('login-ip:' + c.ip, 30, 600e3) || A.tooManyFailures('user', ident, 5, 900)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
  const phoneIdent = /^\+?[0-9 ()-]{7,20}$/.test(ident) ? kit.normalizePhone && kit.normalizePhone(ident) : null;
  const u = db.prepare('SELECT * FROM users WHERE (email=? OR username=? OR phone=?) AND role <> \'admin\'').get(ident, ident, phoneIdent || '\u0000');
  const ok = u && typeof c.body.password === 'string' && A.verifyPassword(c.body.password, u.password_hash);
  A.recordAttempt('user', ident, c.ip, !!ok);
  if (!ok) throw new HttpError(401, 'Incorrect email/username or password.');
  if (u.status === 'suspended') throw forbidden('This account is suspended.');
  if (u.status === 'deactivated') db.prepare("UPDATE users SET status='active' WHERE id=?").run(u.id);
  const s = A.createSession(u.id, { ua: c.req.headers['user-agent'] });
  c.setCookie = A.cookie('tc_session', s.id, { maxAge: s.ttl, secure: SECURE });
  return { user: meOf(u.id) };
});
route('POST', '/api/auth/logout', { auth: false }, (c) => {
  const id = A.parseCookies(c.req.headers.cookie).tc_session;
  if (id) A.destroySession(id);
  c.setCookie = A.cookie('tc_session', '', { maxAge: 0, secure: SECURE });
  return { ok: true };
});
function getAppearance(id) {
  const a = db.prepare('SELECT theme_id, accent, accent2, highlight, button_color, nav_color, bg_intensity, bg_motion, bg_tint, bg_tint2 FROM user_appearance WHERE user_id=?').get(id);
  return a || { theme_id: null, accent: null, accent2: null, highlight: null, button_color: null, nav_color: null, bg_intensity: 100, bg_motion: 1, bg_tint: null, bg_tint2: null };
}
function meOf(id) {
  const u = db.prepare(`SELECT ${userCols}, u.email, u.website FROM users u WHERE u.id=?`).get(id);
  const p = getPrefs(id);
  const x = db.prepare('SELECT phone, phone_verified, email_verified, language FROM users WHERE id=?').get(id);
  return { id: u.id, username: u.username, full_name: u.full_name, email: /@phone\.invalid$/.test(u.email) ? null : u.email, email_verified: !!x.email_verified, language: x.language || 'en', phone: x.phone, phone_verified: !!x.phone_verified, bio: u.bio, website: u.website,
    avatar_url: u.avatar_url, role: u.role, is_private: !!u.is_private,
    shop_slug: (db.prepare('SELECT slug FROM shops WHERE owner_id=?').get(id) || {}).slug || null, cover_url: u.cover_url,
    appearance: getAppearance(id), is_owner: false,
    prefs: { bg_kind: p.bg_kind, bg_value: p.bg_value, theme: p.theme, sidebar_collapsed: !!p.sidebar_collapsed, data_saver: !!p.data_saver, message_sound: !!p.message_sound, message_preview: !!p.message_preview, quiet_mode: !!p.quiet_mode, sound_sent: !!p.sound_sent, sound_received: !!p.sound_received, sound_typing: !!p.sound_typing } };
}
route('GET', '/api/me', { auth: false }, (c) => ({ user: c.user ? meOf(c.user.id) : null }));
function usernameProblem(name, selfId) {
  if (!/^[A-Za-z0-9_]{3,24}$/.test(name)) return 'Username: 3–24 letters, numbers or underscores.';
  if (RESERVED.has(name.toLowerCase())) return 'That username is reserved.';
  const o = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(name); if (o && o.id !== selfId) return 'That username is already taken.';
  const hh = db.prepare('SELECT user_id FROM username_history WHERE old_username = ? COLLATE NOCASE AND changed_at > unixepoch() - 30*86400').get(name); if (hh && hh.user_id !== selfId) return 'That username was used recently and is not available yet.';
  return null;
}
route('GET', '/api/countries', { auth: false }, () => {
  // Load country age rules in one database round-trip. The previous implementation
  // called minAgeFor() once per country (200+ synchronous Supabase requests),
  // which blocked signup rendering and could leave the page loading indefinitely.
  const codes = DEMO.COUNTRIES.map((x) => x.code);
  const placeholders = codes.map(() => '?').join(',');
  const rules = db.prepare(`SELECT code, min_age FROM country_rules WHERE code IN (${placeholders})`).all(...codes);
  const ages = new Map(rules.map((r) => [String(r.code).toUpperCase(), Number(r.min_age)]));
  return {
    countries: DEMO.COUNTRIES.map((x) => ({ ...x, min_age: ages.get(x.code) ?? DEMO.minAgeDefault(x.code) })),
    genders: DEMO.GENDERS,
    phone_verification: !!(kit.phoneOn && kit.phoneOn())
  };
});
route('GET', '/api/username-available', { auth: false }, (c) => {
  if (!A.rateLimit('uname:' + c.ip, 60, 60e3)) throw new HttpError(429, 'Too many checks. Wait a moment.');
  const name = String(c.query.get('u') || '').trim(); const self = c.user ? c.user.id : 0;
  const problem = usernameProblem(name, self); const sg = problem && /taken|recently/.test(problem) ? suggestUsernames(name, String(c.query.get('n') || '')) : []; return { available: !problem, reason: problem, suggestions: sg };
});
route('PATCH', '/api/me', (c) => {
  const b = c.body; const u = c.user;
  let username = u.username;
  if (b.username !== undefined && String(b.username).trim() !== u.username) {
    username = String(b.username).trim();
    const problem = usernameProblem(username, u.id); if (problem) throw bad(problem);
    if (!A.rateLimit('uname-change:' + u.id, 3, 86400e3)) throw new HttpError(429, 'You can change your username up to 3 times a day.');
  }
  const display = b.full_name !== undefined ? clip(b.full_name, 50, 'Full name') : u.full_name;
  const bio = b.bio !== undefined ? String(b.bio).trim().slice(0, 300) : u.bio;
  let website = u.website;
  if (b.website !== undefined) {
    website = String(b.website).trim().slice(0, 200) || null;
    if (website && !/^https?:\/\/[^\s]+$/i.test(website)) throw bad('Website must start with http:// or https://');
  }
  const priv = b.is_private !== undefined ? (b.is_private ? 1 : 0) : u.is_private;
  let avatar = u.avatar_url, cover = u.cover_url;
  if (b.avatar_media_id !== undefined) avatar = b.avatar_media_id ? kit.readyMedia(int(b.avatar_media_id, 'media'), u.id, 'image').url : null;
  if (b.cover_media_id !== undefined) cover = b.cover_media_id ? kit.readyMedia(int(b.cover_media_id, 'media'), u.id, 'image').url : null;
  db.prepare('UPDATE users SET username=?, full_name=?, bio=?, website=?, is_private=?, avatar_url=?, cover_url=? WHERE id=?').run(username, display, bio, website, priv, avatar, cover, u.id);
  if (username !== u.username) db.prepare('INSERT INTO username_history(user_id,old_username,new_username) VALUES (?,?,?)').run(u.id, u.username, username);
  return { user: meOf(u.id) };
});
route('PATCH', '/api/me/prefs', (c) => {
  const allowed = { theme: (v) => (['dark', 'light', 'system'].includes(v) ? v : null), sidebar_collapsed: (v) => (v ? 1 : 0), data_saver: (v) => (v ? 1 : 0),
    message_sound: (v) => (v ? 1 : 0), message_preview: (v) => (v ? 1 : 0), quiet_mode: (v) => (v ? 1 : 0),
    sound_sent: (v) => (v ? 1 : 0), sound_received: (v) => (v ? 1 : 0), sound_typing: (v) => (v ? 1 : 0) };
  getPrefs(c.user.id);
  if (c.body.bg_kind !== undefined) {
    const kind = c.body.bg_kind; let val = '';
    if (kind === 'preset') { val = String(c.body.bg_value || ''); if (!BG_PRESETS.includes(val)) throw bad('Unknown background.'); }
    else if (kind === 'image') { val = kit.readyMedia(int(c.body.bg_media_id, 'media'), c.user.id, 'image').url; }
    else if (kind === 'solid') { val = String(c.body.bg_value || ''); if (!/^#[0-9a-fA-F]{6}$/.test(val)) throw bad('Pick a valid colour.'); }
    else if (kind === 'gradient') { val = String(c.body.bg_value || ''); if (!/^#[0-9a-fA-F]{6},#[0-9a-fA-F]{6}(,\d{1,3})?$/.test(val)) throw bad('Pick two valid colours.'); }
    else if (kind !== 'default' && kind !== 'device') throw bad('Invalid background.');
    db.prepare('UPDATE user_preferences SET bg_kind=?, bg_value=? WHERE user_id=?').run(kind, val, c.user.id);
  }
  for (const [k, f] of Object.entries(allowed)) {
    if (c.body[k] === undefined) continue;
    const v = f(c.body[k]); if (v === null) throw bad(`Invalid ${k}.`);
    db.prepare(`UPDATE user_preferences SET ${k}=? WHERE user_id=?`).run(v, c.user.id);
  }
  return { user: meOf(c.user.id) };
});
route('POST', '/api/me/deactivate', (c) => {
  db.prepare("UPDATE users SET status='deactivated' WHERE id=?").run(c.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(c.user.id);
  c.setCookie = A.cookie('tc_session', '', { maxAge: 0, secure: SECURE });
  return { ok: true };
});
route('POST', '/api/me/delete', (c) => {
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(c.user.id);
  if (!A.verifyPassword(String(c.body.password || ''), u.password_hash)) throw new HttpError(403, 'Password incorrect.');
  db.prepare('DELETE FROM users WHERE id=?').run(c.user.id); // cascades to all user-owned rows
  c.setCookie = A.cookie('tc_session', '', { maxAge: 0, secure: SECURE });
  return { ok: true };
});

// --- posts & feed ---
route('GET', '/api/feed', (c) => {
  const me = c.user.id; const tab = c.query.get('tab') || 'foryou';
  const limit = 20; const offset = Math.max(0, Number(c.query.get('offset')) || 0);
  let rows;
  if (tab === 'following') {
    rows = db.prepare(`${POST_SELECT} WHERE ${VISIBLE} AND (p.user_id=@me OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=@me AND f.followee_id=p.user_id))
      ORDER BY p.id DESC LIMIT @limit OFFSET @offset`).all({ me, limit, offset });
  } else if (tab === 'latest') {
    rows = db.prepare(`${POST_SELECT} WHERE ${VISIBLE} ORDER BY p.id DESC LIMIT @limit OFFSET @offset`).all({ me, limit, offset });
  } else {
    // For You: recent candidates ranked by real engagement with time decay (no fabricated signals).
    const cand = db.prepare(`${POST_SELECT} WHERE ${VISIBLE} AND p.restricted=0 AND p.created_at > unixepoch() - 7*86400 ORDER BY p.id DESC LIMIT 300`).all({ me });
    const t = now();
    const score = (r) => (1 + r.likes * 2 + r.comments * 3 + (follows(me, r.user_id) ? 4 : 0)) / Math.pow((t - r.created_at) / 3600 + 2, 1.3);
    rows = cand.sort((a, b) => score(b) - score(a)).slice(offset, offset + limit);
  }
  const posts = rows.map(shapePost);
  for (const p of posts) { const users = p.likes ? likersOf(p.id, me, 3) : []; p.liked_by = { users, others: Math.max(0, p.likes - users.length) }; }
  return { posts, next_offset: rows.length === limit ? offset + limit : null };
});
route('POST', '/api/posts', (c) => {
  if (c.user.status === 'restricted') throw forbidden('Your account is restricted from posting.');
  if (!A.rateLimit('post:' + c.user.id, 20, 3600e3)) throw new HttpError(429, 'You are posting too fast.');
  const isReel = c.body.is_reel === true;
  const rawItems = Array.isArray(c.body.items) ? c.body.items : null;
  if (rawItems && (rawItems.length < 1 || rawItems.length > 10)) throw bad('A carousel must contain between 1 and 10 items.');
  const items = [];
  if (rawItems) {
    for (const item of rawItems) {
      if (!item || typeof item !== 'object') throw bad('Invalid carousel item.');
      if (item.type === 'text') {
        const text = String(item.text || '').trim().slice(0, 2000); if (!text) throw bad('Text slides cannot be empty.');
        const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : null);
        const bg = ['g1','g2','g3','g4','g5','g6','g7','g8','g9','g10','g11','g12','g13','g14','g15','g16','g17','g18','g19','g20','g21','g22','g23','g24','g25','g26','g27','g28','g29','g30','g31','g32','g33','g34','g35','g36'].includes(item.bg) || hex(item.bg) ? item.bg : 'g1';
        items.push({ type: 'text', text, bg, text_color: hex(item.text_color) || '#ffffff', font_size: Math.max(16, Math.min(64, Math.round(Number(item.font_size) || 28))) });
      } else {
        const media = kit.readyMedia(int(item.media_id, 'media'), c.user.id, null);
        if (!['image', 'video'].includes(media.kind)) throw bad('Posts can contain photos, videos or text slides.');
        items.push({ type: 'media', url: media.url, kind: media.kind, media_id: media.id });
      }
    }
  }
  const firstMedia = rawItems ? items.find((x) => x.type === 'media') : null;
  const legacyMedia = rawItems ? (firstMedia ? kit.readyMedia(firstMedia.media_id, c.user.id, null) : null) : (c.body.media_id ? kit.readyMedia(int(c.body.media_id, 'media'), c.user.id, isReel ? 'video' : null) : null);
  if (legacyMedia && !['image', 'video'].includes(legacyMedia.kind)) throw bad('Posts can contain a photo or a video.');
  if (isReel && (!legacyMedia || legacyMedia.kind !== 'video' || (rawItems && items.length !== 1))) throw bad('Reels need one video.');
  const body = legacyMedia || rawItems ? String(c.body.body || '').trim().slice(0, 2000) : clip(c.body.body, 2000, 'Post');
  const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : null);
  const bg = ['g1','g2','g3','g4','g5','g6','g7','g8','g9','g10','g11','g12','g13','g14','g15','g16','g17','g18','g19','g20','g21','g22','g23','g24','g25','g26','g27','g28','g29','g30','g31','g32','g33','g34','g35','g36'].includes(c.body.post_bg) || hex(c.body.post_bg) ? c.body.post_bg : null;
  const textColor = hex(c.body.text_color);
  const fontSize = Math.max(16, Math.min(64, Math.round(Number(c.body.font_size) || 28)));
  let musicUrl = null, musicTitle = null, musicArtist = null;
  if (c.body.music_url && (isReel || (legacyMedia && legacyMedia.kind !== 'image') || items.some((x) => x.type === 'media' && x.kind === 'video'))) throw bad('Music is available on text and photo posts only.');
  if (!isReel && c.body.music_url) {
    musicUrl = String(c.body.music_url).slice(0, 600);
    if (!/^https:\/\/([a-z0-9-]+\.)*jamendo\.com\//i.test(musicUrl)) throw bad('That music source is not allowed.');
    musicTitle = String(c.body.music_title || 'Music').trim().slice(0, 120);
    musicArtist = String(c.body.music_artist || '').trim().slice(0, 120);
  }
  const itemJson = rawItems ? JSON.stringify(items) : '[]';
  const r = db.prepare('INSERT INTO posts(user_id,body,image_url,media_kind,media_id,is_reel,post_bg,text_color,font_size,music_url,music_title,music_artist,post_items) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(c.user.id, body, legacyMedia ? legacyMedia.url : null, legacyMedia ? legacyMedia.kind : null, legacyMedia ? legacyMedia.id : null, isReel ? 1 : 0, bg, textColor, fontSize, musicUrl, musicTitle, musicArtist, itemJson);
  if (kit.copyrightRegister) kit.copyrightRegister(Number(r.lastInsertRowid), c.user.id, legacyMedia);
  return { post: getVisiblePost(Number(r.lastInsertRowid), c.user.id) };
});
route('GET', '/api/posts/:id', (c) => {
  const p = getVisiblePost(int(c.params.id), c.user.id); if (!p) throw notFound('Post not found');
  return { post: p };
});
route('PATCH', '/api/posts/:id', (c) => {
  const id = int(c.params.id);
  const p = db.prepare("SELECT user_id FROM posts WHERE id=? AND status='published'").get(id);
  if (!p || p.user_id !== c.user.id) throw notFound('Post not found');
  db.prepare('UPDATE posts SET body=?, edited_at=unixepoch() WHERE id=?').run(clip(c.body.body, 2000, 'Post'), id);
  return { post: getVisiblePost(id, c.user.id) };
});
route('DELETE', '/api/posts/:id', (c) => {
  const id = int(c.params.id);
  const pm = db.prepare('SELECT media_id FROM posts WHERE id=? AND user_id=?').get(id, c.user.id);
  const r = db.prepare('DELETE FROM posts WHERE id=? AND user_id=?').run(id, c.user.id);
  if (!r.changes) throw notFound('Post not found');
  if (pm && pm.media_id) kit.deleteMedia(pm.media_id);
  return { ok: true };
});
route('POST', '/api/posts/:id/like', (c) => {
  const id = int(c.params.id); const p = getVisiblePost(id, c.user.id); if (!p) throw notFound('Post not found');
  const r = db.prepare('INSERT OR IGNORE INTO likes(user_id,post_id) VALUES (?,?)').run(c.user.id, id);
  if (r.changes) notify(p.author.id, c.user.id, 'like', id);
  return { liked: true, likes: db.prepare('SELECT COUNT(*) n FROM likes WHERE post_id=?').get(id).n };
});
route('DELETE', '/api/posts/:id/like', (c) => {
  const id = int(c.params.id);
  db.prepare('DELETE FROM likes WHERE user_id=? AND post_id=?').run(c.user.id, id);
  return { liked: false, likes: db.prepare('SELECT COUNT(*) n FROM likes WHERE post_id=?').get(id).n };
});
route('POST', '/api/posts/:id/save', (c) => {
  const id = int(c.params.id); if (!getVisiblePost(id, c.user.id)) throw notFound('Post not found');
  db.prepare('INSERT OR IGNORE INTO saves(user_id,post_id) VALUES (?,?)').run(c.user.id, id); return { saved: true };
});
route('DELETE', '/api/posts/:id/save', (c) => {
  db.prepare('DELETE FROM saves WHERE user_id=? AND post_id=?').run(c.user.id, int(c.params.id)); return { saved: false };
});
route('GET', '/api/saved', (c) => {
  const rows = db.prepare(`${POST_SELECT} JOIN saves sv ON sv.post_id=p.id AND sv.user_id=@me WHERE ${VISIBLE} ORDER BY sv.created_at DESC LIMIT 50`).all({ me: c.user.id });
  return { posts: rows.map(shapePost) };
});
route('GET', '/api/posts/:id/comments', (c) => {
  const id = int(c.params.id); if (!getVisiblePost(id, c.user.id)) throw notFound('Post not found');
  const tail = `FROM comments c JOIN users u ON u.id=c.user_id
    WHERE c.post_id=? AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=c.user_id) OR (b.blocker_id=c.user_id AND b.blocked_id=?))
    ORDER BY c.id ASC LIMIT 200`;
  const cols = 'c.id, c.body, c.parent_id, c.created_at, c.user_id, u.username, u.full_name, u.avatar_url';
  let rows;
  try { // with comment likes (needs the comment_likes table from the v1.11 migration; without it the list still loads, just without likes)
    rows = db.prepare(`SELECT ${cols}, (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id=c.id) likes, EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id=c.id AND cl.user_id=?) liked ${tail}`).all(c.user.id, id, c.user.id, c.user.id);
  } catch { rows = db.prepare(`SELECT ${cols} ${tail}`).all(id, c.user.id, c.user.id).map((r) => ({ ...r, likes: 0, liked: 0 })); }
  return { comments: rows.map((r) => ({ ...r, likes: Number(r.likes) || 0, liked: !!r.liked, verified: !!kit.isVerified(r.user_id) })) };
});
route('POST', '/api/comments/:id/like', (c) => {
  const id = int(c.params.id); const cm = db.prepare('SELECT id, post_id FROM comments WHERE id=?').get(id);
  if (!cm || !getVisiblePost(cm.post_id, c.user.id)) throw notFound('Comment not found');
  db.prepare('INSERT OR IGNORE INTO comment_likes(comment_id,user_id) VALUES (?,?)').run(id, c.user.id);
  return { liked: true, likes: db.prepare('SELECT COUNT(*) n FROM comment_likes WHERE comment_id=?').get(id).n };
});
route('DELETE', '/api/comments/:id/like', (c) => {
  const id = int(c.params.id);
  db.prepare('DELETE FROM comment_likes WHERE comment_id=? AND user_id=?').run(id, c.user.id);
  return { liked: false, likes: db.prepare('SELECT COUNT(*) n FROM comment_likes WHERE comment_id=?').get(id).n };
});
// "Liked by": the people with the most followers who liked a post (top 3 on the home feed) and the full list behind "and N others".
function likersOf(postId, me, limit) {
  try {
    return db.prepare(`SELECT u.id, u.username, u.full_name, u.avatar_url, (SELECT COUNT(*) FROM follows f WHERE f.followee_id=u.id) fc
      FROM likes l JOIN users u ON u.id=l.user_id
      WHERE l.post_id=? AND u.id<>? AND u.status IN ('active','restricted')
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=?))
      ORDER BY fc DESC, u.id ASC LIMIT ?`).all(postId, me, me, me, limit).map((r) => ({ id: r.id, username: r.username, full_name: r.full_name, avatar_url: r.avatar_url || null, followers: Number(r.fc) || 0, verified: !!kit.isVerified(r.id) }));
  } catch { return []; }
}
route('GET', '/api/posts/:id/likes', (c) => {
  const id = int(c.params.id); if (!getVisiblePost(id, c.user.id)) throw notFound('Post not found');
  return { users: likersOf(id, c.user.id, 100), total: db.prepare('SELECT COUNT(*) n FROM likes WHERE post_id=?').get(id).n };
});
route('POST', '/api/posts/:id/comments', (c) => {
  const id = int(c.params.id); const p = getVisiblePost(id, c.user.id); if (!p) throw notFound('Post not found');
  if (c.user.status === 'restricted') throw forbidden('Your account is restricted from commenting.');
  if (!A.rateLimit('comment:' + c.user.id, 60, 3600e3)) throw new HttpError(429, 'Slow down a little.');
  const body = clip(c.body.body, 1000, 'Comment');
  let parent = null;
  if (c.body.parent_id) { parent = int(c.body.parent_id, 'parent'); if (!db.prepare('SELECT 1 FROM comments WHERE id=? AND post_id=?').get(parent, id)) throw bad('Invalid parent comment.'); }
  const r = db.prepare('INSERT INTO comments(post_id,user_id,parent_id,body) VALUES (?,?,?,?)').run(id, c.user.id, parent, body);
  notify(p.author.id, c.user.id, parent ? 'reply' : 'comment', id);
  return { comment: { id: Number(r.lastInsertRowid), body, parent_id: parent, created_at: now(), user_id: c.user.id, username: c.user.username, full_name: c.user.full_name, avatar_url: c.user.avatar_url || null, verified: !!kit.isVerified(c.user.id) } };
});

// --- users, follows, blocks ---
function findUser(username) {
  const u = db.prepare(`SELECT ${userCols} FROM users u WHERE u.username=? AND u.status IN ('active','restricted') AND u.role <> 'admin'`).get(username);
  if (!u) throw notFound('User not found'); return u;
}
route('GET', '/api/users/:username', (c) => {
  if (!db.prepare('SELECT 1 FROM users WHERE username=?').get(c.params.username)) {
    const m = db.prepare('SELECT u.username FROM username_history h JOIN users u ON u.id=h.user_id WHERE h.old_username = ? COLLATE NOCASE ORDER BY h.id DESC LIMIT 1').get(c.params.username);
    if (m) return { moved_to: m.username };
  }
  const u = findUser(c.params.username); const me = c.user.id;
  if (u.id !== me && isBlockedEitherWay(me, u.id)) throw notFound('User not found');
  const count = (sql) => db.prepare(sql).get(u.id).n;
  const canSee = !u.is_private || u.id === me || follows(me, u.id);
  return { profile: { id: u.id, username: u.username, full_name: u.full_name, bio: u.bio, avatar_url: u.avatar_url, cover_url: u.cover_url, is_private: !!u.is_private, website: (db.prepare('SELECT website FROM users WHERE id=?').get(u.id) || {}).website || null,
    monetized: !!db.prepare("SELECT 1 FROM monetization_applications WHERE user_id=? AND status='approved'").get(u.id),
    created_at: u.created_at, role: u.role,
    followers: count('SELECT COUNT(*) n FROM follows WHERE followee_id=?'), following: count('SELECT COUNT(*) n FROM follows WHERE follower_id=?'),
    posts: canSee ? count("SELECT COUNT(*) n FROM posts WHERE user_id=? AND status='published'") : null,
    is_me: u.id === me, is_following: follows(me, u.id), follows_me: follows(u.id, me), can_view_posts: canSee,
    blocked: !!db.prepare('SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=?').get(me, u.id) } };
});
route('GET', '/api/users/:username/posts', (c) => {
  const u = findUser(c.params.username); const me = c.user.id;
  const rows = db.prepare(`${POST_SELECT} WHERE p.user_id=@uid AND ${VISIBLE} ORDER BY p.id DESC LIMIT 50`).all({ uid: u.id, me });
  return { posts: rows.map(shapePost) };
});
route('POST', '/api/users/:username/follow', (c) => {
  const u = findUser(c.params.username);
  if (u.id === c.user.id) throw bad('You cannot follow yourself.');
  if (isBlockedEitherWay(c.user.id, u.id)) throw forbidden('Unavailable.');
  const r = db.prepare('INSERT OR IGNORE INTO follows(follower_id,followee_id) VALUES (?,?)').run(c.user.id, u.id);
  if (r.changes) notify(u.id, c.user.id, 'follow', null);
  return { following: true };
});
route('DELETE', '/api/users/:username/follow', (c) => {
  const u = findUser(c.params.username);
  db.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').run(c.user.id, u.id); return { following: false };
});
route('POST', '/api/users/:username/block', (c) => {
  const u = findUser(c.params.username); if (u.id === c.user.id) throw bad('You cannot block yourself.');
  db.prepare('INSERT OR IGNORE INTO blocks(blocker_id,blocked_id) VALUES (?,?)').run(c.user.id, u.id);
  db.prepare('DELETE FROM follows WHERE (follower_id=? AND followee_id=?) OR (follower_id=? AND followee_id=?)').run(c.user.id, u.id, u.id, c.user.id);
  return { blocked: true };
});
route('DELETE', '/api/users/:username/block', (c) => {
  const u = findUser(c.params.username);
  db.prepare('DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?').run(c.user.id, u.id); return { blocked: false };
});
route('POST', '/api/reports', (c) => {
  const type = c.body.target_type; if (!['user', 'post', 'comment', 'product', 'ad', 'story'].includes(type)) throw bad('Invalid report target.');
  if (!A.rateLimit('report:' + c.user.id, 20, 3600e3)) throw new HttpError(429, 'Too many reports.');
  db.prepare('INSERT INTO reports(reporter_id,target_type,target_id,reason) VALUES (?,?,?,?)').run(c.user.id, type, int(c.body.target_id, 'target'), clip(c.body.reason, 500, 'Reason'));
  return { ok: true };
});

// --- search & explore ---
route('GET', '/api/search', (c) => {
  const q = String(c.query.get('q') || '').trim().slice(0, 60);
  if (q.length < 2) return { users: [], posts: [] };
  const like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%'; const me = c.user.id;
  const users = db.prepare(`SELECT ${userCols} FROM users u WHERE u.status IN ('active','restricted') AND u.role <> 'admin'
    AND (u.username LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')
    AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=?)) LIMIT 10`).all(like, like, me, me).map(publicUser);
  const posts = db.prepare(`${POST_SELECT} WHERE ${VISIBLE} AND p.body LIKE @like ESCAPE '\\' ORDER BY p.id DESC LIMIT 20`).all({ me, like }).map(shapePost);
  return { users, posts };
});
route('GET', '/api/explore', (c) => {
  const me = c.user.id;
  // Trending = most engagement in the last 7 days. Empty when nothing has engagement; never fabricated.
  const rows = db.prepare(`${POST_SELECT} WHERE ${VISIBLE} AND p.restricted=0 AND p.created_at > unixepoch() - 7*86400
    ORDER BY ((SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id)*2 + (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id)*3) DESC, p.id DESC LIMIT 20`).all({ me });
  const creators = db.prepare(`SELECT ${userCols}, (SELECT COUNT(*) FROM follows f WHERE f.followee_id=u.id) followers FROM users u
    WHERE u.status='active' AND u.role <> 'admin' AND u.is_private=0 AND u.id <> ?
    AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.followee_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=?))
    ORDER BY followers DESC, u.id DESC LIMIT 8`).all(me, me, me, me).map((u) => ({ ...publicUser(u), followers: u.followers }));
  return { trending: rows.map(shapePost), creators };
});

// --- notifications ---
route('GET', '/api/notifications', (c) => {
  const rows = db.prepare(`SELECT n.id, n.type, n.post_id, n.message, n.url, n.read, n.created_at, n.actor_id, u.username, u.full_name, u.avatar_url FROM notifications n
    LEFT JOIN users u ON u.id=n.actor_id WHERE n.user_id=? ORDER BY n.id DESC LIMIT 50`).all(c.user.id);
  return { notifications: rows.map((r) => ({ ...r, message: kit.currency && kit.currency.localize ? kit.currency.localize(c.user.id, r.message) : r.message, verified: r.actor_id ? !!kit.isVerified(r.actor_id) : false, read: !!r.read, ...(r.type === 'follow' && r.actor_id ? { is_following: follows(c.user.id, r.actor_id), follows_me: follows(r.actor_id, c.user.id) } : {}) })), unread: db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0').get(c.user.id).n };
});
route('DELETE', '/api/notifications/:id', (c) => { db.prepare('DELETE FROM notifications WHERE id=? AND user_id=?').run(int(c.params.id), c.user.id); return { ok: true }; });
route('POST', '/api/notifications/clear', (c) => { db.prepare('DELETE FROM notifications WHERE user_id=?').run(c.user.id); return { ok: true }; });
route('POST', '/api/notifications/read', (c) => {
  if (Array.isArray(c.body.ids) && c.body.ids.length) {
    const ids = c.body.ids.slice(0, 100).map((x) => int(x));
    db.prepare(`UPDATE notifications SET read=1 WHERE user_id=? AND id IN (${ids.map(() => '?').join(',')})`).run(c.user.id, ...ids);
  } else db.prepare('UPDATE notifications SET read=1 WHERE user_id=?').run(c.user.id);
  return { ok: true };
});

// ---------- admin portal (/api/tc/*) ----------
const adminAuth = { admin: true };
const MFA_OPTIONAL = String(process.env.TOPCHAT_ADMIN_MFA || '').toLowerCase() === 'optional'; // default: MFA is mandatory for administrators
route('POST', '/api/tc/login', { auth: false }, (c) => {
  const email = String(c.body.email || '').trim().toLowerCase().slice(0, 200);
  if (!A.rateLimit('tc-ip:' + c.ip, 10, 900e3) || A.tooManyFailures('admin', email, 5, 900)) { A.audit(null, 'admin.login.blocked', email, 'rate limited', c.ip); throw new HttpError(429, 'Too many attempts. Wait 15 minutes.'); }
  const u = db.prepare("SELECT * FROM users WHERE email=? AND role='admin'").get(email);
  const ok = u && u.status === 'active' && A.verifyPassword(String(c.body.password || ''), u.password_hash);
  A.recordAttempt('admin', email, c.ip, !!ok);
  if (!ok) { A.audit(u?.id ?? null, 'admin.login.failed', email, null, c.ip); throw new HttpError(401, 'Invalid credentials.'); }
  const s = A.createSession(u.id, { kind: 'admin', ua: c.req.headers['user-agent'] });
  c.setCookie = A.cookie('tc_admin', s.id, { maxAge: s.ttl, secure: SECURE });
  A.audit(u.id, 'admin.login.password_ok', email, null, c.ip);
  if (!u.totp_enabled && MFA_OPTIONAL) { db.prepare('UPDATE sessions SET mfa_ok=1 WHERE id=?').run(s.id); A.audit(u.id, 'admin.login.success', email, 'MFA not enrolled (optional mode)', c.ip); return { next: 'ok' }; }
  return { next: u.totp_enabled ? 'mfa' : 'enroll' };
});
route('POST', '/api/tc/mfa/enroll', { admin: 'pending', pwchange: true }, (c) => {
  const u = c.admin; if (u.totp_enabled) throw forbidden('MFA already enrolled.');
  const secret = A.newTotpSecret();
  db.prepare('UPDATE users SET totp_secret=? WHERE id=?').run(secret, u.id);
  const uri = `otpauth://totp/Tokpat:${encodeURIComponent(u.email)}?secret=${secret}&issuer=Tokpat`;
  return { secret, otpauth_uri: uri };
});
route('POST', '/api/tc/mfa/verify', { admin: 'pending' }, (c) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(c.admin.id);
  if (!u.totp_secret) throw bad('Start enrollment first.');
  if (A.tooManyFailures('admin-mfa', String(u.id), 5, 900)) throw new HttpError(429, 'Too many attempts.');
  const ok = A.verifyTotp(u.totp_secret, c.body.code);
  A.recordAttempt('admin-mfa', String(u.id), c.ip, ok);
  if (!ok) { A.audit(u.id, 'admin.mfa.failed', null, null, c.ip); throw new HttpError(401, 'Invalid code.'); }
  if (!u.totp_enabled) db.prepare('UPDATE users SET totp_enabled=1 WHERE id=?').run(u.id);
  db.prepare('UPDATE sessions SET mfa_ok=1 WHERE id=?').run(c.admin.sid);
  A.audit(u.id, 'admin.login.success', u.email, null, c.ip);
  return { ok: true };
});
route('POST', '/api/tc/logout', { admin: 'pending' }, (c) => {
  A.destroySession(c.admin.sid); c.setCookie = A.cookie('tc_admin', '', { maxAge: 0, secure: SECURE }); return { ok: true };
});
route('GET', '/api/tc/session', { auth: false }, (c) => {
  const s = A.getSession(A.parseCookies(c.req.headers.cookie).tc_admin, 'admin');
  return { state: !s ? 'none' : s.mfa_ok ? 'ok' : (s.totp_enabled ? 'mfa' : 'enroll'), email: s?.mfa_ok ? s.email : undefined, must_change_password: !!(s && s.mfa_ok && s.must_change_password), mfa_enrolled: !!(s && s.totp_enabled), mfa_optional: MFA_OPTIONAL };
});
route('GET', '/api/tc/overview', adminAuth, () => {
  const n = (sql) => db.prepare(sql).get().n;
  return { overview: {
    users_total: n('SELECT COUNT(*) n FROM users WHERE role <> \'admin\''),
    users_new_7d: n('SELECT COUNT(*) n FROM users WHERE created_at > unixepoch() - 7*86400 AND role <> \'admin\''),
    users_active_24h: n('SELECT COUNT(DISTINCT user_id) n FROM sessions WHERE created_at > unixepoch() - 86400 AND kind=\'user\''),
    posts_total: n("SELECT COUNT(*) n FROM posts WHERE status='published'"),
    messages_total: n('SELECT COUNT(*) n FROM messages'),
    comments_total: n('SELECT COUNT(*) n FROM comments'),
    reports_open: n("SELECT COUNT(*) n FROM reports WHERE status='open'"),
    suspended_users: n("SELECT COUNT(*) n FROM users WHERE status='suspended'"),
    live_connections: [...streams.values()].reduce((a, s) => a + s.size, 0),
    shops: n("SELECT COUNT(*) n FROM shops"), products_active: n("SELECT COUNT(*) n FROM products WHERE status='active'"),
    orders_total: n('SELECT COUNT(*) n FROM orders'), orders_paid: n("SELECT COUNT(*) n FROM orders WHERE status IN ('paid','shipped','delivered')"),
    marketplace_paid_rwf: n("SELECT COALESCE(SUM(amount_rwf),0) n FROM payments WHERE status='success' AND purpose='order'"),
    ad_campaigns: n('SELECT COUNT(*) n FROM ad_campaigns'), ad_campaigns_active: n("SELECT COUNT(*) n FROM ad_campaigns WHERE status='active'"), ad_pending_review: n("SELECT COUNT(*) n FROM ad_campaigns WHERE status='pending_review'"),
    ad_revenue_rwf: n("SELECT COALESCE(SUM(amount_rwf),0) n FROM payments WHERE status='success' AND purpose='ad'"),
    tips_paid_rwf: n("SELECT COALESCE(SUM(amount_rwf),0) n FROM payments WHERE status='success' AND purpose='tip'"),
    refunds_pending: n("SELECT COUNT(*) n FROM refunds WHERE status='pending'"), withdrawals_pending: n("SELECT COUNT(*) n FROM withdrawals WHERE status='pending'"),
    monetization_pending: n("SELECT COUNT(*) n FROM monetization_applications WHERE status='pending'"),
    stories_active: n('SELECT COUNT(*) n FROM stories WHERE expires_at > unixepoch()') } };
});
route('GET', '/api/tc/users', adminAuth, (c) => {
  const q = String(c.query.get('q') || '').trim().replace(/^@+/, '').slice(0, 60); const esc = q.replace(/[%_\\]/g, '\\$&'); const like = '%' + esc + '%'; const st = ['active', 'restricted', 'suspended'].includes(c.query.get('status')) ? c.query.get('status') : '';
  // username matches come first (exact, then starts-with, then contains), then name / email matches
  const rows = db.prepare(`SELECT id, username, full_name, email, role, status, created_at, verified_admin, verified_block FROM users WHERE role <> 'admin'
    AND (username LIKE ? ESCAPE '\\' OR full_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\') AND (? = '' OR status = ?)
    ORDER BY CASE WHEN LOWER(username) = LOWER(?) THEN 0 WHEN username LIKE ? ESCAPE '\\' THEN 1 WHEN username LIKE ? ESCAPE '\\' THEN 2 ELSE 3 END, id DESC LIMIT 50`).all(like, like, like, st, st, q, esc + '%', like);
  return { users: rows };
});
route('POST', '/api/tc/users/:id/status', adminAuth, (c) => {
  const id = int(c.params.id); const status = c.body.status;
  if (!['active', 'restricted', 'suspended'].includes(status)) throw bad('Invalid status.');
  const u = db.prepare('SELECT id, username, role FROM users WHERE id=?').get(id);
  if (!u || u.role === 'admin') throw notFound('User not found');
  if (status === 'suspended' && c.body.confirm !== u.username) throw bad('Type the username to confirm suspension.');
  db.prepare('UPDATE users SET status=? WHERE id=?').run(status, id);
  if (status === 'suspended') { db.prepare('DELETE FROM sessions WHERE user_id=?').run(id); const set = streams.get(id); if (set) for (const r of set) r.end(); }
  A.audit(c.admin.id, 'user.status', `@${u.username}`, status, c.ip);
  return { ok: true };
});
route('GET', '/api/tc/reports', adminAuth, () => ({ reports: db.prepare(`SELECT r.id, r.target_type, r.target_id, r.reason, r.status, r.created_at, u.username reporter FROM reports r JOIN users u ON u.id=r.reporter_id ORDER BY r.id DESC LIMIT 100`).all() }));
route('POST', '/api/tc/reports/:id', adminAuth, (c) => {
  const id = int(c.params.id); const status = c.body.status;
  if (!['actioned', 'dismissed'].includes(status)) throw bad('Invalid status.');
  const r = db.prepare('SELECT * FROM reports WHERE id=?').get(id); if (!r) throw notFound('Report not found');
  if (status === 'actioned' && r.target_type === 'post') db.prepare("UPDATE posts SET status='removed' WHERE id=?").run(r.target_id);
  if (status === 'actioned' && r.target_type === 'product') db.prepare("UPDATE products SET status='removed' WHERE id=?").run(r.target_id);
  if (status === 'actioned' && r.target_type === 'ad') db.prepare("UPDATE ad_campaigns SET status='paused', paused_by='admin' WHERE id=? AND status='active'").run(r.target_id);
  if (status === 'actioned' && r.target_type === 'story') db.prepare('DELETE FROM stories WHERE id=?').run(r.target_id);
  db.prepare('UPDATE reports SET status=? WHERE id=?').run(status, id);
  A.audit(c.admin.id, 'report.' + status, `${r.target_type}:${r.target_id}`, null, c.ip);
  return { ok: true };
});
route('GET', '/api/tc/audit', adminAuth, () => ({
  audit: db.prepare('SELECT a.id, a.action, a.target, a.detail, a.ip, a.created_at, u.email admin FROM audit_logs a LEFT JOIN users u ON u.id=a.admin_id ORDER BY a.id DESC LIMIT 100').all(),
  logins: db.prepare("SELECT identifier, ip, success, created_at FROM login_attempts WHERE scope='admin' ORDER BY id DESC LIMIT 50").all() }));
const flag = (v) => v === '0' || v === '1';
const money = (v) => /^\d{1,7}(\.\d{1,2})?$/.test(v) && Number(v) > 0;
const intIn = (lo, hi) => (v) => /^\d{1,9}$/.test(v) && Number(v) >= lo && Number(v) <= hi;
const settingValidators = kit.settingValidators = { registration_open: flag, maintenance_mode: flag, ad_rate_image_per_1000_usd: money, ad_rate_video_per_1000_usd: money, usd_to_rwf: money,
  ai_enabled: flag, ai_daily_limit: intIn(0, 1000), marketplace_enabled: flag, ads_enabled: flag, uploads_enabled: flag, ad_ip_daily_cap: intIn(1, 100000), prohibited_terms: (v) => v.length <= 1000,
  monetization_enabled: flag, monetization_min_followers: intIn(0, 10000000), monetization_min_likes: intIn(0, 100000000), min_withdrawal_rwf: intIn(100, 100000000),
  tip_fee_percent: intIn(0, 90), verified_min_followers: intIn(1, 100000000), verified_min_posts: intIn(1, 1000000), verified_min_likes: intIn(1, 1000000000), verified_price_usd: money, creator_rpm_rwf: intIn(0, 1000000), copyright_auto_approve: flag, marketplace_fee_percent: intIn(0, 90), unpaid_order_hours: intIn(1, 720), request_expiry_hours: intIn(1, 720) };
route('GET', '/api/tc/settings', adminAuth, () => ({ settings: Object.fromEntries(db.prepare('SELECT key, value FROM platform_settings').all().filter((r) => !/secret|key$/i.test(r.key)).map((r) => [r.key, r.value])) }));
route('POST', '/api/tc/settings', adminAuth, (c) => {
  const k = String(c.body.key); const v = String(c.body.value);
  if (!settingValidators[k] || !settingValidators[k](v)) throw bad('Invalid setting.');
  db.prepare('INSERT INTO platform_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
  A.audit(c.admin.id, 'setting.update', k, v, c.ip);
  return { ok: true };
});

// ---------- feature modules ----------
const setting = (k, d = '') => { const r = db.prepare('SELECT value FROM platform_settings WHERE key=?').get(k); return r ? r.value : d; };
const settingNum = (k, d) => { const n = Number(setting(k, '')); return Number.isFinite(n) && setting(k, '') !== '' ? n : d; };
function sendMessageToUser(from, toId, body, attachment) {
  const to = db.prepare("SELECT id FROM users WHERE id=? AND status IN ('active','restricted')").get(toId); if (!to) throw notFound('User not found');
  if (from.id === toId) throw bad('You cannot message yourself.');
  if (isBlockedEitherWay(from.id, toId)) throw forbidden('You cannot message this user.');
  if (from.status === 'restricted') throw forbidden('Your account is restricted from messaging.');
  if (!A.rateLimit('msg:' + from.id, 120, 60e3)) throw new HttpError(429, 'Sending too fast.');
  let id = (db.prepare('SELECT a.conversation_id id FROM conversation_participants a JOIN conversation_participants b ON a.conversation_id=b.conversation_id WHERE a.user_id=? AND b.user_id=? LIMIT 1').get(from.id, toId) || {}).id;
  if (!id) {
    db.exec('BEGIN');
    try { id = Number(db.prepare('INSERT INTO conversations DEFAULT VALUES').run().lastInsertRowid); db.prepare('INSERT INTO conversation_participants(conversation_id,user_id) VALUES (?,?),(?,?)').run(id, from.id, id, toId); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const r = db.prepare('INSERT INTO messages(conversation_id,sender_id,body,attachment) VALUES (?,?,?,?)').run(id, from.id, String(body || '').slice(0, 2000), attachment ? JSON.stringify(attachment) : null);
  db.prepare('UPDATE conversations SET last_message_at=unixepoch() WHERE id=?').run(id);
  db.prepare('UPDATE conversation_participants SET last_read_message_id=? WHERE conversation_id=? AND user_id=?').run(Number(r.lastInsertRowid), id, from.id);
  const msg = shapeMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(Number(r.lastInsertRowid)));
  const payload = { message: msg, from: { username: from.username, full_name: from.full_name, avatar_url: from.avatar_url || null } };
  push(from.id, 'message', payload); push(toId, 'message', payload);
  return { conversation_id: id, message: msg };
}
kit.features = {}; kit.integrations = {};
Object.assign(kit, { RESERVED_HAS: (n) => RESERVED.has(String(n).toLowerCase()), streams, SEC_HEADERS, route, db, A, HttpError, bad, forbidden, notFound, clip, int, now, notify, notifySystem, push, isOnline, getVisiblePost, shapePost, follows, isBlockedEitherWay, findUser,
  publicUser, setting, settingNum, sendMessageToUser, POST_SELECT, VISIBLE, SECURE, ipOf, getPrefs, readyMedia: null, deleteMedia: () => {}, productCard: () => { throw bad('Marketplace is unavailable.'); }, payables: {} });
for (const m of ['storage', 'stories', 'ai', 'payments', 'payments2', 'market', 'escrow', 'ads', 'wallet', 'finance', 'payouts', 'push', 'currency', 'accounts', 'adminsetup', 'messaging', 'social2', 'appearance','communities','adminx','public','identity','verified','copyright','analytics','calls','extras','follows','i18n']) require('./modules/' + m)(kit);

// ---------- bootstrap owner account (no default credentials, ever) ----------
function bootstrapAdmin() {
  const email = (process.env.TOPCHAT_ADMIN_EMAIL || '').trim().toLowerCase();
  const pw = process.env.TOPCHAT_ADMIN_PASSWORD || '';
  if (db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get()) { console.log('[topchat] Owner account already exists (' + (email ? 'ignoring TOPCHAT_ADMIN_* variables' : 'ok') + ').'); return; }
  if (!email || !pw) { console.log('[topchat] No owner account yet: open /tc-control and use the one-time "Create owner account" setup (or set TOPCHAT_ADMIN_PASSWORD in .env and restart).'); return; }
  const problem = A.passwordProblem(pw, true);
  if (problem) { console.error('[topchat] Admin bootstrap skipped: ' + problem); return; }
  const rr = db.prepare("INSERT INTO users(email,username,full_name,password_hash,role,is_owner,must_change_password) VALUES (?,?,?,?, 'admin',1,1)")
    .run(email, 'owner_' + require('node:crypto').randomBytes(4).toString('hex'), 'Platform Owner', A.hashPassword(pw));
  db.prepare('INSERT OR IGNORE INTO admin_setup_state(id, owner_id) VALUES (1, ?)').run(Number(rr.lastInsertRowid));
  A.audit(null, 'admin.bootstrap', email, 'initial owner created from environment', null);
  console.log('[topchat] Owner account created. Remove TOPCHAT_ADMIN_PASSWORD from the environment now. MFA enrollment happens at first login.');
}
bootstrapAdmin();

// ---------- request handling ----------
const BUILD = (() => { try { const crypto = require('node:crypto'); const h = crypto.createHash('sha1'); for (const f of fs.readdirSync(PUBLIC).sort()) { const st = fs.statSync(path.join(PUBLIC, f)); if (st.isFile()) h.update(f + st.size + st.mtimeMs); } return h.digest('hex').slice(0, 10); } catch { return 'dev'; } })();
const PRIVATE_PAGES = [/^\/creator\/dashboard$/, /^\/verified$/, /^\/pay-return$/, /^\/communities\/new$/, /^\/c\/[a-z0-9_-]+$/, /^\/c\/[a-z0-9_-]+\/post\/\d+$/, /^\/creator$/, /^\/privacy-center$/, /^\/appearance$/, /^\/highlight\/\d+$/, /^\/product\/\d+$/, /^\/shop\/[^/]+$/, /^\/cart$/, /^\/orders$/, /^\/sell$/, /^\/ads$/, /^\/wallet$/, /^\/ai$/, /^\/home$/, /^\/explore$/, /^\/reels$/, /^\/messages(\/\d+)?$/, /^\/notifications$/, /^\/marketplace$/, /^\/communities$/, /^\/profile$/, /^\/settings$/, /^\/u\/[^/]+$/, /^\/post\/\d+$/];
const PUBLIC_PAGES = [/^\/signup\/phone$/, /^\/verify-email$/, /^\/about$/, /^\/guidelines$/, /^\/copyright$/, /^\/moderation$/, /^\/contact$/, /^\/help$/, /^\/forgot$/, /^\/reset$/, /^\/$/, /^\/login$/, /^\/signup$/, /^\/terms$/, /^\/privacy$/, /^\/tc-control$/, /^\/404$/];
const MIME = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };

// Static files: read once into memory (with gzip + brotli copies), served with ETag/304. URLs that carry ?v=<build> are immutable for a year;
// anything else is revalidated on every use, so a release can never be mixed with stale scripts.
const zlib = require('node:zlib');
const staticCache = new Map();
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json)|image\/svg)/;
function loadStatic(abs, ext) {
  let st; try { st = fs.statSync(abs); } catch { return null; }
  if (!st.isFile()) return null;
  const hit = staticCache.get(abs);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit;
  const raw = fs.readFileSync(abs); const type = MIME[ext];
  const e = { mtime: st.mtimeMs, size: st.size, raw, type, etag: '"' + require('node:crypto').createHash('sha1').update(raw).digest('base64url').slice(0, 20) + '"' };
  if (COMPRESSIBLE.test(type) && raw.length > 512) { e.gz = zlib.gzipSync(raw, { level: 9 }); e.br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }); }
  staticCache.set(abs, e); return e;
}
function serveStatic(req, res, pathname, search = '') {
  let rel; try { rel = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, ''); } catch { return false; }
  const abs = path.join(PUBLIC, rel);
  if (!abs.startsWith(PUBLIC + path.sep)) return false;
  const ext = path.extname(abs);
  if (!MIME[ext]) return false;
  const e = loadStatic(abs, ext); if (!e) return false;
  const versioned = /(^|&)v=/.test(search.replace(/^\?/, ''));
  const isImg = /^image\//.test(e.type);
  const cc = versioned ? 'public, max-age=31536000, immutable' : (isImg ? 'public, max-age=86400' : 'no-cache');
  const h = { 'Content-Type': e.type, 'Cache-Control': cc, ETag: e.etag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === e.etag) return send(res, 304, '', h), true;
  const ae = String(req.headers['accept-encoding'] || '');
  let body = e.raw;
  if (e.br && /\bbr\b/.test(ae)) { body = e.br; h['Content-Encoding'] = 'br'; } else if (e.gz && /\bgzip\b/.test(ae)) { body = e.gz; h['Content-Encoding'] = 'gzip'; }
  h['Content-Length'] = body.length;
  send(res, 200, req.method === 'HEAD' ? '' : body, h);
  return true;
}
let shellCache = null;
function serveShell(res, status = 200, req = null, pathname = '/') {
  if (!shellCache) shellCache = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace(/__BUILD__/g, BUILD);
  const html = shellCache;
  const out = Buffer.from(req ? seo.shell(html, pathname, req, status) : html, 'utf8');
  const h = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
  const ae = String(req && req.headers['accept-encoding'] || '');
  if (/\bgzip\b/.test(ae)) { h['Content-Encoding'] = 'gzip'; return send(res, status, zlib.gzipSync(out, { level: 6 }), h); }
  send(res, status, out, h);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  try {
    // Never expose .html in user-facing URLs: redirect legacy /index.html style requests to the clean route.
    if (/\.html?$/i.test(pathname)) { const clean = pathname.replace(/(\/index)?\.html?$/i, '') || '/'; return send(res, 301, '', { Location: clean }); }

    if (pathname.startsWith('/api/')) {
      const ip = ipOf(req);
      if (!A.rateLimit('api:' + ip, 600, 60e3)) throw new HttpError(429, 'Too many requests.');
      let match = null;
      for (const r of routes) { if (r.method !== '*' && r.method !== req.method) continue; const m = r.re.exec(pathname); if (m) { match = { r, m }; break; } }
      if (!match) throw notFound('Unknown endpoint');
      const { r, m } = match;
      if (!r.webhook && req.method !== 'GET' && req.method !== 'HEAD') { // CSRF defence in depth on top of SameSite=Strict
        if (req.headers['x-requested-with'] !== 'topchat') throw forbidden('Missing CSRF header.');
        const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) throw forbidden('Cross-origin request blocked.');
      }
      const cookies = A.parseCookies(req.headers.cookie);
      const c = { req, res, ip, query: url.searchParams, params: {}, body: {}, user: null, admin: null, setCookie: null };
      r.keys.forEach((k, i) => (c.params[k] = decodeURIComponent(m[i + 1])));
      if (req.method !== 'GET') c.body = await readBody(req);
      try { c.user = A.getSession(cookies.tc_session, 'user'); } catch (dbErr) { throw new HttpError(503, 'The database did not answer. Try again in a moment.', { code: 'db_unavailable' }); }
      if (c.user && c.user.role === 'admin') c.user = null;
      if (c.user && c.user.renewTtl) c.setCookie = A.cookie('tc_session', cookies.tc_session, { maxAge: c.user.renewTtl, secure: SECURE });
      if (r.admin) {
        const s = A.getSession(cookies.tc_admin, 'admin');
        if (!s || s.role !== 'admin' || (r.admin !== 'pending' && !s.mfa_ok)) throw new HttpError(401, 'Administrator authentication required.', { code: 'session' });
        if (s.must_change_password && s.mfa_ok && !r.pwchange) throw new HttpError(403, 'You must change your temporary password first.');
        c.admin = s; if (s.renewTtl) c.setCookie = A.cookie('tc_admin', cookies.tc_admin, { maxAge: s.renewTtl, secure: SECURE });
      } else if (r.auth !== false && !c.user) throw new HttpError(401, 'Please log in.', { code: 'session' });
      if (!r.admin && r.auth !== false) {
        const maint = db.prepare("SELECT value FROM platform_settings WHERE key='maintenance_mode'").get().value === '1';
        if (maint && req.method !== 'GET') throw new HttpError(503, 'Tokpat is in maintenance mode.');
      }
      const out = await r.handler(c);
      if (out === null) return; // streaming
      return json(res, 200, out, c.setCookie ? { 'Set-Cookie': c.setCookie } : {});
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === '/sw.js') return send(res, 200, fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8').replace('__BUILD__', BUILD), { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
      if (pathname === '/offline') return send(res, 200, fs.readFileSync(path.join(PUBLIC, 'offline.html')), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      if (pathname === '/robots.txt') return send(res, 200, seo.robots(req), { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      if (pathname === '/sitemap.xml') return send(res, 200, seo.sitemap(req), { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      if (pathname === '/analytics.js' && GA) return send(res, 200, `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config',${JSON.stringify(process.env.GOOGLE_ANALYTICS_ID)},{anonymize_ip:true});`, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      if (pathname === '/healthz') { let ok = true; try { db.prepare('SELECT 1').get(); } catch { ok = false; } return json(res, ok ? 200 : 503, { ok, uptime_s: Math.round(process.uptime()), build: BUILD }); }
    }
    if (serveStatic(req, res, pathname, url.search)) return;

    // Pages: real URLs, server-side auth gate for private routes, proper 404 status.
    if (PUBLIC_PAGES.some((re) => re.test(pathname))) {
      if (pathname === '/' && A.getSession(A.parseCookies(req.headers.cookie).tc_session)) return send(res, 302, '', { Location: '/home' });
      return serveShell(res, 200, req, pathname);
    }
    if (PRIVATE_PAGES.some((re) => re.test(pathname))) {
      if (!A.getSession(A.parseCookies(req.headers.cookie).tc_session)) return send(res, 302, '', { Location: '/login?next=' + encodeURIComponent(pathname) });
      return serveShell(res, 200, req, pathname);
    }
    return serveShell(res, 404, req, pathname);
  } catch (e) {
    if (res.headersSent) return res.end();
    if (e instanceof HttpError) return json(res, e.status, { error: e.message, ...(e.suggestions ? { suggestions: e.suggestions } : {}), ...(e.extra || {}) });
    console.error('[topchat] unhandled', e);
    json(res, 500, { error: 'Something went wrong on our side.' });
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`Tokpat listening on http://localhost:${PORT}`));
  let closing = false;
  const stop = (sig) => { if (closing) return; closing = true; console.log(`[topchat] ${sig} received, shutting down`); server.close(() => { try { db.close(); } catch {} process.exit(0); }); setTimeout(() => process.exit(0), 8000).unref(); };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
}
function vercelHandler(req, res) {
  server.emit('request', req, res);
}

vercelHandler.server = server;
vercelHandler.kit = kit;

module.exports = vercelHandler;
