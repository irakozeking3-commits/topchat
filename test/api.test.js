'use strict';
process.env.DATABASE_FILE = ':memory:';
process.env.SIGNUP_LIMIT_PER_HOUR = '1000';
process.env.TOPCHAT_ADMIN_EMAIL = 'owner@example.test';
process.env.TOPCHAT_ADMIN_PASSWORD = 'Str0ng!Passphrase#42';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('../server');
const A = require('../lib/auth');
const db = require('../lib/db');
const D = { country: 'RW', gender: 'female', birth_year: 1995, birth_month: 6 };

let base;
test.before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.closeAllConnections(); server.close(); });

class Client {
  constructor(cookieName = 'tc_session') { this.jar = ''; this.cookieName = cookieName; }
  async req(method, url, body, extra = {}) {
    const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json', cookie: this.jar, ...extra }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) { const [kv] = sc.split(';'); this.jar = kv.endsWith('=') ? '' : kv; }
    let data = null; try { data = await r.json(); } catch { /* not json */ }
    return { status: r.status, data, headers: r.headers };
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b || {}); } del(u) { return this.req('DELETE', u); } patch(u, b) { return this.req('PATCH', u, b); }
}
const signup = async (name) => { const c = new Client(); const r = await c.post('/api/auth/signup', { ...D, email: `${name}@example.test`, username: name, full_name: name.toUpperCase(), password: 'password123', accept_terms: true }); assert.equal(r.status, 200, JSON.stringify(r.data)); return c; };

test('clean URLs: .html redirects, unknown route is 404, private route redirects to login, shell served for public routes', async () => {
  let r = await fetch(base + '/index.html', { redirect: 'manual' }); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), '/');
  r = await fetch(base + '/login/', { redirect: 'manual' }); assert.equal(r.status, 200);
  for (const p of ['/', '/login', '/signup', '/terms', '/privacy', '/tc-control']) { r = await fetch(base + p, { redirect: 'manual' }); assert.equal(r.status, 200, p); assert.match(await r.text(), /id="app"/); }
  r = await fetch(base + '/definitely-missing'); assert.equal(r.status, 404);
  for (const p of ['/home', '/messages', '/messages/3', '/u/someone', '/settings']) { r = await fetch(base + p, { redirect: 'manual' }); assert.equal(r.status, 302, p); assert.match(r.headers.get('location'), /^\/login\?next=/); }
  r = await fetch(base + '/'); assert.ok(r.headers.get('content-security-policy'));
});

test('signup validation, login, logout, session', async () => {
  const c = new Client();
  assert.equal((await c.post('/api/auth/signup', { ...D, email: 'bad', username: 'abc', full_name: 'A', password: 'password123', accept_terms: true })).status, 400);
  assert.equal((await c.post('/api/auth/signup', { ...D, email: 'a@b.co', username: 'admin', full_name: 'A', password: 'password123', accept_terms: true })).status, 400, 'reserved name');
  assert.equal((await c.post('/api/auth/signup', { ...D, email: 'a@b.co', username: 'alice_1', full_name: 'A', password: 'short', accept_terms: true })).status, 400);
  assert.equal((await c.post('/api/auth/signup', { ...D, email: 'a@b.co', username: 'alice_1', full_name: 'A', password: 'password123' })).status, 400, 'terms required');
  const a = await signup('alice'); assert.equal((await a.get('/api/me')).data.user.username, 'alice');
  assert.equal((await new Client().post('/api/auth/signup', { ...D, email: 'ALICE@example.test', username: 'alice2', full_name: 'x', password: 'password123', accept_terms: true })).status, 409, 'duplicate email is case-insensitive');
  const b = new Client(); assert.equal((await b.post('/api/auth/login', { identifier: 'alice', password: 'wrong' })).status, 401);
  assert.equal((await b.post('/api/auth/login', { identifier: 'alice', password: 'password123' })).status, 200);
  assert.equal((await b.get('/api/feed')).status, 200);
  await b.post('/api/auth/logout'); assert.equal((await b.get('/api/feed')).status, 401);
  const stored = db.prepare('SELECT password_hash FROM users WHERE username=?').get('alice').password_hash; assert.match(stored, /^scrypt\$/); assert.ok(!stored.includes('password123'));
});

test('CSRF header and cross-origin protection', async () => {
  const a = await signup('csrfuser');
  const r = await fetch(base + '/api/posts', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: a.jar }, body: JSON.stringify({ body: 'x' }) }); assert.equal(r.status, 403);
  const r2 = await fetch(base + '/api/posts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'topchat', Origin: 'https://evil.test', cookie: a.jar }, body: JSON.stringify({ body: 'x' }) }); assert.equal(r2.status, 403);
});

