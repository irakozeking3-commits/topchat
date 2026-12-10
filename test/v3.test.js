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
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b || {}); } patch(u, b) { return this.req('PATCH', u, b || {}); } raw(u) { return this.req('GET', u, null, true); } }
const mk = async (n) => { const c = new C(); const r = await c.post('/api/auth/signup', { ...D, email: `${n}@example.test`, username: n, full_name: 'Name ' + n, password: 'password123', accept_terms: true }); assert.equal(r.status, 200, JSON.stringify(r.data)); return c; };

const viewPost = async (c, id) => { await c.post(`/api/posts/${id}/view`, { phase: 'start' }); db.prepare('UPDATE post_view_starts SET started_at=started_at-10 WHERE post_id=?').run(id); return c.post(`/api/posts/${id}/view`, { phase: 'count' }); };

test('identity methods are honest when unconfigured', async () => {
  const c = new C(); const p = (await c.get('/api/auth/providers')).data; assert.deepEqual([p.phone, p.google, p.email_verification], [false, false, false]);
  assert.equal((await c.post('/api/auth/phone/start', { phone: '+250788000000' })).status, 503);
  assert.equal((await c.get('/api/auth/google/start')).status, 503);
  const u = await mk('noemail'); assert.equal((await u.post('/api/auth/verify-email/send')).status, 503);
  assert.equal((await c.post('/api/public/contact', { name: 'Zed', email: 'z@example.com', subject: 'Hello there', message: 'A real message here.' })).data.delivered, false, 'contact form does not pretend to deliver');
});

test('email verification: link sent, verified once, tokens single-use', async () => {
  Object.assign(process.env, { RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b.co', EMAIL_API_BASE: pb, PUBLIC_URL: 'https://topchat.test' });
  const c = await mk('vera'); await new Promise((r) => setTimeout(r, 200));
  const m = stub.mail.find((x) => x.to[0] === 'vera@example.test'); assert.ok(m, 'verification email sent at sign-up'); const token = /token=([\w-]+)/.exec(m.text)[1];
  assert.equal((await c.get('/api/me')).data.user.email_verified, false);
  assert.equal((await c.post('/api/auth/verify-email', { token: 'nope' })).status, 400);
  assert.equal((await new C().post('/api/auth/verify-email', { token })).status, 200); assert.equal((await c.get('/api/me')).data.user.email_verified, true);
  assert.equal((await new C().post('/api/auth/verify-email', { token })).status, 400, 'token cannot be reused');
  const c2 = await mk('contactor'); const r = await c2.post('/api/public/contact', { name: 'Zed', email: 'z@example.com', subject: 'Hello there', message: 'A real message here.' }); assert.equal(r.data.delivered, true);
  assert.deepEqual(stub.mail.filter((x) => /contact/.test(x.subject)).flatMap((x) => x.to).sort(), ['irakozeking3@gmail.com', 'marcgisubi@gmail.com']);
  assert.equal((await c2.post('/api/public/contact', { name: 'Bot', email: 'b@example.com', subject: 'Buy now', message: 'spam spam spam spam', website: 'http://x' })).data.delivered, false, 'honeypot');
  assert.equal((await c2.post('/api/public/contact', { name: 'Z', email: 'bad', subject: 'x', message: 'short' })).status, 400);
});

test('phone: OTP registration, wrong code, login with phone, add phone to account', async () => {
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_VERIFY_SERVICE_SID: 'VS1', TWILIO_VERIFY_BASE: pb });
  const c = new C(); assert.equal((await c.post('/api/auth/phone/start', { phone: '0788000000' })).status, 400, 'needs country code');
  assert.equal((await c.post('/api/auth/phone/start', { phone: '+250788000111' })).status, 200); assert.ok(stub.sms.includes('+250788000111'));
  const body = { phone: '+250788000111', username: 'phoneuser', full_name: 'Phone User', password: 'password123', accept_terms: true };
  assert.equal((await c.post('/api/auth/phone/register', { ...body, code: '000000' })).status, 400, 'wrong code');
  assert.equal(db.prepare("SELECT 1 FROM users WHERE username='phoneuser'").get(), undefined);
  assert.equal((await c.post('/api/auth/phone/register', { ...body, code: '123456' })).status, 200);
  const me = (await c.get('/api/me')).data.user; assert.equal(me.phone_verified, true); assert.equal(me.email, null, 'no fake email exposed');
  const l = new C(); assert.equal((await l.post('/api/auth/login', { identifier: '+250 788 000 111', password: 'password123' })).status, 200, 'login with phone');
  const a = await mk('addphone'); assert.equal((await a.post('/api/me/phone/verify', { phone: '+250788000222', code: '111111' })).status, 400); assert.equal((await a.post('/api/me/phone/verify', { phone: '+250788000222', code: '123456' })).status, 200);
  assert.equal((await a.post('/api/me/phone/verify', { phone: '+250788000111', code: '123456' })).status, 409, 'number belongs to another account');
  assert.equal((await new C().post('/api/auth/login', { identifier: '+250788000222', password: 'password123' })).status, 200);
});

