/* PWA glue: service worker registration, update prompt, install prompt, cache clearing on logout. */
(() => {
  const TC = window.TC; let deferred = null; let waiting = null;
  const say = (m) => { try { TC.toast(m); } catch {} };
  window.TCPWA = {
    canInstall: () => !!deferred,
    isStandalone: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
    isIOS: () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream,
    async install() { if (!deferred) return false; deferred.prompt(); const r = await deferred.userChoice; deferred = null; document.dispatchEvent(new Event('tc-pwa')); return r.outcome === 'accepted'; },
    async clearCaches() { try { const r = await navigator.serviceWorker.getRegistration(); if (r) { (r.active || r.waiting || r.installing)?.postMessage('clear'); } if (window.caches) for (const k of await caches.keys()) if (k.startsWith('tc-')) await caches.delete(k); } catch {} },
  };
  TC.installCard = () => {
    const box = TC.h('div', { class: 'card' }); const draw = () => {
      const P = window.TCPWA; let body;
      if (P.isStandalone()) body = TC.h('p', { class: 'muted small' }, 'TopChat is installed on this device.');
      else if (P.canInstall()) body = TC.h('div', { class: 'install-card' }, TC.h('p', { class: 'muted small', style: 'margin:0' }, 'Add TopChat to your home screen or desktop for a full-screen app experience.'), TC.h('button', { class: 'btn primary', onclick: () => P.install() }, 'Install TopChat'));
      else if (P.isIOS()) body = TC.h('p', { class: 'muted small' }, 'On iPhone and iPad: open this page in Safari, tap the Share button, then “Add to Home Screen”.');
      else body = TC.h('p', { class: 'muted small' }, 'Your browser has not offered installation yet. In Chrome or Edge, use the install icon in the address bar or the browser menu → “Install TopChat”. Installing needs HTTPS (or localhost).');
      box.replaceChildren(TC.h('h3', { style: 'margin-top:0' }, 'Install the app'), body); };
    draw(); document.addEventListener('tc-pwa', draw); return box; };
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; document.dispatchEvent(new Event('tc-pwa')); });
  window.addEventListener('appinstalled', () => { deferred = null; document.dispatchEvent(new Event('tc-pwa')); say('TopChat installed'); });
  if (!('serviceWorker' in navigator)) return;
  const banner = () => {
    if (document.getElementById('tc-update')) return;
    const b = document.createElement('div'); b.id = 'tc-update'; b.setAttribute('role', 'status');
    b.innerHTML = '<span>A new version of TopChat is ready.</span> <button type="button" class="btn sm primary">Update</button> <button type="button" class="btn sm" aria-label="Dismiss">Later</button>';
    const [up, later] = b.querySelectorAll('button'); up.onclick = () => waiting && waiting.postMessage('skipWaiting'); later.onclick = () => b.remove(); document.body.appendChild(b);
  };
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg) => {
    const watch = (w) => w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { waiting = w; banner(); } });
    if (reg.waiting && navigator.serviceWorker.controller) { waiting = reg.waiting; banner(); }
    reg.addEventListener('updatefound', () => reg.installing && watch(reg.installing));
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(() => {});
  let reloading = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) return; reloading = true; location.reload(); });
})();