test('posts, likes, comments, saves, follows, privacy and blocks', async () => {
  const a = await signup('pat'); const b = await signup('quinn');
  const p = (await a.post('/api/posts', { body: 'hello <script>alert(1)</script>' })).data.post; assert.equal(p.body, 'hello <script>alert(1)</script>', 'stored verbatim; client renders as text');
  assert.equal((await a.post('/api/posts', { body: '   ' })).status, 400);
  assert.equal((await b.post(`/api/posts/${p.id}/like`)).data.likes, 1); await b.post(`/api/posts/${p.id}/like`); assert.equal((await b.get(`/api/posts/${p.id}`)).data.post.likes, 1, 'like is idempotent');
  assert.equal((await b.del(`/api/posts/${p.id}/like`)).data.likes, 0);
  await b.post(`/api/posts/${p.id}/comments`, { body: 'nice' }); assert.equal((await b.get(`/api/posts/${p.id}/comments`)).data.comments.length, 1);
  assert.equal((await b.post(`/api/posts/${p.id}/save`)).status, 200); assert.equal((await b.get('/api/saved')).data.posts.length, 1);
  assert.equal((await b.del(`/api/posts/${p.id}`)).status, 404, 'cannot delete someone else\'s post');
  assert.equal((await b.patch(`/api/posts/${p.id}`, { body: 'hijack' })).status, 404);
  const notifs = (await a.get('/api/notifications')).data; assert.ok(notifs.notifications.some((n) => n.type === 'comment')); assert.equal((await b.get('/api/notifications')).data.notifications.length, 0);
  // follow + following feed
  assert.equal((await b.get('/api/feed?tab=following')).data.posts.length, 0); await b.post('/api/users/pat/follow'); assert.equal((await b.get('/api/feed?tab=following')).data.posts.length, 1);
  assert.equal((await b.post('/api/users/quinn/follow')).status, 400, 'cannot follow self');
  // private account hides posts from non-followers
  const c = await signup('rae'); await a.patch('/api/me', { is_private: true });
  assert.equal((await c.get(`/api/posts/${p.id}`)).status, 404); assert.equal((await c.get('/api/feed?tab=latest')).data.posts.some((x) => x.id === p.id), false);
  assert.equal((await b.get(`/api/posts/${p.id}`)).status, 200, 'followers still see it');
  // blocking
  await a.patch('/api/me', { is_private: false }); await b.post('/api/users/pat/block');
  assert.equal((await b.get(`/api/posts/${p.id}`)).status, 404); assert.equal((await b.get('/api/users/pat')).status, 404);
  assert.equal((await b.post('/api/conversations', { username: 'pat' })).status, 403);
});

test('messaging: membership enforced, idempotent send, unread/read, reactions, real-time SSE', async () => {
  const a = await signup('mia'); const b = await signup('noah'); const c = await signup('owen');
  const conv = (await a.post('/api/conversations', { username: 'noah' })).data.conversation;
  assert.equal((await a.post('/api/conversations', { username: 'noah' })).data.conversation.id, conv.id, 'one conversation per pair');

  // open SSE for noah
  const events = []; const ac = new AbortController();
  const res = await fetch(base + '/api/stream', { headers: { cookie: b.jar }, signal: ac.signal });
  (async () => { const dec = new TextDecoder(); let buf = ''; try { for await (const chunk of res.body) { buf += dec.decode(chunk); let i; while ((i = buf.indexOf('\n\n')) >= 0) { events.push(buf.slice(0, i)); buf = buf.slice(i + 2); } } } catch { /* aborted */ } })();
  await new Promise((r) => setTimeout(r, 100));

  const s1 = await a.post(`/api/conversations/${conv.id}/messages`, { body: 'hi noah', client_id: 'abc' }); assert.equal(s1.status, 200);
  const s2 = await a.post(`/api/conversations/${conv.id}/messages`, { body: 'hi noah', client_id: 'abc' }); assert.equal(s2.data.message.id, s1.data.message.id, 'retry with same client_id does not duplicate');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(events.some((e) => e.startsWith('event: message') && e.includes('hi noah')), 'recipient receives live event');
  assert.equal(events.filter((e) => e.startsWith('event: message')).length, 1, 'no duplicate delivery');

  assert.equal((await c.get(`/api/conversations/${conv.id}/messages`)).status, 404, 'non-member cannot read');
  assert.equal((await c.post(`/api/conversations/${conv.id}/messages`, { body: 'intruder' })).status, 404, 'non-member cannot send');
  assert.equal((await c.post(`/api/messages/${s1.data.message.id}/react`, { emoji: '👍' })).status, 404);

  assert.equal((await b.get('/api/conversations')).data.unread_total, 0, 'a message from someone you do not follow is a request, not inbox');
  assert.equal((await b.get('/api/conversations')).data.requests_count, 1);
  assert.equal((await b.post(`/api/conversations/${conv.id}/accept`)).status, 200);
  assert.equal((await b.get('/api/conversations')).data.unread_total, 1);
  await b.post(`/api/conversations/${conv.id}/read`);
  assert.equal((await b.get('/api/conversations')).data.unread_total, 0);
  const seen = (await a.get('/api/conversations')).data.conversations[0]; assert.ok(seen.other_last_read >= s1.data.message.id, 'sender can see Seen state');
  assert.equal((await b.post(`/api/messages/${s1.data.message.id}/react`, { emoji: '❤️' })).data.reactions.length, 1);
  assert.equal((await b.post(`/api/messages/${s1.data.message.id}/react`, { emoji: '💩' })).status, 400);

  for (let i = 0; i < 35; i++) await a.post(`/api/conversations/${conv.id}/messages`, { body: 'm' + i });
  const page1 = (await b.get(`/api/conversations/${conv.id}/messages`)).data; assert.equal(page1.messages.length, 30); assert.ok(page1.has_more);
  const page2 = (await b.get(`/api/conversations/${conv.id}/messages?before=${page1.messages[0].id}`)).data; assert.ok(page2.messages.length >= 1 && page2.messages.at(-1).id < page1.messages[0].id, 'pagination works');
  ac.abort();
});

