'use strict';
// 1:1 audio/video calls. The server only does signaling (SDP/ICE relay over the existing SSE stream + POST);
// media flows peer-to-peer via WebRTC. STUN is a public default; TURN is needed for restrictive networks and is configured by env.
// Honest states: a call is "connected" only when the browsers report it. Nothing is simulated.
module.exports = (kit) => {
  const { route, db, bad, forbidden, notFound, push, isBlockedEitherWay, int } = kit;
  const calls = new Map(); // id -> {id, caller, callee, conv, video, state, started, timer}
  const RING_MS = 45000; let seq = 0;
  const turnOn = () => !!(process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL);
  kit.integrations.calls = () => ({ signaling: true, stun: process.env.STUN_URLS || 'stun:stun.l.google.com:19302 (public default)', turn_configured: turnOn(), note: turnOn() ? 'TURN relay configured (untested live).' : 'No TURN server: calls work on open networks but may fail behind strict NAT/firewalls. Set TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL.' });
  const busy = (uid) => [...calls.values()].some((c) => (c.caller === uid || c.callee === uid) && c.state !== 'ended');
  // Call history: answered / missed (nobody picked up) / declined / cancelled (caller hung up while ringing)
  const logCall = (c, why) => {
    try {
      const answered = !!c.answered_at; const status = answered ? 'answered' : why === 'declined' ? 'declined' : why === 'no_answer' ? 'missed' : 'cancelled';
      db.prepare('INSERT INTO call_log(caller_id,callee_id,conversation_id,video,status,duration) VALUES (?,?,?,?,?,?)').run(c.caller, c.callee, c.conv, c.video ? 1 : 0, status, answered ? Math.max(0, Math.round((Date.now() - c.answered_at) / 1000)) : 0);
    } catch (e) { /* call_log table not migrated yet: calls still work, history is skipped */ }
  };
  const end = (c, why, by) => { if (c.state === 'ended') return; logCall(c, why); c.state = 'ended'; clearTimeout(c.timer); for (const u of [c.caller, c.callee]) push(u, 'call', { type: 'end', id: c.id, reason: why, by: by || null }); setTimeout(() => calls.delete(c.id), 5000).unref?.(); };
  route('GET', '/api/calls/history', (c) => {
    const me = c.user.id; let rows = []; let missed = 0;
    try {
      rows = db.prepare(`SELECT l.id, l.caller_id, l.callee_id, l.conversation_id, l.video, l.status, l.duration, l.created_at, u.id uid, u.username, u.full_name, u.avatar_url FROM call_log l JOIN users u ON u.id = CASE WHEN l.caller_id=? THEN l.callee_id ELSE l.caller_id END WHERE (l.caller_id=? AND l.caller_hidden=0) OR (l.callee_id=? AND l.callee_hidden=0) ORDER BY l.id DESC LIMIT 100`).all(me, me, me);
      missed = db.prepare(`SELECT COUNT(*) n FROM call_log WHERE callee_id=? AND callee_hidden=0 AND seen=0 AND status IN ('missed','cancelled')`).get(me).n;
    } catch (e) { rows = []; }
    return { missed, calls: rows.map((r) => ({ id: r.id, direction: r.caller_id === me ? 'outgoing' : 'incoming', status: r.status, video: !!r.video, duration: r.duration, at: r.created_at, conversation_id: r.conversation_id, user: { id: r.uid, username: r.username, full_name: r.full_name, avatar_url: r.avatar_url } })) };
  });
  // Opening the Calls tab: the missed-call number goes away
  route('POST', '/api/calls/history/seen', (c) => { try { db.prepare("UPDATE call_log SET seen=1 WHERE callee_id=? AND seen=0").run(c.user.id); } catch (e) { /* not migrated */ } return { ok: true }; });
  // Delete from MY history only; the other person keeps theirs
  route('POST', '/api/calls/history/clear', (c) => { const me = c.user.id; db.prepare('UPDATE call_log SET caller_hidden=1 WHERE caller_id=?').run(me); db.prepare('UPDATE call_log SET callee_hidden=1, seen=1 WHERE callee_id=?').run(me); return { ok: true }; });
  route('DELETE', '/api/calls/history/:id', (c) => { const id = int(c.params.id, 'call'); const me = c.user.id; db.prepare('UPDATE call_log SET caller_hidden=1 WHERE id=? AND caller_id=?').run(id, me); db.prepare('UPDATE call_log SET callee_hidden=1, seen=1 WHERE id=? AND callee_id=?').run(id, me); return { ok: true }; });
  route('GET', '/api/calls/config', (c) => {
    const ice = [{ urls: (process.env.STUN_URLS || 'stun:stun.l.google.com:19302').split(',').map((x) => x.trim()).filter(Boolean) }];
    if (turnOn()) ice.push({ urls: process.env.TURN_URLS.split(',').map((x) => x.trim()), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
    return { ice, turn: turnOn() };
  });
  route('POST', '/api/calls', (c) => {
    const conv = int(c.body.conversation_id, 'conversation');
    const cv = db.prepare('SELECT is_group FROM conversations WHERE id=?').get(conv); if (!cv) throw notFound('Conversation not found');
    if (cv.is_group) throw bad('Calls are available in one-to-one chats only.');
    const peer = db.prepare('SELECT user_id FROM conversation_participants WHERE conversation_id=? AND user_id<>?').get(conv, c.user.id);
    if (!db.prepare('SELECT 1 FROM conversation_participants WHERE conversation_id=? AND user_id=?').get(conv, c.user.id) || !peer) throw forbidden('Not allowed.');
    if (isBlockedEitherWay(c.user.id, peer.user_id)) throw forbidden('You cannot call this user.');
    if (busy(c.user.id)) throw bad('You are already in a call.'); if (busy(peer.user_id)) throw bad('This person is busy on another call.');
    const call = { id: ++seq + '-' + Math.random().toString(36).slice(2, 8), caller: c.user.id, callee: peer.user_id, conv, video: c.body.video === true, state: 'ringing' };
    call.timer = setTimeout(() => end(call, 'no_answer'), RING_MS); calls.set(call.id, call);
    push(peer.user_id, 'call', { type: 'incoming', id: call.id, conversation_id: conv, video: call.video, from: { id: c.user.id, username: c.user.username, full_name: c.user.full_name, avatar_url: c.user.avatar_url || null } });
    return { id: call.id, state: 'ringing' };
  });
  const mine = (c) => { const k = calls.get(String(c.params.id)); if (!k || k.state === 'ended') throw notFound('Call is no longer active.'); if (k.caller !== c.user.id && k.callee !== c.user.id) throw forbidden('Not your call.'); return k; };
  route('POST', '/api/calls/:id/accept', (c) => { const k = mine(c); if (k.callee !== c.user.id || k.state !== 'ringing') throw bad('Cannot accept.'); k.state = 'accepted'; k.answered_at = Date.now(); clearTimeout(k.timer); push(k.caller, 'call', { type: 'accepted', id: k.id }); return { ok: true, video: k.video }; });
  route('POST', '/api/calls/:id/decline', (c) => { const k = mine(c); end(k, k.state === 'ringing' && k.callee === c.user.id ? 'declined' : 'cancelled', c.user.id); return { ok: true }; });
  route('POST', '/api/calls/:id/end', (c) => { const k = mine(c); end(k, 'ended', c.user.id); return { ok: true }; });
  route('POST', '/api/calls/:id/signal', (c) => {
    const k = mine(c); const d = c.body.data; if (!d || typeof d !== 'object' || JSON.stringify(d).length > 20000) throw bad('Invalid signal.');
    const kind = d.sdp ? 'sdp' : d.candidate !== undefined ? 'ice' : null; if (!kind) throw bad('Invalid signal.');
    push(k.caller === c.user.id ? k.callee : k.caller, 'call', { type: 'signal', id: k.id, data: d }); return { ok: true };
  });
};
