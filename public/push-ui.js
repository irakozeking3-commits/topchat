// Push notifications on this device (Web Push). Asking happens only on a tap; nothing is requested silently.
(() => {
  const { h } = TC; const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
  const reg = async () => (await navigator.serviceWorker.ready);
  const cfg = async () => { try { return await TC.api.get('/api/push/key'); } catch { return { enabled: false }; } };
  async function sync(askPermission) {
    if (!supported || !TC.state.me) return 'unsupported';
    const c = await cfg(); if (!c.enabled) return 'unconfigured';
    if (Notification.permission === 'denied') return 'denied';
    if (Notification.permission !== 'granted') { if (!askPermission) return 'off'; const p = await Notification.requestPermission(); if (p !== 'granted') return p === 'denied' ? 'denied' : 'off'; }
    const r = await reg(); let s = await r.pushManager.getSubscription();
    if (!s) s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(c.key) });
    await TC.api.post('/api/push/subscribe', { subscription: s.toJSON() });
    return 'on';
  }
  async function disable() { if (!supported) return; const r = await reg(); const s = await r.pushManager.getSubscription(); if (s) { try { await TC.api.post('/api/push/unsubscribe', { endpoint: s.endpoint }); } catch { /* ignore */ } await s.unsubscribe(); } }
  async function state() { if (!supported) return 'unsupported'; const c = await cfg(); if (!c.enabled) return 'unconfigured'; if (Notification.permission === 'denied') return 'denied'; if (Notification.permission !== 'granted') return 'off'; const s = await (await reg()).pushManager.getSubscription(); return s ? 'on' : 'off'; }
  TC.push = { supported, sync, disable, state };
  // card for Settings
  TC.pushCard = () => {
    const msg = h('div', { class: 'muted small' }, 'Checking…'); const btn = h('button', { class: 'btn primary', type: 'button' }, '…'); btn.disabled = true;
    const paint = async () => { const st = await state(); btn.disabled = false;
      const T = { on: ['Messages and notifications reach this device even when Tokpat is closed.', 'Turn off'], off: ['Get messages and notifications on this device, even when Tokpat is closed.', 'Turn on'], denied: ['Notifications are blocked in your browser or phone settings for Tokpat. Allow them there, then come back.', null], unsupported: ['This browser does not support push notifications. On iPhone, add Tokpat to your Home Screen first.', null], unconfigured: ['Push notifications are not enabled on this server yet.', null] }[st];
      msg.textContent = T[0]; btn.hidden = !T[1]; btn.textContent = T[1] || ''; btn.className = st === 'on' ? 'btn' : 'btn primary'; btn.onclick = async () => { btn.disabled = true; try { if (st === 'on') await disable(); else await sync(true); } catch (e) { TC.toast(e.message || 'Could not change notifications'); } paint(); }; };
    paint(); return h('div', { class: 'card row', style: 'margin-top:14px' }, h('div', { class: 'grow' }, h('b', {}, 'Notifications on this device'), msg), btn);
  };
  // after sign-in: keep an existing subscription fresh, otherwise offer once (dismissible)
  let done = false; const t = setInterval(async () => {
    if (done || !TC.state.me) return; done = true; clearInterval(t);
    try {
      if (!supported) return; const st = await state(); if (st === 'on') return void sync(false);
      if (st === 'off' && Notification.permission === 'granted') return void sync(false);
      if (st !== 'off') return; let dismissed = false; try { dismissed = localStorage.getItem('tc_push_asked') === '1'; } catch { /* ignore */ } if (dismissed) return;
      setTimeout(() => { if (document.getElementById('tc-push-ask')) return; const bar = h('div', { id: 'tc-push-ask', class: 'card row', role: 'status', style: 'position:fixed;left:12px;right:12px;bottom:76px;z-index:60;max-width:520px;margin:auto' },
        h('div', { class: 'grow small' }, 'Get messages and notifications on this device, even when Tokpat is closed?'),
        h('button', { class: 'btn primary sm', onclick: async () => { bar.remove(); try { localStorage.setItem('tc_push_asked', '1'); } catch { /* ignore */ } try { await sync(true); } catch { /* ignore */ } } }, 'Turn on'),
        h('button', { class: 'btn sm', onclick: () => { bar.remove(); try { localStorage.setItem('tc_push_asked', '1'); } catch { /* ignore */ } } }, 'Not now')); document.body.append(bar); }, 12000);
    } catch { /* ignore */ }
  }, 1500);
})();
