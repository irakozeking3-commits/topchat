'use strict';
// Verified accounts (blue tick) and "suggested accounts".
// Verified = earned (followers + posts + likes thresholds) OR active paid subscription OR granted by an admin; an admin block overrides all.
// The subscription is a one-off hosted payment that buys 30 days (the providers here do not offer card-on-file recurring billing); renewal reminders are sent.
module.exports = (kit) => {
  const { route, db, A, bad, notFound, int, HttpError, settingNum, setting } = kit;
  const cache = new Map(); const earnedCache = new Map();
  const needs = () => ({ followers: settingNum('verified_min_followers', 10000), posts: settingNum('verified_min_posts', 50), likes: settingNum('verified_min_likes', 5000) });
  const counts = (id) => ({
    followers: db.prepare('SELECT COUNT(*) n FROM follows WHERE followee_id=?').get(id).n,
    posts: db.prepare("SELECT COUNT(*) n FROM posts WHERE user_id=? AND status='published'").get(id).n,
    likes: db.prepare("SELECT COUNT(*) n FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.user_id=? AND p.status='published'").get(id).n });
  const earned = (id) => { const e = earnedCache.get(id); if (e && e.t > Date.now() - 600000) return e.v; const c = counts(id), n = needs(); const v = c.followers >= n.followers && c.posts >= n.posts && c.likes >= n.likes; earnedCache.set(id, { v, t: Date.now() }); return v; };
  // returns 'admin' | 'paid' | 'earned' | false
  const status = (id) => {
    const r = db.prepare('SELECT verified_admin a, verified_block b, verified_until u, role FROM users WHERE id=?').get(id); if (!r) return false;
    if (r.role === 'admin') return 'admin'; // administrator accounts are always verified
    if (r.b) return false;
    if (r.a) return 'admin'; if (r.u && r.u > kit.now()) return 'paid'; return earned(id) ? 'earned' : false;
  };
  kit.isVerified = (id) => { const c = cache.get(id); if (c && c.t > Date.now() - 60000) return c.v; const v = status(id); cache.set(id, { v, t: Date.now() }); return v; };
  const forget = (id) => { cache.delete(id); earnedCache.delete(id); }; kit.forgetVerified = forget;

  const priceRwf = () => { const fx = Number(process.env.FX_RWF_PER_USD); const usd = settingNum('verified_price_usd', 2); return Number.isFinite(fx) && fx > 0 ? Math.round(usd * fx) : null; };
  route('GET', '/api/verified', (c) => {
    const id = c.user.id; forget(id); const st = status(id); const cnt = counts(id); const need = needs(); const u = db.prepare('SELECT verified_until u, verified_block b FROM users WHERE id=?').get(id);
    return { verified: !!st, source: st || null, until: u.u && u.u > kit.now() ? u.u : null, blocked: !!u.b, progress: { followers: [cnt.followers, need.followers], posts: [cnt.posts, need.posts], likes: [cnt.likes, need.likes] },
      price_usd: settingNum('verified_price_usd', 2), price_rwf: priceRwf(), can_pay: priceRwf() !== null && !u.b, note: 'A payment buys 30 days. Accounts that reach the follower, post and like requirements are verified for free.' };
  });
  kit.payables.verified = {
    resolve(user, id) { if (id !== user.id) throw bad('Invalid request.'); if (db.prepare('SELECT verified_block b FROM users WHERE id=?').get(user.id).b) throw bad('Verification is not available for this account.'); const a = priceRwf(); if (a === null) throw new HttpError(503, 'The subscription price is not configured (administrator: set FX_RWF_PER_USD).'); return { amount_rwf: a, description: 'Tokpat Verified — 30 days' }; },
    onSuccess(p) { if (kit.fin) kit.fin.revenue('ver:' + p.id, 'verified_payment', p.amount_rwf, 'Verified badge, user ' + p.ref_id); const u = db.prepare('SELECT verified_until u FROM users WHERE id=?').get(p.ref_id); if (!u) return; const from = Math.max(kit.now(), u.u || 0); db.prepare('UPDATE users SET verified_until=? WHERE id=?').run(from + 30 * 86400, p.ref_id); forget(p.ref_id); kit.notifySystem(p.ref_id, 'verified', 'Your Tokpat Verified subscription is active for 30 days. 🎉', '/verified'); },
    onFail() {},
  };
  setInterval(() => { // renewal reminders, once per period
    const rows = db.prepare("SELECT id, verified_until u FROM users WHERE verified_until BETWEEN unixepoch() AND unixepoch()+3*86400 AND verified_admin=0 AND id NOT IN (SELECT user_id FROM notifications WHERE type='verified_expiring' AND created_at > unixepoch()-4*86400)").all();
    for (const r of rows) { try { kit.notifySystem(r.id, 'verified_expiring', 'Your Verified subscription ends soon. Renew to keep your blue tick.', '/verified'); } catch { /* */ } }
  }, 6 * 3600e3).unref();
  // admin
  route('POST', '/api/tc/verified/:userId', { admin: true }, (c) => {
    const id = int(c.params.userId, 'user'); const u = db.prepare('SELECT username FROM users WHERE id=?').get(id); if (!u) throw notFound('User not found');
    const a = c.body.action; if (!['grant', 'revoke', 'restore'].includes(a)) throw bad('Invalid action.');
    if (a === 'grant') db.prepare('UPDATE users SET verified_admin=1, verified_block=0 WHERE id=?').run(id); else if (a === 'revoke') db.prepare('UPDATE users SET verified_admin=0, verified_block=1, verified_until=NULL WHERE id=?').run(id); else db.prepare('UPDATE users SET verified_block=0 WHERE id=?').run(id);
    forget(id); A.audit(c.admin.id, 'verified.' + a, 'user:' + id, String(c.body.note || '').slice(0, 200) || null, c.ip); return { ok: true };
  });

  // ---------- suggested accounts ----------
  route('GET', '/api/suggestions', (c) => {
    const me = c.user.id; const limit = Math.min(Math.max(parseInt(c.query.get('limit'), 10) || 8, 1), 30);
    const following = db.prepare('SELECT COUNT(*) n FROM follows WHERE follower_id=?').get(me).n;
    const score = new Map(); const why = new Map();
    const add = (id, pts, reason) => { if (id === me) return; score.set(id, (score.get(id) || 0) + pts); if (reason && !why.has(id)) why.set(id, reason); };
    if (following >= 3) { // existing user: personal signals first
      for (const r of db.prepare('SELECT follower_id id FROM follows WHERE followee_id=? AND follower_id NOT IN (SELECT followee_id FROM follows WHERE follower_id=?) LIMIT 50').all(me, me)) add(r.id, 8, 'Follows you');
      for (const r of db.prepare('SELECT f2.followee_id id, COUNT(*) n FROM follows f1 JOIN follows f2 ON f2.follower_id=f1.followee_id WHERE f1.follower_id=? GROUP BY f2.followee_id ORDER BY n DESC LIMIT 60').all(me)) add(r.id, 3 + Math.min(r.n, 5) * 2, r.n > 1 ? `Followed by ${r.n} people you follow` : 'Followed by someone you follow');
      for (const r of db.prepare("SELECT m2.user_id id, COUNT(*) n, MIN(c.name) cname FROM community_members m1 JOIN community_members m2 ON m2.community_id=m1.community_id AND m2.status='active' JOIN communities c ON c.id=m1.community_id WHERE m1.user_id=? AND m1.status='active' AND c.suspended=0 AND c.privacy<>'private' GROUP BY m2.user_id ORDER BY n DESC LIMIT 60").all(me)) add(r.id, 4 + Math.min(r.n, 3) * 2, 'In ' + r.cname);
      for (const r of db.prepare("SELECT cp2.user_id id, COUNT(m.id) n FROM conversation_participants cp1 JOIN conversation_participants cp2 ON cp2.conversation_id=cp1.conversation_id AND cp2.user_id<>cp1.user_id JOIN messages m ON m.conversation_id=cp1.conversation_id WHERE cp1.user_id=? AND (SELECT COUNT(*) FROM conversation_participants x WHERE x.conversation_id=cp1.conversation_id)=2 GROUP BY cp2.user_id ORDER BY n DESC LIMIT 30").all(me)) add(r.id, 3 + Math.min(Math.log2(r.n + 1), 5), 'You message often');
    }
    // everyone: verified accounts and top profiles (the only signals for brand-new users)
    for (const r of db.prepare("SELECT u.id, (SELECT COUNT(*) FROM follows f WHERE f.followee_id=u.id) fc FROM users u WHERE u.status='active' AND u.role<>'admin' ORDER BY fc DESC, u.id LIMIT 80").all()) { const v = kit.isVerified(r.id); add(r.id, (v ? 6 : 0) + Math.min(Math.log10(r.fc + 1) * 2, 8), v ? 'Verified' : r.fc > 0 ? 'Popular on Tokpat' : null); if (v && why.get(r.id) !== 'Verified' && !/Follows you|Followed|In |message/.test(why.get(r.id) || '')) why.set(r.id, 'Verified'); }
    const skip = new Set([me, ...db.prepare('SELECT followee_id id FROM follows WHERE follower_id=?').all(me).map((r) => r.id), ...db.prepare('SELECT target_id id FROM suggestion_dismissals WHERE user_id=?').all(me).map((r) => r.id),
      ...db.prepare('SELECT blocked_id id FROM blocks WHERE blocker_id=? UNION SELECT blocker_id FROM blocks WHERE blocked_id=?').all(me, me).map((r) => r.id)]);
    const ranked = [...score.entries()].filter(([id]) => !skip.has(id)).sort((a, b) => b[1] - a[1]).slice(0, limit * 2); const out = [];
    for (const [id] of ranked) { const u = db.prepare("SELECT id, username, full_name, avatar_url FROM users WHERE id=? AND status='active' AND role<>'admin'").get(id); if (!u) continue; out.push({ ...u, reason: why.get(id) || 'Suggested for you', followers: db.prepare('SELECT COUNT(*) n FROM follows WHERE followee_id=?').get(id).n }); if (out.length >= limit) break; }
    return { suggestions: out, mode: following >= 3 ? 'personalized' : 'new_user' };
  });
  route('POST', '/api/suggestions/:id/dismiss', (c) => { db.prepare('INSERT OR IGNORE INTO suggestion_dismissals(user_id,target_id) VALUES (?,?)').run(c.user.id, int(c.params.id, 'user')); return { ok: true }; });
};
