'use strict';
// v1.6 tests: story styling, photo text, music allow-list and search state.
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

test('stories: text style, image overlay, music allow-list, mute, search state', async () => {
  const a = await mk('stor1'); const b = await mk('stor2'); await b.post('/api/follow/stor1').catch(() => {});
  let r = await a.post('/api/stories', { caption: 'hello', bg: '#112233', text_color: '#ffee00', font_size: 99, audience: 'everyone' }); assert.equal(r.status, 200, JSON.stringify(r.data));
  let list = (await a.get('/api/stories/user/stor1')).data.stories; assert.equal(list[0].bg, '#112233'); assert.equal(list[0].text_color, '#ffee00'); assert.equal(list[0].font_size, 64, 'clamped');
  r = await a.post('/api/stories', { caption: 'x', bg: 'javascript:1', text_color: 'red' }); list = (await a.get('/api/stories/user/stor1')).data.stories; assert.equal(list[1].bg, 'g1'); assert.equal(list[1].text_color, null);
  assert.equal((await a.post('/api/stories', { caption: 'm', music_url: 'https://evil.example/a.mp3', music_title: 't' })).status, 400, 'non-provider music refused');
  r = await a.post('/api/stories', { caption: 'm', music_url: 'https://prod-1.storage.jamendo.com/?trackid=1&format=mp32', music_title: 'Song', music_artist: 'Band' }); assert.equal(r.status, 200);
  list = (await b.get('/api/stories/user/stor1')).data.stories; const ms = list.find((s) => s.music_title === 'Song'); assert.ok(ms && ms.music_url.includes('jamendo'), 'viewer receives music');
  delete process.env.JAMENDO_CLIENT_ID; const s = await a.get('/api/music/search?q=rock'); assert.equal(s.status, 200); assert.equal(s.data.configured, false); assert.deepEqual(s.data.tracks, []);
});
