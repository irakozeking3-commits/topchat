'use strict';
// Tokpat client core: DOM helper (never uses innerHTML with user data), API client, router, toasts, modals.
(function () {
  // Treat null/undefined/false children as "nothing" (the native method would print the word "null").
  for (const P of [Element.prototype, DocumentFragment.prototype]) { for (const m of ['replaceChildren', 'append', 'prepend']) { const o = P[m]; P[m] = function (...k) { return o.apply(this, k.filter((x) => x !== null && x !== undefined && x !== false)); }; } }
  const TC = (window.TC = { state: { me: null, convs: [], unreadMsgs: 0, unreadNotifs: 0 }, pages: [], hooks: {} });

  // ---------- DOM ----------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    const add = (k) => { if (k == null || k === false) return; if (Array.isArray(k)) return k.forEach(add); el.append(k.nodeType ? k : document.createTextNode(String(k))); };
    kids.forEach(add);
    return el;
  }
  const P = {
    home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
    film: '<rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    plus: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>',
    shop: '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    menu: '<line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
    bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
    more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
    x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
    sun: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
    back: '<polyline points="15 18 9 12 15 6"/>',
  };
  Object.assign(P, {
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
    video: '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
    type: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
    clip: '<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
    cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    wallet: '<path d="M21 12V7a2 2 0 0 0-2-2H5a2 2 0 0 1 0-4h14"/><path d="M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>',
    sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 3v4M17 5h4"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
    play: '<polygon points="5 3 19 12 5 21 5 3"/>',
    chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
    megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h3l8 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M18 8a4 4 0 0 1 0 8"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
    box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
    gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>',
    mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    bag: '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
    palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1-.3-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16c3.3 0 6-2.7 6-6 0-4.4-4.5-8-10-8z"/>',
  });
  TC.icons = P;
  function icon(name, cls) {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i ' + (cls || '')); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = P[name] || ''; // static constants only
    return s;
  }
  function logo(size) { // official Tokpat logo (public/logo.png)
    const px = size || 32;
    return h('img', { class: 'logo', src: px > 64 ? '/logo.png' : '/logo-64.png', srcset: px > 64 ? '' : '/logo-64.png 1x, /logo-192.png 3x', alt: 'Tokpat', width: px, height: px, decoding: 'async' });
  }
  function avatar(u, cls) {
    const name = (u && (u.username || u.full_name)) || '?';
    const hue = ((u && u.id) || name.charCodeAt(0)) * 47 % 360;
    const fallback = () => h('span', { class: 'av-fallback', style: `position:absolute;inset:0;display:flex;align-items:center;justify-content:center;border-radius:50%;background:linear-gradient(135deg,hsl(${hue} 70% 55%),hsl(${(hue + 50) % 360} 70% 45%))` }, name.trim().charAt(0).toUpperCase());
    const dot = () => u && u.online ? h('span', { class: 'dot', title: 'Online' }) : null;
    if (u && u.avatar_url) {
      const wrap = h('span', { class: 'av ' + (cls || ''), 'aria-hidden': 'true' });
      const img = h('img', { src: u.avatar_url, alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', () => {
        if (img.parentNode === wrap) { img.remove(); wrap.prepend(fallback()); }
      }, { once: true });
      wrap.append(img, dot());
      return wrap;
    }
    return h('span', { class: 'av ' + (cls || ''), 'aria-hidden': 'true' }, fallback(), dot());
  }
  function ago(ts) {
    const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (s < 45) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h';
    if (s < 604800) return Math.floor(s / 86400) + 'd';
    return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s > 31536000 ? 'numeric' : undefined });
  }
  const skeleton = (n = 3) => h('div', {}, Array.from({ length: n }, () => h('div', { class: 'post', style: 'margin-bottom:14px' },
    h('div', { class: 'row' }, h('div', { class: 'skel', style: 'width:40px;height:40px;border-radius:50%' }), h('div', { class: 'skel', style: 'height:14px;width:40%' })),
    h('div', { class: 'skel', style: 'height:14px;margin-top:14px' }), h('div', { class: 'skel', style: 'height:14px;width:70%;margin-top:8px' }))));
  // Shown when a page could not load: says what really went wrong (no connection / slow / server problem) and offers "Try again" without logging out.
  const errState = (title, e) => {
    const net = e && e.network; const st = e && e.status;
    const head = net ? 'Connection problem' : st >= 500 ? 'Tokpat is having a problem' : st === 401 ? 'Could not confirm your session' : st === 404 ? title : title;
    const text = net ? e.message : st >= 500 ? 'The server had a problem (error ' + st + '). This is not your connection. Try again in a moment.' : st === 401 ? 'The session check did not go through. You are still signed in. Try again.' : (e && e.message) || 'Something went wrong.';
    const retry = st === 404 || st === 403 ? null : h('button', { class: 'btn primary', type: 'button', onclick: () => TC.render() }, 'Try again');
    return h('div', { class: 'empty' }, h('h3', {}, head), h('p', {}, text), retry);
  };
  TC.errState = errState;
  window.addEventListener('online', () => { if (TC.state.me && document.querySelector('.empty h3') && /Connection problem|Could not confirm|having a problem/.test(document.querySelector('.empty h3').textContent)) TC.render(); });
  const empty = (title, text, action) => h('div', { class: 'empty' }, h('h3', {}, title), h('p', {}, text), action || null);

  // ---------- API ----------
  async function api(method, url, body) {
    const opts = { method, headers: { 'X-Requested-With': 'topchat' }, credentials: 'same-origin' };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let r;
    for (let attempt = 0; ; attempt++) {
      try { r = await fetch(url, method === 'GET' && typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { ...opts, signal: AbortSignal.timeout(30000) } : opts); break; } catch (err) {
        if (method === 'GET' && attempt < 2) { await new Promise((ok) => setTimeout(ok, 500 * (attempt + 1))); continue; } // transient failure: try again quietly
        const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
        const e = new Error(timedOut ? 'The connection is very slow and the server did not answer in time.' : 'Your device could not reach Tokpat. Your internet connection is off or was interrupted.'); e.network = true; throw e;
      }
    }
    let data = {}; try { data = await r.json(); } catch { /* empty */ }
    if (!r.ok) {
      const e = new Error((TC.cur ? TC.cur.localize(data.error) : data.error) || 'Request failed (' + r.status + ')'); e.status = r.status; e.data = data;
      if (r.status === 401 && data.code === 'session' && TC.state.me && !url.startsWith('/api/tc/') && !url.startsWith('/api/auth/')) {
        // One failed request must never sign the user out: ask the server whether the session is really gone (admin-only routes, a cookie that was
        // just renewed, or a request racing a login all return 401 while the user session is perfectly valid).
        let gone = false;
        try { const chk = await fetch('/api/me', { credentials: 'same-origin', headers: { 'X-Requested-With': 'topchat' } }); if (chk.ok) { const j = await chk.json(); gone = !j.user; } } catch { gone = false; }
        if (gone && TC.state.me) { TC.state.me = null; if (TC.clearMeCache) TC.clearMeCache(); nav('/login', true); }
        // The session is still valid, so that 401 was a hiccup: repeat the request once instead of showing "Please log in".
        else if (!gone && !opts._retried && method === 'GET') { opts._retried = true; try { return await api(method, url, body); } catch (e2) { throw e2; } }
      }
      throw e;
    }
    return data;
  }
  TC.api = { get: (u) => api('GET', u), post: (u, b) => api('POST', u, b || {}), patch: (u, b) => api('PATCH', u, b || {}), put: (u, b) => api('PUT', u, b || {}), del: (u) => api('DELETE', u) };

  // ---------- toasts & modals ----------
  function toastHost() { let t = document.querySelector('.toasts'); if (!t) { t = h('div', { class: 'toasts', role: 'status' }); document.body.append(t); } return t; }
  function toast(content, ms = 4500) {
    const el = h('div', { class: 'toast' }, content); toastHost().prepend(el);
    const kill = () => el.remove(); if (ms) setTimeout(kill, ms); el.kill = kill; return el;
  }
  function modal(title, body) {
    if (TC.pauseAllMedia) TC.pauseAllMedia(); // anything other than Home / Reels (Create, sheets, dialogs) stops the videos
    const close = () => { scrim.remove(); document.removeEventListener('keydown', esc); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    const scrim = h('div', { class: 'scrim', onclick: (e) => { if (e.target === scrim) close(); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' }, h('h2', { style: 'margin:0;font-size:18px' }, title),
          h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('x'))), body));
    document.body.append(scrim); document.addEventListener('keydown', esc);
    const f = scrim.querySelector('textarea,input'); if (f) f.focus();
    return { close };
  }
  Object.assign(TC, { h, icon, logo, avatar, ago, skeleton, empty, toast, modal });

  // ---------- media: one thing plays at a time, and nothing keeps playing after the page changes or the user logs out ----------
  const playing = new Set();
  const nativePlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const el = this;
    // during a call (ringing or connected) feed videos / sounds must not start: only the call's own streams may play
    if (!el.srcObject && document.body && document.body.classList.contains('tc-calling') && !el.closest('.call-ov')) return Promise.resolve();
    if (!el.srcObject) { // live call streams are left alone
      playing.forEach((o) => { if (o !== el) { try { o.pause(); } catch { /* ignore */ } } });
      if (!playing.has(el)) {
        playing.add(el);
        const drop = () => { if (el.paused || el.ended) playing.delete(el); };
        el.addEventListener('pause', drop); el.addEventListener('ended', drop);
      }
    }
    return nativePlay.apply(el, arguments);
  };
  TC.pauseAllMedia = () => {
    playing.forEach((o) => { try { o.pause(); } catch { /* ignore */ } });
    playing.clear();
    document.querySelectorAll('video,audio').forEach((o) => { if (!o.srcObject) { try { o.pause(); } catch { /* ignore */ } } });
    try { const fs = document.fullscreenElement || document.webkitFullscreenElement; if (fs) (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch { /* ignore */ }
  };
  window.addEventListener('pagehide', () => { TC.pauseAllMedia(); });

  // ---------- router ----------
  let current = null;
  function nav(path, replace) {
    if (location.pathname + location.search === path) return render();
    history[replace ? 'replaceState' : 'pushState']({}, '', path); render();
  }
  TC.nav = nav;
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-link]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); nav(a.getAttribute('href'));
  });
  window.addEventListener('popstate', () => render());
  TC.link = (href, props, ...kids) => h('a', { href, 'data-link': '', ...props }, ...kids);

  const bare = new Set(['/', '/login', '/signup', '/terms', '/privacy', '/tc-control']);
  async function render() {
    setTimeout(() => document.dispatchEvent(new Event('tc:navigated')), 0);
    const path = location.pathname.length > 1 ? location.pathname.replace(/\/+$/, '') : '/';
    TC.closeCommentPanel && TC.closeCommentPanel(); // an open comment panel never follows the user to another page
    TC.pauseAllMedia(); // the page is changing: stop every video / sound from the previous one
    const prev = current; if (prev && prev.cleanup) { try { prev.cleanup(); } catch { /* ignore */ } }
    const token = (current = {});
    window.scrollTo(0, 0);
    const page = TC.pages.find((p) => p.re.test(path));
    const needsAuth = page && page.auth;
    if (needsAuth && !TC.state.me) { return nav('/login?next=' + encodeURIComponent(path), true); }
    if (TC.state.me && (path === '/login' || path === '/signup')) return nav('/home', true);
    if (bare.has(path) || !TC.state.me) {
      TC.hooks.unmountShell && TC.hooks.unmountShell();
      const app = document.getElementById('app'); app.replaceChildren();
      const root = h('div', {}); app.append(root);
      if (page) {
        const fail = (e) => { root.replaceChildren(h('div', { class: 'content center', style: 'padding-top:20vh' }, h('h2', {}, 'This page could not load'), h('p', { class: 'muted' }, String((e && e.message) || e)), h('button', { class: 'btn', onclick: () => location.reload() }, 'Reload'))); };
        try { const r = page.render(root, TC.match(page, path)); if (r && typeof r.catch === 'function') r.catch(fail); } catch (e) { fail(e); }
      } else notFoundPage(root);
      document.title = (page && page.title ? page.title + ' · ' : '') + 'Tokpat'; return;
    }
    const main = TC.hooks.mountShell(path); // persistent shell: sidebar, messenger and chat windows survive navigation
    main.replaceChildren(); document.title = (page && page.title ? page.title + ' · ' : '') + 'Tokpat';
    if (!page) return notFoundPage(main);
    try { const out = await page.render(main, TC.match(page, path), token); if (typeof out === 'function') token.cleanup = out; } catch (e) { main.replaceChildren(h('div', { class: 'content' }, errState('Something went wrong', e))); }
  }
  function notFoundPage(root) {
    root.replaceChildren(h('div', { class: 'content center', style: 'padding-top:20vh' }, h('h1', { style: 'font-size:56px;margin:0' }, '404'),
      h('p', { class: 'muted' }, 'This page does not exist or you do not have access to it.'),
      TC.link(TC.state.me ? '/home' : '/', { class: 'btn primary' }, 'Go back home')));
  }
  TC.match = (page, path) => (path.match(page.re) || []).slice(1).map((x) => (x == null ? x : decodeURIComponent(x)));
  TC.addPage = (re, opts, render) => TC.pages.push({ re, ...opts, render });
  TC.render = render;

  // ---------- theme / prefs ----------
  TC.applyPrefs = () => {
    try { if (TC.state.me && !TC.state.stale) cacheMe(TC.state.me); } catch { /* cache is best-effort */ } // keeps the saved profile fresh (also right after login / sign-up)
    const p = (TC.state.me && TC.state.me.prefs) || {};
    const theme = p.theme || localStorage.getItem('tc_theme') || 'dark';
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('lite', !!p.data_saver);
    const bk = p.bg_kind || 'default'; document.documentElement.dataset.bg = bk === 'preset' ? p.bg_value : bk === 'image' ? 'image' : 'default';
    if (bk === 'image' && /^https:\/\//.test(p.bg_value || '')) document.documentElement.style.setProperty('--bg-image', 'url("' + encodeURI(p.bg_value) + '")'); else document.documentElement.style.removeProperty('--bg-image');
    const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = theme === 'light' ? '#F6F5FB' : '#08090D';
    try { localStorage.setItem('tc_theme', theme); } catch { /* storage may be blocked */ }
  };
  TC.setPref = async (patch) => {
    Object.assign(TC.state.me.prefs, patch); TC.applyPrefs();
    try { const r = await TC.api.patch('/api/me/prefs', patch); TC.state.me = r.user; } catch (e) { toast(e.message); }
  };

  // ---------- boot ----------
  // The account is persistent: the person stays signed in until they press Log out. A slow / failing connection is NEVER treated as being signed out;
  // only the server answering "no session" is. While the server cannot be reached the last known profile is used and we keep retrying quietly.
  const ME_KEY = 'tc_me_cache';
  const cacheMe = (u) => { try { if (!u) { localStorage.removeItem(ME_KEY); return; } const c = { ...u }; delete c.email; delete c.phone; localStorage.setItem(ME_KEY, JSON.stringify(c)); } catch { /* storage may be blocked */ } };
  TC.clearMeCache = () => { try { localStorage.removeItem(ME_KEY); } catch { /* ignore */ } };
  const readMe = () => { try { const c = JSON.parse(localStorage.getItem(ME_KEY) || 'null'); return c && c.id ? c : null; } catch { return null; } };
  const loadMe = async () => { // first visit / no saved profile: wait patiently for a slow network instead of giving up
    for (let i = 0; i < 3; i++) {
      const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 25000);
      try { const r = await fetch('/api/me', { credentials: 'same-origin', headers: { 'X-Requested-With': 'topchat' }, signal: ac.signal }); clearTimeout(to);
        if (r.ok) { const j = await r.json(); return { ok: true, user: j.user }; } } catch { clearTimeout(to); }
      await new Promise((ok) => setTimeout(ok, 800 * (i + 1)));
    }
    return { ok: false };
  };
  TC.refreshMe = async () => {
    try { const r = await TC.api.get('/api/me'); cacheMe(r.user); if (r.user) { TC.state.me = r.user; TC.state.stale = false; } else if (TC.state.me) { TC.state.me = null; TC.nav('/login', true); } return true; } catch { return false; }
  };
  window.addEventListener('DOMContentLoaded', async () => {
    const saved = readMe();
    if (saved) { // returning user: open straight away with the saved profile (never a login screen because of a slow network) and confirm in the background
      TC.state.me = saved; TC.state.stale = true;
      const sync = async () => { if (await TC.refreshMe()) { try { TC.applyPrefs(); } catch { /* ignore */ } return; } setTimeout(sync, 6000); }; sync();
    } else {
      const got = await loadMe();
      if (got.ok) { TC.state.me = got.user; cacheMe(got.user); }
    }
    try { if (TC.i18n) await Promise.race([TC.i18n.init(TC.state.me), new Promise((ok) => setTimeout(ok, 5000))]); } catch { /* language is optional */ }
    TC.applyPrefs(); TC.booted = true; render();
  });
})();