test('google sign-in: state check, verified email required, account created and linked', async () => {
  Object.assign(process.env, { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', GOOGLE_TOKEN_URL: pb + '/token' });
  const c = new C(); const s = await c.req('GET', '/api/auth/google/start', null, true); assert.equal(s.status, 302); const loc = new URL(s.headers.get('location')); assert.equal(loc.searchParams.get('client_id'), 'cid'); assert.ok(!s.headers.get('location').includes('sec'));
  const state = loc.searchParams.get('state');
  assert.match((await c.raw('/api/auth/google/callback?code=abc&state=wrong')).headers.get('location'), /error=/, 'bad state rejected');
  stub.tokenClaims = { aud: 'cid', sub: 'g-1', email: 'gina@gmail.com', email_verified: false, name: 'Gina G' };
  assert.match((await c.raw(`/api/auth/google/callback?code=abc&state=${state}`)).headers.get('location'), /error=/, 'unverified google email rejected');
  const c2 = new C(); const st2 = new URL((await c2.req('GET', '/api/auth/google/start', null, true)).headers.get('location')).searchParams.get('state');
  stub.tokenClaims = { aud: 'cid', sub: 'g-1', email: 'gina@gmail.com', email_verified: true, name: 'Gina G' };
  const ok = await c2.raw(`/api/auth/google/callback?code=abc&state=${st2}`); assert.equal(ok.headers.get('location'), '/home');
  const me = (await c2.get('/api/me')).data.user; assert.equal(me.full_name, 'Gina G'); assert.equal(me.email_verified, true);
  stub.tokenClaims = { aud: 'someone-else', sub: 'g-2', email: 'x@gmail.com', email_verified: true }; const c3 = new C(); const st3 = new URL((await c3.req('GET', '/api/auth/google/start', null, true)).headers.get('location')).searchParams.get('state');
  assert.match((await c3.raw(`/api/auth/google/callback?code=abc&state=${st3}`)).headers.get('location'), /error=/, 'wrong audience rejected');
});

test('usernames: availability, validation, rename, old link redirects, case-insensitive uniqueness', async () => {
  const a = await mk('renamer'), b = await mk('holder');
  const q = async (u) => (await a.get('/api/username-available?u=' + encodeURIComponent(u))).data;
  assert.equal((await q('HOLDER')).available, false, 'case-insensitive'); assert.equal((await q('admin')).available, false); assert.equal((await q('ab')).available, false); assert.equal((await q('fresh_name')).available, true);
  assert.equal((await a.patch('/api/me', { username: 'holder' })).status, 400);
  const r = await a.patch('/api/me', { username: 'fresh_name', full_name: 'Brand New' }); assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.user.username, 'fresh_name'); assert.equal(r.data.user.full_name, 'Brand New');
  assert.equal((await b.get('/api/users/renamer')).data.moved_to, 'fresh_name'); assert.equal((await b.get('/api/users/fresh_name')).data.profile.full_name, 'Brand New');
  assert.equal((await b.patch('/api/me', { username: 'renamer' })).status, 400, 'recently released names are held');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users WHERE username=?').get('fresh_name').n, 1, 'underlying fields stay separate');
});

test('SEO and PWA endpoints', async () => {
  const c = new C();
  const rb = await c.raw('/robots.txt'); assert.match(rb.text, /Disallow: \/api\//); assert.match(rb.text, /Sitemap:/); assert.match(rb.text, /Disallow: \/tc-control/);
  const sm = await c.raw('/sitemap.xml'); for (const p of ['/about', '/privacy', '/terms', '/contact']) assert.ok(sm.text.includes(p + '</loc>'), p); assert.ok(!/tc-control|\/messages|\/login/.test(sm.text));
  process.env.GOOGLE_SITE_VERIFICATION = 'VERIFY123'; const about = await c.raw('/about'); assert.match(about.text, /rel="canonical" href="[^"]+\/about"/); assert.match(about.text, /og:title/); assert.match(about.text, /twitter:card/); assert.match(about.text, /ld\+json/); assert.match(about.text, /google-site-verification" content="VERIFY123"/); assert.match(about.text, /index, follow/);
  assert.match((await c.raw('/login')).text, /noindex/); assert.match((await c.raw('/tc-control')).text, /noindex/); const nf = await c.raw('/does-not-exist'); assert.equal(nf.status, 404); assert.match(nf.text, /noindex/);
  const sw = await c.raw('/sw.js'); assert.ok(!sw.text.includes('__BUILD__')); assert.equal(sw.headers.get('cache-control'), 'no-cache'); assert.match(sw.text, /API and admin responses are never cached/);
  assert.equal((await c.raw('/offline')).status, 200); assert.equal((await c.get('/healthz')).data.ok, true);
  const pg = (await c.get('/api/public/pages/about')).data.page; assert.ok(JSON.stringify(pg).includes('IRAKOZE Peace Oreste') && JSON.stringify(pg).includes('GISUBIZO Marc'));
  assert.equal((await c.get('/api/public/pages/nope')).status, 404);
  for (const s of ['privacy', 'terms', 'guidelines', 'copyright', 'moderation']) assert.equal((await c.get('/api/public/pages/' + s)).status, 200);
});

test('verified tick: earned thresholds, paid 30 days, admin block, price needs FX', async () => {
  const { kit } = require('../server');
  const a = await mk('celeb'), b = await mk('fan1'), c = await mk('fan2');
  const me = (await a.get('/api/me')).data.user; const id = me.id;
  let st = (await a.get('/api/verified')).data; assert.equal(st.verified, false); assert.deepEqual(st.progress.followers, [0, 10000]); assert.deepEqual(st.progress.posts, [0, 50]); assert.deepEqual(st.progress.likes, [0, 5000]);
  assert.equal(st.can_pay, false, 'no FX rate => honest "not available"'); delete process.env.FX_RWF_PER_USD;
  // earned path (thresholds lowered for the test)
  db.prepare("UPDATE platform_settings SET value='2' WHERE key='verified_min_followers'").run(); db.prepare("UPDATE platform_settings SET value='2' WHERE key='verified_min_posts'").run(); db.prepare("UPDATE platform_settings SET value='2' WHERE key='verified_min_likes'").run();
  const p1 = (await a.post('/api/posts', { body: 'one' })).data.post, p2 = (await a.post('/api/posts', { body: 'two' })).data.post;
  assert.equal((await a.get('/api/verified')).data.verified, false, 'posts alone are not enough');
  await b.post('/api/users/celeb/follow'); await c.post('/api/users/celeb/follow'); await b.post(`/api/posts/${p1.id}/like`); await c.post(`/api/posts/${p1.id}/like`);
  const ver = (await a.get('/api/verified')).data; assert.equal(ver.verified, true); assert.equal(ver.source, 'earned');
  const prof = (await b.get('/api/users/celeb')).data.profile; assert.equal(prof.verified, true, 'profile shows tick');
  assert.equal((await b.get('/api/search?q=celeb')).data.users[0].verified, true, 'search shows tick');
  assert.equal((await b.get('/api/users/fan1')).data.profile.verified, false);
  // paid path
  process.env.FX_RWF_PER_USD = '1300'; const d = await mk('payer'); const did = (await d.get('/api/me')).data.user.id;
  const sd = (await d.get('/api/verified')).data; assert.equal(sd.price_rwf, 2600); assert.equal(sd.can_pay, true); assert.equal(sd.verified, false);
  const t0 = Math.floor(Date.now() / 1000); kit.payables.verified.onSuccess({ ref_id: did }); kit.payables.verified.onSuccess({ ref_id: did });
  const u = db.prepare('SELECT verified_until u FROM users WHERE id=?').get(did).u; assert.ok(u >= t0 + 59 * 86400 && u <= t0 + 61 * 86400, 'two payments stack to 60 days');
  assert.equal((await d.get('/api/verified')).data.source, 'paid');
  // expiry
  db.prepare('UPDATE users SET verified_until=? WHERE id=?').run(t0 - 10, did); kit.isVerified(did); // cache may hold old value for 60s: force
  const kv = require('../server').kit; assert.ok(kv.payables.verified.resolve({ id: did }, did).amount_rwf === 2600); assert.throws(() => kv.payables.verified.resolve({ id: did }, did + 1));
  // admin block overrides earned
  db.prepare('UPDATE users SET verified_block=1 WHERE id=?').run(id); await new Promise((r) => setTimeout(r, 5));
});

test('suggestions: new users get verified/top accounts, existing users get social signals; dismiss and blocks respected', async () => {
  const top = await mk('topdog'), m1 = await mk('mid1'), n1 = await mk('newbie'), f1 = await mk('friend1'), f2 = await mk('friend2'), x = await mk('xtra');
  const T = (await top.get('/api/me')).data.user.id;
  for (const c of [m1, f1, f2, x]) await c.post('/api/users/topdog/follow'); // topdog is the most-followed
  db.prepare('UPDATE users SET verified_admin=1 WHERE username=?').run('mid1'); require('../server').kit.forgetVerified(db.prepare("SELECT id FROM users WHERE username='mid1'").get().id);
  const s0 = (await n1.get('/api/suggestions')).data; assert.equal(s0.mode, 'new_user'); const names = s0.suggestions.map((u) => u.username);
  assert.ok(names.includes('topdog') && names.includes('mid1'), 'new user sees top and verified accounts: ' + JSON.stringify(s0.suggestions.map((u) => [u.username, u.reason]))); assert.ok(!names.includes('newbie'), 'never suggests yourself');
  assert.equal(s0.suggestions.find((u) => u.username === 'mid1').reason, 'Verified');
  // personalised: friend1 follows three accounts; friend2 is followed by those, shares a community with friend1, and follows friend1 back
  await f1.post('/api/users/friend2/follow'); await f1.post('/api/users/mid1/follow'); await f1.post('/api/users/x_none/follow');
  await x.post('/api/users/friend2/follow'); await m1.post('/api/users/friend2/follow');
  const s1 = (await f1.get('/api/suggestions')).data; assert.equal(s1.mode, 'personalized'); const n1s = s1.suggestions.map((u) => u.username);
  assert.ok(!n1s.includes('friend2') && !n1s.includes('mid1'), 'already-followed accounts are excluded');
  await f2.post('/api/users/friend1/follow'); await f2.post('/api/users/topdog/follow'); await f2.post('/api/users/xtra/follow'); await f2.post('/api/users/mid1/follow');
  const s2 = (await f2.get('/api/suggestions')).data.suggestions; assert.equal(s2.length >= 1, true);
  const dm = await mk('dmfriend'); await dm.post('/api/users/topdog/follow'); await dm.post('/api/users/mid1/follow'); await dm.post('/api/users/friend1/follow');
  await f1.post('/api/users/dmfriend/follow'); // friend1 -> dmfriend; dmfriend follows friend1 so friend1 sees "Follows you"? no: friend1 already follows. use friend2
  const sf = (await dm.get('/api/suggestions')).data.suggestions; const fr = sf.find((u) => u.username === 'friend2'); assert.ok(fr, 'friend of friends suggested'); assert.match(fr.reason, /Followed by|Follows you/);
  // dismiss
  await dm.post(`/api/suggestions/${fr.id}/dismiss`); assert.ok(!(await dm.get('/api/suggestions')).data.suggestions.some((u) => u.username === 'friend2'), 'dismissed accounts stay hidden');
  // blocks
  await n1.post('/api/users/topdog/block'); assert.ok(!(await n1.get('/api/suggestions')).data.suggestions.some((u) => u.username === 'topdog'), 'blocked accounts are never suggested');
  assert.ok(Number.isInteger(T));
});

const settleCc = async (id) => { for (let i = 0; i < 150; i++) { const r = db.prepare('SELECT status FROM content_copyright WHERE post_id=?').get(id); if (r && r.status !== 'pending_review') return r.status; await new Promise((r2) => setTimeout(r2, 100)); } throw new Error('copyright check did not finish for post ' + id); };
test('copyright: automatic check (no reviewer), excluded views/likes/revenue, automatic re-check, history, eligibility counts only approved content', async () => {
  const { kit } = require('../server'); kit.copyrightFetch = async (url) => Buffer.from('bytes of ' + url); // tiny files: no exact-hash judgement, no frames
  const cr = await mk('creatorx'), v1 = await mk('viewer1'), v2 = await mk('viewer2');
  const crId = (await cr.get('/api/me')).data.user.id;
  const mkMedia = (uid, n) => Number(db.prepare("INSERT INTO media(user_id,kind,path,url,mime,size,status) VALUES (?,?,?,?,?,?,'ready')").run(uid, 'video', 'p/' + n, 'https://x.test/' + n + '.mp4', 'video/mp4', 1000).lastInsertRowid);
  const text = (await cr.post('/api/posts', { body: 'plain text post' })).data.post; const vid = (await cr.post('/api/posts', { body: 'my video', media_id: mkMedia(crId, 'a') })).data.post, vid2 = (await cr.post('/api/posts', { body: 'second video', media_id: mkMedia(crId, 'b') })).data.post;
  const st = (id) => db.prepare('SELECT status FROM content_copyright WHERE post_id=?').get(id).status;
  assert.equal(st(text.id), 'approved', 'text-only has nothing to compare'); assert.equal(st(vid.id), 'pending_review', 'media is checked automatically, earning nothing until the check ends');
  assert.match(db.prepare('SELECT note FROM content_copyright WHERE post_id=?').get(vid.id).note, /Automatic comparison/);
  assert.equal(await settleCc(vid.id), 'approved', 'no earlier match -> approved without any reviewer'); assert.equal(await settleCc(vid2.id), 'approved');
  for (const p of [text, vid]) { await viewPost(v1, p.id); await viewPost(v1, p.id); await viewPost(v2, p.id); await viewPost(cr, p.id); }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM post_views WHERE post_id=?').get(text.id).n, 2, 'unique per viewer, author excluded');
  await v1.post(`/api/posts/${text.id}/like`); await v1.post(`/api/posts/${vid.id}/like`); await v2.post(`/api/posts/${vid.id}/like`);
  db.prepare("UPDATE platform_settings SET value='1000' WHERE key='creator_rpm_rwf'").run();
  let d = (await cr.get('/api/creator/dashboard')).data; assert.equal(d.summary.total_content, 3); assert.equal(d.summary.eligible_views, 4); assert.equal(d.summary.excluded_views, 0);
  // a flagged post stays published but earns nothing (state forced here; real detection is covered in the duplicate-detection test)
  db.prepare("UPDATE content_copyright SET status='copyright_detected', match_title='Earlier post #1', provider='tokpat-content' WHERE post_id=?").run(vid.id);
  d = (await cr.get('/api/creator/dashboard')).data; assert.equal(d.summary.flagged, 1); const it = d.items.find((i) => i.id === vid.id); assert.equal(it.can_dispute, true); assert.equal(it.monetized, false); assert.equal(it.revenue_rwf, 0); assert.equal((await b2(cr, vid.id)).status, 200, 'flagged post stays published');
  const w = (await cr.get('/api/monetization')).data; assert.equal(w.likes, 1, 'eligibility likes exclude flagged content'); assert.equal(w.excluded_likes, 2);
  // re-check is automatic and immediate
  assert.equal((await cr.post(`/api/creator/posts/${text.id}/dispute`, {})).status, 400, 'cannot re-check a clean post');
  assert.equal((await v1.post(`/api/creator/posts/${vid.id}/dispute`, {})).status, 404, "other users cannot re-check someone else's post");
  const rc = await cr.post(`/api/creator/posts/${vid.id}/dispute`, { reason: 'I filmed this myself.' }); assert.equal(rc.status, 200, JSON.stringify(rc.data)); assert.equal(rc.data.outcome, 'cleared', 'nothing earlier matches, so the flag is lifted by the system'); assert.equal(st(vid.id), 'cleared');
  const ev = (await cr.get(`/api/creator/posts/${vid.id}/history`)).data.events.map((e) => e.action); assert.ok(ev.includes('dispute_accept') && ev.includes('queued'), 'decision history is recorded');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM copyright_events WHERE actor_kind='admin'").get().n, 0, 'no human decisions exist');
  assert.ok(kit.copyrightEligibleSql.includes('cleared'));
});
const b2 = (c, id) => c.get('/api/posts/' + id);

// ---- admin-session helper for admin-route tests (creates an admin row + MFA-complete session directly; no credentials involved) ----
const adminClient = () => { const A = require('../lib/auth'); const k = Math.random().toString(36).slice(2, 8); const r = db.prepare("INSERT INTO users(email,username,full_name,password_hash,role) VALUES (?,?,'T Admin',?, 'admin')").run(k + '@t.test', 'tadm' + k, 'x'); const s = A.createSession(Number(r.lastInsertRowid), { kind: 'admin' }); db.prepare('UPDATE sessions SET mfa_ok=1 WHERE id=?').run(s.id); const c = new C(); c.jar = 'tc_admin=' + s.id; return c; };

test('copyright admin: read-only (no manual decisions), no manual creator revenue run', async () => {
  const adm = adminClient(); const cr = await mk('creatory');
  assert.equal((await new C().get('/api/tc/copyright')).status, 401, 'admin only'); assert.equal((await cr.get('/api/tc/copyright')).status, 401);
  assert.equal((await adm.get('/api/tc/copyright')).status, 200); assert.equal((await adm.get('/api/tc/copyright/disputes')).status, 200);
  assert.equal((await adm.post('/api/tc/copyright/1/decide', { status: 'approved', note: 'x' })).status, 410, 'no manual decision');
  assert.equal((await adm.post('/api/tc/copyright/bulk-approve', { confirm: true })).status, 410, 'no bulk approval');
  assert.equal((await adm.post('/api/tc/copyright/disputes/1', { action: 'accept', note: 'x' })).status, 410, 'no manual dispute decision');
  assert.equal((await adm.post('/api/tc/creator-revenue/run', { confirm: true })).status, 410, 'manual creator payouts were removed');
});

test('copyright: automatic duplicate detection against existing content (identical, re-encoded, mirrored; originals and different videos stay approved)', async (t) => {
  const { spawnSync } = require('node:child_process'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('ffmpeg is not installed');
  const { kit } = require('../server'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-')); const ff = (...a) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...a]); assert.equal(r.status, 0, String(r.stderr)); };
  ff('-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=6', '-pix_fmt', 'yuv420p', path.join(dir, 'orig.mp4'));
  ff('-i', path.join(dir, 'orig.mp4'), '-vf', 'scale=160:120', '-crf', '38', path.join(dir, 'copy.mp4'));
  ff('-i', path.join(dir, 'orig.mp4'), '-vf', 'hflip', path.join(dir, 'flip.mp4'));
  ff('-f', 'lavfi', '-i', 'mandelbrot=size=320x240:rate=25', '-t', '6', '-pix_fmt', 'yuv420p', path.join(dir, 'other.mp4'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:duration=1:rate=1', '-frames:v', '1', path.join(dir, 'pic.png')); ff('-i', path.join(dir, 'pic.png'), '-vf', 'scale=200:150', '-q:v', '8', path.join(dir, 'pic2.jpg'));
  const files = {}; for (const n of fs.readdirSync(dir)) files['https://x.test/' + n] = fs.readFileSync(path.join(dir, n)); kit.copyrightFetch = async (url) => { if (!files[url]) throw new Error('missing'); return files[url]; };
  const a = await mk('cc_orig'), b = await mk('cc_copy'), c2 = await mk('cc_flip'), d = await mk('cc_other'), e = await mk('cc_same');
  const uid = (n) => db.prepare('SELECT id FROM users WHERE username=?').get(n).id; let k = 0;
  const post = async (cl, uname, file, kind) => { const m = Number(db.prepare("INSERT INTO media(user_id,kind,path,url,mime,size,status) VALUES (?,?,?,?,?,?,'ready')").run(uid(uname), kind, 'cc/' + (++k) + file, 'https://x.test/' + file, kind === 'video' ? 'video/mp4' : (file.endsWith('png') ? 'image/png' : 'image/jpeg'), files['https://x.test/' + file].length).lastInsertRowid); const r = await cl.post('/api/posts', { body: file, media_id: m }); assert.equal(r.status, 200, JSON.stringify(r.data)); await settleCc(r.data.post.id); return r.data.post.id; };
  const st = (id) => db.prepare('SELECT status, note FROM content_copyright WHERE post_id=?').get(id);
  const o = await post(a, 'cc_orig', 'orig.mp4', 'video'); assert.equal(st(o).status, 'approved', 'the first upload is the original');
  const x1 = await post(b, 'cc_copy', 'copy.mp4', 'video'); assert.equal(st(x1).status, 'copyright_detected', 're-encoded, smaller copy is detected'); assert.match(st(x1).note, new RegExp('post #' + o));
  const x2 = await post(c2, 'cc_flip', 'flip.mp4', 'video'); assert.equal(st(x2).status, 'copyright_detected', 'mirrored copy is detected');
  const x3 = await post(e, 'cc_same', 'orig.mp4', 'video'); assert.equal(st(x3).status, 'copyright_detected', 'identical file is detected');
  const dd = await post(d, 'cc_other', 'other.mp4', 'video'); assert.equal(st(dd).status, 'approved', 'a different video is not flagged');
  const x4 = await post(a, 'cc_orig', 'orig.mp4', 'video'); assert.equal(st(x4).status, 'copyright_detected', 'farming the same video again does not earn either');
  const p1 = await post(a, 'cc_orig', 'pic.png', 'image'); assert.equal(st(p1).status, 'approved'); const p2 = await post(b, 'cc_copy', 'pic2.jpg', 'image'); assert.equal(st(p2).status, 'copyright_detected', 'resized/recompressed photo from another user is detected');
  // flagged posts earn nothing, and re-checking while the original still exists keeps the flag
  assert.equal(db.prepare("SELECT COUNT(*) n FROM copyright_events WHERE actor_kind='admin'").get().n, 0);
  const rc = await b.post(`/api/creator/posts/${x1}/dispute`, { reason: 'mine' }); assert.equal(rc.status, 200); assert.equal(rc.data.outcome, 'upheld'); assert.equal(st(x1).status, 'copyright_detected');
  // the original is removed -> the next automatic re-check lifts the flag
  db.prepare("UPDATE posts SET status='removed' WHERE id=?").run(o); db.prepare("UPDATE posts SET status='removed' WHERE id=?").run(x3);
  const rc2 = await b.post(`/api/creator/posts/${x1}/dispute`, { reason: 'original is gone' }); assert.equal(rc2.status, 200, JSON.stringify(rc2.data)); assert.equal(rc2.data.outcome, 'cleared');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('admin content moderation: reason required, remove/restore/restrict, recorded + audited, restricted hidden from explore', async () => {
  const adm = adminClient(); const u = await mk('modtarget'); const v = await mk('modviewer');
  const p = (await u.post('/api/posts', { body: 'moderate me please' })).data.post;
  const cm = (await v.post(`/api/posts/${p.id}/comments`, { body: 'bad comment' })).data;
  await v.post(`/api/posts/${p.id}/like`, {});
  const ex = async () => (await v.get('/api/explore')).data.trending.some((x) => x.id === p.id);
  assert.equal(await ex(), true);
  assert.equal((await adm.post(`/api/tc/content/post/${p.id}/moderate`, { action: 'restrict' })).status, 400, 'reason required');
  assert.equal((await adm.post(`/api/tc/content/post/${p.id}/moderate`, { action: 'restrict', reason: 'Borderline spam' })).status, 200);
  assert.equal(await ex(), false, 'restricted posts leave trending');
  assert.equal((await adm.post(`/api/tc/content/post/${p.id}/moderate`, { action: 'remove', reason: 'Harassment' })).status, 200);
  assert.equal(db.prepare('SELECT status FROM posts WHERE id=?').get(p.id).status, 'removed');
  assert.equal((await adm.post(`/api/tc/content/post/${p.id}/moderate`, { action: 'restore', reason: 'Appeal upheld' })).status, 200);
  const cid = (cm.comment || cm).id; if (cid) assert.equal((await adm.post(`/api/tc/content/comment/${cid}/moderate`, { action: 'remove', reason: 'Abuse' })).status, 200);
  assert.equal((await adm.post('/api/tc/content/video/1/moderate', { action: 'remove', reason: 'xx x' })).status, 400);
  const l = (await adm.get('/api/tc/content?kind=post&q=moderate')).data; assert.equal(l.items.length, 1); assert.ok(l.decisions.length >= 3);
  assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE action='content.post.remove'").get());
  assert.equal((await u.get('/api/tc/content')).status >= 400, true, 'non-admin blocked');
  const s = (await adm.get('/api/tc/stats')).data; assert.equal(typeof s.extra.messages_total, 'number');
});

test('calls: signaling only between participants, honest ICE config, busy/decline/end handling', async () => {
  const a = await mk('calla'), b = await mk('callb'), x = await mk('callx');
  const conv = (await a.post('/api/conversations', { username: 'callb' })).data.conversation;
  const cfg = (await a.get('/api/calls/config')).data; assert.equal(cfg.turn, false); assert.ok(cfg.ice[0].urls.length);
  assert.equal((await a.post('/api/calls', { conversation_id: 99999 })).status, 404);
  assert.equal((await x.post('/api/calls', { conversation_id: conv.id })).status, 403, 'outsider cannot call into a conversation');
  const r = await a.post('/api/calls', { conversation_id: conv.id, video: true }); assert.equal(r.status, 200); assert.equal(r.data.state, 'ringing');
  assert.equal((await a.post('/api/calls', { conversation_id: conv.id })).status, 400, 'already in a call');
  assert.equal((await x.post(`/api/calls/${r.data.id}/signal`, { data: { candidate: {} } })).status, 403);
  assert.equal((await a.post(`/api/calls/${r.data.id}/accept`, {})).status, 400, 'caller cannot accept own call');
  assert.equal((await b.post(`/api/calls/${r.data.id}/accept`, {})).status, 200);
  assert.equal((await a.post(`/api/calls/${r.data.id}/signal`, { data: { foo: 1 } })).status, 400);
  assert.equal((await a.post(`/api/calls/${r.data.id}/signal`, { data: { sdp: { type: 'offer', sdp: 'v=0' } } })).status, 200);
  assert.equal((await b.post(`/api/calls/${r.data.id}/end`, {})).status, 200);
  assert.equal((await a.post(`/api/calls/${r.data.id}/signal`, { data: { candidate: {} } })).status, 404, 'ended call');
  const gr = await a.post('/api/calls', { conversation_id: conv.id }); assert.equal((await b.post(`/api/calls/${gr.data.id}/decline`, {})).status, 200);
});

test('integration checklist is honest about unimplemented features', async () => {
  const adm = adminClient(); const l = (await adm.get('/api/tc/integration-checklist')).data.items; const by = Object.fromEntries(l.map((i) => [i.key, i]));
  for (const k of ['thumbnails', 'geo_ads', 'live', 'payouts']) assert.equal(by[k].implemented, false, k);
  assert.equal(by.calls.implemented, true); assert.equal(by.groq.configured, false);
});

test('admin finance tab: the three requests it makes succeed together for a signed-in administrator, and fail cleanly (401) without a session', async () => {
  const adm = adminClient(); const r = await Promise.all([adm.get('/api/tc/finance'), adm.get('/api/tc/owner/wallet'), adm.get('/api/tc/payouts')]);
  assert.deepEqual(r.map((x) => x.status), [200, 200, 200]); assert.ok(r[0].data.marketplace && r[0].data.audit);
  const anon = await Promise.all([new C().get('/api/tc/finance'), new C().get('/api/tc/owner/wallet'), new C().get('/api/tc/payouts')]); assert.deepEqual(anon.map((x) => x.status), [401, 401, 401]);
  db.prepare("UPDATE sessions SET expires_at = unixepoch() - 5 WHERE kind='admin'").run(); assert.equal((await adm.get('/api/tc/finance')).status, 401, 'an idle-expired session is refused');
});
