'use strict';
// Communities: discovery, creation, membership, per-community feed, moderation, analytics. Every permission is enforced here, never in the browser.
module.exports = (kit) => {
  const { route, db, bad, forbidden, notFound, int, HttpError, A, notifySystem, clip, publicUser } = kit;
  const CATEGORIES = ['Technology', 'Business', 'Education', 'Arts & Design', 'Music', 'Sports & Fitness', 'Health & Wellness', 'Food & Cooking', 'Travel', 'Gaming', 'Fashion & Beauty', 'Agriculture', 'Faith & Culture', 'News & Politics', 'Science', 'Local & Neighbourhood', 'Other'];
  const KINDS = ['text', 'media', 'poll', 'question', 'announcement'];
  const now = () => Math.floor(Date.now() / 1000);
  const norm = (v) => String(v || '').trim();
  const SLUG = /^[a-z0-9][a-z0-9_-]{2,29}$/;
  const tagsOf = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map((t) => String(t).trim().toLowerCase().replace(/^#/, '').replace(/[^a-z0-9_-]/g, '')).filter(Boolean))].slice(0, 8);
  const getComm = (slug) => { const c = db.prepare('SELECT * FROM communities WHERE slug=?').get(String(slug)); if (!c || c.suspended) throw notFound('Community not found'); return c; };
  const memOf = (cid, uid) => db.prepare('SELECT role,status FROM community_members WHERE community_id=? AND user_id=?').get(cid, uid) || null;
  const isMod = (m) => !!m && m.status === 'active' && (m.role === 'owner' || m.role === 'mod');
  const isActive = (m) => !!m && m.status === 'active';
  const needMod = (c, uid) => { const m = memOf(c.id, uid); if (!isMod(m)) throw forbidden('Only moderators can do this.'); return m; };
  const canRead = (c, m) => c.privacy !== 'private' || isActive(m);
  const blockedIds = (me) => db.prepare('SELECT blocked_id x FROM blocks WHERE blocker_id=? UNION SELECT blocker_id FROM blocks WHERE blocked_id=?').all(me, me).map((r) => r.x);
  const touch = (cid) => db.prepare('UPDATE communities SET last_activity_at=? WHERE id=?').run(now(), cid);
  const recount = (cid) => db.prepare("UPDATE communities SET member_count=(SELECT COUNT(*) FROM community_members WHERE community_id=? AND status='active'), post_count=(SELECT COUNT(*) FROM community_posts WHERE community_id=? AND status='published') WHERE id=?").run(cid, cid, cid);
  const mediaOf = (ids, userId) => (Array.isArray(ids) ? ids : []).slice(0, 6).map((id) => { const m = kit.readyMedia(int(id, 'media'), userId); if (!['image', 'video'].includes(m.kind)) throw bad('Only photos and videos can be attached.'); return { id: m.id, kind: m.kind, url: m.url }; });

  const shapeComm = (c, me) => { const m = memOf(c.id, me);
    return { id: c.id, slug: c.slug, name: c.name, description: c.description, avatar_url: c.avatar_url, cover_url: c.cover_url, category: c.category, privacy: c.privacy, tags: c.tags ? c.tags.split(',') : [], location: c.location,
      member_count: c.member_count, post_count: c.post_count, featured: !!c.featured, created_at: c.created_at, last_activity_at: c.last_activity_at,
      me: m ? { role: m.role, status: m.status } : null }; };
  const full = (c, me) => { const m = memOf(c.id, me); const out = shapeComm(c, me); const open = canRead(c, m);
    out.rules = open ? c.rules : ''; out.post_perm = c.post_perm; out.require_approval = !!c.require_approval; out.can_read = open; out.is_mod = isMod(m); out.is_owner = !!m && m.status === 'active' && m.role === 'owner';
    out.can_post = isActive(m) && (c.post_perm === 'members' || isMod(m)); out.owner = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(c.owner_id));
    if (out.is_mod) out.pending_requests = db.prepare("SELECT COUNT(*) n FROM community_members WHERE community_id=? AND status='pending'").get(c.id).n + db.prepare("SELECT COUNT(*) n FROM community_posts WHERE community_id=? AND status='pending'").get(c.id).n + db.prepare("SELECT COUNT(*) n FROM community_reports WHERE community_id=? AND status='open'").get(c.id).n;
    return out; };

  // ---------- discovery ----------
  route('GET', '/api/communities/categories', (c) => ({ categories: CATEGORIES.map((n) => ({ name: n, count: db.prepare("SELECT COUNT(*) n FROM communities WHERE category=? AND suspended=0 AND privacy<>'private'").get(n).n })) }));
  route('GET', '/api/communities', (c) => {
    const me = c.user.id; const tab = c.query.get('tab') || 'popular'; const q = norm(c.query.get('q')).slice(0, 60); const cat = norm(c.query.get('category'));
    const minM = Math.max(0, Number(c.query.get('min_members')) || 0); const limit = Math.min(30, Math.max(1, Number(c.query.get('limit')) || 12)); const offset = Math.max(0, Number(c.query.get('offset')) || 0);
    const where = ['c.suspended=0']; const args = [];
    if (tab !== 'joined' && tab !== 'mine') where.push("(c.privacy<>'private' OR EXISTS (SELECT 1 FROM community_members x WHERE x.community_id=c.id AND x.user_id=? AND x.status='active'))"), args.push(me);
    if (q) { const l = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'; where.push("(c.name LIKE ? ESCAPE '\\' OR c.slug LIKE ? ESCAPE '\\' OR c.description LIKE ? ESCAPE '\\' OR c.tags LIKE ? ESCAPE '\\')"); args.push(l, l, l, l); }
    if (cat && CATEGORIES.includes(cat)) { where.push('c.category=?'); args.push(cat); }
    if (minM) { where.push('c.member_count>=?'); args.push(minM); }
    let from = 'communities c', order = 'c.member_count DESC, c.id DESC';
    if (tab === 'featured') { where.push('c.featured=1'); }
    else if (tab === 'trending') { from = 'communities c LEFT JOIN (SELECT community_id, COUNT(*) n FROM community_posts WHERE status=\'published\' AND created_at > unixepoch()-7*86400 GROUP BY community_id) t ON t.community_id=c.id'; order = 'COALESCE(t.n,0) DESC, c.member_count DESC'; }
    else if (tab === 'active') order = 'c.last_activity_at DESC';
    else if (tab === 'new') order = 'c.created_at DESC';
    else if (tab === 'joined') { from = 'communities c JOIN community_members jm ON jm.community_id=c.id AND jm.user_id=? AND jm.status=\'active\''; args.unshift(me); order = 'jm.joined_at DESC'; }
    else if (tab === 'mine') { where.push('c.owner_id=?'); args.push(me); order = 'c.created_at DESC'; }
    else if (tab === 'recommended') { // communities that share categories/tags with the ones you joined, not yet joined
      const mine = db.prepare("SELECT c.category, c.tags FROM communities c JOIN community_members m ON m.community_id=c.id WHERE m.user_id=? AND m.status='active'").all(me); const cats = [...new Set(mine.map((r) => r.category))];
      where.push("c.id NOT IN (SELECT community_id FROM community_members WHERE user_id=? AND status IN ('active','banned'))"); args.push(me);
      if (cats.length) { order = `(CASE WHEN c.category IN (${cats.map(() => '?').join(',')}) THEN 1 ELSE 0 END) DESC, c.member_count DESC`; args.push(...cats); }
    }
    const sort = c.query.get('sort'); if (sort === 'members') order = 'c.member_count DESC'; else if (sort === 'newest') order = 'c.created_at DESC'; else if (sort === 'activity') order = 'c.last_activity_at DESC';
    const rows = db.prepare(`SELECT c.* FROM ${from} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, limit + 1, offset);
    return { communities: rows.slice(0, limit).map((r) => shapeComm(r, me)), more: rows.length > limit };
  });
  route('GET', '/api/me/community-invites', (c) => ({ invites: db.prepare("SELECT c.* FROM communities c JOIN community_members m ON m.community_id=c.id WHERE m.user_id=? AND m.status='invited' AND c.suspended=0").all(c.user.id).map((r) => shapeComm(r, c.user.id)) }));

  // ---------- create / read / edit / delete ----------
  const fields = (b, cur) => {
    const o = {}; const has = (k) => b[k] !== undefined;
    o.name = has('name') ? clip(b.name, 60, 'Community name') : cur.name; o.description = has('description') ? String(b.description || '').trim().slice(0, 1000) : cur.description;
    o.category = has('category') ? (CATEGORIES.includes(b.category) ? b.category : (() => { throw bad('Choose a valid category.'); })()) : cur.category;
    o.rules = has('rules') ? String(b.rules || '').trim().slice(0, 3000) : cur.rules; o.location = has('location') ? String(b.location || '').trim().slice(0, 80) : cur.location;
    o.tags = has('tags') ? tagsOf(b.tags).join(',') : cur.tags;
    o.privacy = has('privacy') ? (['public', 'restricted', 'private'].includes(b.privacy) ? b.privacy : (() => { throw bad('Invalid privacy setting.'); })()) : cur.privacy;
    o.post_perm = has('post_perm') ? (['members', 'mods'].includes(b.post_perm) ? b.post_perm : (() => { throw bad('Invalid posting permission.'); })()) : cur.post_perm;
    o.require_approval = has('require_approval') ? (b.require_approval ? 1 : 0) : cur.require_approval; return o; };
  route('POST', '/api/communities', (c) => {
    const b = c.body; if (c.user.status === 'restricted') throw forbidden('Your account is restricted.');
    if (!A.rateLimit('comm-create:' + c.user.id, 5, 86400e3)) throw new HttpError(429, 'You can create up to 5 communities per day.');
    const slug = norm(b.slug || b.name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30); if (!SLUG.test(slug)) throw bad('The community URL must be 3–30 letters, numbers, dashes or underscores.');
    if (['new', 'create', 'api', 'admin'].includes(slug) || db.prepare('SELECT 1 FROM communities WHERE slug=?').get(slug)) throw new HttpError(409, 'That community URL is already taken.');
    const o = fields(b, { name: '', description: '', category: 'Other', rules: '', location: '', tags: '', privacy: 'public', post_perm: 'members', require_approval: 0 });
    const av = b.avatar_media_id ? kit.readyMedia(int(b.avatar_media_id, 'media'), c.user.id, 'image').url : null; const cv = b.cover_media_id ? kit.readyMedia(int(b.cover_media_id, 'media'), c.user.id, 'image').url : null;
    const id = Number(db.prepare('INSERT INTO communities(owner_id,slug,name,description,avatar_url,cover_url,category,rules,privacy,post_perm,require_approval,location,tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(c.user.id, slug, o.name, o.description, av, cv, o.category, o.rules, o.privacy, o.post_perm, o.require_approval, o.location, o.tags).lastInsertRowid);
    db.prepare("INSERT INTO community_members(community_id,user_id,role,status) VALUES (?,?,'owner','active')").run(id, c.user.id); recount(id);
    return { community: full(db.prepare('SELECT * FROM communities WHERE id=?').get(id), c.user.id) };
  });
  route('GET', '/api/communities/:slug', (c) => ({ community: full(getComm(c.params.slug), c.user.id) }));
  route('PATCH', '/api/communities/:slug', (c) => {
    const cm = getComm(c.params.slug); const m = needMod(cm, c.user.id); const b = c.body;
    if (!(m.role === 'owner') && ['privacy', 'post_perm', 'require_approval', 'category', 'name'].some((k) => b[k] !== undefined)) throw forbidden('Only the owner can change name, category, privacy and posting permissions.');
    const o = fields(b, cm);
    let av = cm.avatar_url, cv = cm.cover_url; if (b.avatar_media_id) av = kit.readyMedia(int(b.avatar_media_id, 'media'), c.user.id, 'image').url; if (b.cover_media_id) cv = kit.readyMedia(int(b.cover_media_id, 'media'), c.user.id, 'image').url;
    db.prepare('UPDATE communities SET name=?,description=?,category=?,rules=?,location=?,tags=?,privacy=?,post_perm=?,require_approval=?,avatar_url=?,cover_url=? WHERE id=?').run(o.name, o.description, o.category, o.rules, o.location, o.tags, o.privacy, o.post_perm, o.require_approval, av, cv, cm.id);
    A.audit(c.user.id, 'community.edit', String(cm.id), Object.keys(b).join(','), c.ip);
    return { community: full(db.prepare('SELECT * FROM communities WHERE id=?').get(cm.id), c.user.id) };
  });
  route('DELETE', '/api/communities/:slug', (c) => {
    const cm = getComm(c.params.slug); const m = memOf(cm.id, c.user.id); if (!m || m.role !== 'owner') throw forbidden('Only the owner can delete a community.');
    db.prepare('DELETE FROM communities WHERE id=?').run(cm.id); A.audit(c.user.id, 'community.delete', String(cm.id), cm.slug, c.ip); return { ok: true };
  });

  // ---------- membership ----------
  route('POST', '/api/communities/:slug/join', (c) => {
    const cm = getComm(c.params.slug); const m = memOf(cm.id, c.user.id);
    if (m && m.status === 'banned') throw forbidden('You cannot join this community.'); if (m && m.status === 'active') return { status: 'active' };
    if (db.prepare("SELECT 1 FROM blocks b JOIN community_members x ON x.community_id=? AND x.role='owner' AND x.user_id=b.blocker_id WHERE b.blocked_id=?").get(cm.id, c.user.id)) throw forbidden('You cannot join this community.');
    const open = cm.privacy === 'public' || (m && m.status === 'invited'); const status = open ? 'active' : 'pending';
    db.prepare("INSERT INTO community_members(community_id,user_id,role,status) VALUES (?,?,'member',?) ON CONFLICT(community_id,user_id) DO UPDATE SET status=excluded.status, joined_at=unixepoch()").run(cm.id, c.user.id, status);
    recount(cm.id);
    if (status === 'pending') for (const r of db.prepare("SELECT user_id FROM community_members WHERE community_id=? AND status='active' AND role IN ('owner','mod')").all(cm.id)) notifySystem(r.user_id, 'community', `${c.user.full_name} requested to join ${cm.name}`, `/c/${cm.slug}?tab=manage`);
    return { status };
  });
  route('POST', '/api/communities/:slug/leave', (c) => {
    const cm = getComm(c.params.slug); const m = memOf(cm.id, c.user.id); if (!m) throw bad('You are not a member.'); if (m.role === 'owner') throw bad('The owner cannot leave. Delete the community or hand it over first.');
    if (m.status === 'banned') throw forbidden('You cannot change this membership.');
    db.prepare('DELETE FROM community_members WHERE community_id=? AND user_id=?').run(cm.id, c.user.id); recount(cm.id); return { ok: true };
  });
  route('GET', '/api/communities/:slug/members', (c) => {
    const cm = getComm(c.params.slug); const m = memOf(cm.id, c.user.id); const status = c.query.get('status') || 'active'; const q = norm(c.query.get('q')).slice(0, 40);
    if (status !== 'active') needMod(cm, c.user.id); else if (!canRead(cm, m)) throw forbidden('Join this community to see its members.');
    if (!['active', 'pending', 'banned', 'invited'].includes(status)) throw bad('Invalid status.');
    const l = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    const rows = db.prepare(`SELECT u.id,u.username,u.full_name,u.avatar_url,m.role,m.status,m.joined_at FROM community_members m JOIN users u ON u.id=m.user_id WHERE m.community_id=? AND m.status=? AND (u.username LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\') ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'mod' THEN 1 ELSE 2 END, m.joined_at DESC LIMIT 100`).all(cm.id, status, l, l);
    return { members: rows };
  });
  const target = (c, slug) => { const cm = getComm(slug); const me = needMod(cm, c.user.id); const uid = int(c.params.uid, 'user'); const t = memOf(cm.id, uid); if (!t) throw notFound('That user is not part of this community.'); return { cm, me, uid, t }; };
  const outranks = (me, t) => me.role === 'owner' ? t.role !== 'owner' : t.role === 'member';
  route('POST', '/api/communities/:slug/members/:uid/approve', (c) => { const { cm, uid, t } = target(c, c.params.slug); if (t.status !== 'pending') throw bad('No pending request.'); db.prepare("UPDATE community_members SET status='active', joined_at=unixepoch() WHERE community_id=? AND user_id=?").run(cm.id, uid); recount(cm.id); notifySystem(uid, 'community', `You were approved to join ${cm.name}`, `/c/${cm.slug}`); return { ok: true }; });
  route('POST', '/api/communities/:slug/members/:uid/reject', (c) => { const { cm, uid, t } = target(c, c.params.slug); if (t.status !== 'pending') throw bad('No pending request.'); db.prepare('DELETE FROM community_members WHERE community_id=? AND user_id=?').run(cm.id, uid); notifySystem(uid, 'community', `Your request to join ${cm.name} was declined`, '/communities'); return { ok: true }; });
  route('POST', '/api/communities/:slug/members/:uid/remove', (c) => { const { cm, me, uid, t } = target(c, c.params.slug); if (!outranks(me, t)) throw forbidden('You cannot remove this member.'); db.prepare('DELETE FROM community_members WHERE community_id=? AND user_id=?').run(cm.id, uid); recount(cm.id); A.audit(c.user.id, 'community.remove', String(cm.id), 'user ' + uid, c.ip); return { ok: true }; });
  route('POST', '/api/communities/:slug/members/:uid/ban', (c) => { const { cm, me, uid, t } = target(c, c.params.slug); if (!outranks(me, t)) throw forbidden('You cannot ban this member.'); db.prepare("UPDATE community_members SET status='banned', role='member' WHERE community_id=? AND user_id=?").run(cm.id, uid); recount(cm.id); A.audit(c.user.id, 'community.ban', String(cm.id), 'user ' + uid, c.ip); return { ok: true }; });
  route('POST', '/api/communities/:slug/members/:uid/unban', (c) => { const { cm, uid, t } = target(c, c.params.slug); if (t.status !== 'banned') throw bad('This user is not banned.'); db.prepare('DELETE FROM community_members WHERE community_id=? AND user_id=?').run(cm.id, uid); return { ok: true }; });
  route('POST', '/api/communities/:slug/members/:uid/role', (c) => { const cm = getComm(c.params.slug); const me = memOf(cm.id, c.user.id); if (!me || me.role !== 'owner' || me.status !== 'active') throw forbidden('Only the owner can manage moderators.');
    const uid = int(c.params.uid, 'user'); const t = memOf(cm.id, uid); if (!t || t.status !== 'active') throw notFound('That user is not an active member.'); if (t.role === 'owner') throw bad('The owner role cannot change.');
    const role = c.body.role; if (!['mod', 'member'].includes(role)) throw bad('Role must be moderator or member.'); db.prepare('UPDATE community_members SET role=? WHERE community_id=? AND user_id=?').run(role, cm.id, uid);
    if (role === 'mod') notifySystem(uid, 'community', `You are now a moderator of ${cm.name}`, `/c/${cm.slug}`); A.audit(c.user.id, 'community.role', String(cm.id), `user ${uid} -> ${role}`, c.ip); return { ok: true }; });
  route('POST', '/api/communities/:slug/invite', (c) => {
    const cm = getComm(c.params.slug); const m = memOf(cm.id, c.user.id); if (!isActive(m)) throw forbidden('Only members can invite.'); if (cm.privacy !== 'public' && !isMod(m)) throw forbidden('Only moderators can invite to this community.');
    const u = kit.findUser(clip(c.body.username, 24, 'Username')); if (kit.isBlockedEitherWay(c.user.id, u.id)) throw forbidden('You cannot invite this user.');
    const t = memOf(cm.id, u.id); if (t && t.status === 'banned') throw forbidden('This user is banned from the community.'); if (t && ['active', 'invited'].includes(t.status)) throw bad(t.status === 'active' ? 'Already a member.' : 'Already invited.');
    if (!A.rateLimit('comm-invite:' + c.user.id, 30, 86400e3)) throw new HttpError(429, 'Invitation limit reached for today.');
    db.prepare("INSERT INTO community_members(community_id,user_id,role,status,invited_by) VALUES (?,?,'member','invited',?) ON CONFLICT(community_id,user_id) DO UPDATE SET status='invited', invited_by=excluded.invited_by").run(cm.id, u.id, c.user.id);
    notifySystem(u.id, 'community', `${c.user.full_name} invited you to join ${cm.name}`, `/c/${cm.slug}`); return { ok: true };
  });
  route('POST', '/api/communities/:slug/share', (c) => { const cm = getComm(c.params.slug); if (cm.privacy === 'private' && !isActive(memOf(cm.id, c.user.id))) throw forbidden('Private communities can only be shared by members.');
    const att = { kind: 'community', slug: cm.slug, name: cm.name, members: cm.member_count, privacy: cm.privacy, avatar_url: cm.privacy === 'public' ? cm.avatar_url : null };
    return { ok: true, sent: kit.sendToTargets(c.user, c.body, String(c.body.note || '').slice(0, 300), att) }; });

  // ---------- posts ----------
  const shapePost = (p, me, cm) => { const u = db.prepare('SELECT * FROM users WHERE id=?').get(p.user_id); const poll = p.poll ? JSON.parse(p.poll) : null;
    let pollOut = null; if (poll) { const votes = db.prepare('SELECT option_idx i, COUNT(*) n FROM community_poll_votes WHERE post_id=? GROUP BY option_idx').all(p.id); const mine = db.prepare('SELECT option_idx i FROM community_poll_votes WHERE post_id=? AND user_id=?').get(p.id, me);
      pollOut = { options: poll.options.map((t, i) => ({ text: t, votes: (votes.find((v) => v.i === i) || { n: 0 }).n })), my_vote: mine ? mine.i : null, total: votes.reduce((a, v) => a + v.n, 0) }; }
    let rp = null; if (p.repost_of) { const o = db.prepare('SELECT p.*, c.slug, c.name cname, c.privacy FROM community_posts p JOIN communities c ON c.id=p.community_id WHERE p.id=?').get(p.repost_of); if (o && o.status === 'published' && o.privacy === 'public') { const ou = db.prepare('SELECT * FROM users WHERE id=?').get(o.user_id); rp = { id: o.id, body: o.body.slice(0, 400), media: o.media ? JSON.parse(o.media) : null, author: publicUser(ou), community: { slug: o.slug, name: o.cname } }; } else rp = { unavailable: true }; }
    return { id: p.id, community_id: p.community_id, kind: p.kind, body: p.body, media: p.media ? JSON.parse(p.media) : [], poll: pollOut, repost: rp, status: p.status, pinned: !!p.pinned_at, created_at: p.created_at, edited_at: p.edited_at, author: publicUser(u),
      likes: db.prepare('SELECT COUNT(*) n FROM community_post_likes WHERE post_id=?').get(p.id).n, liked: !!db.prepare('SELECT 1 FROM community_post_likes WHERE post_id=? AND user_id=?').get(p.id, me),
      comments: db.prepare('SELECT COUNT(*) n FROM community_comments WHERE post_id=?').get(p.id).n, saved: !!db.prepare('SELECT 1 FROM community_post_saves WHERE post_id=? AND user_id=?').get(p.id, me),
      reposts: db.prepare("SELECT COUNT(*) n FROM community_posts WHERE repost_of=? AND status='published'").get(p.id).n, can_delete: p.user_id === me || isMod(memOf(p.community_id, me)), can_edit: p.user_id === me && p.kind !== 'repost' }; };
  route('GET', '/api/communities/:slug/posts', (c) => {
    const cm = getComm(c.params.slug); const m = memOf(cm.id, c.user.id); if (!canRead(cm, m)) throw forbidden('Join this community to see its posts.');
    const q = norm(c.query.get('q')).slice(0, 60); const kind = c.query.get('kind'); const before = Number(c.query.get('before')) || 0; const limit = 15; const blk = blockedIds(c.user.id);
    const where = ["p.community_id=?", "p.status='published'"]; const args = [cm.id];
    if (q) { const l = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'; where.push("p.body LIKE ? ESCAPE '\\'"); args.push(l); }
    if (kind && KINDS.includes(kind)) { where.push('p.kind=?'); args.push(kind); }
    if (before) { where.push('p.id<?'); args.push(before); } if (blk.length) where.push(`p.user_id NOT IN (${blk.join(',')})`);
    const rows = db.prepare(`SELECT p.* FROM community_posts p WHERE ${where.join(' AND ')} ORDER BY ${before || q ? '' : 'p.pinned_at IS NULL, p.pinned_at DESC,'} p.id DESC LIMIT ?`).all(...args, limit + 1);
    return { posts: rows.slice(0, limit).map((p) => shapePost(p, c.user.id, cm)), more: rows.length > limit };
  });
  route('GET', '/api/communities/:slug/queue', (c) => { const cm = getComm(c.params.slug); needMod(cm, c.user.id); return { posts: db.prepare("SELECT * FROM community_posts WHERE community_id=? AND status='pending' ORDER BY id").all(cm.id).map((p) => shapePost(p, c.user.id, cm)) }; });
  route('POST', '/api/communities/:slug/posts', (c) => {
    const cm = getComm(c.params.slug); const m = memOf(cm.id, c.user.id); if (!isActive(m)) throw forbidden(m && m.status === 'banned' ? 'You are banned from this community.' : 'Join this community to post.');
    const b = c.body; const kind = KINDS.includes(b.kind) ? b.kind : 'text'; const mod = isMod(m);
    if (cm.post_perm === 'mods' && !mod) throw forbidden('Only moderators can post in this community.'); if (kind === 'announcement' && !mod) throw forbidden('Only moderators can post announcements.');
    if (!A.rateLimit('comm-post:' + c.user.id, 60, 3600e3)) throw new HttpError(429, 'You are posting too fast.');
    let body = String(b.body || '').trim().slice(0, 3000), media = null, poll = null, repost = null;
    if (b.repost_of) { const o = db.prepare('SELECT p.*, c.privacy, c.suspended FROM community_posts p JOIN communities c ON c.id=p.community_id WHERE p.id=?').get(int(b.repost_of, 'post')); if (!o || o.status !== 'published' || o.privacy !== 'public' || o.suspended) throw bad('Only posts from public communities can be reposted.'); if (o.user_id === c.user.id) throw bad('You cannot repost your own post.');
      if (o.repost_of) throw bad('Reposts cannot be reposted; repost the original instead.'); if (db.prepare("SELECT 1 FROM community_posts WHERE repost_of=? AND community_id=? AND user_id=? AND status<>'removed'").get(o.id, cm.id, c.user.id)) throw new HttpError(409, 'You already reposted this here.'); repost = o.id; }
    else if (kind === 'media') { media = mediaOf(b.media_ids, c.user.id); if (!media.length) throw bad('Attach at least one photo or video.'); }
    else if (kind === 'poll') { const opts = (Array.isArray(b.options) ? b.options : []).map((x) => String(x).trim().slice(0, 80)).filter(Boolean); if (opts.length < 2 || opts.length > 6) throw bad('A poll needs 2 to 6 options.'); poll = { options: opts }; if (!body) throw bad('Ask a question for the poll.'); }
    else if (!body) throw bad('Write something first.');
    const status = cm.require_approval && !mod ? 'pending' : 'published';
    const id = Number(db.prepare('INSERT INTO community_posts(community_id,user_id,kind,body,media,poll,repost_of,status) VALUES (?,?,?,?,?,?,?,?)').run(cm.id, c.user.id, repost ? 'repost' : kind, body, media ? JSON.stringify(media) : null, poll ? JSON.stringify(poll) : null, repost, status).lastInsertRowid);
    if (status === 'published') { recount(cm.id); touch(cm.id); for (const un of [...new Set((body.match(/@([a-zA-Z0-9_]{2,24})/g) || []).map((x) => x.slice(1)))].slice(0, 5)) { const u = db.prepare('SELECT id FROM users WHERE username=?').get(un.toLowerCase()); if (u && u.id !== c.user.id && isActive(memOf(cm.id, u.id))) notifySystem(u.id, 'mention', `${c.user.full_name} mentioned you in ${cm.name}`, `/c/${cm.slug}`); }
      if (kind === 'announcement') for (const r of db.prepare("SELECT user_id FROM community_members WHERE community_id=? AND status='active' AND user_id<>? LIMIT 500").all(cm.id, c.user.id)) notifySystem(r.user_id, 'community', `Announcement in ${cm.name}`, `/c/${cm.slug}`); }
    else for (const r of db.prepare("SELECT user_id FROM community_members WHERE community_id=? AND status='active' AND role IN ('owner','mod')").all(cm.id)) notifySystem(r.user_id, 'community', `A post in ${cm.name} needs approval`, `/c/${cm.slug}?tab=manage`);
    return { post: shapePost(db.prepare('SELECT * FROM community_posts WHERE id=?').get(id), c.user.id, cm), pending: status === 'pending' };
  });
  const postCtx = (c, needActive = false) => { const p = db.prepare('SELECT * FROM community_posts WHERE id=?').get(int(c.params.id, 'post')); if (!p || p.status === 'removed') throw notFound('Post not found'); const cm = db.prepare('SELECT * FROM communities WHERE id=?').get(p.community_id); if (cm.suspended) throw notFound('Post not found');
    const m = memOf(cm.id, c.user.id); if (!canRead(cm, m)) throw notFound('Post not found'); if (p.status === 'pending' && p.user_id !== c.user.id && !isMod(m)) throw notFound('Post not found'); if (needActive && !isActive(m)) throw forbidden('Join this community to do that.'); if (kit.isBlockedEitherWay(c.user.id, p.user_id) && p.user_id !== c.user.id) throw notFound('Post not found'); return { p, cm, m }; };
  route('GET', '/api/community-posts/:id', (c) => { const { p, cm } = postCtx(c); return { post: shapePost(p, c.user.id, cm), community: shapeComm(cm, c.user.id) }; });
  route('PATCH', '/api/community-posts/:id', (c) => { const { p } = postCtx(c); if (p.user_id !== c.user.id || p.kind === 'repost') throw forbidden('You can only edit your own posts.'); const body = clip(c.body.body, 3000, 'Post'); db.prepare('UPDATE community_posts SET body=?, edited_at=unixepoch() WHERE id=?').run(body, p.id); return { ok: true }; });
  route('DELETE', '/api/community-posts/:id', (c) => { const { p, cm, m } = postCtx(c); if (p.user_id !== c.user.id && !isMod(m)) throw forbidden('You cannot delete this post.'); db.prepare("UPDATE community_posts SET status='removed', pinned_at=NULL WHERE id=?").run(p.id); recount(cm.id); if (p.user_id !== c.user.id) A.audit(c.user.id, 'community.post.remove', String(cm.id), 'post ' + p.id, c.ip); return { ok: true }; });
  route('POST', '/api/community-posts/:id/pin', (c) => { const { p, cm } = postCtx(c); needMod(cm, c.user.id); if (p.status !== 'published') throw bad('Only published posts can be pinned.'); if (db.prepare('SELECT COUNT(*) n FROM community_posts WHERE community_id=? AND pinned_at IS NOT NULL').get(cm.id).n >= 3) throw bad('You can pin up to 3 posts.'); db.prepare('UPDATE community_posts SET pinned_at=unixepoch() WHERE id=?').run(p.id); return { ok: true }; });
  route('POST', '/api/community-posts/:id/unpin', (c) => { const { p, cm } = postCtx(c); needMod(cm, c.user.id); db.prepare('UPDATE community_posts SET pinned_at=NULL WHERE id=?').run(p.id); return { ok: true }; });
  route('POST', '/api/community-posts/:id/approve', (c) => { const { p, cm } = postCtx(c); needMod(cm, c.user.id); if (p.status !== 'pending') throw bad('Not awaiting approval.'); db.prepare("UPDATE community_posts SET status='published', created_at=unixepoch() WHERE id=?").run(p.id); recount(cm.id); touch(cm.id); notifySystem(p.user_id, 'community', `Your post in ${cm.name} was approved`, `/c/${cm.slug}`); return { ok: true }; });
  route('POST', '/api/community-posts/:id/reject', (c) => { const { p, cm } = postCtx(c); needMod(cm, c.user.id); if (p.status !== 'pending') throw bad('Not awaiting approval.'); db.prepare("UPDATE community_posts SET status='removed' WHERE id=?").run(p.id); notifySystem(p.user_id, 'community', `Your post in ${cm.name} was not approved`, `/c/${cm.slug}`); return { ok: true }; });
  route('POST', '/api/community-posts/:id/like', (c) => { const { p, cm } = postCtx(c, true); if (p.status !== 'published') throw bad('Not available.'); const r = db.prepare('INSERT OR IGNORE INTO community_post_likes(post_id,user_id) VALUES (?,?)').run(p.id, c.user.id); if (r.changes && p.user_id !== c.user.id) notifySystem(p.user_id, 'like', `${c.user.full_name} liked your post in ${cm.name}`, `/c/${cm.slug}`); return { ok: true }; });
  route('DELETE', '/api/community-posts/:id/like', (c) => { const { p } = postCtx(c); db.prepare('DELETE FROM community_post_likes WHERE post_id=? AND user_id=?').run(p.id, c.user.id); return { ok: true }; });
  route('POST', '/api/community-posts/:id/save', (c) => { const { p } = postCtx(c); db.prepare('INSERT OR IGNORE INTO community_post_saves(post_id,user_id) VALUES (?,?)').run(p.id, c.user.id); return { ok: true }; });
  route('DELETE', '/api/community-posts/:id/save', (c) => { const { p } = postCtx(c); db.prepare('DELETE FROM community_post_saves WHERE post_id=? AND user_id=?').run(p.id, c.user.id); return { ok: true }; });
  route('POST', '/api/community-posts/:id/vote', (c) => { const { p } = postCtx(c, true); if (!p.poll || p.status !== 'published') throw bad('This post has no poll.'); const n = JSON.parse(p.poll).options.length; const i = Number(c.body.option); if (!Number.isInteger(i) || i < 0 || i >= n) throw bad('Invalid option.');
    db.prepare('INSERT INTO community_poll_votes(post_id,user_id,option_idx) VALUES (?,?,?) ON CONFLICT(post_id,user_id) DO UPDATE SET option_idx=excluded.option_idx').run(p.id, c.user.id, i); return { poll: shapePost(p, c.user.id).poll }; });
  route('GET', '/api/community-posts/:id/comments', (c) => { const { p } = postCtx(c); const blk = blockedIds(c.user.id); const rows = db.prepare('SELECT c.*, u.username, u.full_name, u.avatar_url FROM community_comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id LIMIT 300').all(p.id).filter((r) => !blk.includes(r.user_id));
    return { comments: rows.map((r) => ({ id: r.id, parent_id: r.parent_id, body: r.body, created_at: r.created_at, author: { id: r.user_id, username: r.username, full_name: r.full_name, avatar_url: r.avatar_url }, can_delete: r.user_id === c.user.id || p.user_id === c.user.id || isMod(memOf(p.community_id, c.user.id)) })) }; });
  route('POST', '/api/community-posts/:id/comments', (c) => { const { p, cm } = postCtx(c, true); if (p.status !== 'published') throw bad('Not available.'); const body = clip(c.body.body, 1000, 'Comment'); let parent = null; if (c.body.parent_id) { const pr = db.prepare('SELECT id,parent_id FROM community_comments WHERE id=? AND post_id=?').get(int(c.body.parent_id, 'comment'), p.id); if (!pr) throw notFound('Comment not found'); parent = pr.parent_id || pr.id; }
    if (!A.rateLimit('comm-cmt:' + c.user.id, 120, 3600e3)) throw new HttpError(429, 'Slow down a little.');
    const id = Number(db.prepare('INSERT INTO community_comments(post_id,user_id,parent_id,body) VALUES (?,?,?,?)').run(p.id, c.user.id, parent, body).lastInsertRowid); touch(cm.id); if (p.user_id !== c.user.id) notifySystem(p.user_id, 'comment', `${c.user.full_name} commented on your post in ${cm.name}`, `/c/${cm.slug}`);
    return { comment: { id, parent_id: parent, body, created_at: now(), author: { id: c.user.id, username: c.user.username, full_name: c.user.full_name, avatar_url: c.user.avatar_url || null }, can_delete: true } }; });
  route('DELETE', '/api/community-posts/:id/comments/:cid', (c) => { const { p, m } = postCtx(c); const r = db.prepare('SELECT * FROM community_comments WHERE id=? AND post_id=?').get(int(c.params.cid, 'comment'), p.id); if (!r) throw notFound('Comment not found'); if (r.user_id !== c.user.id && p.user_id !== c.user.id && !isMod(m)) throw forbidden('You cannot delete this comment.'); db.prepare('DELETE FROM community_comments WHERE id=? OR parent_id=?').run(r.id, r.id); return { ok: true }; });
  route('POST', '/api/community-posts/:id/share', (c) => { const { p, cm } = postCtx(c); if (cm.privacy === 'private') throw forbidden('Posts in private communities cannot be shared outside.'); const att = { kind: 'community_post', post_id: p.id, slug: cm.slug, community: cm.name, author: { username: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(p.user_id)).username }, text: p.body.slice(0, 120) };
    return { ok: true, sent: kit.sendToTargets(c.user, c.body, String(c.body.note || '').slice(0, 300), att) }; });
  route('POST', '/api/community-posts/:id/report', (c) => { const { p, cm } = postCtx(c); if (p.user_id === c.user.id) throw bad('You cannot report your own post.'); const reason = clip(c.body.reason, 300, 'Reason'); if (db.prepare("SELECT 1 FROM community_reports WHERE post_id=? AND reporter_id=? AND status='open'").get(p.id, c.user.id)) throw new HttpError(409, 'You already reported this.');
    db.prepare('INSERT INTO community_reports(community_id,post_id,reporter_id,reason) VALUES (?,?,?,?)').run(cm.id, p.id, c.user.id, reason); for (const r of db.prepare("SELECT user_id FROM community_members WHERE community_id=? AND status='active' AND role IN ('owner','mod')").all(cm.id)) notifySystem(r.user_id, 'community', `A post in ${cm.name} was reported`, `/c/${cm.slug}?tab=manage`); return { ok: true }; });
  route('GET', '/api/me/saved-community-posts', (c) => ({ posts: db.prepare("SELECT p.* FROM community_post_saves s JOIN community_posts p ON p.id=s.post_id JOIN communities c ON c.id=p.community_id WHERE s.user_id=? AND p.status='published' AND c.suspended=0 AND (c.privacy<>'private' OR EXISTS (SELECT 1 FROM community_members m WHERE m.community_id=c.id AND m.user_id=? AND m.status='active')) ORDER BY p.id DESC LIMIT 50").all(c.user.id, c.user.id).map((p) => shapePost(p, c.user.id)) }));

  // ---------- moderation ----------
  route('GET', '/api/communities/:slug/reports', (c) => { const cm = getComm(c.params.slug); needMod(cm, c.user.id);
    const rows = db.prepare("SELECT r.*, u.username reporter FROM community_reports r JOIN users u ON u.id=r.reporter_id WHERE r.community_id=? AND r.status='open' ORDER BY r.id DESC LIMIT 100").all(cm.id);
    return { reports: rows.map((r) => { const p = r.post_id ? db.prepare('SELECT * FROM community_posts WHERE id=?').get(r.post_id) : null; return { id: r.id, reason: r.reason, reporter: r.reporter, created_at: r.created_at, post: p && p.status !== 'removed' ? shapePost(p, c.user.id, cm) : null }; }) }; });
  route('POST', '/api/communities/:slug/reports/:rid', (c) => { const cm = getComm(c.params.slug); needMod(cm, c.user.id); const r = db.prepare("SELECT * FROM community_reports WHERE id=? AND community_id=? AND status='open'").get(int(c.params.rid, 'report'), cm.id); if (!r) throw notFound('Report not found'); const act = c.body.action;
    if (!['remove', 'dismiss'].includes(act)) throw bad('Choose remove or dismiss.'); if (act === 'remove' && r.post_id) { db.prepare("UPDATE community_posts SET status='removed', pinned_at=NULL WHERE id=?").run(r.post_id); recount(cm.id); }
    db.prepare("UPDATE community_reports SET status=? WHERE id=?").run(act === 'remove' ? 'actioned' : 'dismissed', r.id); A.audit(c.user.id, 'community.report.' + act, String(cm.id), 'report ' + r.id, c.ip); return { ok: true }; });
  route('GET', '/api/communities/:slug/analytics', (c) => { const cm = getComm(c.params.slug); needMod(cm, c.user.id); const w = now() - 7 * 86400; const n = (sql, ...a) => db.prepare(sql).get(...a).n;
    return { members: cm.member_count, new_members_7d: n("SELECT COUNT(*) n FROM community_members WHERE community_id=? AND status='active' AND joined_at>?", cm.id, w), posts: cm.post_count, posts_7d: n("SELECT COUNT(*) n FROM community_posts WHERE community_id=? AND status='published' AND created_at>?", cm.id, w),
      likes: n("SELECT COUNT(*) n FROM community_post_likes l JOIN community_posts p ON p.id=l.post_id WHERE p.community_id=?", cm.id), comments: n('SELECT COUNT(*) n FROM community_comments x JOIN community_posts p ON p.id=x.post_id WHERE p.community_id=?', cm.id),
      pending_members: n("SELECT COUNT(*) n FROM community_members WHERE community_id=? AND status='pending'", cm.id), pending_posts: n("SELECT COUNT(*) n FROM community_posts WHERE community_id=? AND status='pending'", cm.id), open_reports: n("SELECT COUNT(*) n FROM community_reports WHERE community_id=? AND status='open'", cm.id),
      top_posts: db.prepare("SELECT p.id, substr(p.body,1,80) body, (SELECT COUNT(*) FROM community_post_likes WHERE post_id=p.id) likes, (SELECT COUNT(*) FROM community_comments WHERE post_id=p.id) comments FROM community_posts p WHERE p.community_id=? AND p.status='published' ORDER BY (SELECT COUNT(*) FROM community_post_likes WHERE post_id=p.id)+(SELECT COUNT(*) FROM community_comments WHERE post_id=p.id) DESC LIMIT 5").all(cm.id) }; });

  // ---------- site admin hooks (used by the admin dashboard) ----------
  kit.communityAdmin = { list: (q) => db.prepare("SELECT c.id,c.slug,c.name,c.privacy,c.member_count,c.post_count,c.featured,c.suspended,c.created_at,u.username owner FROM communities c JOIN users u ON u.id=c.owner_id WHERE c.name LIKE ? ESCAPE '\\' OR c.slug LIKE ? ESCAPE '\\' ORDER BY c.id DESC LIMIT 100").all(q, q) };
};
