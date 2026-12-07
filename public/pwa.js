/* PWA glue: service worker registration, update prompt, install prompt, cache clearing on logout. */
(() => {
  const TC = window.TC; let deferred = window.__tcBIP || null; let waiting = null;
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
  // ---------- install popup: shown at once when TopChat is opened in a browser (not when it is already installed) ----------
  let installed = false; // the browser only offers installation while the app is NOT installed, so no permanent flag is kept (uninstalling brings the popup back)
  const seenThisVisit = () => { try { return sessionStorage.getItem('tc_install_later') === '1'; } catch { return false; } };
  const closePopup = (later) => { const el = document.getElementById('tc-install'); if (el) el.remove(); if (later) { try { sessionStorage.setItem('tc_install_later', '1'); } catch {} } };
  function installPopup() {
    const P = window.TCPWA; if (document.getElementById('tc-install') || P.isStandalone() || installed || seenThisVisit() || !document.body) return;
    const ios = P.isIOS(); if (!ios && !deferred) return; // other browsers: nothing can be installed from here, so no popup
    const el = document.createElement('div'); el.id = 'tc-install'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Install TopChat');
    el.innerHTML = '<div class="tci-box"><img src="/logo-192.png" alt="" width="56" height="56"><div class="tci-txt"><strong>Install TopChat</strong><span class="tci-sub"></span></div><div class="tci-btns"><button type="button" class="btn primary tci-go"></button><button type="button" class="btn tci-later">Not now</button></div></div>';
    el.querySelector('.tci-sub').textContent = ios ? 'Tap the Share button, then “Add to Home Screen”.' : 'Get the full-screen app on your home screen or desktop.';
    const go = el.querySelector('.tci-go'); go.textContent = ios ? 'Got it' : 'Install';
    go.onclick = async () => { if (ios) return closePopup(true); const ok = await P.install(); closePopup(!ok); };
    el.querySelector('.tci-later').onclick = () => closePopup(true);
    document.body.appendChild(el);
  }
  const showSoon = () => { if (document.body) installPopup(); else document.addEventListener('DOMContentLoaded', installPopup, { once: true }); };
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; installed = false; document.dispatchEvent(new Event('tc-pwa')); showSoon(); });
  window.addEventListener('appinstalled', () => { deferred = null; installed = true; closePopup(false); document.dispatchEvent(new Event('tc-pwa')); say('TopChat installed'); });
  if (deferred) showSoon();
  if (window.TCPWA.isIOS() && !window.TCPWA.isStandalone()) showSoon();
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
