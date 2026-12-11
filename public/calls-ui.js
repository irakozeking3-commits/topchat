'use strict';
// One-to-one audio/video calls over WebRTC. Signaling goes through the server (SSE 'call' events + POST); media is peer-to-peer.
// The UI only says "Connected" when the browser's connection state is actually connected.
(() => {
  const { h } = TC; let cur = null; let ring = null;
  const api = TC.api;

  // ---- ringing sounds (synthesised with the Web Audio API, so no audio files are needed) ----
  // outgoing: the soft "ringback" the caller hears while the other phone rings; incoming: a melodic ringtone (+ vibration on phones).
  // Both stop the moment the call is answered, declined, cancelled, unanswered or ended.
  const Ring = (() => {
    let ctx = null, master = null, timer = 0, kind = null;
    const AC = window.AudioContext || window.webkitAudioContext;
    const audio = () => { if (!AC) return null; if (!ctx) { try { ctx = new AC(); } catch { return null; } } if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return ctx; };
    // browsers only allow sound after the person has touched the page once: unlock the audio engine on the first tap / key press
    const unlock = () => { audio(); if (ctx && ctx.state === 'running') ['pointerdown', 'keydown', 'touchstart'].forEach((e) => removeEventListener(e, unlock, true)); };
    ['pointerdown', 'keydown', 'touchstart'].forEach((e) => addEventListener(e, unlock, true));
    const note = (f, at, dur, vol, type) => {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type || 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.03); g.gain.setValueAtTime(vol, at + Math.max(0.04, dur - 0.08)); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      o.connect(g); g.connect(master); o.start(at); o.stop(at + dur + 0.05);
    };
    const play = () => {
      if (!ctx || !master || ctx.state !== 'running') { audio(); return; }
      const t = ctx.currentTime + 0.05;
      if (kind === 'incoming') { [[784, 0], [988, 0.22], [784, 0.44], [988, 0.66], [1175, 0.98]].forEach(([f, d]) => note(f, t + d, d === 0.98 ? 0.5 : 0.18, 0.22, 'triangle')); if (navigator.vibrate) navigator.vibrate([500, 250, 500]); }
      else { note(425, t, 1.0, 0.16, 'sine'); note(450, t, 1.0, 0.12, 'sine'); }
    };
    const stop = () => {
      clearInterval(timer); timer = 0; kind = null;
      try { if (navigator.vibrate) navigator.vibrate(0); } catch {}
      if (master) { const m = master; master = null; try { m.gain.cancelScheduledValues(0); m.gain.setValueAtTime(0, ctx.currentTime); } catch {} setTimeout(() => { try { m.disconnect(); } catch {} }, 100); }
    };
    const begin = (k) => {
      stop(); kind = k; if (!audio()) return;
      master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination);
      play(); timer = setInterval(play, k === 'incoming' ? 2600 : 3000);
    };
    return { start: begin, stop };
  })();
  // while a call is ringing or running, nothing else on the page plays sound or video
  const setCalling = (on) => { document.body.classList.toggle('tc-calling', !!on); if (on && TC.pauseAllMedia) TC.pauseAllMedia(); };
  const supported = () => !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  function overlay() {
    const status = h('div', { class: 'call-status', role: 'status', 'aria-live': 'polite' }); const remote = h('video', { class: 'call-remote', autoplay: '', playsinline: '' }); const local = h('video', { class: 'call-local', autoplay: '', muted: '', playsinline: '' }); local.muted = true;
    const audio = h('audio', { autoplay: '' }); const name = h('div', { class: 'call-name' }); const bar = h('div', { class: 'call-bar' });
    const el = h('div', { class: 'call-ov', role: 'dialog', 'aria-label': 'Call' }, remote, local, audio, h('div', { class: 'call-top' }, name, status), bar); document.body.append(el); document.body.classList.add('tc-calling');
    return { el, status, remote, local, audio, name, bar };
  }
  function cleanup(msg) {
    Ring.stop(); setCalling(false);
    if (!cur) return; const c = cur; cur = null; clearInterval(c.timer);
    try { c.pc && c.pc.close(); } catch {} try { c.stream && c.stream.getTracks().forEach((t) => t.stop()); } catch {}
    if (ring) { ring.kill && ring.kill(); ring = null; }
    if (msg) c.ui.status.textContent = msg; setTimeout(() => c.ui.el.remove(), msg ? 1800 : 0);
  }
  async function media(video) {
    try { return await navigator.mediaDevices.getUserMedia({ audio: true, video: video ? { facingMode: 'user' } : false }); }
    catch (e) { throw new Error(e && e.name === 'NotAllowedError' ? 'Microphone/camera permission was denied. Allow access in your browser settings and try again.' : e && e.name === 'NotFoundError' ? 'No microphone or camera was found on this device.' : 'Could not access the microphone or camera.'); }
  }
  async function setup(id, video, peerName) {
    const cfg = await api.get('/api/calls/config'); const ui = overlay(); ui.name.textContent = peerName; ui.status.textContent = 'Starting…';
    cur = { id, video, ui, pending: [], haveRemote: false };
    const stream = await media(video); cur.stream = stream; ui.local.srcObject = stream; ui.local.hidden = !video;
    const pc = new RTCPeerConnection({ iceServers: cfg.ice }); cur.pc = pc; stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (e) => { ui.remote.srcObject = e.streams[0]; ui.audio.srcObject = e.streams[0]; if (!video) ui.remote.hidden = true; };
    pc.onicecandidate = (e) => { if (e.candidate) api.post(`/api/calls/${id}/signal`, { data: { candidate: e.candidate.toJSON() } }).catch(() => {}); };
    pc.onconnectionstatechange = () => {
      if (!cur || cur.pc !== pc) return;
      if (pc.connectionState === 'connected') { const t0 = Date.now(); ui.status.textContent = 'Connected 00:00'; clearInterval(cur.timer); cur.timer = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); ui.status.textContent = 'Connected ' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }, 1000); }
      else if (pc.connectionState === 'connecting') ui.status.textContent = 'Connecting…';
      else if (pc.connectionState === 'failed') { ui.status.textContent = 'Connection failed. A TURN relay may be needed on this network.'; }
      else if (pc.connectionState === 'disconnected') ui.status.textContent = 'Connection lost…';
    };
    const mute = h('button', { class: 'btn', onclick: () => { const t = stream.getAudioTracks()[0]; if (t) { t.enabled = !t.enabled; mute.textContent = t.enabled ? 'Mute' : 'Unmute'; } } }, 'Mute');
    const camBtn = video ? h('button', { class: 'btn', onclick: () => { const t = stream.getVideoTracks()[0]; if (t) { t.enabled = !t.enabled; camBtn.textContent = t.enabled ? 'Camera off' : 'Camera on'; } } }, 'Camera off') : null;
    const hang = h('button', { class: 'btn danger', onclick: () => { api.post(`/api/calls/${id}/end`, {}).catch(() => {}); cleanup('Call ended'); } }, 'End');
    ui.bar.replaceChildren(...[mute, camBtn, hang].filter(Boolean)); return pc;
  }
  async function start(conversationId, video, peerName) {
    if (cur) return TC.toast('You are already in a call.');
    if (!supported()) return TC.toast('Calls are not supported in this browser.');
    if (!window.isSecureContext) return TC.toast('Calls need a secure (HTTPS) connection.');
    setCalling(true);
    try {
      const r = await api.post('/api/calls', { conversation_id: conversationId, video: !!video });
      try { await setup(r.id, !!video, peerName); } catch (e) { api.post(`/api/calls/${r.id}/end`, {}).catch(() => {}); cleanup(); throw e; }
      cur.role = 'caller'; cur.ui.status.textContent = 'Ringing…'; Ring.start('outgoing');
    } catch (e) { Ring.stop(); if (!cur) setCalling(false); TC.toast(e.message); }
  }
  async function onSignal(d) {
    if (d.type === 'incoming') {
      if (cur) { api.post(`/api/calls/${d.id}/decline`, {}).catch(() => {}); return; }
      setCalling(true); Ring.start('incoming'); setTimeout(() => { if (ring === el) { Ring.stop(); if (!cur) setCalling(false); } }, 46000);
      const who = d.from.username || d.from.username; const el = TC.toast(h('div', { class: 'row', style: 'gap:10px;align-items:center' }, h('b', {}, `${who} is ${d.video ? 'video' : 'audio'} calling…`),
        h('button', { class: 'btn primary sm', onclick: async () => { el.kill(); ring = null; Ring.stop(); try { await setup(d.id, d.video, who); cur.role = 'callee'; await api.post(`/api/calls/${d.id}/accept`, {}); cur.ui.status.textContent = 'Connecting…'; } catch (e) { api.post(`/api/calls/${d.id}/decline`, {}).catch(() => {}); cleanup(); if (!cur) setCalling(false); TC.toast(e.message); } } }, 'Answer'),
        h('button', { class: 'btn sm danger', onclick: () => { el.kill(); ring = null; Ring.stop(); if (!cur) setCalling(false); api.post(`/api/calls/${d.id}/decline`, {}).catch(() => {}); } }, 'Decline')), 46000); ring = el; return;
    }
    if (d.type === 'end') { if (ring) { ring.kill && ring.kill(); ring = null; Ring.stop(); if (!cur) setCalling(false); } if (cur && cur.id === d.id) cleanup(({ declined: 'Declined', no_answer: 'No answer', cancelled: 'Call cancelled', ended: 'Call ended' })[d.reason] || 'Call ended'); return; }
    if (!cur || cur.id !== d.id) return;
    if (d.type === 'accepted' && cur.role === 'caller') { Ring.stop(); const o = await cur.pc.createOffer(); await cur.pc.setLocalDescription(o); api.post(`/api/calls/${d.id}/signal`, { data: { sdp: cur.pc.localDescription.toJSON() } }).catch(() => {}); cur.ui.status.textContent = 'Connecting…'; return; }
    if (d.type === 'signal') {
      const s = d.data;
      if (s.sdp) { await cur.pc.setRemoteDescription(s.sdp); cur.haveRemote = true; for (const c of cur.pending.splice(0)) await cur.pc.addIceCandidate(c).catch(() => {});
        if (s.sdp.type === 'offer') { const a = await cur.pc.createAnswer(); await cur.pc.setLocalDescription(a); api.post(`/api/calls/${d.id}/signal`, { data: { sdp: cur.pc.localDescription.toJSON() } }).catch(() => {}); } }
      else if (s.candidate !== undefined) { if (cur.haveRemote) await cur.pc.addIceCandidate(s.candidate).catch(() => {}); else cur.pending.push(s.candidate); }
    }
  }
  TC.calls = { start, onSignal, supported };
})();
