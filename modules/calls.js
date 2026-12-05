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
  const end = (c, why, by) => { if (c.state === 'ended') return; c.state = 'ended'; clearTimeout(c.timer); for (const u of [c.caller, c.callee]) push(u, 'call', { type: 'end', id: c.id, reason: why, by: by || null }); setTimeout(() => calls.delete(c.id), 5000).unref?.(); };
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
  route('POST', '/api/calls/:id/accept', (c) => { const k = mine(c); if (k.callee !== c.user.id || k.state !== 'ringing') throw bad('Cannot accept.'); k.state = 'accepted'; clearTimeout(k.timer); push(k.caller, 'call', { type: 'accepted', id: k.id }); return { ok: true, video: k.video }; });
  route('POST', '/api/calls/:id/decline', (c) => { const k = mine(c); end(k, k.state === 'ringing' && k.callee === c.user.id ? 'declined' : 'cancelled', c.user.id); return { ok: true }; });
  route('POST', '/api/calls/:id/end', (c) => { const k = mine(c); end(k, 'ended', c.user.id); return { ok: true }; });
  route('POST', '/api/calls/:id/signal', (c) => {
    const k = mine(c); const d = c.body.data; if (!d || typeof d !== 'object' || JSON.stringify(d).length > 20000) throw bad('Invalid signal.');
    const kind = d.sdp ? 'sdp' : d.candidate !== undefined ? 'ice' : null; if (!kind) throw bad('Invalid signal.');
    push(k.caller === c.user.id ? k.callee : k.caller, 'call', { type: 'signal', id: k.id, data: d }); return { ok: true };
  });
};