test('admin portal: bootstrap, no admin login via public route, password + TOTP required, audit log, role checks', async () => {
  const adminRow = db.prepare("SELECT * FROM users WHERE role='admin'").get(); assert.ok(adminRow); assert.ok(!adminRow.password_hash.includes('Str0ng'));
  const pub = new Client(); assert.equal((await pub.post('/api/auth/login', { identifier: 'owner@example.test', password: 'Str0ng!Passphrase#42' })).status, 401, 'admin cannot sign in through public login');
  const user = await signup('sam'); assert.equal((await user.get('/api/tc/overview')).status, 401, 'normal user session is not admin');
  assert.equal((await user.post('/api/tc/users/1/status', { status: 'suspended' })).status, 401);

  db.prepare('UPDATE users SET must_change_password=0 WHERE role=\'admin\'').run();
  const ad = new Client('tc_admin');
  assert.equal((await ad.post('/api/tc/login', { email: 'owner@example.test', password: 'wrong' })).status, 401);
  const l = await ad.post('/api/tc/login', { email: 'owner@example.test', password: 'Str0ng!Passphrase#42' }); assert.equal(l.data.next, 'enroll');
  assert.equal((await ad.get('/api/tc/overview')).status, 401, 'password alone is not enough');
  const { secret } = (await ad.post('/api/tc/mfa/enroll')).data;
  assert.equal((await ad.post('/api/tc/mfa/verify', { code: '000000' })).status, 401);
  assert.equal((await ad.post('/api/tc/mfa/verify', { code: A.totpAt(secret, Math.floor(Date.now() / 30000)) })).status, 200);
  const ov = await ad.get('/api/tc/overview'); assert.equal(ov.status, 200); assert.ok(ov.data.overview.users_total >= 1);
  const u = db.prepare("SELECT id, username FROM users WHERE username='sam'").get();
  assert.equal((await ad.post(`/api/tc/users/${u.id}/status`, { status: 'suspended' })).status, 400, 'suspension needs typed confirmation');
  assert.equal((await ad.post(`/api/tc/users/${u.id}/status`, { status: 'suspended', confirm: 'sam' })).status, 200);
  assert.equal((await user.get('/api/feed')).status, 401, 'suspended user is logged out immediately');
  assert.equal((await ad.post('/api/tc/settings', { key: 'ad_rate_image_per_1000_usd', value: '1.25' })).status, 200);
  assert.equal((await ad.post('/api/tc/settings', { key: 'ad_rate_image_per_1000_usd', value: '-3' })).status, 400);
  const audit = (await ad.get('/api/tc/audit')).data.audit.map((a) => a.action); for (const k of ['admin.login.success', 'user.status', 'setting.update']) assert.ok(audit.includes(k), k);
  assert.equal(db.prepare("SELECT value FROM platform_settings WHERE key='ad_rate_video_per_1000_usd'").get().value, '1.50', 'default video rate matches spec');
});

test('TOTP matches RFC 6238 test vector', () => {
  // RFC 6238 SHA-1 secret "12345678901234567890" at T=59 -> 94287082 (8 digits); last 6 = 287082
  const b32 = (buf) => { const C = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '', o = ''; for (const x of buf) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) o += C[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return o; };
  assert.equal(A.totpAt(b32(Buffer.from('12345678901234567890')), 1), '287082');
});

test('account deletion removes user data and requires password', async () => {
  const a = await signup('tess'); await a.post('/api/posts', { body: 'bye' });
  assert.equal((await a.post('/api/me/delete', { password: 'nope' })).status, 401);
  assert.equal((await a.post('/api/me/delete', { password: 'password123' })).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM users WHERE username='tess'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM posts p LEFT JOIN users u ON u.id=p.user_id WHERE u.id IS NULL").get().n, 0);
});
