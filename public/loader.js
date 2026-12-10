'use strict';
// Brand loading experience: (1) splash that hides once the first screen is ready, (2) a slim brand-gradient progress line for page changes and slow requests.
(function () {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // ---------- splash ----------
  const splash = document.getElementById('tc-splash'); const t0 = performance.now(); let hidden = false;
  function hideSplash() { if (hidden || !splash) return; hidden = true; const wait = Math.max(0, 650 - (performance.now() - t0)); setTimeout(() => { splash.classList.add('out'); setTimeout(() => splash.remove(), 600); const css = document.getElementById('tc-splash-css'); css && setTimeout(() => css.remove(), 700); }, wait); }
  const app = document.getElementById('app');
  if (splash && app) { const mo = new MutationObserver(() => { if (app.children.length) { mo.disconnect(); setTimeout(hideSplash, 120); } }); mo.observe(app, { childList: true }); if (app.children.length) hideSplash(); setTimeout(hideSplash, 9000); }
  // ---------- progress line ----------
  const bar = document.createElement('div'); bar.id = 'tc-progress'; bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-hidden', 'true'); bar.innerHTML = '<i></i>'; document.body.append(bar); const fill = bar.firstChild;
  let pct = 0, timer = 0, showT = 0, active = 0, visible = false;
  const set = (v) => { pct = v; fill.style.transform = `scaleX(${v / 100})`; };
  function start() { clearTimeout(showT); clearInterval(timer); if (!visible) { visible = true; bar.classList.add('on'); fill.style.transition = 'none'; set(6); void fill.offsetWidth; fill.style.transition = ''; } timer = setInterval(() => { set(pct + (92 - pct) * 0.08); }, 220); }
  function done() { clearTimeout(showT); clearInterval(timer); if (!visible) return; set(100); setTimeout(() => { bar.classList.remove('on'); visible = false; setTimeout(() => { fill.style.transition = 'none'; set(0); void fill.offsetWidth; fill.style.transition = ''; }, 250); }, reduce ? 60 : 280); }
  window.TC = window.TC || {}; TC.progress = { start, done };
  // ---------- blocking busy overlay (sign-in / sign-up / checkout) ----------
  let busyEl = null, busyT = 0, busyUntilNav = false;
  TC.busy = {
    show(label, opts = {}) { this.hide(); busyUntilNav = !!opts.untilNav; busyEl = document.createElement('div'); busyEl.className = 'tc-busy'; busyEl.setAttribute('role', 'alertdialog'); busyEl.setAttribute('aria-live', 'assertive'); busyEl.setAttribute('aria-label', label || 'Working');
      busyEl.innerHTML = '<div class="tc-busy-box"><span class="tc-busy-ring" aria-hidden="true"></span><div class="tc-busy-label"></div></div>'; busyEl.querySelector('.tc-busy-label').textContent = label || 'Working…'; document.body.append(busyEl);
      clearTimeout(busyT); busyT = setTimeout(() => this.hide(), opts.max || 30000); }, // never an infinite spinner
    hide() { clearTimeout(busyT); busyUntilNav = false; if (busyEl) { busyEl.remove(); busyEl = null; } },
    afterNav() { if (busyUntilNav) this.hide(); },
  };
  // Disable a button while an async action runs, so it cannot be submitted twice.
  TC.withBusy = async (btn, fn, label) => { if (btn.dataset.busy) return; btn.dataset.busy = '1'; const old = btn.textContent; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); if (label) btn.textContent = label; try { return await fn(); } finally { delete btn.dataset.busy; btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = old; } };
  // requests: only show the line if one takes longer than 250 ms, ignore background polling / streams
  const quiet = /\/api\/(stream|typing|presence|messages\/.*\/read|conversations\/.*\/(read|typing)|notifications\/count|stories\/\d+\/view|ads\/.*\/(impression|view))/;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || ''; if (!url.startsWith('/api/') || quiet.test(url)) return nativeFetch(input, init);
    active++; /* only page changes show the loading line; like / follow / comment / repost etc. stay silent */
    const fin = () => { active = Math.max(0, active - 1); if (!active && !navPending) done(); };
    const ac = !(init && init.signal) ? new AbortController() : null; const to = ac ? setTimeout(() => ac.abort(), 45000) : 0;
    return nativeFetch(input, ac ? { ...(init || {}), signal: ac.signal } : init).then((r) => { clearTimeout(to); fin(); return r; }, (e) => { clearTimeout(to); fin(); throw (e && e.name === 'AbortError' ? new Error('The request timed out. Check your connection and try again.') : e); });
  };
  // page changes: start immediately, finish when the screen stops changing and requests are done
  let navPending = false, settle = 0, maxT = 0;
  const finishNav = () => { navPending = false; clearTimeout(maxT); if (!active) { done(); TC.busy.afterNav(); } };
  function navStart() { navPending = true; start(); clearTimeout(maxT); maxT = setTimeout(finishNav, 8000); watch(); }
  function watch() { clearTimeout(settle); settle = setTimeout(() => { if (active) return watch(); finishNav(); }, 380); }
  for (const k of ['pushState', 'replaceState']) { const o = history[k]; history[k] = function () { const r = o.apply(this, arguments); if (document.getElementById('app').children.length) navStart(); return r; }; }
  addEventListener('popstate', navStart);
  if (app) new MutationObserver(() => { if (navPending) watch(); }).observe(app, { childList: true, subtree: true });
})();
