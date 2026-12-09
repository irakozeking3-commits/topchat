'use strict';
// Integration tests for uploads, stories, AI, MTN/Airtel payments, marketplace, ads, wallet, password reset — against fake provider servers.
process.env.DATABASE_FILE = ':memory:'; process.env.SIGNUP_LIMIT_PER_HOUR = '1000';
process.env.TOPCHAT_ADMIN_EMAIL = 'owner@example.test'; process.env.TOPCHAT_ADMIN_PASSWORD = 'Str0ng!Passphrase#42';
const test = require('node:test'); const assert = require('node:assert/strict'); const http = require('node:http');
const D = { country: 'RW', gender: 'female', birth_year: 1995, birth_month: 6 };
const stub = { files: new Set(), mtn: {}, air: {}, mtnReq: {}, gemini: [], mail: [], disb: {}, disbStatus: 'PENDING' };
const provider = http.createServer((req, res) => {
  const chunks = []; req.on('data', (d) => chunks.push(d)); req.on('end', () => {
    const body = Buffer.concat(chunks).toString(); const u = new URL(req.url, 'http://x'); const p = u.pathname; const j = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (p === '/storage/v1/bucket') return j({ name: 'b' });
    if (p.startsWith('/storage/v1/object/upload/sign/') && req.method === 'POST') return j({ url: p + '?token=tok123' });
    if (p.startsWith('/storage/v1/object/upload/sign/') && req.method === 'PUT') { stub.files.add(p.replace('/upload/sign/', '/public/')); return j({ Key: 'ok' }); }
    if (p.startsWith('/storage/v1/object/public/')) { if (!stub.files.has(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-length': '1234' }); return res.end(req.method === 'HEAD' ? undefined : 'x'); }
    if (p === '/collection/token/') return j({ access_token: 'mtn-tok', expires_in: 3600 });
    if (p === '/collection/v1_0/requesttopay') { const o = JSON.parse(body); stub.mtnReq[req.headers['x-reference-id']] = o; res.writeHead(202); return res.end(); }
    if (p.startsWith('/collection/v1_0/requesttopay/')) { const id = p.split('/').pop(); const o = stub.mtnReq[id] || {}; return j({ status: stub.mtn[id] || 'PENDING', amount: stub.mtn[id + ':amount'] || o.amount, currency: o.currency }); }
    if (p === '/disbursement/token/') return j({ access_token: 'disb-tok', expires_in: 3600 });
    if (p === '/disbursement/v1_0/transfer') { stub.disb[req.headers['x-reference-id']] = JSON.parse(body); res.writeHead(202); return res.end(); }
    if (p.startsWith('/disbursement/v1_0/transfer/')) return j({ status: stub.disbStatus });
    if (p === '/auth/oauth2/token') return j({ access_token: 'air-tok', expires_in: 3600 });
    if (p === '/merchant/v2/payments/') return j({ status: { success: true, code: '200' } });
    if (p.startsWith('/standard/v1/payments/')) return j({ data: { transaction: { status: stub.air[p.split('/').pop()] || 'TIP' } } });
    if (p === '/openai/v1/chat/completions') { stub.gemini.push({ key: String(req.headers.authorization || '').replace('Bearer ', ''), body: JSON.parse(body) }); return j({ choices: [{ message: { content: '1. A nice caption' } }] }); }
    if (p === '/emails') { stub.mail.push(JSON.parse(body)); return j({ id: 'm1' }); }
    res.writeHead(404); res.end();
  });
});
let base, server, db, A;
test.before(async () => {
  await new Promise((r) => provider.listen(0, '127.0.0.1', r)); const pb = `http://127.0.0.1:${provider.address().port}`;
  // database transport is chosen before the storage stub takes over SUPABASE_URL: sqlite by default, or the REST harness (scripts/test-rest.js)
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) { process.env.SUPABASE_DB_URL = process.env.SUPABASE_URL; process.env.SUPABASE_DB_KEY = process.env.SUPABASE_SECRET_KEY; } else process.env.TOPCHAT_DB = 'sqlite';
  delete process.env.SUPABASE_SECRET_KEY;
  Object.assign(process.env, { SUPABASE_URL: pb, SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_BUCKET: 'tb', GROQ_API_KEY: 'fake-groq', GROQ_MODEL: 'test-model', GROQ_BASE_URL: pb,
    MTN_DISB_SUBSCRIPTION_KEY: 's', MTN_DISB_API_USER: 'u', MTN_DISB_API_KEY: 'k', MTN_DISB_BASE_URL: pb, MTN_SUBSCRIPTION_KEY: 's', MTN_API_USER: 'u', MTN_API_KEY: 'k', MTN_BASE_URL: pb, MTN_TARGET_ENV: 'sandbox', MTN_CURRENCY: 'RWF',
    AIRTEL_CLIENT_ID: 'c', AIRTEL_CLIENT_SECRET: 's', AIRTEL_BASE_URL: pb, AIRTEL_COUNTRY: 'RW', AIRTEL_CURRENCY: 'RWF', RESEND_API_KEY: 'r', EMAIL_FROM: 'a@b.co', EMAIL_API_BASE: pb, PUBLIC_URL: 'https://topchat.test' });
  server = require('../server').server; A = require('../lib/auth'); db = require('../lib/db');
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.closeAllConnections(); server.close(); provider.close(); setTimeout(() => process.exit(0), 300); });
class Client {
  constructor(cookieName = 'tc_session') { this.jar = ''; }
  async req(method, url, body, extra = {}) {
    const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json', cookie: this.jar, ...extra }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) { const [kv] = sc.split(';'); this.jar = kv.endsWith('=') ? '' : kv; }
    let data = null; try { data = await r.json(); } catch { /* */ } return { status: r.status, data };
  }
  get(u, e) { return this.req('GET', u, null, e); } post(u, b, e) { return this.req('POST', u, b || {}, e); } del(u) { return this.req('DELETE', u); } patch(u, b) { return this.req('PATCH', u, b); }
}
const signup = async (name) => { const c = new Client(); const r = await c.post('/api/auth/signup', { ...D, email: `${name}@example.test`, username: name, full_name: name.toUpperCase(), password: 'password123', accept_terms: true }); assert.equal(r.status, 200, JSON.stringify(r.data)); c.id = r.data.user.id; db.prepare('UPDATE users SET created_at=created_at-86400 WHERE id=?').run(c.id); return c; };
const upload = async (c, kind = 'image', mime = 'image/jpeg', size = 5000) => {
  const s = await c.post('/api/uploads/sign', { kind, mime, size, name: 'f' }); assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal((await fetch(s.data.upload_url, { method: 'PUT', body: 'x' })).status, 200);
  const d = await c.post(`/api/uploads/${s.data.media_id}/confirm`); assert.equal(d.status, 200, JSON.stringify(d.data)); return s.data.media_id;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let admin;
async function adminLogin() {
  if (admin) return admin; db.prepare("UPDATE users SET must_change_password=0 WHERE role='admin'").run(); const ad = new Client(); await ad.post('/api/tc/login', { email: 'owner@example.test', password: 'Str0ng!Passphrase#42' });
  const { secret } = (await ad.post('/api/tc/mfa/enroll')).data; assert.equal((await ad.post('/api/tc/mfa/verify', { code: A.totpAt(secret, Math.floor(Date.now() / 30000)) })).status, 200); return (admin = ad);
}
const pay = async (c, purpose, ref, provider, phone, outcome) => {
  const r = await c.post('/api/payments', { purpose, ref_id: ref, provider, phone }); assert.equal(r.status, 200, JSON.stringify(r.data));
  const id = r.data.payment.id; if (outcome) (provider === 'mtn' ? stub.mtn : stub.air)[id] = outcome; return { id, r };
};
const settle = async (c, id) => { for (let i = 0; i < 4; i++) { await wait(2200); const r = await c.get('/api/payments/' + id); if (r.data.payment.status !== 'pending') return r.data.payment; } return (await c.get('/api/payments/' + id)).data.payment; };


const mkCreator = async (name) => { const c = await signup(name); return c; };
const kitOf = () => require('../server').kit;
const dayAgo = (n) => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);

test('finance: 65/35 ad revenue, monetized-only creator shares, equal private owner wallets, automatic payouts, audit invariants', async () => {
  const kit = kitOf(); const fin = kit.fin; const U = 1e6;
  const adv = await signup('fadv'); const c1 = await signup('fcreator1'); const c2 = await signup('fcreator2'); const v1 = await signup('fview1'); const v2 = await signup('fview2'); const v3 = await signup('fview3');
  const ad1 = await adminLogin(); const a1 = db.prepare("SELECT id FROM users WHERE role='admin'").get().id;
  const second = await signup('ownertwo'); db.prepare("UPDATE users SET role='admin' WHERE id=?").run(second.id); // two owners
  assert.deepEqual(fin.owners().sort((a, b) => a - b), [a1, second.id].sort((a, b) => a - b));
  // monetization: creator 1 is monetized, creator 2 is not
  db.prepare("INSERT INTO monetization_applications(user_id,status,followers,likes,applied_at) VALUES (?, 'approved', 0, 0, unixepoch())").run(c1.id);
  // advertiser pays a campaign (server-verified payment) -> money sits in the campaign escrow
  const im = await upload(adv); const cr = await adv.post('/api/ads/campaigns', { format: 'image', media_id: im, title: 'Split test', link_url: 'https://shop.example', target_views: 1000, placements: ['feed'] }); assert.equal(cr.status, 200); const cid = cr.data.campaign.id; assert.equal(cr.data.campaign.status, 'approved');
  const { id: payId } = await pay(adv, 'ad', cid, 'mtn', '0788123456', 'SUCCESSFUL'); assert.equal((await settle(adv, payId)).status, 'success');
  assert.equal(fin.bal('escrow:ad:' + cid), 1450 * U, 'whole payment held for the campaign'); assert.equal(fin.bal('ext:in'), -1450 * U);
  // 100 valid views happened two days ago (billable events), and posts got valid views that day
  const old = Math.floor(Date.now() / 1000) - 2 * 86400;
  for (let i = 0; i < 100; i++) db.prepare('INSERT INTO ad_events(campaign_id,user_id,nonce,event,ip_hash,billable,created_at) VALUES (?,?,?,?,?,1,?)').run(cid, v1.id, 'n' + i, 'impression', 'h', old);
  db.prepare('UPDATE ad_campaigns SET valid_views=100 WHERE id=?').run(cid);
  const p1 = (await c1.post('/api/posts', { body: 'monetized creator post' })).data.post, p2 = (await c2.post('/api/posts', { body: 'unmonetized creator post' })).data.post;
  const day = dayAgo(2); for (const v of [v1, v2, v3]) db.prepare('INSERT INTO post_views(post_id,viewer_id,day) VALUES (?,?,?)').run(p1.id, v.id, day); db.prepare('INSERT INTO post_views(post_id,viewer_id,day) VALUES (?,?,?)').run(p2.id, v1.id, day);
  const r = await fin.settle(true); assert.equal(r.ran, true, JSON.stringify(r));
  // 100 views x 1.45 RWF = 145 RWF: 65% pool = 94.25, 35% to owners = 50.75 (25.375 each)
  assert.equal(fin.bal('escrow:ad:' + cid), 1305 * U, 'only valid views are released'); 
  const ownersAfterRev = [a1, second.id].map((i) => fin.bal('owner:' + i)); assert.equal(Math.abs(ownersAfterRev[0] - ownersAfterRev[1]) <= 2, true, 'owners get equal parts');
  // pool shared by valid views: 3 of 4 views are the monetized creator's, 1 of 4 is not monetized -> goes to the owners
  assert.equal(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE user_id=? AND ref LIKE 'adshare:%'").get(c1.id).n, 70, 'creator 1 receives whole RWF from 70.6875');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_ledger WHERE user_id=? AND ref LIKE 'adshare:%'").get(c2.id).n, 0, 'non-monetized creators receive nothing');
  assert.equal(Math.floor((ownersAfterRev[0] + ownersAfterRev[1]) / 1000) , Math.floor((50.75e6 + 23.5625e6) / 1000), 'owners: 35% plus the unmonetized share');
  assert.equal(fin.bal('pool:creators'), 0, 'whole pool was shared'); const aud = fin.audit(); assert.equal(aud.ok, true, JSON.stringify(aud.checks.filter((x) => !x.ok)));
  const again = fin.bal('owner:' + a1); await fin.settle(true); assert.equal(fin.bal('owner:' + a1), again, 'settlement is idempotent');
  // admin dashboard: pool figures, owner sees only the own wallet
  const f = (await ad1.get('/api/tc/finance')).data; assert.equal(f.creators.share_percent, 65); assert.equal(f.creators.within_pool, true); assert.equal(f.audit.ok, true);
  const w1 = (await ad1.get('/api/tc/owner/wallet')).data; assert.equal(w1.balance_rwf, Math.floor(fin.bal('owner:' + a1) / U)); assert.equal(JSON.stringify(w1).includes('owner:' + second.id), false, 'no trace of the other owner');
  assert.equal((await c1.get('/api/tc/owner/wallet')).status, 401, 'creators cannot open owner wallets'); assert.equal((await c1.post('/api/tc/owner/withdraw', { amount_rwf: 10 })).status, 401);
  // owner withdrawal: needs password + authenticator code; paid automatically; moves only the signed-in owner's money
  db.prepare("INSERT INTO platform_settings(key,value) VALUES ('min_owner_withdrawal_rwf','10') ON CONFLICT(key) DO UPDATE SET value='10'").run();
  const other = fin.bal('owner:' + second.id); const bad = await ad1.post('/api/tc/owner/withdraw', { amount_rwf: 20, method: 'mtn_momo', details: { phone: '0788123456' }, password: 'wrong', code: '000000' }); assert.equal(bad.status, 403);
  const secret = db.prepare('SELECT totp_secret s FROM users WHERE id=?').get(a1).s; const code = A.totpAt(secret, Math.floor(Date.now() / 30000));
  const big = await ad1.post('/api/tc/owner/withdraw', { amount_rwf: 99999, method: 'mtn_momo', details: { phone: '0788123456' }, password: 'Str0ng!Passphrase#42', code }); assert.equal(big.status, 400, 'cannot exceed own balance');
  const wd = await ad1.post('/api/tc/owner/withdraw', { amount_rwf: 20, method: 'mtn_momo', details: { phone: '0788123456' }, password: 'Str0ng!Passphrase#42', code }); assert.equal(wd.status, 200, JSON.stringify(wd.data));
  assert.equal(fin.bal('owner:' + second.id), other, 'the other owner is untouched'); assert.equal(fin.bal('hold:payout:' + wd.data.payout_id), 20 * U);
  await wait(400); stub.disbStatus = 'SUCCESSFUL'; db.prepare("UPDATE payouts SET next_run_at=0 WHERE id=?").run(wd.data.payout_id); kit.payouts.kick(); await wait(600);
  assert.equal(db.prepare('SELECT status FROM payouts WHERE id=?').get(wd.data.payout_id).status, 'paid'); assert.equal(fin.bal('hold:payout:' + wd.data.payout_id), 0); assert.equal(fin.bal('ext:out'), 20 * U);
  // creator withdrawal: only the creator's own wallet, wrong password = 403, failed payout returns the money
  db.prepare("INSERT INTO platform_settings(key,value) VALUES ('min_withdrawal_rwf','50') ON CONFLICT(key) DO UPDATE SET value='50'").run();
  const WD = (o) => ({ method: 'mtn_momo', details: { phone: '0788123456' }, password: 'password123', ...o });
  assert.equal((await c2.post('/api/wallet/withdraw', WD({ amount: 60 }))).status, 403, 'not monetized and no shop: nothing to withdraw');
  assert.equal((await c1.post('/api/wallet/withdraw', WD({ amount: 60, password: 'nope-nope' }))).status, 403);
  stub.disbStatus = 'FAILED'; const cw = await c1.post('/api/wallet/withdraw', WD({ amount: 60 })); assert.equal(cw.status, 200, JSON.stringify(cw.data)); assert.equal((await c1.get('/api/wallet')).data.balance_rwf, 10);
  await wait(400); db.prepare("UPDATE payouts SET next_run_at=0 WHERE id=?").run(cw.data.payout_id); kit.payouts.kick(); await wait(600);
  assert.equal(db.prepare('SELECT status FROM payouts WHERE id=?').get(cw.data.payout_id).status, 'failed'); assert.equal((await c1.get('/api/wallet')).data.balance_rwf, 70, 'a failed payout is returned to the wallet');
  assert.equal(fin.audit().ok, true, JSON.stringify(fin.audit().checks.filter((x) => !x.ok)));
  // verified payments and fees go to the owners in equal parts
  const before = [a1, second.id].map((i) => fin.bal('owner:' + i)); kit.fin.revenue('ver:test', 'verified_payment', 101); const afterB = [a1, second.id].map((i) => fin.bal('owner:' + i));
  assert.equal(afterB[0] + afterB[1] - before[0] - before[1], 101 * U); assert.equal(Math.abs((afterB[0] - before[0]) - (afterB[1] - before[1])) <= 1, true);
  assert.equal(fin.audit().ok, true);
});

test('views: video counts only after 5 seconds, image after 1.5 s, once per viewer per day, never the author; view count shown on the post', async () => {
  const a = await signup('vauthor'); const v = await signup('vviewer'); const p = (await a.post('/api/posts', { body: 'hello' })).data.post;
  assert.equal((await v.post(`/api/posts/${p.id}/view`, { phase: 'count' })).data.counted, false, 'cannot count without a start');
  await v.post(`/api/posts/${p.id}/view`, { phase: 'start' }); assert.equal((await v.post(`/api/posts/${p.id}/view`, { phase: 'count' })).data.counted, true);
  assert.equal((await v.post(`/api/posts/${p.id}/view`, { phase: 'count' })).data.counted, false, 'once per day'); assert.equal((await a.post(`/api/posts/${p.id}/view`, { phase: 'start' })).status, 200);
  assert.equal((await a.post(`/api/posts/${p.id}/view`, { phase: 'count' })).data.counted !== true, true, 'author views do not count');
  const one = (await v.get('/api/posts/' + p.id)).data; assert.equal((one.post || one).views, 1);
  const crId = a.id; const mid = Number(db.prepare("INSERT INTO media(user_id,kind,path,url,mime,size,status) VALUES (?,?,?,?,?,?,'ready')").run(crId, 'video', 'q/v1', 'https://x.test/v1', 'video/mp4', 1000).lastInsertRowid);
  const vp = (await a.post('/api/posts', { body: 'video', media_id: mid })).data.post; await v.post(`/api/posts/${vp.id}/view`, { phase: 'start' });
  assert.equal((await v.post(`/api/posts/${vp.id}/view`, { phase: 'count' })).data.counted, false, 'video: too early (needs 5 s)');
  db.prepare('UPDATE post_view_starts SET started_at=started_at-6 WHERE post_id=?').run(vp.id); assert.equal((await v.post(`/api/posts/${vp.id}/view`, { phase: 'count' })).data.counted, true, 'video counted after 5 s');
  const an = (await a.get('/api/creator/analytics?days=7')).data; assert.equal(an.totals.views >= 2, true); assert.equal(an.top.length >= 1, true); assert.equal(an.series.views.length, 7);
});

test('password reset needs no administrator: recovery codes (no email provider) and email links', async () => {
  const u = await signup('recover'); const out = new Client();
  assert.equal((await u.post('/api/me/recovery-codes', { password: 'wrong' })).status, 403); const rc = await u.post('/api/me/recovery-codes', { password: 'password123' }); assert.equal(rc.status, 200); assert.equal(rc.data.codes.length, 8);
  const f = await out.post('/api/auth/forgot', { identifier: 'nobody-x' }); assert.equal(f.status, 200);
  assert.equal((await out.post('/api/auth/reset-with-code', { identifier: 'recover', code: 'aaaaa-bbbbb-ccccc', password: 'brand-new-pass-77' })).status, 400);
  assert.equal((await out.post('/api/auth/reset-with-code', { identifier: 'recover', code: rc.data.codes[0], password: 'brand-new-pass-77' })).status, 200);
  assert.equal((await out.post('/api/auth/reset-with-code', { identifier: 'recover', code: rc.data.codes[0], password: 'another-pass-8888' })).status, 400, 'each code works once');
  assert.equal((await new Client().post('/api/auth/login', { identifier: 'recover', password: 'brand-new-pass-77' })).status, 200);
});

test('ads need no administrator: auto-approved, payment verified by the server, then live', async () => {
  const adv = await signup('autoadv'); const im = await upload(adv); const cr = await adv.post('/api/ads/campaigns', { format: 'image', media_id: im, title: 'Auto', link_url: 'https://shop.example', target_views: 1000, placements: ['feed'] });
  assert.equal(cr.data.campaign.status, 'approved'); const { id } = await pay(adv, 'ad', cr.data.campaign.id, 'mtn', '0788123456', 'SUCCESSFUL'); assert.equal((await settle(adv, id)).status, 'success');
  assert.equal((await adv.get('/api/ads/campaigns/' + cr.data.campaign.id)).data.campaign.status, 'active');
});
