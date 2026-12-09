'use strict';
// Stories (24h, server-side expiry, views, reactions, replies into DMs) and the Reels feed.
module.exports = (kit) => {
  const { route, db, bad, forbidden, notFound, int, HttpError, A, publicUser, notifySystem } = kit;
  const TTL = 86400;
  const TEXT_BGS = ['g1','g2','g3','g4','g5','g6','g7','g8','g9','g10','g11','g12','g13','g14','g15','g16','g17','g18','g19','g20','g21','g22','g23','g24','g25','g26','g27','g28','g29','g30','g31','g32','g33','g34','g35','g36'];
  const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏'];

  function storiesOf(ownerId, me) {
    const owner = db.prepare("SELECT id, is_private FROM users WHERE id=? AND status IN ('active','restricted')").get(ownerId); if (!owner) return [];
    if (ownerId !== me && kit.isBlockedEitherWay(me, ownerId)) return [];
    if (ownerId !== me && db.prepare('SELECT 1 FROM story_hidden WHERE owner_id=? AND user_id=?').get(ownerId, me)) return [];
    const fol = ownerId === me || kit.follows(me, ownerId);
    const ownerPrefs = kit.getPrefs(ownerId);
    const rows = db.prepare(`SELECT s.id, s.media_url, s.media_kind, s.bg, s.caption, s.audience, s.created_at, s.expires_at, s.music_url, s.music_title, s.music_artist, s.muted, s.text_color, s.font_size, s.overlay_text, s.overlay_y,
      EXISTS(SELECT 1 FROM story_views v WHERE v.story_id=s.id AND v.user_id=@me) seen,
      (SELECT emoji FROM story_reactions r WHERE r.story_id=s.id AND r.user_id=@me) my_reaction,
      (SELECT COUNT(*) FROM story_views v WHERE v.story_id=s.id) views,
      (SELECT COUNT(*) FROM story_likes l WHERE l.story_id=s.id) likes,
      EXISTS(SELECT 1 FROM story_likes l WHERE l.story_id=s.id AND l.user_id=@me) liked,
      (SELECT COUNT(*) FROM story_comments sc WHERE sc.story_id=s.id) comments
      FROM stories s WHERE s.user_id=@o AND s.expires_at > unixepoch() ORDER BY s.id`).all({ me, o: ownerId });
    return rows.filter((r) => ownerId === me || fol || (r.audience === 'everyone' && !owner.is_private))
      .map((r) => ({ id: r.id, media_url: r.media_url, media_kind: r.media_kind, bg: r.bg, caption: r.caption, audience: r.audience, created_at: r.created_at, expires_at: r.expires_at,
        music_url: r.music_url || null, music_title: r.music_title || null, music_artist: r.music_artist || null, muted: !!r.muted, text_color: r.text_color || null, font_size: r.font_size || null, overlay_text: r.overlay_text || null, overlay_y: r.overlay_y,
        seen: !!r.seen, my_reaction: r.my_reaction || null, views: ownerId === me ? r.views : undefined,
        liked: !!r.liked, likes: ownerId === me ? r.likes : undefined, comments: ownerId === me ? r.comments : undefined,
        can_reply: ownerId !== me && ownerPrefs.story_replies !== 'off' && (ownerPrefs.story_replies === 'everyone' || fol),
        can_share: ownerId === me || (ownerPrefs.story_share === 1 && r.audience === 'everyone' && !owner.is_private), owner_id: ownerId }));
  }
  const inHighlight = (mediaId) => !!db.prepare('SELECT 1 FROM story_highlight_items WHERE media_id=?').get(mediaId);
  kit.storiesOf = storiesOf;
  function storyForViewer(id, me) {
    const s = db.prepare('SELECT * FROM stories WHERE id=? AND expires_at > unixepoch()').get(id); if (!s) throw notFound('Story not found');
    if (!storiesOf(s.user_id, me).some((x) => x.id === id)) throw notFound('Story not found');
    return s;
  }


  // ---- music (licensed provider only; Jamendo by default). Keys stay server-side. ----
  const MUSIC_HOST = /^https:\/\/([a-z0-9-]+\.)*jamendo\.com\//i;
  const musicUrlOk = (u) => { u = String(u || '').slice(0, 600); return MUSIC_HOST.test(u) ? u : null; };
  const musicCache = new Map();
  route('GET', '/api/music/search', async (c) => {
    const key = process.env.JAMENDO_CLIENT_ID;
    if (!key) return { configured: false, tracks: [] };
    if (!A.rateLimit('music:' + c.user.id, 60, 60e3)) throw new HttpError(429, 'Searching too fast. Wait a moment.');
    const q = String(c.query.get('q') || '').trim().slice(0, 80);
    const ck = q.toLowerCase(); const hit = musicCache.get(ck); if (hit && hit.t > Date.now()) return { configured: true, tracks: hit.tracks };
    const url = 'https://api.jamendo.com/v3.0/tracks/?format=json&limit=15&audioformat=mp32&include=musicinfo&imagesize=100&client_id=' + encodeURIComponent(key) + (q ? '&search=' + encodeURIComponent(q) : '&order=popularity_week');
    let j; try { const r = await fetch(url, { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error('status ' + r.status); j = await r.json(); } catch { throw new HttpError(502, 'Music search is unavailable right now.'); }
    const tracks = (j.results || []).filter((t) => musicUrlOk(t.audio)).map((t) => ({ id: String(t.id), title: String(t.name || '').slice(0, 120), artist: String(t.artist_name || '').slice(0, 120), duration: t.duration | 0, url: t.audio, image: t.image || null }));
    if (musicCache.size > 200) musicCache.clear(); musicCache.set(ck, { t: Date.now() + 600e3, tracks });
    return { configured: true, tracks };
  });

  route('POST', '/api/stories', (c) => {
    if (c.user.status === 'restricted') throw forbidden('Your account is restricted from posting.');
    if (!A.rateLimit('story:' + c.user.id, 40, 86400e3)) throw new HttpError(429, 'Daily story limit reached.');
    const audience = c.body.audience === 'followers' ? 'followers' : 'everyone';
    const caption = String(c.body.caption || '').trim().slice(0, 300);
    let url = '', kind = 'text', mediaId = null, bg = null;
    if (c.body.media_id) {
      const m = kit.readyMedia(int(c.body.media_id, 'media'), c.user.id, null);
      if (!['image', 'video'].includes(m.kind)) throw bad('Stories can be a photo, a video or text.');
      url = m.url; kind = m.kind; mediaId = m.id;
    } else {
      if (!caption) throw bad('Write some text or add a photo/video.');
      bg = TEXT_BGS.includes(c.body.bg) || /^#[0-9a-f]{6}$/i.test(String(c.body.bg || '')) ? c.body.bg : 'g1';
    }
    const now = kit.now();
    const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : null);
    const clamp = (v, a, b, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };
    let mu = null, mt = null, ma = null;
    if (c.body.music_url) {
      mu = musicUrlOk(c.body.music_url); if (!mu) throw bad('That music source is not allowed.');
      mt = String(c.body.music_title || '').trim().slice(0, 120) || 'Music'; ma = String(c.body.music_artist || '').trim().slice(0, 120);
    }
    const textColor = hex(c.body.text_color), fontSize = kind === 'text' ? clamp(c.body.font_size, 16, 64, 26) : null;
    const overlay = kind === 'image' ? String(c.body.overlay_text || '').trim().slice(0, 200) || null : null;
    const muted = kind === 'video' && (c.body.muted || mu) ? 1 : 0;
    const r = db.prepare('INSERT INTO stories(user_id,media_id,media_url,media_kind,bg,caption,audience,created_at,expires_at,music_url,music_title,music_artist,muted,text_color,font_size,overlay_text,overlay_y) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(c.user.id, mediaId, url, kind, bg, caption, audience, now, now + TTL, mu, mt, ma, muted, textColor, fontSize, overlay, overlay ? clamp(c.body.overlay_y, 5, 95, 50) : null);
    return { story_id: Number(r.lastInsertRowid) };
  });

  route('GET', '/api/stories/tray', (c) => {
    const me = c.user.id;
    const ids = [...new Set([me, ...db.prepare('SELECT followee_id id FROM follows WHERE follower_id=? LIMIT 80').all(me).map((r) => r.id)])];
    const tray = [];
    for (const id of ids) {
      const list = storiesOf(id, me); if (!list.length && id !== me) continue;
      const u = db.prepare('SELECT id, username, full_name, avatar_url FROM users WHERE id=?').get(id);
      tray.push({ user: publicUser(u), count: list.length, unseen: list.some((s) => !s.seen), latest: list.length ? list[list.length - 1].created_at : 0, is_me: id === me });
    }
    tray.sort((a, b) => (b.is_me - a.is_me) || (b.unseen - a.unseen) || (b.latest - a.latest));
    return { tray };
  });
  route('GET', '/api/stories/user/:username', (c) => {
    const u = kit.findUser(c.params.username);
    return { user: publicUser(u), stories: storiesOf(u.id, c.user.id) };
  });
  route('POST', '/api/stories/:id/view', (c) => {
    const s = storyForViewer(int(c.params.id), c.user.id);
    if (s.user_id !== c.user.id) db.prepare('INSERT OR IGNORE INTO story_views(story_id,user_id) VALUES (?,?)').run(s.id, c.user.id);
    return { ok: true };
  });
  route('POST', '/api/stories/:id/react', (c) => {
    const s = storyForViewer(int(c.params.id), c.user.id);
    const emoji = String(c.body.emoji || ''); if (!REACTIONS.includes(emoji)) throw bad('Unsupported reaction.');
    const had = db.prepare('SELECT emoji FROM story_reactions WHERE story_id=? AND user_id=?').get(s.id, c.user.id);
    db.prepare('INSERT INTO story_reactions(story_id,user_id,emoji) VALUES (?,?,?) ON CONFLICT(story_id,user_id) DO UPDATE SET emoji=excluded.emoji').run(s.id, c.user.id, emoji);
    if (s.user_id !== c.user.id && (!had || had.emoji !== emoji)) notifySystem(s.user_id, 'story_react', `${c.user.full_name} reacted ${emoji} to your story`, '/u/' + c.user.username);
    return { ok: true, emoji };
  });
  route('POST', '/api/stories/:id/reply', (c) => {
    const s = storyForViewer(int(c.params.id), c.user.id);
    if (s.user_id === c.user.id) throw bad('You cannot reply to your own story.');
    { const op = kit.getPrefs(s.user_id); if (op.story_replies === 'off' || (op.story_replies === 'followers' && !kit.follows(c.user.id, s.user_id))) throw forbidden('This person has turned off replies to their story.'); }
    const body = String(c.body.body || '').trim().slice(0, 1000); if (!body) throw bad('Write a reply.');
    const att = s.media_kind === 'image' ? { kind: 'image', url: s.media_url, name: 'Story', mime: 'image/*', size: 0 } : null;
    const r = kit.sendMessageToUser(c.user, s.user_id, '↩ Replied to your story: ' + body, att);
    return { ok: true, conversation_id: r.conversation_id };
  });
  route('GET', '/api/stories/:id/viewers', (c) => {
    const id = int(c.params.id); const s = db.prepare('SELECT user_id FROM stories WHERE id=?').get(id);
    if (!s || s.user_id !== c.user.id) throw notFound('Story not found');
    const viewers = db.prepare(`SELECT u.id, u.username, u.full_name, u.avatar_url, v.created_at, (SELECT emoji FROM story_reactions r WHERE r.story_id=v.story_id AND r.user_id=v.user_id) emoji
      FROM story_views v JOIN users u ON u.id=v.user_id WHERE v.story_id=? ORDER BY v.created_at DESC LIMIT 200`).all(id);
    return { viewers: viewers.map((v) => ({ ...publicUser(v), at: v.created_at, emoji: v.emoji || null })) };
  });
  route('DELETE', '/api/stories/:id', (c) => {
    const id = int(c.params.id); const s = db.prepare('SELECT user_id, media_id FROM stories WHERE id=?').get(id);
    if (!s || s.user_id !== c.user.id) throw notFound('Story not found');
    db.prepare('DELETE FROM stories WHERE id=?').run(id); if (s.media_id && !inHighlight(s.media_id)) kit.deleteMedia(s.media_id); return { ok: true };
  });
  setInterval(() => { // remove expired stories (and their files) shortly after the 24h window ends
    for (const s of db.prepare('SELECT id, media_id FROM stories WHERE expires_at < unixepoch() - 3600').all()) { db.prepare('DELETE FROM stories WHERE id=?').run(s.id); if (s.media_id && !inHighlight(s.media_id)) kit.deleteMedia(s.media_id); }
  }, 300e3).unref();

  // ---- Reels ----
  route('GET', '/api/reels', (c) => {
    const me = c.user.id; const offset = Math.max(0, Number(c.query.get('offset')) || 0); const limit = 8;
    const cand = db.prepare(`${kit.POST_SELECT} WHERE ${kit.VISIBLE} AND p.is_reel=1 AND p.created_at > unixepoch() - 30*86400 ORDER BY p.id DESC LIMIT 200`).all({ me });
    const t = kit.now();
    const score = (r) => (1 + r.likes * 2 + r.comments * 3 + (kit.follows(me, r.user_id) ? 4 : 0)) / Math.pow((t - r.created_at) / 3600 + 2, 1.1);
    const rows = cand.sort((a, b) => score(b) - score(a)).slice(offset, offset + limit);
    return { reels: rows.map(kit.shapePost), next_offset: rows.length === limit ? offset + limit : null };
  });
};
