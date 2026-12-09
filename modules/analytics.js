'use strict';
// Creator analytics: followers, views, likes, comments, top content and ad earnings over a chosen period. Everything is the caller's own data.
module.exports = (kit) => {
  const { route, db, settingNum } = kit; const n = (v) => Number(v || 0);
  route('GET', '/api/creator/analytics', (c) => {
    const uid = c.user.id; const days = [7, 28, 90].includes(parseInt(c.query.get('days'), 10)) ? parseInt(c.query.get('days'), 10) : 28;
    const since = kit.now() - days * 86400; const sinceDay = new Date(since * 1000).toISOString().slice(0, 10);
    const one = (sql, ...a) => n(db.prepare(sql).get(...a).n);
    const series = (rows) => { const m = new Map(rows.map((r) => [r.d, n(r.n)])); const out = []; for (let i = days - 1; i >= 0; i--) { const d = new Date((kit.now() - i * 86400) * 1000).toISOString().slice(0, 10); out.push({ day: d, n: m.get(d) || 0 }); } return out; };
    const viewsBy = db.prepare("SELECT v.day d, COUNT(*) n FROM post_views v JOIN posts p ON p.id=v.post_id WHERE p.user_id=? AND v.day>=? GROUP BY v.day").all(uid, sinceDay);
    const likesBy = db.prepare("SELECT date(l.created_at,'unixepoch') d, COUNT(*) n FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.user_id=? AND l.created_at>=? GROUP BY date(l.created_at,'unixepoch')").all(uid, since);
    const folBy = db.prepare("SELECT date(created_at,'unixepoch') d, COUNT(*) n FROM follows WHERE followee_id=? AND created_at>=? GROUP BY date(created_at,'unixepoch')").all(uid, since);
    const top = db.prepare(`SELECT p.id, p.body, p.media_kind, p.is_reel, p.image_url, p.created_at, p.view_count views,
        (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes, (SELECT COUNT(*) FROM comments m WHERE m.post_id=p.id) comments, (SELECT COUNT(*) FROM saves s WHERE s.post_id=p.id) saves, (SELECT COUNT(*) FROM reposts r WHERE r.post_id=p.id) reposts
      FROM posts p WHERE p.user_id=? AND p.status='published' ORDER BY (p.view_count + 3 * (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id)) DESC, p.id DESC LIMIT 10`).all(uid);
    const views = one('SELECT COUNT(*) n FROM post_views v JOIN posts p ON p.id=v.post_id WHERE p.user_id=? AND v.day>=?', uid, sinceDay);
    const likes = one('SELECT COUNT(*) n FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.user_id=? AND l.created_at>=?', uid, since);
    const comments = one('SELECT COUNT(*) n FROM comments m JOIN posts p ON p.id=m.post_id WHERE p.user_id=? AND m.created_at>=? AND m.user_id<>?', uid, since, uid);
    const followers = one('SELECT COUNT(*) n FROM follows WHERE followee_id=?', uid); const newF = one('SELECT COUNT(*) n FROM follows WHERE followee_id=? AND created_at>=?', uid, since);
    const earnRows = db.prepare('SELECT day, SUM(amount_u) a, SUM(views) v FROM creator_earnings WHERE user_id=? AND day>=? GROUP BY day').all(uid, sinceDay);
    const earned = Math.floor(earnRows.reduce((a, r) => a + n(r.a), 0) / 1e6); const wallet = one('SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE user_id=?', uid);
    return { days, totals: { followers, new_followers: newF, views, likes, comments, posts: one("SELECT COUNT(*) n FROM posts WHERE user_id=? AND status='published'", uid), post_views_all_time: one('SELECT COALESCE(SUM(view_count),0) n FROM posts WHERE user_id=?', uid), engagement_rate: views ? Math.round((likes + comments) / views * 1000) / 10 : 0 },
      series: { views: series(viewsBy), likes: series(likesBy), followers: series(folBy) },
      earnings: { monetized: !!db.prepare("SELECT 1 FROM monetization_applications WHERE user_id=? AND status='approved'").get(uid), earned_rwf: earned, wallet_rwf: wallet, by_day: earnRows.map((r) => ({ day: r.day, rwf: Math.round(n(r.a) / 1e4) / 100, views: n(r.v) })) },
      top };
  });
};
