'use strict';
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

test('transactions: read-your-writes, rollback undoes everything, commit keeps ids consistent, failed statement leaves nothing', async () => {
  const u = await mk('txuser'); const uid = db.prepare('SELECT id FROM users WHERE username=?').get('txuser').id;
  const count = () => db.prepare('SELECT COUNT(*) n FROM posts WHERE user_id=?').get(uid).n;
  // rollback
  db.exec('BEGIN'); const a = db.prepare("INSERT INTO posts(user_id, body, created_at) VALUES (?, 'draft', unixepoch())").run(uid);
  assert.ok(a.lastInsertRowid > 0); assert.equal(count(), 1, 'sees its own uncommitted write'); db.exec('ROLLBACK'); assert.equal(count(), 0, 'rollback removed it');
  // commit: child row uses the id handed out inside the transaction
  db.exec('BEGIN'); const p = db.prepare("INSERT INTO posts(user_id, body, created_at) VALUES (?, 'kept', unixepoch())").run(uid);
  db.prepare("INSERT INTO comments(post_id, user_id, body, created_at) VALUES (?, ?, 'first!', unixepoch())").run(p.lastInsertRowid, uid);
  db.prepare("UPDATE posts SET body='kept (edited)' WHERE id=?").run(p.lastInsertRowid); assert.equal(db.prepare('SELECT body FROM posts WHERE id=?').get(p.lastInsertRowid).body, 'kept (edited)'); db.exec('COMMIT');
  const row = db.prepare('SELECT p.id, p.body, (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) cm FROM posts p WHERE p.user_id=?').get(uid);
  assert.deepEqual({ ...row }, { id: Number(p.lastInsertRowid), body: 'kept (edited)', cm: 1 });
  // a failing statement: the app rolls back, nothing from the block is stored
  db.exec('BEGIN'); try { db.prepare("INSERT INTO posts(user_id, body, created_at) VALUES (?, 'doomed', unixepoch())").run(uid); db.prepare("INSERT INTO comments(post_id, user_id, body, created_at) VALUES (999999, ?, 'x', unixepoch())").run(uid); db.exec('COMMIT'); assert.fail('should not commit'); } catch (e) { if (e.code === 'ERR_ASSERTION') throw e; db.exec('ROLLBACK'); }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM posts WHERE body='doomed'").get().n, 0, 'nothing from the failed block remains');
  // ids keep working after rolled-back blocks (sequence not reused in a clashing way)
  const z = db.prepare("INSERT INTO posts(user_id, body, created_at) VALUES (?, 'after', unixepoch())").run(uid); assert.ok(z.lastInsertRowid > p.lastInsertRowid);
});
