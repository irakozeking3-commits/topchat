'use strict';
// Messaging v2: 1:1 and group chats, message requests, replies, reactions, forwarding, unsend, search, mute/pin,
// typing, presence and sent/delivered/read receipts. Every indicator is derived from an event the server actually recorded.
module.exports = (kit) => {
  const { route, db, bad, forbidden, notFound, int, HttpError, A, publicUser, push, isBlockedEitherWay, follows, clip, getPrefs } = kit;
  const streams = kit.streams;
  const ATT_LABEL = { image: '📷 Photo', video: '🎬 Video', audio: '🎤 Voice message', file: '📎 File', product: '🛍️ Product' };
  const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🙏', '👏'];
  const safeJson = (t) => { try { return JSON.parse(t); } catch { return null; } };
  const online = (id) => (streams.get(id)?.size || 0) > 0;
  const maxMsgId = (conv) => db.prepare('SELECT COALESCE(MAX(id),0) m FROM messages WHERE conversation_id=?').get(conv).m;
  const members = (conv) => db.prepare(`SELECT u.id, u.username, u.full_name, u.avatar_url, u.status, cp.role, cp.accepted, cp.last_read_message_id lr, cp.last_delivered_message_id ld,
      cp.muted_until, cp.pinned_at, cp.cleared_before_id cb, COALESCE(p.show_presence,1) show_presence, COALESCE(p.show_read_receipts,1) show_rr, u.last_seen_at
      FROM conversation_participants cp JOIN users u ON u.id=cp.user_id LEFT JOIN user_preferences p ON p.user_id=u.id WHERE cp.conversation_id=?`).all(conv);
  function requireConv(convId, userId) {
    const row = db.prepare('SELECT * FROM conversation_participants WHERE conversation_id=? AND user_id=?').get(convId, userId);
    if (!row) throw notFound('Conversation not found'); // 404, never 403, so conversation IDs cannot be probed
    return row;
  }
  kit.requireConv = requireConv;
  const toAll = (conv, ev, data, except) => { for (const m of db.prepare('SELECT user_id FROM conversation_participants WHERE conversation_id=?').all(conv)) if (m.user_id !== except) push(m.user_id, ev, data); };

  function shapeMessage(m) {
    const gone = !!m.deleted_at;
    return { id: m.id, conversation_id: m.conversation_id, sender_id: m.sender_id, body: gone ? '' : m.body, reply_to_id: m.reply_to_id, client_id: m.client_id, created_at: m.created_at,
      reactions: gone ? [] : (m.reactions || []), attachment: gone || !m.attachment ? null : safeJson(m.attachment), deleted: gone, forwarded: !!m.forwarded, system: !!m.system };
  }
  kit.shapeMessage = shapeMessage;
  const withReactions = (rows) => { const rx = db.prepare('SELECT user_id, emoji FROM message_reactions WHERE message_id=?'); return rows.map((m) => shapeMessage({ ...m, reactions: rx.all(m.id) })); };
  const previewOf = (last) => { if (!last) return null; if (last.deleted_at) return { id: last.id, sender_id: last.sender_id, body: 'Message unsent', created_at: last.created_at };
    const att = last.attachment ? safeJson(last.attachment) : null; return { id: last.id, sender_id: last.sender_id, body: last.body || (att ? ATT_LABEL[att.kind] || '📎 Attachment' : ''), created_at: last.created_at, system: !!last.system }; };

  function convSummary(convId, me) {
    const conv = db.prepare('SELECT * FROM conversations WHERE id=?').get(convId);
    const ms = members(convId); const mine = ms.find((x) => x.id === me);
    const others = ms.filter((x) => x.id !== me);
    const last = db.prepare('SELECT id, sender_id, body, attachment, created_at, deleted_at, system FROM messages WHERE conversation_id=? AND id>? AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id=?) ORDER BY id DESC LIMIT 1').get(convId, mine.cb, me);
    const unread = db.prepare('SELECT COUNT(*) n FROM messages WHERE conversation_id=? AND sender_id<>? AND id>? AND id>? AND system=0 AND deleted_at IS NULL AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id=?)').get(convId, me, mine.lr, mine.cb, me).n;
    const rrOff = !mine.show_rr;
    const receipts = others.map((o) => ({ user_id: o.id, read: rrOff || !o.show_rr ? 0 : o.lr, delivered: o.ld }));
    const canSee = (o) => o.show_presence && mine.show_presence;
    const dm = !conv.is_group ? others[0] : null;
    const base = { id: convId, is_group: !!conv.is_group, title: conv.title, image_url: conv.image_url, last_message: previewOf(last), unread, muted: mine.muted_until > Date.now() / 1000, muted_until: mine.muted_until,
      pinned: !!mine.pinned_at, accepted: mine.accepted, request: mine.accepted === 0, my_role: mine.role, receipts, last_activity: conv.last_message_at, created_by: conv.created_by };
    if (conv.is_group) return { ...base, user: null, members: ms.filter((x) => x.status !== 'suspended').map((x) => ({ ...publicUser(x), role: x.role, online: x.id !== me && online(x.id) && canSee(x) })), other_last_read: 0 };
    if (!dm) return { ...base, user: null };
    const rd = receipts[0];
    return { ...base, user: { ...publicUser(dm), online: online(dm.id) && canSee(dm), last_seen_at: canSee(dm) ? dm.last_seen_at : null }, other_last_read: rd.read, other_last_delivered: rd.delivered };
  }
  kit.convSummary = convSummary;

  // ---------- list ----------
  route('GET', '/api/conversations', (c) => {
    const me = c.user.id; const folder = c.query.get('folder') === 'requests' ? 'requests' : 'primary';
    const ids = db.prepare(`SELECT c.id FROM conversations c JOIN conversation_participants cp ON cp.conversation_id=c.id AND cp.user_id=?
      WHERE (cp.cleared_before_id=0 OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.id>cp.cleared_before_id))
      ORDER BY (cp.pinned_at IS NULL), cp.pinned_at DESC, c.last_message_at DESC, c.id DESC LIMIT 200`).all(me).map((r) => r.id);
    const all = ids.map((id) => convSummary(id, me)).filter((s) => (s.is_group || s.user) && !(s.user && isBlockedEitherWay(me, s.user.id)));
    const primary = all.filter((s) => s.accepted === 1); const requests = all.filter((s) => s.accepted === 0);
    const list = folder === 'requests' ? requests : primary;
    return { conversations: list, unread_total: primary.filter((s) => !s.muted).reduce((a, s) => a + s.unread, 0), requests_count: requests.length };
  });
  route('GET', '/api/conversations/:id', (c) => { const id = int(c.params.id); requireConv(id, c.user.id); return { conversation: convSummary(id, c.user.id) }; });

  // ---------- create 1:1 ----------
  const canMessage = (from, to) => {
    if (isBlockedEitherWay(from.id, to.id)) throw forbidden('You cannot message this user.');
    const p = getPrefs(to.id);
    if (p.msg_privacy === 'following' && !follows(to.id, from.id)) throw forbidden('This person only accepts messages from people they follow.');
  };
  function dmBetween(a, b) {
    return (db.prepare(`SELECT a.conversation_id id FROM conversation_participants a JOIN conversation_participants b ON a.conversation_id=b.conversation_id
      JOIN conversations c ON c.id=a.conversation_id AND c.is_group=0 WHERE a.user_id=? AND b.user_id=? LIMIT 1`).get(a, b) || {}).id;
  }
  function ensureDm(from, to) {
    let id = dmBetween(from.id, to.id); if (id) return id;
    canMessage(from, to);
    const accepted = follows(to.id, from.id) ? 1 : 0; // people you do not follow land in Requests
    db.exec('BEGIN');
    try {
      id = Number(db.prepare('INSERT INTO conversations(created_by) VALUES (?)').run(from.id).lastInsertRowid);
      db.prepare('INSERT INTO conversation_participants(conversation_id,user_id,accepted) VALUES (?,?,1)').run(id, from.id);
      db.prepare('INSERT INTO conversation_participants(conversation_id,user_id,accepted) VALUES (?,?,?)').run(id, to.id, accepted);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return id;
  }
  route('POST', '/api/conversations', (c) => {
    const other = kit.findUser(clip(c.body.username, 24, 'Username'));
    if (other.id === c.user.id) throw bad('You cannot message yourself.');
    return { conversation: convSummary(ensureDm(c.user, other), c.user.id) };
  });

  // ---------- groups ----------
  const sysMsg = (conv, actor, text) => {
    const r = db.prepare("INSERT INTO messages(conversation_id,sender_id,body,system) VALUES (?,?,?,1)").run(conv, actor, text);
    db.prepare('UPDATE conversations SET last_message_at=unixepoch() WHERE id=?').run(conv);
    const msg = shapeMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(Number(r.lastInsertRowid)));
    toAll(conv, 'message', { message: msg, from: null, system: true });
  };
  function usersByNames(names, me) {
    const out = [];
    for (const n of [...new Set((Array.isArray(names) ? names : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean))].slice(0, 49)) {
      const u = db.prepare("SELECT id, username, full_name, avatar_url FROM users WHERE username=? AND status IN ('active','restricted') AND role<>'admin'").get(n);
      if (!u) throw bad(`User @${n} not found.`);
      if (u.id === me.id) continue;
      if (isBlockedEitherWay(me.id, u.id)) throw forbidden(`You cannot add @${n}.`);
      out.push(u);
    }
    return out;
  }
  route('POST', '/api/groups', (c) => {
    if (c.user.status === 'restricted') throw forbidden('Your account is restricted from messaging.');
    if (!A.rateLimit('group:' + c.user.id, 10, 3600e3)) throw new HttpError(429, 'You are creating groups too fast.');
    const title = clip(c.body.title, 60, 'Group name'); const us = usersByNames(c.body.usernames, c.user);
    if (us.length < 2) throw bad('A group needs at least 2 other people.');
    let image = null; if (c.body.image_media_id) image = kit.readyMedia(int(c.body.image_media_id, 'media'), c.user.id, 'image').url;
    let id;
    db.exec('BEGIN');
    try {
      id = Number(db.prepare('INSERT INTO conversations(is_group,title,image_url,created_by) VALUES (1,?,?,?)').run(title, image, c.user.id).lastInsertRowid);
      db.prepare("INSERT INTO conversation_participants(conversation_id,user_id,role) VALUES (?,?, 'admin')").run(id, c.user.id);
      for (const u of us) db.prepare("INSERT INTO conversation_participants(conversation_id,user_id,role) VALUES (?,?, 'member')").run(id, u.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    sysMsg(id, c.user.id, `${c.user.full_name} created the group "${title}"`);
    return { conversation: convSummary(id, c.user.id) };
  });
  const adminOf = (id, me) => { const row = requireConv(id, me); const conv = db.prepare('SELECT is_group FROM conversations WHERE id=?').get(id); if (!conv.is_group) throw bad('This is not a group.'); if (row.role !== 'admin') throw forbidden('Only group admins can do that.'); };
  route('PATCH', '/api/conversations/:id', (c) => {
    const id = int(c.params.id); adminOf(id, c.user.id);
    if (c.body.title !== undefined) { const t = clip(c.body.title, 60, 'Group name'); db.prepare('UPDATE conversations SET title=? WHERE id=?').run(t, id); sysMsg(id, c.user.id, `${c.user.full_name} renamed the group to "${t}"`); }
    if (c.body.image_media_id !== undefined) { const url = c.body.image_media_id ? kit.readyMedia(int(c.body.image_media_id, 'media'), c.user.id, 'image').url : null; db.prepare('UPDATE conversations SET image_url=? WHERE id=?').run(url, id); sysMsg(id, c.user.id, `${c.user.full_name} changed the group photo`); }
    toAll(id, 'conv-updated', { conversation_id: id });
    return { conversation: convSummary(id, c.user.id) };
  });
  route('POST', '/api/conversations/:id/members', (c) => {
    const id = int(c.params.id); adminOf(id, c.user.id);
    const have = new Set(members(id).map((m) => m.id)); const us = usersByNames(c.body.usernames, c.user).filter((u) => !have.has(u.id));
    if (!us.length) throw bad('Nobody new to add.'); if (have.size + us.length > 50) throw bad('Groups are limited to 50 people.');
    for (const u of us) { db.prepare("INSERT INTO conversation_participants(conversation_id,user_id,role,last_read_message_id,last_delivered_message_id) VALUES (?,?, 'member', ?, ?)").run(id, u.id, maxMsgId(id), maxMsgId(id)); sysMsg(id, c.user.id, `${c.user.full_name} added ${u.full_name}`); }
    toAll(id, 'conv-updated', { conversation_id: id });
    return { conversation: convSummary(id, c.user.id) };
  });
  route('DELETE', '/api/conversations/:id/members/:uid', (c) => {
    const id = int(c.params.id), uid = int(c.params.uid); adminOf(id, c.user.id);
    if (uid === c.user.id) throw bad('Use "Leave group" to leave.');
    const t = members(id).find((m) => m.id === uid); if (!t) throw notFound('Member not found');
    db.prepare('DELETE FROM conversation_participants WHERE conversation_id=? AND user_id=?').run(id, uid);
    sysMsg(id, c.user.id, `${c.user.full_name} removed ${t.full_name}`); push(uid, 'conv-updated', { conversation_id: id, removed: true }); toAll(id, 'conv-updated', { conversation_id: id });
    return { conversation: convSummary(id, c.user.id) };
  });
  route('POST', '/api/conversations/:id/members/:uid/role', (c) => {
    const id = int(c.params.id), uid = int(c.params.uid); adminOf(id, c.user.id);
    const role = c.body.role === 'admin' ? 'admin' : 'member';
    if (uid === c.user.id && role !== 'admin' && members(id).filter((m) => m.role === 'admin').length < 2) throw bad('Make someone else an admin first.');
    if (!db.prepare('UPDATE conversation_participants SET role=? WHERE conversation_id=? AND user_id=?').run(role, id, uid).changes) throw notFound('Member not found');
    toAll(id, 'conv-updated', { conversation_id: id }); return { conversation: convSummary(id, c.user.id) };
  });
  route('POST', '/api/conversations/:id/leave', (c) => {
    const id = int(c.params.id); const row = requireConv(id, c.user.id); const conv = db.prepare('SELECT is_group FROM conversations WHERE id=?').get(id); if (!conv.is_group) throw bad('Only groups can be left.');
    db.prepare('DELETE FROM conversation_participants WHERE conversation_id=? AND user_id=?').run(id, c.user.id);
    const rest = members(id);
    if (!rest.length) db.prepare('DELETE FROM conversations WHERE id=?').run(id);
    else { if (row.role === 'admin' && !rest.some((m) => m.role === 'admin')) db.prepare("UPDATE conversation_participants SET role='admin' WHERE conversation_id=? AND user_id=?").run(id, rest[0].id); sysMsg(id, c.user.id, `${c.user.full_name} left the group`); toAll(id, 'conv-updated', { conversation_id: id }); }
    return { ok: true };
  });

  // ---------- per-conversation settings ----------
  route('POST', '/api/conversations/:id/mute', (c) => {
    const id = int(c.params.id); requireConv(id, c.user.id);
    const d = { off: 0, '1h': 3600, '8h': 8 * 3600, '1w': 7 * 86400, forever: 3153600000 }[String(c.body.duration || 'forever')]; if (d === undefined) throw bad('Invalid duration.');
    db.prepare('UPDATE conversation_participants SET muted_until=? WHERE conversation_id=? AND user_id=?').run(d ? kit.now() + d : 0, id, c.user.id);
    return { conversation: convSummary(id, c.user.id) };
  });
  route('POST', '/api/conversations/:id/pin', (c) => {
    const id = int(c.params.id); requireConv(id, c.user.id);
    if (c.body.pinned) {
      if (db.prepare('SELECT COUNT(*) n FROM conversation_participants WHERE user_id=? AND pinned_at IS NOT NULL').get(c.user.id).n >= 3) throw bad('You can pin up to 3 chats.');
      db.prepare('UPDATE conversation_participants SET pinned_at=? WHERE conversation_id=? AND user_id=?').run(kit.now(), id, c.user.id);
    } else db.prepare('UPDATE conversation_participants SET pinned_at=NULL WHERE conversation_id=? AND user_id=?').run(id, c.user.id);
    return { conversation: convSummary(id, c.user.id) };
  });
  route('DELETE', '/api/conversations/:id', (c) => { // "delete chat" removes it from MY view only
    const id = int(c.params.id); requireConv(id, c.user.id);
    db.prepare('UPDATE conversation_participants SET cleared_before_id=?, pinned_at=NULL WHERE conversation_id=? AND user_id=?').run(maxMsgId(id), id, c.user.id);
    return { ok: true };
  });
  route('POST', '/api/conversations/:id/accept', (c) => {
    const id = int(c.params.id); const row = requireConv(id, c.user.id); if (row.accepted === 1) return { conversation: convSummary(id, c.user.id) };
    db.prepare('UPDATE conversation_participants SET accepted=1 WHERE conversation_id=? AND user_id=?').run(id, c.user.id);
    toAll(id, 'conv-updated', { conversation_id: id }); return { conversation: convSummary(id, c.user.id) };
  });
  route('POST', '/api/conversations/:id/decline', (c) => {
    const id = int(c.params.id); requireConv(id, c.user.id);
    db.prepare('UPDATE conversation_participants SET accepted=-1, cleared_before_id=? WHERE conversation_id=? AND user_id=?').run(maxMsgId(id), id, c.user.id);
    return { ok: true };
  });
  route('GET', '/api/me/messaging', (c) => { const p = getPrefs(c.user.id); return { msg_privacy: p.msg_privacy, show_presence: !!p.show_presence, show_read_receipts: !!p.show_read_receipts, story_replies: p.story_replies, story_share: !!p.story_share, allow_repost: !!p.allow_repost }; });
  route('PATCH', '/api/me/messaging', (c) => {
    getPrefs(c.user.id); const b = c.body;
    if (b.msg_privacy !== undefined) { if (!['everyone', 'following'].includes(b.msg_privacy)) throw bad('Invalid option.'); db.prepare('UPDATE user_preferences SET msg_privacy=? WHERE user_id=?').run(b.msg_privacy, c.user.id); }
    if (b.story_replies !== undefined) { if (!['everyone', 'followers', 'off'].includes(b.story_replies)) throw bad('Invalid option.'); db.prepare('UPDATE user_preferences SET story_replies=? WHERE user_id=?').run(b.story_replies, c.user.id); }
    for (const k of ['show_presence', 'show_read_receipts', 'story_share', 'allow_repost']) if (b[k] !== undefined) db.prepare(`UPDATE user_preferences SET ${k}=? WHERE user_id=?`).run(b[k] ? 1 : 0, c.user.id);
    const p = getPrefs(c.user.id); return { msg_privacy: p.msg_privacy, show_presence: !!p.show_presence, show_read_receipts: !!p.show_read_receipts, story_replies: p.story_replies, story_share: !!p.story_share, allow_repost: !!p.allow_repost };
  });

  // ---------- messages ----------
  route('GET', '/api/conversations/:id/messages', (c) => {
    const id = int(c.params.id); const row = requireConv(id, c.user.id);
    const before = Number(c.query.get('before')) || 0; const around = Number(c.query.get('around')) || 0; const limit = 30; let rows;
    if (around) {
      const a = db.prepare('SELECT * FROM messages WHERE conversation_id=? AND id<=? AND id>? ORDER BY id DESC LIMIT 15').all(id, around, row.cleared_before_id).reverse();
      const b = db.prepare('SELECT * FROM messages WHERE conversation_id=? AND id>? ORDER BY id LIMIT 15').all(id, around); rows = [...a, ...b];
    } else rows = db.prepare(`SELECT * FROM messages WHERE conversation_id=? AND id>? ${before ? 'AND id<?' : ''} ORDER BY id DESC LIMIT ?`).all(...(before ? [id, row.cleared_before_id, before, limit] : [id, row.cleared_before_id, limit])).reverse();
    const more = !around && rows.length === limit; const hid = new Set(db.prepare('SELECT message_id FROM message_hides WHERE user_id=?').all(c.user.id).map((x) => x.message_id)); if (hid.size) rows = rows.filter((x) => !hid.has(x.id));
    return { messages: withReactions(rows), has_more: more, summary: convSummary(id, c.user.id) };
  });

  function deliverTo(convId, msgId, sender) { // record "delivered" only for recipients who are connected right now
    for (const m of db.prepare('SELECT user_id FROM conversation_participants WHERE conversation_id=? AND user_id<>?').all(convId, sender)) {
      if (!online(m.user_id)) continue;
      db.prepare('UPDATE conversation_participants SET last_delivered_message_id=MAX(last_delivered_message_id, ?) WHERE conversation_id=? AND user_id=?').run(msgId, convId, m.user_id);
      push(sender, 'delivered', { conversation_id: convId, user_id: m.user_id, last_delivered_message_id: msgId });
    }
  }
  function pushMessage(convId, from, msg) { // Web Push to every device of each recipient who has not muted this chat
    if (!kit.webpush || msg.system) return;
    try {
      const conv = db.prepare('SELECT is_group, title FROM conversations WHERE id=?').get(convId) || {};
      const text = msg.body ? String(msg.body).slice(0, 100) : (msg.attachment ? 'Sent an attachment' : 'New message'); const who = from.full_name || from.username;
      for (const m of db.prepare('SELECT user_id, muted_until FROM conversation_participants WHERE conversation_id=? AND user_id<>?').all(convId, from.id)) {
        if (m.muted_until && (m.muted_until === -1 || m.muted_until > Date.now() / 1000)) continue;
        const q = db.prepare('SELECT quiet_mode FROM user_preferences WHERE user_id=?').get(m.user_id); if (q && q.quiet_mode) continue;
        kit.webpush.notify(m.user_id, { title: conv.is_group && conv.title ? conv.title : who, body: conv.is_group ? who + ': ' + text : text, url: '/messages/' + convId, tag: 'm-' + convId, urgent: true });
      }
    } catch (e) { console.error('push (message) failed:', e.message); }
  }
  function insertMessage(from, convId, { body, attachment, reply, clientId, forwarded }) {
    const r = db.prepare('INSERT INTO messages(conversation_id,sender_id,body,reply_to_id,client_id,attachment,forwarded) VALUES (?,?,?,?,?,?,?)').run(convId, from.id, body, reply || null, clientId || null, attachment ? JSON.stringify(attachment) : null, forwarded ? 1 : 0);
    const mid = Number(r.lastInsertRowid);
    db.prepare('UPDATE conversations SET last_message_at=unixepoch() WHERE id=?').run(convId);
    db.prepare('UPDATE conversation_participants SET last_read_message_id=? WHERE conversation_id=? AND user_id=?').run(mid, convId, from.id);
    // a conversation you deleted (or a declined request) from the other side comes back only when it is allowed to
    const msg = shapeMessage(db.prepare('SELECT * FROM messages WHERE id=?').get(mid));
    const payload = { message: msg, from: { username: from.username, full_name: from.full_name, avatar_url: from.avatar_url || null } };
    toAll(convId, 'message', payload);
    deliverTo(convId, mid, from.id);
    pushMessage(convId, from, msg);
    return msg;
  }
  function checkCanSend(user, convId) {
    if (user.status === 'restricted') throw forbidden('Your account is restricted from messaging.');
    if (!A.rateLimit('msg:' + user.id, 120, 60e3)) throw new HttpError(429, 'Sending too fast.');
    const conv = db.prepare('SELECT is_group FROM conversations WHERE id=?').get(convId);
    if (conv.is_group) return;
    const other = members(convId).find((m) => m.id !== user.id); if (!other) throw forbidden('This person has left the conversation.');
    if (isBlockedEitherWay(user.id, other.id)) throw forbidden('You cannot message this user.');
    const mine = members(convId).find((m) => m.id === user.id);
    if (other.accepted === -1) throw forbidden('This person is not accepting messages from you.');
    if (other.accepted === 0) { // message request pending: limit the sender so requests cannot be used to spam
      const n = db.prepare('SELECT COUNT(*) n FROM messages WHERE conversation_id=? AND sender_id=?').get(convId, user.id).n;
      if (n >= 3) throw forbidden('Wait for them to accept your message request before sending more.');
    }
    if (mine.accepted === 0) db.prepare('UPDATE conversation_participants SET accepted=1 WHERE conversation_id=? AND user_id=?').run(convId, user.id); // replying accepts the request
  }
  function attachmentFrom(b, user) {
    if (b.media_id) { const m = kit.readyMedia(int(b.media_id, 'media'), user.id, null); return { kind: m.kind, url: m.url, name: String(b.file_name || '').slice(0, 120) || null, size: m.size, mime: m.mime }; }
    if (b.product_id) return kit.productCard(int(b.product_id, 'product'));
    return null;
  }
  route('POST', '/api/conversations/:id/messages', (c) => {
    const id = int(c.params.id); requireConv(id, c.user.id); checkCanSend(c.user, id);
    const attachment = attachmentFrom(c.body, c.user);
    const body = attachment ? String(c.body.body || '').trim().slice(0, 2000) : clip(c.body.body, 2000, 'Message');
    const clientId = c.body.client_id ? String(c.body.client_id).slice(0, 64) : null;
    if (clientId) { const dup = db.prepare('SELECT * FROM messages WHERE conversation_id=? AND sender_id=? AND client_id=?').get(id, c.user.id, clientId); if (dup) return { message: shapeMessage(dup) }; }
    let reply = null;
    if (c.body.reply_to_id) { reply = int(c.body.reply_to_id, 'reply'); if (!db.prepare('SELECT 1 FROM messages WHERE id=? AND conversation_id=?').get(reply, id)) throw bad('Invalid reply target.'); }
    return { message: insertMessage(c.user, id, { body, attachment, reply, clientId }) };
  });
  route('POST', '/api/conversations/:id/read', (c) => {
    const id = int(c.params.id); requireConv(id, c.user.id); const last = maxMsgId(id);
    db.prepare('UPDATE conversation_participants SET last_read_message_id=MAX(last_read_message_id, ?), last_delivered_message_id=MAX(last_delivered_message_id, ?) WHERE conversation_id=? AND user_id=?').run(last, last, id, c.user.id);
    toAll(id, 'read', { conversation_id: id, user_id: c.user.id, last_read_message_id: last }, c.user.id);
    push(c.user.id, 'read-self', { conversation_id: id });
    return { ok: true };
  });
  route('POST', '/api/conversations/:id/typing', (c) => {
    const id = int(c.params.id); requireConv(id, c.user.id);
    if (!A.rateLimit('typing:' + c.user.id, 40, 60e3)) return { ok: true };
    toAll(id, 'typing', { conversation_id: id, user: { id: c.user.id, full_name: c.user.full_name } }, c.user.id); return { ok: true };
  });
  route('DELETE', '/api/messages/:id', (c) => { // unsend: only the sender, and the content is erased server-side
    const id = int(c.params.id); const m = db.prepare('SELECT * FROM messages WHERE id=?').get(id); if (!m) throw notFound('Message not found');
    requireConv(m.conversation_id, c.user.id); if (m.sender_id !== c.user.id || m.system) throw forbidden('You can only unsend your own messages.');
    db.prepare("UPDATE messages SET deleted_at=unixepoch(), body='', attachment=NULL WHERE id=?").run(id);
    db.prepare('DELETE FROM message_reactions WHERE message_id=?').run(id);
    toAll(m.conversation_id, 'message-deleted', { conversation_id: m.conversation_id, message_id: id }); return { ok: true };
  });
  route('POST', '/api/messages/:id/hide', (c) => { // "delete for me": hides one message from MY view only; everyone else keeps it
    const id = int(c.params.id); const m = db.prepare('SELECT conversation_id FROM messages WHERE id=?').get(id); if (!m) throw notFound('Message not found');
    requireConv(m.conversation_id, c.user.id); db.prepare('INSERT OR IGNORE INTO message_hides(message_id,user_id) VALUES (?,?)').run(id, c.user.id); return { ok: true };
  });
  route('POST', '/api/messages/:id/react', (c) => {
    const id = int(c.params.id); const m = db.prepare('SELECT conversation_id, deleted_at, system FROM messages WHERE id=?').get(id); if (!m) throw notFound('Message not found');
    requireConv(m.conversation_id, c.user.id); if (m.deleted_at || m.system) throw bad('You cannot react to this message.');
    const emoji = String(c.body.emoji || ''); if (!REACTIONS.includes(emoji)) throw bad('Unsupported reaction.');
    const cur = db.prepare('SELECT emoji FROM message_reactions WHERE message_id=? AND user_id=?').get(id, c.user.id);
    if (cur?.emoji === emoji) db.prepare('DELETE FROM message_reactions WHERE message_id=? AND user_id=?').run(id, c.user.id);
    else db.prepare('INSERT INTO message_reactions(message_id,user_id,emoji) VALUES (?,?,?) ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji').run(id, c.user.id, emoji);
    const reactions = db.prepare('SELECT user_id, emoji FROM message_reactions WHERE message_id=?').all(id);
    toAll(m.conversation_id, 'reaction', { message_id: id, conversation_id: m.conversation_id, reactions });
    return { reactions };
  });
  route('POST', '/api/messages/:id/forward', (c) => {
    const id = int(c.params.id); const m = db.prepare('SELECT * FROM messages WHERE id=?').get(id); if (!m || m.deleted_at || m.system) throw notFound('Message not found');
    requireConv(m.conversation_id, c.user.id);
    const targets = [];
    for (const cid of (Array.isArray(c.body.conversation_ids) ? c.body.conversation_ids : []).slice(0, 5)) { const n = int(cid, 'conversation'); requireConv(n, c.user.id); targets.push(n); }
    for (const un of (Array.isArray(c.body.usernames) ? c.body.usernames : []).slice(0, 5)) { const u = kit.findUser(String(un)); if (u.id === c.user.id) continue; targets.push(ensureDm(c.user, u)); }
    if (!targets.length) throw bad('Choose who to send this to.');
    const sent = [];
    for (const t of new Set(targets)) { checkCanSend(c.user, t); sent.push(insertMessage(c.user, t, { body: m.body, attachment: m.attachment ? safeJson(m.attachment) : null, forwarded: true }).id); }
    return { ok: true, sent: sent.length };
  });
  route('GET', '/api/conversations/:id/search', (c) => {
    const id = int(c.params.id); const row = requireConv(id, c.user.id); const q = String(c.query.get('q') || '').trim().slice(0, 60); if (q.length < 2) return { results: [] };
    const rows = db.prepare("SELECT id, sender_id, body, created_at FROM messages WHERE conversation_id=? AND id>? AND deleted_at IS NULL AND system=0 AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id=?) AND body LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 30").all(id, row.cleared_before_id, c.user.id, '%' + q.replace(/[%_\\]/g, '\\$&') + '%');
    return { results: rows };
  });
  route('GET', '/api/messages/search', (c) => {
    const q = String(c.query.get('q') || '').trim().slice(0, 60); if (q.length < 2) return { results: [] };
    const rows = db.prepare(`SELECT m.id, m.conversation_id, m.sender_id, m.body, m.created_at FROM messages m JOIN conversation_participants cp ON cp.conversation_id=m.conversation_id AND cp.user_id=?
      WHERE m.id>cp.cleared_before_id AND cp.accepted>=0 AND m.deleted_at IS NULL AND m.system=0 AND m.id NOT IN (SELECT message_id FROM message_hides WHERE user_id=?) AND m.body LIKE ? ESCAPE '\\' ORDER BY m.id DESC LIMIT 30`).all(c.user.id, c.user.id, '%' + q.replace(/[%_\\]/g, '\\$&') + '%');
    return { results: rows.map((r) => ({ ...r, conversation: (() => { const s = convSummary(r.conversation_id, c.user.id); return { id: s.id, is_group: s.is_group, title: s.title, user: s.user }; })() })).filter((r) => !(r.conversation.user && isBlockedEitherWay(c.user.id, r.conversation.user.id))) };
  });
  route('GET', '/api/conversations/:id/media', (c) => {
    const id = int(c.params.id); const row = requireConv(id, c.user.id);
    const rows = db.prepare("SELECT id, attachment, created_at FROM messages WHERE conversation_id=? AND id>? AND deleted_at IS NULL AND attachment IS NOT NULL AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id=?) ORDER BY id DESC LIMIT 60").all(id, row.cleared_before_id, c.user.id);
    return { items: rows.map((r) => ({ id: r.id, created_at: r.created_at, ...safeJson(r.attachment) })).filter((x) => ['image', 'video', 'file', 'audio'].includes(x.kind)) };
  });

  kit.sendToTargets = (from, b, body, attachment) => { // shared by "share story", "share post" and forwarding
    const targets = [];
    for (const cid of (Array.isArray(b.conversation_ids) ? b.conversation_ids : []).slice(0, 5)) { const n = int(cid, 'conversation'); requireConv(n, from.id); targets.push(n); }
    for (const un of (Array.isArray(b.usernames) ? b.usernames : []).slice(0, 5)) { const u = kit.findUser(String(un)); if (u.id === from.id) continue; targets.push(ensureDm(from, u)); }
    if (!targets.length) throw bad('Choose who to send this to.');
    let n = 0; for (const t of new Set(targets)) { checkCanSend(from, t); insertMessage(from, t, { body: String(body || '').slice(0, 2000), attachment }); n++; }
    return n;
  };

  // ---------- replacement for the old helper used by story replies / marketplace chat ----------
  kit.sendMessageToUser = (from, toId, body, attachment) => {
    const to = db.prepare("SELECT id, username, full_name FROM users WHERE id=? AND status IN ('active','restricted') AND role<>'admin'").get(toId); if (!to) throw notFound('User not found');
    if (from.id === toId) throw bad('You cannot message yourself.');
    const id = ensureDm(from, to); checkCanSend(from, id);
    const msg = insertMessage(from, id, { body: String(body || '').slice(0, 2000), attachment });
    return { conversation_id: id, message: msg };
  };

  // ---------- live stream: also records delivery + presence ----------
  route('GET', '/api/stream', (c) => {
    const res = c.res; const me = c.user.id;
    res.writeHead(200, { ...kit.SEC_HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const first = !online(me);
    let set = streams.get(me); if (!set) streams.set(me, (set = new Set())); set.add(res);
    // everything addressed to me up to now has now reached a connected device
    for (const cp of db.prepare('SELECT conversation_id id FROM conversation_participants WHERE user_id=?').all(me)) {
      const last = maxMsgId(cp.id);
      const r = db.prepare('UPDATE conversation_participants SET last_delivered_message_id=? WHERE conversation_id=? AND user_id=? AND last_delivered_message_id<?').run(last, cp.id, me, last);
      if (r.changes) toAll(cp.id, 'delivered', { conversation_id: cp.id, user_id: me, last_delivered_message_id: last }, me);
    }
    const un = db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0').get(me).n;
    res.write(`event: hello\ndata: ${JSON.stringify({ unread_notifications: un })}\n\n`);
    if (first) presence(me, true);
    c.req.on('close', () => { set.delete(res); if (!set.size) { streams.delete(me); db.prepare('UPDATE users SET last_seen_at=unixepoch() WHERE id=?').run(me); presence(me, false); } });
    return null;
  });
  function presence(userId, on) {
    if (!getPrefs(userId).show_presence) return;
    const peers = db.prepare('SELECT DISTINCT b.user_id id FROM conversation_participants a JOIN conversation_participants b ON a.conversation_id=b.conversation_id WHERE a.user_id=? AND b.user_id<>?').all(userId, userId);
    for (const p of peers) push(p.id, 'presence', { user_id: userId, online: on, last_seen_at: on ? null : kit.now() });
  }
};
