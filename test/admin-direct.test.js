'use strict';
// Administrators created directly in the database (as scripts/make-admin-sql.js does): they can sign in at /tc-control, are always verified,
// can search users by @username and give / remove the blue tick regardless of the follower / post / like requirements.
process.env.DATABASE_FILE = ':memory:'; process.env.SIGNUP_LIMIT_PER_HOUR = '1000';
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto');
const { server } = require('../server'); const A = require('../lib/auth'); const db = require('../lib/db');
const D = { country: 'RW', gender: 'female', birth_year: 1995, birth_month: 6 };
let base;
test.before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.closeAllConnections(); server.close(); setTimeout(() => process.exit(0), 300); });
class Client {
  constructor() { this.jar = {}; }
  async req(method, url, body) {
    const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json', cookie: Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ') }, body: body ? JSON.stringify(body) : undefined });
    for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); this.jar[kv.slice(0, i)] = kv.slice(i + 1); }
    let data = null; try { data = await r.json(); } catch { /* */ } return { status: r.status, data };
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b || {}); }
}
const hash = (pw) => { const salt = crypto.randomBytes(16); return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex')}`; };
const signup = async (n) => { const c = new Client(); const r = await c.post('/api/auth/signup', { ...D, email: `${n}@example.test`, username: n, full_name: 'Name ' + n, password: 'password123', accept_terms: true }); assert.equal(r.status, 200, JSON.stringify(r.data)); return c; };

test('directly created admins sign in with password + TOTP, are verified, search by @username and grant / remove the tick', async () => {
  db.prepare("INSERT INTO users(email,username,full_name,password_hash,role,status,must_change_password,email_verified,verified_admin,is_owner) VALUES (?,?,?,?, 'admin','active',0,1,1,1)").run('boss@example.test', 'bossone', 'Boss One', hash('Correct-Horse-9x!'));
  db.prepare("INSERT INTO users(email,username,full_name,password_hash,role,status,must_change_password,email_verified,verified_admin,is_owner) VALUES (?,?,?,?, 'admin','active',0,1,1,0)").run('two@example.test', 'admintwo', 'Admin Two', hash('Another-Pass-77!'));
  db.prepare('INSERT OR IGNORE INTO admin_setup_state(id, owner_id) VALUES (1, (SELECT id FROM users WHERE is_owner=1))').run();
  assert.equal((await new Client().get('/api/tc/setup-status')).data.needed, false, 'public owner setup is closed');
  for (const [email, pw] of [['boss@example.test', 'Correct-Horse-9x!'], ['two@example.test', 'Another-Pass-77!']]) {
    const ad = new Client(); assert.equal((await ad.post('/api/tc/login', { email, password: 'wrong-password' })).status, 401);
    assert.equal((await ad.post('/api/tc/login', { email, password: pw })).data.next, 'enroll');
    assert.equal((await ad.get('/api/tc/users')).status, 401, 'password alone is not enough');
    const { secret } = (await ad.post('/api/tc/mfa/enroll')).data;
    assert.equal((await ad.post('/api/tc/mfa/verify', { code: A.totpAt(secret, Math.floor(Date.now() / 30000)) })).status, 200);
    if (email.startsWith('two')) {
      assert.ok(A.verifyPassword('Another-Pass-77!', db.prepare("SELECT password_hash h FROM users WHERE email='two@example.test'").get().h));
      await signup('maria_k'); await signup('maria'); await signup('smaria');
      const find = async (q) => (await ad.get('/api/tc/users?q=' + encodeURIComponent(q))).data.users.map((u) => u.username);
      assert.deepEqual((await find('@maria')).slice(0, 3), ['maria', 'maria_k', 'smaria'], 'exact username first, then starts-with, then contains; leading @ ignored');
      assert.deepEqual(await find('MARIA_K'), ['maria_k'], 'case-insensitive');
      const u = (await ad.get('/api/tc/users?q=maria_k')).data.users[0]; assert.ok(!u.verified, 'no requirements met, not verified');
      assert.equal((await ad.post(`/api/tc/verified/${u.id}`, { action: 'grant' })).status, 200);
      assert.equal((await ad.get('/api/tc/users?q=maria_k')).data.users[0].verified, true);
      assert.equal((await ad.post(`/api/tc/verified/${u.id}`, { action: 'revoke' })).status, 200);
      assert.ok(!(await ad.get('/api/tc/users?q=maria_k')).data.users[0].verified);
      for (const id of db.prepare("SELECT id FROM users WHERE role='admin'").all().map((r) => r.id)) { assert.equal(require('../server').kit.isVerified(id), 'admin'); }
    }
  }
  // even with verified_admin cleared, the admin role itself keeps the tick
  db.prepare("UPDATE users SET verified_admin=0, verified_block=1 WHERE email='two@example.test'").run(); const kit = require('../server').kit; kit.forgetVerified(db.prepare("SELECT id FROM users WHERE email='two@example.test'").get().id);
  assert.equal(kit.isVerified(db.prepare("SELECT id FROM users WHERE email='two@example.test'").get().id), 'admin');
});
