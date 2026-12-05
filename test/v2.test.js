'use strict';
// Integration tests for messaging v2, story interactions, reposts, appearance/backgrounds (in-memory DB, no external services).
process.env.DATABASE_FILE = ':memory:'; process.env.SIGNUP_LIMIT_PER_HOUR = '1000';
const test = require('node:test'); const assert = require('node:assert/strict');
let base, server, db;
test.before(async () => { server = require('../server').server; db = require('../lib/db'); await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
const D = { country: 'RW', gender: 'female', birth_year: 1995, birth_month: 6 };
test.after(() => { server.closeAllConnections(); server.close(); setTimeout(() => process.exit(0), 300); });
class C { constructor() { this.jar = ''; }
  async req(method, url, body) { const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json', cookie: this.jar }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) { const [kv] = sc.split(';'); this.jar = kv.endsWith('=') ? '' : kv; } let data = null; try { data = await r.json(); } catch { /* */ } return { status: r.status, data }; }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b || {}); } del(u) { return this.req('DELETE', u); } put(u, b) { return this.req('PUT', u, b); } patch(u, b) { return this.req('PATCH', u, b); } }
const mk = async (n) => { const c = new C(); const r = await c.post('/api/auth/signup', { ...D, email: `${n}@example.test`, username: n, full_name: n, password: 'password123', accept_terms: true }); assert.equal(r.status, 200, JSON.stringify(r.data)); c.id = db.prepare('SELECT id FROM users WHERE username=?').get(n).id; return c; };
const uid = (n) => db.prepare('SELECT id FROM users WHERE username=?').get(n).id;

test('messaging: request flow, reactions, unsend, non-member isolation, groups', async () => {
  const a = await mk('ann'), b = await mk('ben'), c = await mk('cat'), d = await mk('dan');
  const conv = (await a.post('/api/conversations', { username: 'ben' })).data.conversation;
  const m1 = await a.post(`/api/conversations/${conv.id}/messages`, { body: 'hi ben', client_id: 'x1' }); assert.equal(m1.status, 200);
  const dup = await a.post(`/api/conversations/${conv.id}/messages`, { body: 'hi ben', client_id: 'x1' }); assert.equal(dup.data.message.id, m1.data.message.id, 'client_id is idempotent');
  assert.equal((await b.get('/api/conversations?folder=requests')).data.conversations.length >= 1, true, 'lands in requests');
  for (const t of ['2', '3']) assert.equal((await a.post(`/api/conversations/${conv.id}/messages`, { body: 'again ' + t })).status, 200);
  assert.equal((await a.post(`/api/conversations/${conv.id}/messages`, { body: 'fourth' })).status === 200, false, 'sender limited until accepted');
  assert.equal((await b.post(`/api/conversations/${conv.id}/accept`)).status, 200);
  assert.equal((await a.post(`/api/conversations/${conv.id}/messages`, { body: 'now ok' })).status, 200);
  assert.equal((await b.post(`/api/messages/${m1.data.message.id}/react`, { emoji: '❤️' })).status, 200);
  assert.equal((await b.post(`/api/messages/${m1.data.message.id}/react`, { emoji: '💩x' })).status, 400, 'unsupported reaction');
  assert.equal((await c.get(`/api/conversations/${conv.id}/messages`)).status, 404, 'non-member 404');
  assert.equal((await c.post(`/api/messages/${m1.data.message.id}/react`, { emoji: '❤️' })).status, 404);
  assert.equal((await b.del(`/api/messages/${m1.data.message.id}`)).status === 200, false, 'only sender may unsend');
  assert.equal((await a.del(`/api/messages/${m1.data.message.id}`)).status, 200);
  assert.equal(db.prepare('SELECT body FROM messages WHERE id=?').get(m1.data.message.id).body || '', '', 'unsend erases content');
  const g = await a.post('/api/groups', { title: 'Team', usernames: ['ben', 'cat'] }); assert.equal(g.status, 200, JSON.stringify(g.data));
  const gid = g.data.conversation.id; assert.equal((await c.post(`/api/conversations/${gid}/messages`, { body: 'hello team' })).status, 200);
  assert.equal((await d.get(`/api/conversations/${gid}/messages`)).status, 404);
  assert.equal((await b.post(`/api/conversations/${gid}/members`, { usernames: ['dan'] })).status === 200, false, 'non-admin cannot add');
});

test('stories: like, comment, privacy, highlights survive expiry', async () => {
  const o = await mk('olly'), v = await mk('vic'), x = await mk('xena');
  const s = await o.post('/api/stories', { caption: 'hello', bg: 'g1' }); assert.equal(s.status, 200, JSON.stringify(s.data)); const sid = s.data.story_id;
  assert.equal((await v.post(`/api/stories/${sid}/like`)).status, 200); await v.post(`/api/stories/${sid}/like`);
  assert.equal((await o.get(`/api/stories/${sid}/likes`)).data.likes.length, 1, 'like is not duplicated');
  assert.equal((await v.del(`/api/stories/${sid}/like`)).status, 200); assert.equal((await o.get(`/api/stories/${sid}/likes`)).data.likes.length, 0);
  assert.equal((await v.post(`/api/stories/${sid}/comments`, { body: 'nice' })).status, 200);
  assert.equal((await o.get(`/api/stories/${sid}/comments`)).data.comments.length, 1);
  assert.equal((await x.get(`/api/stories/${sid}/comments`)).status === 200 && (await x.get(`/api/stories/${sid}/comments`)).data.comments.length === 1, false, 'strangers cannot read replies');
  const hl = await o.post('/api/highlights', { title: 'Best', story_ids: [sid] }); assert.equal(hl.status, 200, JSON.stringify(hl.data));
  db.prepare("UPDATE stories SET expires_at = unixepoch() - 3600 WHERE id=?").run(sid);
  const got = await v.get(`/api/highlights/${hl.data.highlight ? hl.data.highlight.id : hl.data.id}`); assert.equal(got.status, 200); assert.equal(got.data.stories.length, 1, 'highlight outlives 24h expiry');
});

test('reposts: rules', async () => {
  const au = await mk('rita'), fan = await mk('fred');
  const post = (uidv, extra = '') => db.prepare("INSERT INTO posts(user_id,body,image_url,media_kind) VALUES (?,?,?,?)").run(uidv, 'cap' + extra, 'https://x/y.jpg', 'image').lastInsertRowid;
  const pid = post(au.id); const txt = db.prepare("INSERT INTO posts(user_id,body) VALUES (?,?)").run(au.id, 'text').lastInsertRowid;
  assert.equal((await au.post(`/api/posts/${pid}/repost`, {})).status, 400, 'cannot repost own');
  assert.equal((await fan.post(`/api/posts/${txt}/repost`, {})).status, 400, 'text-only not repostable');
  assert.equal((await fan.post(`/api/posts/${pid}/repost`, { caption: 'wow' })).status, 200);
  assert.equal((await fan.post(`/api/posts/${pid}/repost`, {})).status, 409, 'duplicate');
  assert.equal((await au.post(`/api/posts/${pid}/repost-setting`, { allow: false })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM reposts WHERE post_id=?').get(pid).n, 0, 'disabling removes reposts');
  assert.equal((await fan.post(`/api/posts/${pid}/repost`, {})).status, 403);
});

test('appearance and backgrounds are validated', async () => {
  const u = await mk('thea'); const BG = require('../public/bgcatalog.js');
  assert.ok(BG.ids.length >= 30 && new Set(BG.ids).size === BG.ids.length, 'unique catalog ids');
  assert.equal((await u.put('/api/me/appearance', { theme_id: 'emerald' })).status, 200);
  assert.equal((await u.put('/api/me/appearance', { theme_id: 'hacker<script>' })).status, 400);
  assert.equal((await u.put('/api/me/appearance', { accent: 'red' })).status, 400);
  assert.equal((await u.put('/api/me/appearance', { accent: '#10b981' })).status, 200);
  for (const id of ['sunset-sea', 'spotlight', 'live-stars']) assert.equal((await u.patch('/api/me/prefs', { bg_kind: 'preset', bg_value: id })).status, 200, id);
  assert.equal((await u.patch('/api/me/prefs', { bg_kind: 'preset', bg_value: 'nope"}body{' })).status, 400);
  assert.equal((await u.patch('/api/me/prefs', { bg_kind: 'solid', bg_value: 'javascript:1' })).status, 400);
  assert.equal((await u.put('/api/me/appearance', { bg_intensity: 60, bg_motion: 0, bg_tint: '#ff00aa' })).status, 200);
  const ap = (await u.get('/api/me/appearance')).data.appearance; assert.equal(ap.bg_intensity, 60); assert.equal(ap.bg_motion, 0); assert.equal(ap.bg_tint, '#ff00aa');
  assert.equal((await u.put('/api/me/appearance', { bg_intensity: 5 })).status, 400); assert.equal((await u.put('/api/me/appearance', { bg_tint: 'url(x)' })).status, 400);
  assert.equal((await u.patch('/api/me/prefs', { bg_kind: 'device', bg_value: '' })).status, 200);
  assert.equal((await u.del('/api/me/appearance')).status, 200);
});

test('admin: forced password change and no public admin signup', async () => {
  const r = await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json' }, body: JSON.stringify({ ...D, email: 'adm@example.test', username: 'adm', full_name: 'a', password: 'password123', accept_terms: true, role: 'admin', is_owner: 1 }) });
  assert.equal(r.status, 200); assert.equal(db.prepare('SELECT role, is_owner FROM users WHERE username=?').get('adm').role, 'user'); assert.equal(db.prepare('SELECT is_owner FROM users WHERE username=?').get('adm').is_owner || 0, 0);
  const s = await fetch(base + '/api/tc/setup', { method: 'POST', headers: { 'X-Requested-With': 'topchat', 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'adm@example.test', code: 'wrong', password: 'Another!Strong#Pass99' }) });
  assert.ok([400, 401, 403, 404].includes(s.status), 'setup rejects without a valid code: ' + s.status);
});

test('communities: create, membership rules, posting permissions, moderation, privacy', async () => {
  const o = await mk('own'), m1 = await mk('mem1'), m2 = await mk('mem2'), x = await mk('outsider');
  const cr = await o.post('/api/communities', { name: 'Kigali Devs', slug: 'kigali-devs', description: 'Code', category: 'Technology', privacy: 'public', tags: 'js, Node' }); assert.equal(cr.status, 200, JSON.stringify(cr.data));
  assert.equal((await o.post('/api/communities', { name: 'Dup', slug: 'kigali-devs' })).status, 409, 'unique url');
  assert.equal((await o.post('/api/communities', { name: 'Bad', slug: 'a' })).status, 400);
  assert.equal(cr.data.community.me.role, 'owner'); assert.deepEqual(cr.data.community.tags, ['js', 'node']);
  assert.equal((await m1.post('/api/communities/kigali-devs/join')).data.status, 'active');
  assert.equal((await m1.get('/api/communities/kigali-devs')).data.community.member_count, 2);
  assert.equal((await m1.patch('/api/communities/kigali-devs', { privacy: 'private' })).status, 403, 'member cannot edit');
  assert.equal((await o.patch('/api/communities/kigali-devs', { description: 'New', rules: '1. Be kind' })).status, 200);
  // posting
  const p = await m1.post('/api/communities/kigali-devs/posts', { kind: 'text', body: 'Hello #js @own' }); assert.equal(p.status, 200); const pid = p.data.post.id;
  assert.equal((await m1.post('/api/communities/kigali-devs/posts', { kind: 'announcement', body: 'x' })).status, 403, 'only mods announce');
  assert.equal((await m1.post('/api/communities/kigali-devs/posts', { kind: 'poll', body: 'Pick', options: ['a'] })).status, 400);
  const poll = await o.post('/api/communities/kigali-devs/posts', { kind: 'poll', body: 'Tabs or spaces?', options: ['Tabs', 'Spaces'] }); assert.equal(poll.status, 200);
  assert.equal((await m1.post(`/api/community-posts/${poll.data.post.id}/vote`, { option: 1 })).data.poll.total, 1);
  assert.equal((await x.post(`/api/community-posts/${pid}/like`)).status, 403, 'non-member cannot like'); assert.equal((await m1.post(`/api/community-posts/${pid}/like`)).status, 200);
  assert.equal((await o.post(`/api/community-posts/${pid}/comments`, { body: 'welcome' })).status, 200);
  assert.equal((await m1.get('/api/communities/kigali-devs/posts?q=Hello')).data.posts.length, 1, 'search in community');
  assert.equal((await m1.post(`/api/community-posts/${pid}/pin`)).status, 403); assert.equal((await o.post(`/api/community-posts/${pid}/pin`)).status, 200);
  assert.equal((await o.get('/api/communities/kigali-devs/posts')).data.posts[0].id, pid, 'pinned first');
  // repost into another community with attribution
  const c2 = await x.post('/api/communities', { name: 'Other', slug: 'other-hub', category: 'Other' }); assert.equal(c2.status, 200);
  const rp = await x.post('/api/communities/other-hub/posts', { repost_of: pid }); assert.equal(rp.status, 200); assert.equal(rp.data.post.repost.author.username, 'mem1');
  assert.equal((await x.post('/api/communities/other-hub/posts', { repost_of: pid })).status, 409, 'no duplicate repost');
  // reports & moderation
  assert.equal((await m2.post('/api/communities/kigali-devs/join')).status, 200); assert.equal((await m2.post(`/api/community-posts/${pid}/report`, { reason: 'spam' })).status, 200);
  assert.equal((await m2.get('/api/communities/kigali-devs/reports')).status, 403); const rep = (await o.get('/api/communities/kigali-devs/reports')).data.reports; assert.equal(rep.length, 1);
  assert.equal((await o.post(`/api/communities/kigali-devs/reports/${rep[0].id}`, { action: 'remove' })).status, 200); assert.equal((await m2.get(`/api/community-posts/${pid}`)).status, 404, 'removed post gone');
  // moderators, ban
  const uid2 = db.prepare("SELECT id FROM users WHERE username='mem2'").get().id; assert.equal((await m1.post(`/api/communities/kigali-devs/members/${uid2}/role`, { role: 'mod' })).status, 403);
  assert.equal((await o.post(`/api/communities/kigali-devs/members/${uid2}/role`, { role: 'mod' })).status, 200);
  const uid1 = db.prepare("SELECT id FROM users WHERE username='mem1'").get().id; assert.equal((await m2.post(`/api/communities/kigali-devs/members/${uid1}/ban`)).status, 200, 'mod can ban member');
  assert.equal((await m1.post('/api/communities/kigali-devs/join')).status, 403, 'banned cannot rejoin'); assert.equal((await m1.post('/api/communities/kigali-devs/posts', { body: 'x' })).status, 403);
  const own = db.prepare("SELECT id FROM users WHERE username='own'").get().id; assert.equal((await m2.post(`/api/communities/kigali-devs/members/${own}/ban`)).status, 403, 'mod cannot ban owner');
  // private community + approval flow
  await o.post('/api/communities', { name: 'Secret', slug: 'secret-club', privacy: 'private', require_approval: true });
  assert.equal((await x.get('/api/communities/secret-club/posts')).status, 403); assert.equal((await x.get('/api/communities?tab=popular&q=Secret')).data.communities.length, 0, 'private hidden from discovery');
  assert.equal((await x.post('/api/communities/secret-club/join')).data.status, 'pending'); assert.equal((await x.get('/api/communities/secret-club/posts')).status, 403, 'pending cannot read');
  const xid = db.prepare("SELECT id FROM users WHERE username='outsider'").get().id; assert.equal((await m2.post(`/api/communities/secret-club/members/${xid}/approve`)).status, 403, 'non-member cannot approve');
  assert.equal((await o.post(`/api/communities/secret-club/members/${xid}/approve`)).status, 200); assert.equal((await x.get('/api/communities/secret-club/posts')).status, 200);
  const pend = await x.post('/api/communities/secret-club/posts', { body: 'needs approval' }); assert.equal(pend.data.pending, true);
  assert.equal((await x.get('/api/communities/secret-club/posts')).data.posts.length, 0); assert.equal((await o.get('/api/communities/secret-club/queue')).data.posts.length, 1);
  assert.equal((await o.post(`/api/community-posts/${pend.data.post.id}/approve`)).status, 200); assert.equal((await x.get('/api/communities/secret-club/posts')).data.posts.length, 1);
  assert.equal((await x.post('/api/communities/secret-club/share', { usernames: ['own'] })).status, 200, 'member shares via chat');
  assert.equal((await m2.post('/api/communities/secret-club/share', { usernames: ['own'] })).status, 403, 'non-member cannot share private');
  const an = (await o.get('/api/communities/kigali-devs/analytics')).data; assert.ok(an.members >= 2 && an.posts >= 1);
  assert.equal((await o.del('/api/communities/other-hub')).status, 403); assert.equal((await x.del('/api/communities/other-hub')).status, 200);
});

test('payments: new methods are honest about configuration, bank transfer needs admin confirmation', async () => {
  const u = await mk('payer'); const m = (await u.get('/api/payment-methods')).data;
  assert.deepEqual(m.methods.map((x) => x.id), ['mtn', 'airtel', 'paypal', 'stripe', 'flutterwave', 'bank']); assert.ok(m.methods.every((x) => x.configured === false), 'nothing configured without keys');
  for (const prov of ['paypal', 'stripe', 'flutterwave', 'bank']) assert.equal((await u.post('/api/payments/start', { purpose: 'tip', ref_id: 1, provider: prov })).status, 503, prov + ' refuses when not configured');
  assert.equal((await u.post('/api/payments/start', { purpose: 'tip', ref_id: 1, provider: 'cash' })).status, 400);
});


test('marketplace: category tree with real counts, brand/shop search, filters, sorting, related products, offers', async () => {
  db.prepare("UPDATE platform_settings SET value='1' WHERE key='marketplace_enabled'").run();
  const s = await mk('vendor'), b = await mk('shopper');
  assert.equal((await s.post('/api/market/shops', { name: 'Kigali Gadgets', location: 'Kigali' })).status, 200);
  const tree = (await b.get('/api/market/categories')).data.categories; const names = tree.map((x) => x.name);
  for (const n of ['Electronics', 'Phones and Accessories', 'Computers and Technology', 'Fashion and Clothing', 'Shoes and Bags', 'Home and Furniture', 'Vehicles', 'Property and Real Estate', 'Beauty and Personal Care', 'Health and Fitness Products', 'Sports and Outdoor Equipment', 'Books and Education', 'Baby and Kids', 'Agriculture and Farming', 'Food and Groceries', 'Tools and Equipment', 'Art and Crafts', 'Services', 'Other Products']) assert.ok(names.includes(n), 'category ' + n);
  assert.ok(tree.every((x) => x.count === 0), 'counts are real (nothing listed yet)');
  const mkp = (o) => s.post('/api/market/products', { title: 'Item', description: 'd', category: 'phones', condition: 'new', price_rwf: 10000, stock: 5, location: 'Kigali', ...o });
  const a = await mkp({ title: 'Galaxy phone', brand: 'Samsung', price_rwf: 300000 }); assert.equal(a.status, 200, JSON.stringify(a.data));
  const bb = await mkp({ title: 'Cheap charger', brand: 'Anker', price_rwf: 5000, condition: 'used' }); const cc = await mkp({ title: 'Laptop bag', category: 'shoes', price_rwf: 20000, location: 'Huye' }); assert.equal(cc.status, 200);
  assert.equal((await b.get('/api/market/categories')).data.categories.find((x) => x.slug === 'phones').count, 2, 'phones count');
  const q = async (qs) => (await b.get('/api/market/products?' + qs)).data.products.map((p) => p.title);
  assert.deepEqual(await q('q=samsung'), ['Galaxy phone'], 'search by brand'); assert.deepEqual((await q('q=Kigali Gadgets')).sort(), ['Cheap charger', 'Galaxy phone', 'Laptop bag'], 'search by shop name');
  assert.deepEqual(await q('category=phones&condition=used'), ['Cheap charger'], 'filters combine'); assert.deepEqual(await q('min=10000&max=100000'), ['Laptop bag']);
  assert.deepEqual(await q('sort=price_asc'), ['Cheap charger', 'Laptop bag', 'Galaxy phone']); assert.deepEqual(await q('sort=oldest'), ['Galaxy phone', 'Cheap charger', 'Laptop bag']); assert.deepEqual(await q('location=Huye'), ['Laptop bag']);
  const gid = a.data.product.id; await b.get('/api/market/products/' + gid); await b.get('/api/market/products/' + gid); assert.equal((await q('sort=popular'))[0], 'Galaxy phone', 'popular uses views');
  assert.equal((await b.get('/api/market/suggest?q=Sam')).data.suggestions.some((x) => x.text === 'Samsung' && x.type === 'brand'), true);
  const det = (await b.get('/api/market/products/' + gid)).data; assert.equal(det.related.length, 1); assert.equal(det.seller_products.length, 2);
  // admin subcategories
  // offers
  assert.equal((await s.post(`/api/market/products/${gid}/offers`, { amount_rwf: 1000 })).status, 400, 'own product');
  assert.equal((await b.post(`/api/market/products/${gid}/offers`, { amount_rwf: 300000 })).status, 400, 'must be lower'); assert.equal((await b.post(`/api/market/products/${gid}/offers`, { amount_rwf: 1000 })).status, 400, 'too low');
  const off = await b.post(`/api/market/products/${gid}/offers`, { amount_rwf: 250000, message: 'cash today' }); assert.equal(off.status, 200); assert.equal((await b.post(`/api/market/products/${gid}/offers`, { amount_rwf: 240000 })).status, 409, 'one pending offer');
  assert.equal((await b.post(`/api/market/offers/${off.data.offer.id}/decision`, { action: 'accept' })).status === 200, false, 'buyer cannot accept own offer');
  assert.equal((await s.get('/api/market/seller/offers')).data.offers.length, 1); assert.equal((await s.post(`/api/market/offers/${off.data.offer.id}/decision`, { action: 'accept' })).status, 200);
  assert.equal((await b.get('/api/market/products/' + gid)).data.my_offer.status, 'accepted'); assert.equal((await b.get('/api/market/products/' + gid)).data.product.price_rwf, 300000, 'listed price unchanged by an offer');
});
