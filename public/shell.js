'use strict';
// Persistent app shell: collapsible sidebar (desktop), top bar + bottom nav (mobile), messenger mount.
(function () {
  const { h, icon, logo, avatar, state } = TC;
  let shell = null;

  function logout(after) {
    const dest = typeof after === 'string' && after.startsWith('/') ? after : '/';
    TC.pauseAllMedia && TC.pauseAllMedia();
    TC.closeCommentPanel && TC.closeCommentPanel();
    TC.busy.show('Signing you out…', { max: 8000 });
    TC.api.post('/api/auth/logout').catch(() => {}).finally(() => {
      try { for (const k of Object.keys(localStorage)) if (k !== 'tc_theme' && k !== 'tc_accounts') localStorage.removeItem(k); sessionStorage.clear(); } catch {}
      if (window.TCPWA) window.TCPWA.clearCaches(); if (TC.push && TC.push.unsubscribeLocal) TC.push.unsubscribeLocal();
      TC.busy.hide(); TC.messenger.stop(); state.me = null; shell = null; TC.applyPrefs(); TC.nav(dest);
    });
  }

  function openSearch() {
    const out = h('div', { style: 'margin-top:12px' }); let timer;
    const input = h('input', { class: 'input', placeholder: 'Search people and posts', 'aria-label': 'Search', oninput: () => {
      clearTimeout(timer); const q = input.value.trim();
      if (q.length < 2) return out.replaceChildren(h('p', { class: 'muted small' }, 'Type at least 2 characters.'));
      timer = setTimeout(async () => {
        try {
          const r = await TC.api.get('/api/search?q=' + encodeURIComponent(q)); if (q !== input.value.trim()) return;
          out.replaceChildren(
            ...r.users.map((u) => TC.link('/u/' + u.username, { class: 'conv', onclick: () => m.close() }, avatar(u), h('div', { class: 'meta' }, h('div', { class: 'nm' }, u.username), h('div', { class: 'pv' }, '@' + u.username)))),
            ...r.posts.map((p) => TC.link('/post/' + p.id, { class: 'conv', onclick: () => m.close() }, avatar(p.author, 'sm'), h('div', { class: 'meta' }, h('div', { class: 'nm' }, p.author.username), h('div', { class: 'pv' }, p.body)))),
            !r.users.length && !r.posts.length ? TC.empty('No results', 'Try different words.') : null);
        } catch (e) { out.replaceChildren(h('p', { class: 'err' }, e.message)); }
      }, 250);
    } });
    const m = TC.modal('Search', h('div', {}, input, out));
  }

  // Everything that is not in the rail lives under "More" (desktop) and in the top-right menu (mobile).
  const MORE = [
    { k: 'ai', path: '/ai', i: 'sparkle', l: 'Tokpat AI' },
    { k: 'creator', path: '/creator', i: 'star', l: 'Creator Studio' },
    { k: 'ads', path: '/ads', i: 'megaphone', l: 'Advertising Manager' },
    { k: 'monetization', path: '/creator', i: 'gift', l: 'Monetization' },
    { k: 'wallet', path: '/wallet', i: 'wallet', l: 'Wallet' },
    { k: 'orders', path: '/orders', i: 'box', l: 'My orders' },
    { k: 'sell', path: '/sell', i: 'tag', l: 'Sell on Tokpat' },
    { k: 'appearance', path: '/appearance', i: 'palette', l: 'Appearance' },
    { k: 'settings', path: '/settings', i: 'settings', l: 'Settings' },
    { k: 'privacy', path: '/privacy-center', i: 'shield', l: 'Privacy Center' },
    { k: 'help', path: '/help', i: 'help', l: 'Help & Support' },
  ];
  function moreMenu(anchor) {
    if (document.querySelector('.moremenu')) return document.querySelector('.moremenu').close();
    const close = () => { menu.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); window.removeEventListener('resize', close); anchor.setAttribute('aria-expanded', 'false'); anchor.closest('.shell') && anchor.closest('.shell').classList.remove('menu-open'); };
    const away = (e) => { if (!menu.contains(e.target) && !anchor.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus(); } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) { const bs = [...menu.querySelectorAll('button')]; const i = bs.indexOf(document.activeElement); e.preventDefault(); bs[e.key === 'Home' ? 0 : e.key === 'End' ? bs.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); } else if (e.key === 'Tab') close(); };
    const dark = (document.documentElement.dataset.theme || 'dark') === 'dark';
    const item = (ic, label, fn, note) => h('button', { role: 'menuitem', type: 'button', onclick: () => { close(); fn(); } }, icon(ic), h('span', { class: 'grow' }, label), note ? h('em', { class: 'setup' }, note) : null);
    const menu = h('div', { class: 'menu moremenu', role: 'menu', 'aria-label': 'All Tokpat features' }, h('div', { class: 'dsect' }, 'All features'),
      ...MORE.map((m) => item(m.i, m.l, () => TC.nav(m.path), m.k === 'ai' && cfg.ai === false ? 'Setup needed' : (m.k === 'ads' && cfg.ads === false) || (m.k === 'sell' && cfg.marketplace === false) ? 'Off' : '')), h('div', { class: 'dsep' }),
      item(dark ? 'sun' : 'moon', dark ? 'Switch to light mode' : 'Switch to dark mode', () => TC.setPref({ theme: dark ? 'light' : 'dark' })),
      item('info', 'Terms & Policies', () => TC.nav('/terms')), item('users', 'Switch account', () => TC.switchAccount && TC.switchAccount()), item('back', 'Log out', logout));
    menu.close = close; document.body.append(menu);
    const r = anchor.getBoundingClientRect(); const mh = Math.min(menu.scrollHeight, innerHeight - 16); const side = anchor.closest('.side').getBoundingClientRect();
    menu.style.cssText = `left:${Math.round(side.right + 8)}px;top:${Math.max(8, Math.min(innerHeight - mh - 8, r.bottom - mh))}px;max-height:${innerHeight - 16}px`;
    anchor.setAttribute('aria-expanded', 'true'); anchor.closest('.shell').classList.add('menu-open');
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc, true); window.addEventListener('resize', close); menu.querySelector('button').focus();
  }
  let cfg = {}; TC.config().then((c) => { cfg = c || {}; });

  const ITEMS = [
    { k: 'home', path: '/home', i: 'home', l: 'Home' },
    { k: 'search', act: openSearch, i: 'search', l: 'Search' },
    { k: 'explore', path: '/explore', i: 'compass', l: 'Explore' },
    { k: 'reels', path: '/reels', i: 'film', l: 'Reels' },
    { k: 'messages', path: '/messages', i: 'message', l: 'Messages', badge: 'msgs' },
    { k: 'notifications', path: '/notifications', i: 'bell', l: 'Notifications', badge: 'notifs' },
    { k: 'create', act: () => TC.compose(), i: 'plus', l: 'Create' },
    { k: 'marketplace', path: '/marketplace', i: 'shop', l: 'Marketplace' },
    { k: 'communities', path: '/communities', i: 'users', l: 'Communities' },
    { k: 'profile', path: '/profile', i: 'user', l: 'Profile' },
  ];
  function navItem(it, after) {
    const kids = [icon(it.i), h('span', { class: 'lbl' }, it.l), it.badge ? h('span', { class: 'badge', 'data-badge': it.badge, hidden: true }) : null];
    const props = { class: 'navitem', 'data-k': it.k, 'data-tip': it.l, 'aria-label': it.l };
    return it.path ? TC.link(it.path, { ...props, onclick: after }, ...kids) : h('button', { ...props, onclick: () => { after && after(); it.act(); } }, ...kids);
  }
  function drawer() {
    const close = () => { d.classList.add('closing'); setTimeout(() => d.remove(), 160); document.removeEventListener('keydown', esc); document.body.classList.remove('drawer-open'); btnOpen && btnOpen.focus(); };
    const esc = (e) => e.key === 'Escape' && close(); const btnOpen = document.activeElement;
    const dark = (document.documentElement.dataset.theme || 'dark') === 'dark'; const u = state.me;
    const sect = (t) => h('div', { class: 'dsect' }, t);
    const link = (it) => navItem(it, close);
    const d = h('div', { class: 'drawer-wrap' }, h('div', { class: 'drawer-scrim', onclick: close }),
      h('nav', { class: 'drawer right', 'aria-label': 'All features', role: 'dialog', 'aria-modal': 'true' },
        h('div', { class: 'row', style: 'padding:6px 6px 12px' }, TC.link('/u/' + u.username, { class: 'row grow', style: 'min-width:0', onclick: close }, avatar(u), h('div', { style: 'min-width:0' }, h('b', {}, u.username), h('div', { class: 'muted small' }, '@' + u.username))), h('button', { class: 'icon-btn', 'aria-label': 'Close menu', onclick: close }, icon('x'))),
        sect('Navigate'), ...ITEMS.map(link), sect('More'), ...MORE.map(link), h('div', { class: 'dsep' }),
        h('button', { class: 'navitem', onclick: () => { close(); TC.setPref({ theme: dark ? 'light' : 'dark' }); } }, icon(dark ? 'sun' : 'moon'), h('span', { class: 'lbl' }, dark ? 'Light mode' : 'Dark mode')),
        TC.link('/terms', { class: 'navitem', onclick: close }, icon('info'), h('span', { class: 'lbl' }, 'Terms & Policies')),
        h('button', { class: 'navitem', onclick: () => { close(); TC.switchAccount && TC.switchAccount(); } }, icon('users'), h('span', { class: 'lbl' }, 'Switch account')), h('button', { class: 'navitem', onclick: () => { close(); logout(); } }, icon('back'), h('span', { class: 'lbl' }, 'Log out'))));
    document.body.append(d); document.body.classList.add('drawer-open'); document.addEventListener('keydown', esc); TC.hooks.badges(); d.querySelector('.drawer .icon-btn').focus();
  }

  function build() {
    const open = () => { el.classList.add('open'); toggleBtn.setAttribute('aria-expanded', 'true'); };
    const shut = () => { el.classList.remove('open'); toggleBtn.setAttribute('aria-expanded', 'false'); };
    const moreBtn = h('button', { class: 'navitem', 'data-tip': 'More', 'aria-label': 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icon('menu'), h('span', { class: 'lbl' }, 'More'));
    const moreWrap = h('div', { class: 'rel' }, moreBtn); moreBtn.onclick = () => moreMenu(moreBtn);
    const toggleBtn = h('button', { class: 'icon-btn toggle', 'aria-label': 'Expand or collapse sidebar', 'aria-expanded': 'false', 'data-tip': 'Expand', onclick: () => (el.classList.contains('open') ? shut() : open()) }, icon('chevron'));
    const list = h('div', { class: 'sidelist', role: 'menubar', 'aria-label': 'Main navigation' }, ...ITEMS.map((i) => navItem(i, shut)), h('div', { class: 'spacer' }), moreWrap);
    list.addEventListener('keydown', (e) => { // Up/Down/Home/End move between items
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return; const items = [...list.querySelectorAll('.navitem')]; const i = items.indexOf(document.activeElement); if (i < 0) return; e.preventDefault();
      items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    });
    const side = h('nav', { class: 'side', 'aria-label': 'Main' },
      h('div', { class: 'sidehead' }, TC.link('/home', { class: 'brand', 'aria-label': 'Tokpat home' }, logo(34), h('span', { class: 'name' }, 'Tokpat')), toggleBtn), list);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && el.classList.contains('open') && !document.querySelector('.moremenu')) shut(); });
    // Hover / keyboard-focus expand: overlay only (the sidebar is position:fixed, the page never moves). Desktop with a real mouse only.
    const fine = window.matchMedia('(min-width: 1025px) and (hover: hover) and (pointer: fine)'); let hov = false, tm = 0;
    const hoverOpen = () => { if (!fine.matches || el.classList.contains('open')) return; hov = true; el.classList.add('open', 'hover'); toggleBtn.setAttribute('aria-expanded', 'true'); };
    const hoverShut = () => { if (!hov || document.querySelector('.moremenu') || side.contains(document.activeElement) && side.matches(':focus-within') && document.activeElement.matches(':focus-visible')) return; hov = false; el.classList.remove('open', 'hover'); toggleBtn.setAttribute('aria-expanded', 'false'); };
    side.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; clearTimeout(tm); tm = setTimeout(hoverOpen, 120); });
    side.addEventListener('pointerleave', () => { clearTimeout(tm); tm = setTimeout(hoverShut, 220); });
    side.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) hoverOpen(); });
    side.addEventListener('focusout', (e) => { if (!side.contains(e.relatedTarget)) setTimeout(hoverShut, 50); });
    toggleBtn.addEventListener('click', () => { hov = false; el.classList.remove('hover'); });
    const scrim = h('div', { class: 'side-scrim', onclick: shut });
    const badgeBtn = (path, k, ic, label, badge) => TC.link(path, { class: 'icon-btn rel', 'aria-label': label, 'data-k': k }, icon(ic), h('span', { class: 'badge', 'data-badge': badge, hidden: true, style: 'position:absolute;top:0;right:-2px' }));
    // Mobile: logo on the left; Search, Messages, Notifications and the MENU button on the top-RIGHT.
    const topbar = h('header', { class: 'topbar' }, TC.link('/home', { class: 'brand', 'aria-label': 'Tokpat home' }, logo(32), 'Tokpat'), h('div', { class: 'grow' }),
      h('button', { class: 'icon-btn', 'aria-label': 'Search', onclick: openSearch }, icon('search')),
      badgeBtn('/messages', 'messages', 'message', 'Messages', 'msgs'), badgeBtn('/notifications', 'notifications', 'bell', 'Notifications', 'notifs'),
      h('button', { class: 'icon-btn menu-btn', 'aria-label': 'Open menu', 'aria-haspopup': 'dialog', onclick: drawer }, icon('menu')));
    const bottom = h('nav', { class: 'bottomnav', 'aria-label': 'Primary' },
      TC.link('/home', { 'data-k': 'home', 'aria-label': 'Home' }, icon('home')), TC.link('/explore', { 'data-k': 'explore', 'aria-label': 'Explore' }, icon('compass')),
      h('button', { 'aria-label': 'Create', class: 'createbtn', onclick: () => TC.compose() }, icon('plus')),
      TC.link('/reels', { 'data-k': 'reels', 'aria-label': 'Reels' }, icon('film')), TC.link('/profile', { 'data-k': 'profile', 'aria-label': 'Profile' }, icon('user')));
    const view = h('main', { id: 'view' });
    const el = h('div', { class: 'shell' }, side, scrim, h('div', { class: 'main' }, topbar, view), bottom, TC.messenger.launcher, TC.messenger.panel, TC.messenger.chats);
    return { el, view, shut };
  }

  TC.hooks.badges = () => {
    const set = { msgs: state.unreadMsgs, notifs: state.unreadNotifs };
    document.querySelectorAll('[data-badge]').forEach((b) => { const n = set[b.dataset.badge] || 0; b.hidden = !n; b.textContent = n > 99 ? '99+' : n; });
    const l = TC.messenger.launcher.querySelector('.badge'); const n = set.msgs || 0; l.hidden = !n; l.textContent = n > 99 ? '99+' : n;
    document.title = document.title.replace(/^\(\d+\) /, ''); const total = set.msgs + set.notifs; if (total) document.title = `(${total}) ` + document.title;
  };
  TC.hooks.mountShell = (path) => {
    if (!shell) shell = build();
    const app = document.getElementById('app');
    if (shell.el.parentNode !== app) { app.replaceChildren(shell.el); }
    const key = ([...ITEMS, ...MORE].find((i) => i.path && (path === i.path || (i.k === 'profile' && path === '/u/' + state.me.username) || (i.k === 'messages' && path.startsWith('/messages')) || (i.k === 'marketplace' && /^\/(product|shop|cart)/.test(path)) || (i.k === 'monetization' && false)))) || {};
    shell.el.querySelectorAll('[data-k]').forEach((a) => { const on = a.dataset.k === key.k; a.classList.toggle('active', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    shell.shut(); TC.hooks.badges(); TC.messenger.start();
    return shell.view;
  };
  TC.hooks.unmountShell = () => { /* messenger state lives in memory; shell is re-attached on next private route */ };
  TC.logout = logout;
})();
