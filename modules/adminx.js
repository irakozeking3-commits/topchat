'use strict';
// Admin dashboard extras: real-data statistics with 14-day series, community moderation, user filters. All routes are admin-session gated and audited.
module.exports = (kit) => {
  const { route, db, A, bad, notFound } = kit; const int = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw bad('Invalid id.'); return n; };
  const n = (sql, ...a) => db.prepare(sql).get(...a).n;
  const series = (table, col, where = '1=1') => {
    const rows = db.prepare(`SELECT date(${col},'unixepoch') d, COUNT(*) n FROM ${table} WHERE ${col} > unixepoch() - 14*86400 AND ${where} GROUP BY d`).all(); const m = new Map(rows.map((r) => [r.d, r.n]));
    return Array.from({ length: 14 }, (_, i) => { const d = new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10); return { d, n: m.get(d) || 0 }; });
  };
  route('GET', '/api/tc/stats', { admin: true }, () => ({
    totals: {
      users: n("SELECT COUNT(*) n FROM users WHERE role<>'admin'"), active_users: n("SELECT COUNT(*) n FROM users WHERE role<>'admin' AND status='active'"), suspended_users: n("SELECT COUNT(*) n FROM users WHERE status='suspended'"),
      posts: n("SELECT COUNT(*) n FROM posts WHERE status='published' AND is_reel=0"), reels: n("SELECT COUNT(*) n FROM posts WHERE status='published' AND is_reel=1"), stories: n('SELECT COUNT(*) n FROM stories WHERE expires_at > unixepoch()'),
      communities: n('SELECT COUNT(*) n FROM communities WHERE suspended=0'), products: n("SELECT COUNT(*) n FROM products WHERE status='active'"), shops: n('SELECT COUNT(*) n FROM shops'),
      active_campaigns: n("SELECT COUNT(*) n FROM ad_campaigns WHERE status='active'"), open_reports: n("SELECT COUNT(*) n FROM reports WHERE status='open'") + n("SELECT COUNT(*) n FROM community_reports WHERE status='open'"),
    },
    pending: {
      purchase_requests: n("SELECT COUNT(*) n FROM orders WHERE status='requested'"), payments: n("SELECT COUNT(*) n FROM payments WHERE status='pending'"), bank_transfers: n("SELECT COUNT(*) n FROM payments WHERE provider='bank' AND status='pending'"),
      monetization: n("SELECT COUNT(*) n FROM monetization_applications WHERE status='pending'"), ads: n("SELECT COUNT(*) n FROM ad_campaigns WHERE status='pending_review'"), withdrawals: n("SELECT COUNT(*) n FROM withdrawals WHERE status='pending'"), refunds: n("SELECT COUNT(*) n FROM refunds WHERE status='pending'"),
    },
    series: { signups: series('users', 'created_at', "role<>'admin'"), posts: series('posts', 'created_at', "status='published'"), orders: series('orders', 'created_at'), community_posts: series('community_posts', 'created_at') },
    extra: { messages_total: n('SELECT COUNT(*) n FROM messages'), dau: n('SELECT COUNT(*) n FROM users WHERE last_seen_at > unixepoch()-86400'), copyright_flagged: n("SELECT COUNT(*) n FROM content_copyright WHERE status='copyright_detected'"), copyright_pending: n("SELECT COUNT(*) n FROM content_copyright WHERE status IN ('pending_review','manual_review')"), open_disputes: n("SELECT COUNT(*) n FROM copyright_disputes WHERE status='open'"), contact_messages: n('SELECT COUNT(*) n FROM contact_messages') },
    revenue_rwf: n("SELECT COALESCE(SUM(amount_rwf),0) n FROM payments WHERE status='success'"),
  }));
  route('GET', '/api/tc/communities', { admin: true }, (c) => ({ communities: kit.communityAdmin.list('%' + String(c.query.get('q') || '').trim().slice(0, 60).replace(/[%_\\]/g, '\\$&') + '%') }));
  route('POST', '/api/tc/communities/:id/moderate', { admin: true }, (c) => {
    const id = int(c.params.id); const cm = db.prepare('SELECT id, slug, name FROM communities WHERE id=?').get(id); if (!cm) throw notFound('Community not found');
    const a = c.body.action; if (!['suspend', 'restore', 'feature', 'unfeature'].includes(a)) throw bad('Invalid action.');
    if (a === 'suspend' || a === 'restore') db.prepare('UPDATE communities SET suspended=? WHERE id=?').run(a === 'suspend' ? 1 : 0, id); else db.prepare('UPDATE communities SET featured=? WHERE id=?').run(a === 'feature' ? 1 : 0, id);
    A.audit(c.admin.id, 'community.' + a, cm.slug, null, c.ip); return { ok: true };
  });
  // ---- content moderation (posts, reels, stories, comments). Reason required; every decision recorded + audited.
  const KINDS = ['post', 'story', 'comment'];
  const like = (c) => '%' + String(c.query.get('q') || '').trim().slice(0, 60).replace(/[%_\\]/g, '\\$&') + '%';
  route('GET', '/api/tc/content', { admin: true }, (c) => {
    const kind = KINDS.includes(c.query.get('kind')) ? c.query.get('kind') : 'post'; const q = like(c);
    let items;
    if (kind === 'post') items = db.prepare("SELECT p.id, p.status, p.restricted, p.is_reel, substr(p.body,1,200) text, p.created_at, u.username FROM posts p JOIN users u ON u.id=p.user_id WHERE (p.body LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\') ORDER BY p.id DESC LIMIT 50").all(q, q);
    else if (kind === 'story') items = db.prepare("SELECT s.id, s.media_kind, substr(s.caption,1,200) text, s.created_at, s.expires_at, u.username FROM stories s JOIN users u ON u.id=s.user_id WHERE (s.caption LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\') ORDER BY s.id DESC LIMIT 50").all(q, q);
    else items = db.prepare("SELECT m.id, m.post_id, substr(m.body,1,200) text, m.created_at, u.username FROM comments m JOIN users u ON u.id=m.user_id WHERE (m.body LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\') ORDER BY m.id DESC LIMIT 50").all(q, q);
    return { kind, items, decisions: db.prepare('SELECT id, kind, target_id, action, reason, created_at FROM moderation_decisions ORDER BY id DESC LIMIT 30').all() };
  });
  route('POST', '/api/tc/content/:kind/:id/moderate', { admin: true }, (c) => {
    const kind = c.params.kind; if (!KINDS.includes(kind)) throw bad('Invalid content type.'); const id = int(c.params.id);
    const a = c.body.action; const reason = String(c.body.reason || '').trim().slice(0, 500); if (reason.length < 3) throw bad('A reason is required.');
    const okA = { post: ['remove', 'restore', 'restrict', 'unrestrict'], story: ['remove'], comment: ['remove'] }[kind]; if (!okA.includes(a)) throw bad('Invalid action for this content.');
    const tbl = { post: 'posts', story: 'stories', comment: 'comments' }[kind]; const row = db.prepare(`SELECT * FROM ${tbl} WHERE id=?`).get(id); if (!row) throw notFound('Content not found');
    const snap = JSON.stringify({ user_id: row.user_id, text: String(row.body || row.caption || '').slice(0, 300) });
    if (kind === 'post') { if (a === 'remove') db.prepare("UPDATE posts SET status='removed' WHERE id=?").run(id); else if (a === 'restore') db.prepare("UPDATE posts SET status='published' WHERE id=?").run(id); else db.prepare('UPDATE posts SET restricted=? WHERE id=?').run(a === 'restrict' ? 1 : 0, id); }
    else db.prepare(`DELETE FROM ${tbl} WHERE id=?`).run(id);
    db.prepare('INSERT INTO moderation_decisions(admin_id,kind,target_id,action,reason,snapshot) VALUES (?,?,?,?,?,?)').run(c.admin.id, kind, id, a, reason, snap);
    A.audit(c.admin.id, `content.${kind}.${a}`, String(id), reason, c.ip);
    return { ok: true };
  });
  route('GET', '/api/tc/contact-messages', { admin: true }, () => ({ messages: db.prepare('SELECT * FROM contact_messages ORDER BY id DESC LIMIT 100').all() }));
  // ---- users by country / age range / gender (real data from sign-up; users who signed up before this field existed show as "unknown")
  const DEMO = require('../lib/countries');
  route('GET', '/api/tc/demographics', { admin: true }, (c) => {
    const f = { country: String(c.query.get('country') || ''), gender: String(c.query.get('gender') || ''), age: String(c.query.get('age') || '') };
    const rows = db.prepare("SELECT id, username, full_name, email, phone, country, gender, birth_year, birth_month, status, created_at FROM users WHERE role<>'admin'").all();
    const ageOf = (u) => (u.birth_year && u.birth_month ? DEMO.ageRange(DEMO.ageFrom(u.birth_year, u.birth_month)) : 'unknown');
    const tally = (key) => { const m = new Map(); for (const u of rows) { const k = key(u) || 'unknown'; m.set(k, (m.get(k) || 0) + 1); } return [...m].map(([k, n]) => ({ key: k, n })).sort((a, b) => b.n - a.n); };
    const matches = (u) => (!f.country || (u.country || 'unknown') === f.country) && (!f.gender || (u.gender || 'unknown') === f.gender) && (!f.age || ageOf(u) === f.age);
    const sel = rows.filter(matches);
    return {
      total: rows.length,
      by_country: tally((u) => u.country).map((x) => ({ ...x, name: (DEMO.BY.get(x.key) || {}).name || 'Unknown', flag: (DEMO.BY.get(x.key) || {}).flag || '' })),
      by_age: tally(ageOf), by_gender: tally((u) => u.gender),
      selected: { count: sel.length, users: sel.slice(0, 100).map((u) => ({ id: u.id, username: u.username, full_name: u.full_name, country: u.country, gender: u.gender, age_range: ageOf(u), status: u.status, created_at: u.created_at })) },
      min_ages: DEMO.COUNTRIES.map((x) => ({ code: x.code, name: x.name, min_age: kit.minAgeFor(x.code) })),
    };
  });
  route('PUT', '/api/tc/country-rules/:code', { admin: true }, (c) => {
    const code = String(c.params.code).toUpperCase(); if (!DEMO.BY.has(code)) throw notFound('Unknown country'); const age = Number(c.body.min_age); if (!Number.isInteger(age) || age < 10 || age > 21) throw bad('Minimum age must be 10–21.');
    db.prepare('INSERT INTO country_rules(code,min_age,updated_by) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET min_age=excluded.min_age, updated_by=excluded.updated_by, updated_at=unixepoch()').run(code, age, c.admin.id);
    A.audit(c.admin.id, 'country_rule.set', code, String(age), c.ip); return { ok: true };
  });
};
