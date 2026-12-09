'use strict';
// v1.3 tests: identity (email verification, phone OTP, Google), usernames, contact form, SEO/PWA endpoints. Providers are local stubs.
process.env.DATABASE_FILE = ':memory:'; process.env.SIGNUP_LIMIT_PER_HOUR = '1000';
const http = require('node:http'); const test = require('node:test'); const assert = require('node:assert/strict');
const stub = { mail: [], sms: [], tokenClaims: null };
const provider = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
    const j = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/emails') { stub.mail.push(JSON.parse(body)); return j({ id: 'm' }); }
    if (/\/Verifications$/.test(req.url)) { stub.sms.push(new URLSearchParams(body).get('To')); return j({ status: 'pending' }); }
    if (/\/VerificationCheck$/.test(req.url)) { const f = new URLSearchParams(body); return j({ status: f.get('Code') === '123456' ? 'approved' : 'pending' }); }
    if (req.url === '/token') { const pl = Buffer.from(JSON.stringify(stub.tokenClaims)).toString('base64url'); return j({ id_token: `x.${pl}.y` }); }
    res.writeHead(404); res.end();
  });
});
let base, server, db, pb;
test.before(async () => { await new Promise((r) => provider.listen(0, '127.0.0.1', r)); pb = `http://127.0.0.1:${provider.address().port}`; server = require('../server').server; db = require('../lib/db'); await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
const D = { country: 'RW', gender: 'female', birth_year: 1995, birth_month: 6 };
test.after(() => { server.closeAllConnections(); server.close(); provider.close(); setTimeout(() => process.exit(0), 300); });
class C { constructor() { this.jar = ''; }
  async req(method, url, body, raw) { const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json', cookie: this.jar }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : []; for (const c of sc) { const [kv] = c.split(';'); const [k] = kv.split('='); const rest = this.jar.split('; ').filter((x) => x && !x.startsWith(k + '=')); this.jar = (kv.endsWith('=') ? rest : [...rest, kv]).join('; '); }
    if (raw) return { status: r.status, headers: r.headers, text: await r.text() }; let data = null; try { data = await r.json(); } catch { /* */ } return { status: r.status, data, headers: r.headers }; }
  get(u) { return this.req('GET', u); } put(u, b) { return this.req('PUT', u, b || {}); } del(u) { return this.req('DELETE', u); } post(u, b) { return this.req('POST', u, b || {}); } patch(u, b) { return this.req('PATCH', u, b || {}); } raw(u) { return this.req('GET', u, null, true); } }
const adminClient = () => { const A = require('../lib/auth'); const k = Math.random().toString(36).slice(2, 8); const r = db.prepare("INSERT INTO users(email,username,full_name,password_hash,role) VALUES (?,?,'T Admin',?, 'admin')").run(k + '@t.test', 'tadm' + k, 'x'); const s = A.createSession(Number(r.lastInsertRowid), { kind: 'admin' }); db.prepare('UPDATE sessions SET mfa_ok=1 WHERE id=?').run(s.id); const c = new C(); c.jar = 'tc_admin=' + s.id; return c; };
const mk = async (n, extra = {}) => { const c = new C(); const r = await c.post('/api/auth/signup', { ...D, email: `${n}@example.test`, username: n, full_name: 'Name ' + n, password: 'password123', accept_terms: true, ...extra }); assert.equal(r.status, 200, JSON.stringify(r.data)); return c; };

test('signup: demographics required, country age law enforced, month-conservative age', async () => {
  const c = new C(); const base = { email: 'dem1@example.test', username: 'dem1', full_name: 'Dem One', password: 'password123', accept_terms: true };
  assert.equal((await c.post('/api/auth/signup', base)).status, 400, 'country/gender/dob missing');
  const ok = { ...D, ...base };
  for (const bad of [{ country: 'ZZ' }, { gender: 'x' }, { birth_year: 1800 }, { birth_month: 13 }]) assert.equal((await c.post('/api/auth/signup', { ...ok, ...bad })).status, 400, JSON.stringify(bad));
  const now = new Date(); const y = now.getUTCFullYear(), m = now.getUTCMonth() + 1;
  assert.equal((await c.post('/api/auth/signup', { ...ok, birth_year: y - 12, birth_month: 1 })).status, 400, '12 is under every minimum');
  assert.equal((await c.post('/api/auth/signup', { ...ok, country: 'DE', birth_year: y - 15, birth_month: 1 })).status, 400, 'Germany needs 16');
  assert.equal((await c.post('/api/auth/signup', { ...ok, country: 'US', birth_year: y - 13, birth_month: m })).status, 400, 'turns 13 this month: birth month not finished yet');
  const r = await c.post('/api/auth/signup', { ...ok, country: 'DE', birth_year: y - 17, birth_month: 1 }); assert.equal(r.status, 200, JSON.stringify(r.data));
  const row = db.prepare("SELECT country, gender, birth_year, birth_month FROM users WHERE username='dem1'").get(); assert.deepEqual({ ...row }, { country: 'DE', gender: 'female', birth_year: y - 17, birth_month: 1 });
  assert.equal((await new C().post('/api/auth/signup', { ...ok, email: 'dem2@example.test', username: 'dem2', country: 'RW', birth_year: y - 14, birth_month: 1 })).status, 200, '13+ is fine in Rwanda');
});

test('signup by phone: country dial code enforced, unique, works without SMS provider, login by username/phone/email', async () => {
  const c = new C(); const base = { ...D, method: 'phone', username: 'phoneguy', full_name: 'Phone Guy', password: 'password123', accept_terms: true, country: 'RW' };
  assert.equal((await c.post('/api/auth/signup', { ...base, phone: '+254712345678' })).status, 400, 'dial code must match the country');
  assert.equal((await c.post('/api/auth/signup', { ...base, phone: 'abc' })).status, 400);
  const r = await c.post('/api/auth/signup', { ...base, phone: '+250788111222' }); assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.email, null, 'placeholder email hidden'); assert.equal(r.data.user.phone, '+250788111222');
  assert.equal((await new C().post('/api/auth/signup', { ...base, username: 'phoneguy2', phone: '+250788111222' })).status, 409, 'phone unique');
  for (const ident of ['phoneguy', 'PhoneGuy', '+250788111222', '+250 788 111 222']) { const l = await new C().post('/api/auth/login', { identifier: ident, password: 'password123' }); assert.equal(l.status, 200, ident); }
  await mk('mailguy'); for (const ident of ['mailguy', 'mailguy@example.test']) assert.equal((await new C().post('/api/auth/login', { identifier: ident, password: 'password123' })).status, 200, ident);
  assert.equal((await new C().post('/api/auth/login', { identifier: 'mailguy', password: 'nope' })).status, 401);
});

test('usernames: unique case-insensitively, suggestions offered when taken, countries API', async () => {
  await mk('taken_name');
  const a = (await new C().get('/api/username-available?u=Taken_Name&n=Sam%20Smith')).data; assert.equal(a.available, false); assert.ok(a.suggestions.length >= 3);
  for (const s of a.suggestions) { assert.match(s, /^[A-Za-z0-9_]{3,24}$/); assert.equal((await new C().get('/api/username-available?u=' + s)).data.available, true, s); }
  const dup = await new C().post('/api/auth/signup', { ...D, email: 'x1@example.test', username: 'TAKEN_NAME', full_name: 'Sam Smith', password: 'password123', accept_terms: true }); assert.equal(dup.status, 409); assert.ok(dup.data.suggestions.length >= 3);
  assert.equal((await new C().get('/api/username-available?u=freshname_1')).data.available, true);
  const cs = (await new C().get('/api/countries')).data; const rw = cs.countries.find((x) => x.code === 'RW'); assert.equal(rw.dial, '+250'); assert.ok(rw.flag); assert.equal(cs.countries.find((x) => x.code === 'DE').min_age, 16); assert.ok(cs.countries.length > 200);
});

test('follow system: follow back state, notification flags, lists with search, unfollow, remove follower, private lists', async () => {
  const a = await mk('fa_user'), b = await mk('fb_user'), x = await mk('fx_other');
  assert.equal((await a.post('/api/users/fb_user/follow')).status, 200);
  const pb = (await b.get('/api/users/fa_user')).data.profile; assert.equal(pb.follows_me, true); assert.equal(pb.is_following, false, 'b sees "Follow back"');
  const n = (await b.get('/api/notifications')).data.notifications.find((q) => q.type === 'follow'); assert.equal(n.username, 'fa_user'); assert.equal(n.is_following, false); assert.equal(n.follows_me, true);
  await b.post('/api/users/fa_user/follow'); assert.equal((await b.get('/api/notifications')).data.notifications.find((q) => q.type === 'follow').is_following, true, 'now shows Following');
  await x.post('/api/users/fb_user/follow');
  const fl = (await a.get('/api/users/fb_user/followers')).data.users; assert.deepEqual(fl.map((u) => u.username).sort(), ['fa_user', 'fx_other']);
  assert.equal(fl.find((u) => u.username === 'fx_other').is_following, false); assert.equal(fl.find((u) => u.username === 'fa_user').is_me, true);
  assert.deepEqual((await a.get('/api/users/fb_user/followers?q=fx_')).data.users.map((u) => u.username), ['fx_other'], 'search');
  assert.deepEqual((await a.get('/api/users/fb_user/followers?q=%25')).data.users, [], 'wildcards are escaped');
  assert.deepEqual((await b.get('/api/users/fb_user/following')).data.users.map((u) => u.username), ['fa_user']);
  assert.equal((await b.req('DELETE', '/api/me/followers/fx_other')).status, 200); assert.equal((await b.get('/api/users/fb_user/followers')).data.users.some((u) => u.username === 'fx_other'), false);
  assert.equal((await b.req('DELETE', '/api/users/fa_user/follow')).status, 200); assert.equal((await b.get('/api/users/fa_user')).data.profile.follows_me, true);
  await b.patch('/api/me', { is_private: true }); assert.equal((await x.get('/api/users/fb_user/followers')).status, 403, 'private list hidden from strangers'); assert.equal((await b.get('/api/users/fb_user/followers')).status, 200);
});

test('admin demographics by country / age range / gender and country age rules', async () => {
  const adm = adminClient(); await mk('demo_a', { country: 'RW', gender: 'male', birth_year: new Date().getUTCFullYear() - 30, birth_month: 1 }); await mk('demo_b', { country: 'KE', gender: 'female', birth_year: new Date().getUTCFullYear() - 20, birth_month: 1 });
  const d = (await adm.get('/api/tc/demographics')).data; assert.ok(d.by_country.find((x) => x.key === 'KE')); assert.ok(d.by_gender.find((x) => x.key === 'male')); assert.ok(d.by_age.find((x) => x.key === '25_34')); assert.ok(d.by_age.find((x) => x.key === '18_24'));
  const f = (await adm.get('/api/tc/demographics?country=KE&gender=female&age=18_24')).data.selected; assert.equal(f.count, 1); assert.equal(f.users[0].username, 'demo_b');
  assert.equal((await adm.req('PUT', '/api/tc/country-rules/KE', { min_age: 5 })).status, 400); assert.equal((await adm.req('PUT', '/api/tc/country-rules/KE', { min_age: 18 })).status, 200);
  const y = new Date().getUTCFullYear(); assert.equal((await new C().post('/api/auth/signup', { ...D, email: 'ke@example.test', username: 'ke_kid', full_name: 'K', password: 'password123', accept_terms: true, country: 'KE', birth_year: y - 16, birth_month: 1 })).status, 400, 'KE now needs 18');
  assert.equal((await mk('plain_user').then((c) => c.get('/api/tc/demographics'))).status >= 400, true, 'non-admin blocked');
});

test('messages: delete for me hides only for me (list, search, media); unsend still works for everyone', async () => {
  const a = await mk('dm_a'), b = await mk('dm_b'); const conv = (await a.post('/api/conversations', { username: 'dm_b' })).data.conversation;
  const m1 = (await a.post(`/api/conversations/${conv.id}/messages`, { body: 'keep needle one' })).data.message; const m2 = (await a.post(`/api/conversations/${conv.id}/messages`, { body: 'hide needle two' })).data.message;
  assert.equal((await b.post(`/api/messages/${m2.id}/hide`)).status, 200);
  const bl = (await b.get(`/api/conversations/${conv.id}/messages`)).data.messages.map((x) => x.id); assert.deepEqual(bl, [m1.id]);
  const al = (await a.get(`/api/conversations/${conv.id}/messages`)).data.messages.map((x) => x.id); assert.deepEqual(al, [m1.id, m2.id], 'sender keeps it');
  assert.equal((await b.get(`/api/conversations/${conv.id}/search?q=needle`)).data.results.length, 1);
  assert.equal((await b.get('/api/messages/search?q=needle')).data.results.length, 1);
  assert.equal((await b.get('/api/conversations?folder=requests')).data.conversations.find((x) => x.id === conv.id).last_message.id, m1.id, 'preview skips hidden message');
  const x = await mk('dm_x'); assert.equal((await x.post(`/api/messages/${m1.id}/hide`)).status, 404, 'outsiders cannot');
  assert.equal((await a.del(`/api/messages/${m1.id}`)).status, 200);
  assert.equal((await a.post('/api/messages/999999/hide')).status, 404);
});

test('languages: full list, English default, stored machine translation (stubbed Groq), RTL, account language, only catalog strings', async () => {
  const http = require('node:http'); const calls = { n: 0 };
  const stub = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { calls.n++; const body = JSON.parse(b); const arr = JSON.parse(body.messages[1].content); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ translations: arr.map((x) => '«' + x + '»') }) } }] })); }); });
  await new Promise((r) => stub.listen(0, r)); const port = stub.address().port;
  const anon = new C(); const L = (await anon.get('/api/i18n/languages')).data;
  assert.ok(L.languages.length > 180); assert.equal(L.languages[0].code, 'en'); assert.equal(L.default, 'en');
  for (const code of ['rw', 'fr', 'sw', 'ar', 'zh', 'zh-TW', 'hi', 'es', 'pt', 'ru', 'yo', 'am']) assert.ok(L.languages.some((l) => l.code === code), code);
  assert.equal(L.languages.find((l) => l.code === 'rw').native, 'Ikinyarwanda'); assert.equal(L.languages.find((l) => l.code === 'ar').rtl, true);
  assert.equal((await anon.get('/api/i18n/xx-nope')).status, 404);
  const en = (await anon.get('/api/i18n/en')).data; assert.deepEqual(en.strings, {}); assert.equal(en.pending, false);
  // not configured: honest note, nothing invented
  const old = { k: process.env.GROQ_API_KEY, m: process.env.GROQ_MODEL, b: process.env.GROQ_BASE_URL }; delete process.env.GROQ_API_KEY; delete process.env.GROQ_MODEL;
  const off = (await anon.get('/api/i18n/de')).data; assert.equal(off.translated, 0); assert.match(off.note, /not configured/); assert.equal(L.machine_translation, false);
  // configured with a stub provider
  Object.assign(process.env, { GROQ_API_KEY: 'k', GROQ_MODEL: 'm', GROQ_BASE_URL: 'http://127.0.0.1:' + port });
  let d = (await anon.get('/api/i18n/fr')).data; assert.equal(d.pending, true);
  for (let i = 0; i < 150 && d.pending; i++) { await new Promise((r) => setTimeout(r, 200)); d = (await anon.get('/api/i18n/fr')).data; }
  assert.equal(d.pending, false); assert.equal(d.translated, d.total); assert.equal(d.strings['Create account'], '«Create account»');
  const tpl = Object.entries(d.strings).find(([k]) => /\{0\}/.test(k)); assert.ok(tpl && tpl[1].includes('{0}'), 'placeholders preserved');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM i18n_translations WHERE lang='fr'").get().n, d.total, 'translations live in the database');
  const calls1 = calls.n; await anon.get('/api/i18n/fr'); assert.equal(calls.n, calls1, 'cached: no new provider calls');
  assert.equal((await anon.get('/api/i18n/ar')).data.dir, 'rtl');
  // account language + signup language
  const u = await mk('lang_user', { language: 'rw' }); assert.equal((await u.get('/api/me')).data.user.language, 'rw');
  assert.equal((await u.req('PUT', '/api/me/language', { language: 'sw' })).status, 200); assert.equal((await u.get('/api/me')).data.user.language, 'sw');
  assert.equal((await u.req('PUT', '/api/me/language', { language: 'zz' })).status, 400); assert.equal((await (await mk('lang_def')).get('/api/me')).data.user.language, 'en', 'English is the default');
  // admin override only for catalog strings with matching placeholders
  const adm = adminClient(); assert.equal((await adm.put('/api/tc/i18n/fr', { src: 'my private message', text: 'x' })).status, 400); assert.equal((await adm.put('/api/tc/i18n/fr', { src: 'Create account', text: 'Créer un compte' })).status, 200);
  assert.equal((await anon.get('/api/i18n/fr')).data.strings['Create account'], 'Créer un compte');
  Object.assign(process.env, { GROQ_API_KEY: old.k || '', GROQ_MODEL: old.m || '', GROQ_BASE_URL: old.b || '' }); if (!old.k) { delete process.env.GROQ_API_KEY; delete process.env.GROQ_MODEL; delete process.env.GROQ_BASE_URL; }
  stub.close();
});

test('login/forgot by phone resolve to the same account (country picked by name, local number)', async () => {
  const c = new C(); await c.post('/api/auth/signup', { ...D, method: 'phone', phone: '+254712000111', country: 'KE', username: 'kenyan_u', full_name: 'K U', password: 'password123', accept_terms: true });
  assert.equal((await new C().post('/api/auth/login', { identifier: '+254712000111', password: 'password123' })).status, 200);
  const r = await new C().post('/api/auth/forgot', { identifier: '+254712000111' }); assert.equal(r.status, 200);
  assert.equal(r.data.mode, 'code', 'self-service (recovery code): nothing is queued for an administrator'); assert.equal(db.prepare("SELECT COUNT(*) n FROM password_resets WHERE kind='request'").get().n, 0);
});
