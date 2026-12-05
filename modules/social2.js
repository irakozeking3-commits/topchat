'use strict';
// Story likes / comments / sharing / privacy / highlights, and reposts. Everything is permission-checked on the server.
module.exports = (kit) => {
  const { route, db, bad, forbidden, notFound, int, HttpError, A, publicUser, notifySystem, isBlockedEitherWay, follows, clip, getPrefs, getVisiblePost, POST_SELECT, VISIBLE } = kit;

  // A viewer may touch a story only if the normal visibility rules (privacy, blocks, hidden-from, expiry) let them see it.
  const viewable = (id, me) => {
    const s = db.prepare('SELECT * FROM stories WHERE id=? AND expires_at > unixepoch()').get(id); if (!s) throw notFound('Story not found');
    const v = kit.storiesOf(s.user_id, me).find((x) => x.id === id); if (!v) throw notFound('Story not found');
    return { s, v };
  };

  // ---------- likes ----------
  route('POST', '/api/stories/:id/like', (c) => {
    const { s } = viewable(int(c.params.id), c.user.id);
    const r = db.prepare('INSERT OR IGNORE INTO story_likes(story_id,user_id) VALUES (?,?)').run(s.id, c.user.id); // PK prevents duplicates
    if (r.changes && s.user_id !== c.user.id) notifySystem(s.user_id, 'story_like', `${c.user.full_name} liked your story`, '/u/' + c.user.username);
    return { liked: true, likes: s.user_id === c.user.id ? db.prepare('SELECT COUNT(*) n FROM story_likes WHERE story_id=?').get(s.id).n : undefined };
  });
  route('DELETE', '/api/stories/:id/like', (c) => {
    const { s } = viewable(int(c.params.id), c.user.id);
    db.prepare('DELETE FROM story_likes WHERE story_id=? AND user_id=?').run(s.id, c.user.id);
    return { liked: false, likes: s.user_id === c.user.id ? db.prepare('SELECT COUNT(*) n FROM story_likes WHERE story_id=?').get(s.id).n : undefined };
  });
  route('GET', '/api/stories/:id/likes', (c) => {
    const id = int(c.params.id); const s = db.prepare('SELECT user_id FROM stories WHERE id=?').get(id); if (!s || s.user_id !== c.user.id) throw notFound('Story not found');
    const rows = db.prepare('SELECT u.id, u.username, u.full_name, u.avatar_url, l.created_at at FROM story_likes l JOIN users u ON u.id=l.user_id WHERE l.story_id=? ORDER BY l.created_at DESC LIMIT 200').all(id);
    return { likes: rows.map((r) => ({ ...publicUser(r), at: r.at })) };
  });

  // ---------- comments (visible to the owner and to their author) ----------
  route('POST', '/api/stories/:id/comments', (c) => {
    const { s, v } = viewable(int(c.params.id), c.user.id);
    if (s.user_id === c.user.id) throw bad('You cannot comment on your own story.');
    if (c.user.status === 'restricted') throw forbidden('Your account is restricted from commenting.');
    if (!v.can_reply) throw forbidden('This person has turned off replies to their story.');
    if (!A.rateLimit('scomment:' + c.user.id, 30, 3600e3)) throw new HttpError(429, 'Slow down a little.');
    const body = clip(c.body.body, 500, 'Comment');
    const r = db.prepare('INSERT INTO story_comments(story_id,user_id,body) VALUES (?,?,?)').run(s.id, c.user.id, body);
    notifySystem(s.user_id, 'story_comment', `${c.user.full_name} replied to your story: ${body.slice(0, 60)}`, '/u/' + c.user.username);
    return { comment: { id: Number(r.lastInsertRowid), body, user: publicUser(c.user), created_at: kit.now() } };
  });
  route('GET', '/api/stories/:id/comments', (c) => {
    const id = int(c.params.id); const { s } = viewable(id, c.user.id); const owner = s.user_id === c.user.id;
    const rows = db.prepare(`SELECT sc.id, sc.body, sc.created_at, u.id uid, u.username, u.full_name, u.avatar_url FROM story_comments sc JOIN users u ON u.id=sc.user_id
      WHERE sc.story_id=? ${owner ? '' : 'AND sc.user_id=?'} ORDER BY sc.id DESC LIMIT 200`).all(...(owner ? [id] : [id, c.user.id]));
    return { comments: rows.map((r) => ({ id: r.id, body: r.body, created_at: r.created_at, user: publicUser({ id: r.uid, username: r.username, full_name: r.full_name, avatar_url: r.avatar_url }) })) };
  });
  route('DELETE', '/api/stories/:id/comments/:cid', (c) => {
    const id = int(c.params.id), cid = int(c.params.cid);
    const row = db.prepare('SELECT sc.user_id author, s.user_id owner FROM story_comments sc JOIN stories s ON s.id=sc.story_id WHERE sc.id=? AND sc.story_id=?').get(cid, id);
    if (!row || (row.author !== c.user.id && row.owner !== c.user.id)) throw notFound('Comment not found');
    db.prepare('DELETE FROM story_comments WHERE id=?').run(cid); return { ok: true };
  });

  // ---------- share to chats (attribution kept; never leaks private media) ----------
  route('POST', '/api/stories/:id/share', (c) => {
    const { s, v } = viewable(int(c.params.id), c.user.id);
    if (!v.can_share) throw forbidden('This story cannot be shared.');
    const owner = db.prepare('SELECT username, full_name, avatar_url FROM users WHERE id=?').get(s.user_id);
    const att = { kind: 'story', story_id: s.id, owner: { username: owner.username, full_name: owner.full_name }, media_kind: s.media_kind, preview_url: s.media_kind === 'image' ? s.media_url : null, bg: s.bg, caption: s.caption.slice(0, 120), expires_at: s.expires_at };
    const n = kit.sendToTargets(c.user, c.body, String(c.body.note || '').slice(0, 300), att);
    db.prepare('INSERT INTO story_shares(story_id,user_id) VALUES (?,?)').run(s.id, c.user.id);
    return { ok: true, sent: n };
  });
  // Opening a shared story: re-checks authorization and expiry every time.
  route('GET', '/api/stories/:id', (c) => {
    const { s, v } = viewable(int(c.params.id), c.user.id); const o = db.prepare('SELECT id, username, full_name, avatar_url FROM users WHERE id=?').get(s.user_id);
    return { user: publicUser(o), stories: [v] };
  });

  // ---------- who can see my stories ----------
  route('GET', '/api/me/story-hidden', (c) => ({ users: db.prepare('SELECT u.id, u.username, u.full_name, u.avatar_url FROM story_hidden h JOIN users u ON u.id=h.user_id WHERE h.owner_id=?').all(c.user.id).map(publicUser) }));
  route('POST', '/api/me/story-hidden', (c) => { const u = kit.findUser(String(c.body.username || '')); if (u.id === c.user.id) throw bad('Not possible.'); db.prepare('INSERT OR IGNORE INTO story_hidden(owner_id,user_id) VALUES (?,?)').run(c.user.id, u.id); return { ok: true }; });
  route('DELETE', '/api/me/story-hidden/:username', (c) => { const u = kit.findUser(c.params.username); db.prepare('DELETE FROM story_hidden WHERE owner_id=? AND user_id=?').run(c.user.id, u.id); return { ok: true }; });

  // ---------- highlights (a snapshot, so they outlive the 24 h window) ----------
  const addItem = (hid, sid, uid) => {
    const s = db.prepare('SELECT * FROM stories WHERE id=? AND user_id=? AND expires_at > unixepoch()').get(sid, uid); if (!s) throw notFound('Story not found or already expired');
    db.prepare('INSERT OR IGNORE INTO story_highlight_items(highlight_id,src_story_id,media_id,media_url,media_kind,bg,caption,created_at) VALUES (?,?,?,?,?,?,?,?)').run(hid, s.id, s.media_id, s.media_url, s.media_kind, s.bg, s.caption, s.created_at);
  };
  route('POST', '/api/highlights', (c) => {
    const title = clip(c.body.title, 30, 'Title'); const ids = (Array.isArray(c.body.story_ids) ? c.body.story_ids : []).slice(0, 30).map((x) => int(x, 'story'));
    if (!ids.length) throw bad('Pick at least one story.');
    if (db.prepare('SELECT COUNT(*) n FROM story_highlights WHERE user_id=?').get(c.user.id).n >= 20) throw bad('You can keep up to 20 highlights.');
    db.exec('BEGIN'); let hid;
    try { hid = Number(db.prepare('INSERT INTO story_highlights(user_id,title) VALUES (?,?)').run(c.user.id, title).lastInsertRowid); ids.forEach((i) => addItem(hid, i, c.user.id)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { id: hid };
  });
  route('POST', '/api/highlights/:id/items', (c) => {
    const id = int(c.params.id); if (!db.prepare('SELECT 1 FROM story_highlights WHERE id=? AND user_id=?').get(id, c.user.id)) throw notFound('Highlight not found');
    addItem(id, int(c.body.story_id, 'story'), c.user.id); return { ok: true };
  });
  route('DELETE', '/api/highlights/:id', (c) => {
    const id = int(c.params.id); if (!db.prepare('SELECT 1 FROM story_highlights WHERE id=? AND user_id=?').get(id, c.user.id)) throw notFound('Highlight not found');
    const items = db.prepare('SELECT media_id FROM story_highlight_items WHERE highlight_id=?').all(id);
    db.prepare('DELETE FROM story_highlights WHERE id=?').run(id);
    for (const it of items) if (it.media_id && !db.prepare('SELECT 1 FROM stories WHERE media_id=?').get(it.media_id) && !db.prepare('SELECT 1 FROM story_highlight_items WHERE media_id=?').get(it.media_id)) kit.deleteMedia(it.media_id);
    return { ok: true };
  });
  const canSeeProfile = (ownerId, me) => ownerId === me || (!isBlockedEitherWay(me, ownerId) && (!db.prepare('SELECT is_private FROM users WHERE id=?').get(ownerId).is_private || follows(me, ownerId)));
  route('GET', '/api/users/:username/highlights', (c) => {
    const u = kit.findUser(c.params.username); if (!canSeeProfile(u.id, c.user.id)) return { highlights: [] };
    const hs = db.prepare('SELECT id, title FROM story_highlights WHERE user_id=? ORDER BY id DESC').all(u.id);
    return { highlights: hs.map((h) => { const items = db.prepare('SELECT media_url, media_kind, bg FROM story_highlight_items WHERE highlight_id=? ORDER BY id').all(h.id); return { id: h.id, title: h.title, count: items.length, cover: items[0] || null }; }) };
  });
  route('GET', '/api/highlights/:id', (c) => {
    const id = int(c.params.id); const h = db.prepare('SELECT * FROM story_highlights WHERE id=?').get(id); if (!h || !canSeeProfile(h.user_id, c.user.id)) throw notFound('Highlight not found');
    const o = db.prepare('SELECT id, username, full_name, avatar_url FROM users WHERE id=?').get(h.user_id);
    const items = db.prepare('SELECT id, media_url, media_kind, bg, caption, created_at FROM story_highlight_items WHERE highlight_id=? ORDER BY id').all(id);
    return { user: publicUser(o), title: h.title, highlight_id: id, stories: items.map((i) => ({ id: -i.id, ...i, highlight: true, seen: true, can_reply: false, can_share: false, liked: false })) };
  });

  route('GET', '/api/me/blocked', (c) => ({ users: db.prepare('SELECT u.id, u.username, u.full_name, u.avatar_url FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=?').all(c.user.id).map(publicUser) }));
  route('GET', '/api/me/creator-stats', (c) => {
    const n = (sql) => db.prepare(sql).get(c.user.id).n;
    return { posts: n("SELECT COUNT(*) n FROM posts WHERE user_id=? AND status='published'"), likes: n("SELECT COUNT(*) n FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.user_id=?"), comments: n("SELECT COUNT(*) n FROM comments cm JOIN posts p ON p.id=cm.post_id WHERE p.user_id=?"),
      reposts: n('SELECT COUNT(*) n FROM reposts r JOIN posts p ON p.id=r.post_id WHERE p.user_id=?'), followers: n('SELECT COUNT(*) n FROM follows WHERE followee_id=?'), story_views: n('SELECT COUNT(*) n FROM story_views v JOIN stories s ON s.id=v.story_id WHERE s.user_id=?'),
      top: db.prepare("SELECT p.id, p.body, (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes, (SELECT COUNT(*) FROM comments c2 WHERE c2.post_id=p.id) comments FROM posts p WHERE p.user_id=? AND p.status='published' ORDER BY (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) DESC, p.id DESC LIMIT 5").all(c.user.id) };
  });

  // ================= REPOSTS =================
  const eligible = (p, me) => {
    if (!p) throw notFound('Post not found');
    if (!p.media) throw bad('Only photo and video posts can be reposted.');
    if (p.author.id === me) throw bad('You cannot repost your own post.');
    if (!p.can_repost) throw forbidden('The creator has not allowed reposts of this content.');
  };
  route('POST', '/api/posts/:id/repost', (c) => {
    const id = int(c.params.id); const p = getVisiblePost(id, c.user.id); eligible(p, c.user.id);
    if (c.user.status === 'restricted') throw forbidden('Your account is restricted from posting.');
    if (db.prepare('SELECT 1 FROM reposts WHERE user_id=? AND post_id=?').get(c.user.id, id)) throw new HttpError(409, 'You already reposted this.');
    if (!A.rateLimit('repost:' + c.user.id, 30, 86400e3)) throw new HttpError(429, 'Daily repost limit reached.');
    const caption = String(c.body.caption || '').trim().slice(0, 500);
    try { db.prepare('INSERT INTO reposts(user_id,post_id,caption) VALUES (?,?,?)').run(c.user.id, id, caption); } catch { throw new HttpError(409, 'You already reposted this.'); } // UNIQUE(user_id, post_id)
    notifySystem(p.author.id, 'repost', `${c.user.full_name} reposted your ${p.is_reel ? 'reel' : 'post'}`, '/post/' + id);
    return { reposted: true, reposts: db.prepare('SELECT COUNT(*) n FROM reposts WHERE post_id=?').get(id).n };
  });
  route('DELETE', '/api/posts/:id/repost', (c) => {
    const id = int(c.params.id); db.prepare('DELETE FROM reposts WHERE user_id=? AND post_id=?').run(c.user.id, id);
    return { reposted: false, reposts: db.prepare('SELECT COUNT(*) n FROM reposts WHERE post_id=?').get(id).n };
  });
  route('POST', '/api/posts/:id/repost-setting', (c) => {
    const id = int(c.params.id); const r = db.prepare('UPDATE posts SET allow_repost=? WHERE id=? AND user_id=?').run(c.body.allow ? 1 : 0, id, c.user.id);
    if (!r.changes) throw notFound('Post not found');
    if (!c.body.allow) db.prepare('DELETE FROM reposts WHERE post_id=?').run(id); // revoking removes existing reposts so no one keeps exposing the media
    return { ok: true };
  });
  const shapeRepost = (r, me) => { const p = getVisiblePost(r.post_id, me); if (!p || !p.media) return null; if (!p.can_repost && p.author.id !== me && r.user_id !== me) return null;
    return { id: r.id, caption: r.caption, created_at: r.created_at, user: publicUser(r), post: p }; };
  const REPOST_SEL = 'SELECT r.id, r.caption, r.created_at, r.post_id, r.user_id, u.username, u.full_name, u.avatar_url FROM reposts r JOIN users u ON u.id=r.user_id';
  route('GET', '/api/users/:username/reposts', (c) => {
    const u = kit.findUser(c.params.username); if (!canSeeProfile(u.id, c.user.id)) return { reposts: [] };
    return { reposts: db.prepare(`${REPOST_SEL} WHERE r.user_id=? ORDER BY r.id DESC LIMIT 50`).all(u.id).map((r) => shapeRepost(r, c.user.id)).filter(Boolean) };
  });
  route('GET', '/api/feed/reposts', (c) => {
    const me = c.user.id;
    const rows = db.prepare(`${REPOST_SEL} WHERE (r.user_id=@me OR r.user_id IN (SELECT followee_id FROM follows WHERE follower_id=@me)) AND r.created_at > unixepoch() - 7*86400 ORDER BY r.id DESC LIMIT 30`).all({ me });
    return { reposts: rows.map((r) => shapeRepost(r, me)).filter((r) => r && !kit.isBlockedEitherWay(me, r.user.id)) };
  });

  // ---------- share a post / reel to chats ----------
  route('POST', '/api/posts/:id/share', (c) => {
    const id = int(c.params.id); const p = getVisiblePost(id, c.user.id); if (!p) throw notFound('Post not found');
    const authorPrivate = db.prepare('SELECT is_private FROM users WHERE id=?').get(p.author.id).is_private;
    const att = { kind: 'post', post_id: p.id, author: { username: p.author.username, full_name: p.author.full_name }, media_kind: p.media ? p.media.kind : null, preview_url: p.media && p.media.kind === 'image' && !authorPrivate ? p.media.url : null, text: p.body.slice(0, 120), is_reel: p.is_reel };
    return { ok: true, sent: kit.sendToTargets(c.user, c.body, String(c.body.note || '').slice(0, 300), att) };
  });
};
