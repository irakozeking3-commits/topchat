'use strict';
// Sessions: a wrong password on a settings screen must not look like a lost session, and active sessions slide forward instead of expiring.
process.env.DATABASE_FILE = ':memory:'; process.env.SIGNUP_LIMIT_PER_HOUR = '1000';
const test = require('node:test'); const assert = require('node:assert/strict');
const { server } = require('../server'); const db = require('../lib/db');
let base; test.before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.closeAllConnections(); server.close(); setTimeout(() => process.exit(0), 300); });
const call = async (jar, method, url, body) => { const r = await fetch(base + url, { method, headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json', cookie: jar.c || '' }, body: body ? JSON.stringify(body) : undefined });
  for (const sc of r.headers.getSetCookie()) { const kv = sc.split(';')[0]; jar.c = kv; jar.set = sc; } let d = {}; try { d = await r.json(); } catch { /* */ } return { status: r.status, data: d }; };
test('wrong current password -> 403 (not a session error); expired session -> 401 with code session; active sessions slide', async () => {
  const jar = {}; const s = await call(jar, 'POST', '/api/auth/signup', { method: 'email', email: 'a1@example.test', username: 'sessuser', full_name: 'S U', password: 'password123', accept_terms: true, country: 'RW', gender: 'male', birth_year: 1995, birth_month: 1 }); assert.equal(s.status, 200, JSON.stringify(s.data));
  const w = await call(jar, 'POST', '/api/auth/change-password', { current: 'wrong-wrong', password: 'Another-pass-1', next: 'Another-pass-1' }); assert.equal(w.status, 403, JSON.stringify(w.data));
  assert.equal((await call(jar, 'GET', '/api/wallet')).status, 200, 'still signed in');
  const sid = decodeURIComponent(jar.c.split('=')[1]); const now = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE sessions SET expires_at=? WHERE id=?').run(now + 3600, sid); // an hour left of 365 days
  const m = await call(jar, 'GET', '/api/wallet'); assert.equal(m.status, 200); assert.ok(db.prepare('SELECT expires_at e FROM sessions WHERE id=?').get(sid).e > now + 86400 * 364, 'session slid forward'); assert.match(jar.set, /Max-Age=31536000/, 'cookie lifetime refreshed too');
  db.prepare('UPDATE sessions SET expires_at=? WHERE id=?').run(now - 5, sid);
  const x = await call(jar, 'GET', '/api/wallet'); assert.equal(x.status, 401); assert.equal(x.data.code, 'session');
});
