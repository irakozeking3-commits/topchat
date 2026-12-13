'use strict';
(function () {
  const { h, icon, logo, avatar, ago, state, toast, skeleton, empty } = TC;
  const page = (re, opts, fn) => TC.addPage(re, opts, fn);
  const err = (e) => toast(e.message);
  const wrap = (...k) => h('div', { class: 'content' }, ...k);

  // ---------- post card ----------
  function reportModal(type, id) {
    const ta = h('textarea', { class: 'input', placeholder: 'What is wrong? (required)', maxlength: 500 }); const e = h('div', { class: 'err' });
    const m = TC.modal('Report', h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => {
      try { await TC.api.post('/api/reports', { target_type: type, target_id: id, reason: ta.value }); m.close(); toast('Thanks — our moderators will review this.'); } catch (x) { e.textContent = x.message; } } }, 'Send report')));
  }
  const postCard = (p, o) => (TC.postCard !== legacyPostCard ? TC.postCard(p, o) : legacyPostCard(p, o)); // post.js replaces TC.postCard
  function legacyPostCard(p, opts = {}) {
    const mine = p.author.id === state.me.id;
    const likeBtn = h('button', { class: 'act' + (p.liked ? ' on' : ''), 'aria-pressed': String(p.liked), 'aria-label': 'Like' }, icon('heart'), h('span', {}, String(p.likes)));
    likeBtn.onclick = async () => { // optimistic update with rollback
      const was = p.liked; p.liked = !was; p.likes += was ? -1 : 1; paintLike();
      try { const r = await (was ? TC.api.del : TC.api.post)(`/api/posts/${p.id}/like`); p.likes = r.likes; p.liked = r.liked; paintLike(); }
      catch (e) { p.liked = was; p.likes += was ? 1 : -1; paintLike(); err(e); }
    };
    const paintLike = () => { likeBtn.classList.toggle('on', p.liked); likeBtn.setAttribute('aria-pressed', String(p.liked)); likeBtn.lastChild.textContent = p.likes; };
    const saveBtn = h('button', { class: 'act save' + (p.saved ? ' on' : ''), 'aria-label': 'Save post', 'aria-pressed': String(p.saved) }, icon('bookmark'));
    saveBtn.onclick = async () => {
      const was = p.saved; p.saved = !was; saveBtn.classList.toggle('on', p.saved);
      try { await (was ? TC.api.del : TC.api.post)(`/api/posts/${p.id}/save`); } catch (e) { p.saved = was; saveBtn.classList.toggle('on', was); err(e); }
    };
    const cmtCount = h('span', {}, String(p.comments)); const cmtBox = h('div', { class: 'cmts', hidden: true });
    let loaded = false;
    const toggleComments = async () => {
      cmtBox.hidden = !cmtBox.hidden; if (cmtBox.hidden || loaded) return; loaded = true;
      const list = h('div', {}); const input = h('input', { class: 'input', placeholder: 'Add a comment…', maxlength: 1000, 'aria-label': 'Add a comment',
        onkeydown: (e) => { if (e.key === 'Enter') send(); } });
      const send = async () => {
        const body = input.value.trim(); if (!body) return;
        try { const r = await TC.api.post(`/api/posts/${p.id}/comments`, { body }); input.value = ''; list.append(cmtNode(r.comment)); p.comments++; cmtCount.textContent = p.comments; } catch (e) { err(e); }
      };
      cmtBox.append(list, h('div', { class: 'row' }, input, h('button', { class: 'btn primary sm', onclick: send }, 'Post')));
      try { const r = await TC.api.get(`/api/posts/${p.id}/comments`); list.replaceChildren(...r.comments.map(cmtNode)); if (!r.comments.length) list.append(h('p', { class: 'muted small' }, 'No comments yet.')); } catch (e) { list.replaceChildren(h('p', { class: 'err' }, e.message)); }
    };
    const cmtNode = (c) => h('div', { class: 'cmt' }, avatar({ full_name: c.full_name || c.username, username: c.username, avatar_url: c.avatar_url || null, id: c.user_id }, 'sm'), h('div', { class: 'bub' }, TC.link('/u/' + c.username, {}, h('b', {}, c.username, TC.vtick(c))), ' ', c.body, h('div', { class: 'muted small' }, ago(c.created_at))));
    const menuWrap = h('div', { class: 'rel' });
    const menuBtn = h('button', { class: 'icon-btn', 'aria-label': 'More options', 'aria-haspopup': 'menu' }, icon('more')); menuWrap.append(menuBtn);
    menuBtn.onclick = () => {
      const old = menuWrap.querySelector('.menu'); if (old) return old.remove();
      const close = () => { menu.remove(); document.removeEventListener('click', away, true); }; const away = (e) => { if (!menuWrap.contains(e.target)) close(); };
      const menu = h('div', { class: 'menu', role: 'menu' },
        h('button', { onclick: () => { close(); navigator.clipboard.writeText(location.origin + '/post/' + p.id).then(() => toast('Link copied'), () => toast('Could not copy link')); } }, 'Copy link'),
        mine ? h('button', { onclick: () => { close(); editModal(); } }, 'Edit') : null,
        mine ? h('button', { onclick: async () => { close(); if (!confirm('Delete this post permanently?')) return; try { await TC.api.del('/api/posts/' + p.id); el.remove(); opts.onDelete && opts.onDelete(p); toast('Post deleted'); } catch (e) { err(e); } } }, 'Delete') : null,
        !mine ? h('button', { onclick: () => { close(); reportModal('post', p.id); } }, 'Report') : null,
        !mine ? h('button', { onclick: () => { close(); el.remove(); toast('Post hidden for this session'); } }, 'Hide post') : null);
      menuWrap.append(menu); setTimeout(() => document.addEventListener('click', away, true));
    };
    const bodyEl = h('div', { class: 'body', 'data-notranslate': '' }, p.body);
    const editModal = () => {
      const ta = h('textarea', { class: 'input', maxlength: 2000 }); ta.value = p.body; const e = h('div', { class: 'err' });
      const m = TC.modal('Edit post', h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => {
        try { const r = await TC.api.patch('/api/posts/' + p.id, { body: ta.value }); p.body = r.post.body; bodyEl.textContent = p.body; m.close(); } catch (x) { e.textContent = x.message; } } }, 'Save')));
    };
    const mediaBox = p.media ? h('div', { class: 'pmedia' }, TC.mediaNode(p.media, { alt: p.body || 'Post media' })) : null;
    if (mediaBox && p.media.kind === 'image') { let last = 0; mediaBox.addEventListener('click', () => { const t = Date.now(); if (t - last < 320 && !p.liked) likeBtn.click(); last = t; }); }
    const el = h('article', { class: 'post' },
      h('div', { class: 'hd' }, TC.link('/u/' + p.author.username, {}, avatar(p.author)),
        h('div', { class: 'grow' }, TC.link('/u/' + p.author.username, {}, h('b', {}, p.author.username, TC.vtick(p.author))), h('div', { class: 'muted small' }, p.author.username + ' · ' + TC.ago(p.created_at) + (p.edited_at ? ' · edited' : ''))), menuWrap),
      bodyEl, mediaBox, h('div', { class: 'acts' }, likeBtn, h('button', { class: 'act', 'aria-label': 'Comments', onclick: toggleComments }, icon('comment'), cmtCount),
        h('button', { class: 'act', 'aria-label': 'Share link', onclick: () => navigator.clipboard.writeText(location.origin + '/post/' + p.id).then(() => toast('Link copied'), () => {}) }, icon('send')),
        h('div', { class: 'grow' }), saveBtn), cmtBox);
    if (opts.expand) toggleComments();
    return el;
  }
  TC.postCard = legacyPostCard;

  // ---------- public pages ----------
  page(/^\/$/, { title: '' }, (root) => {
    root.append(h('div', { class: 'hero' }, h('div', { class: 'brand' }, logo(44), h('span', {}, 'Tokpat')),
      h('h1', {}, 'Share. Chat. ', h('span', { class: 'grad' }, 'Connect.')),
      h('p', { class: 'muted', style: 'max-width:46ch;font-size:17px' }, ''),
      h('div', { class: 'row' }, TC.link('/signup', { class: 'btn primary' }, 'Create account'), TC.link('/login', { class: 'btn' }, 'Log in')),
      h('p', { class: 'small muted' }, TC.legalLinks && TC.legalLinks())));
  });

  const authBusy = (t) => (/Create/.test(t) ? 'Creating your account…' : /Welcome/.test(t) ? 'Signing you in…' : /password/i.test(t) ? 'Updating password…' : 'Working…');
  function authForm(title, fields, submitLabel, onSubmit, footer) {
    const e = h('div', { class: 'err', role: 'alert' }); const btn = h('button', { class: 'btn primary', style: 'width:100%', type: 'submit' }, submitLabel);
    let submitting = false;
    const form = h('form', { onsubmit: async (ev) => { ev.preventDefault(); if (submitting) return; submitting = true; e.textContent = ''; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); TC.busy.show(authBusy(title), { untilNav: true }); try { await onSubmit(new FormData(form), form); } catch (x) { e.textContent = x.message; TC.busy.hide(); } submitting = false; btn.disabled = false; btn.removeAttribute('aria-busy'); } },
      ...fields, e, btn);
    return h('div', { class: 'authwrap' }, h('div', { class: 'card' }, TC.i18n && TC.i18n.button ? h('div', { class: 'auth-lang', 'data-notranslate': '' }, TC.i18n.button()) : null, h('div', { class: 'brand', style: 'padding:0 0 14px' }, logo(34), 'Tokpat'), h('h2', { style: 'margin:0 0 16px' }, title), form, footer));
  }
  const field = (label, name, type = 'text', extra = {}) => h('div', { class: 'field' }, h('label', { for: 'f_' + name }, label), h('input', { class: 'input', id: 'f_' + name, name, type, ...extra }));

  page(/^\/login$/, { title: 'Log in' }, (root) => {
    root.append(authForm('Welcome back', [TC.identifierField('identifier', 'Log in with'), field('Password', 'password', 'password', { autocomplete: 'current-password', required: true })], 'Log in',
      async (fd) => {
        const r = await TC.api.post('/api/auth/login', { identifier: fd.get('identifier'), password: fd.get('password') }); state.me = r.user; TC.applyPrefs();
        const next = new URLSearchParams(location.search).get('next'); TC.nav(next && next.startsWith('/') && !next.startsWith('//') ? next : '/home', true);
      }, h('p', { class: 'small muted center' }, 'New here? ', TC.link('/signup', { style: 'text-decoration:underline' }, 'Create an account'), '. ', TC.link('/forgot', { style: 'text-decoration:underline' }, 'Forgot password?'), TC.providerButtons ? TC.providerButtons() : null)));
  });
  page(/^\/signup$/, { title: 'Sign up' }, (root) => TC.signupPage(root));


  // ---------- password reset ----------
  page(/^\/forgot$/, { title: 'Reset password' }, (root) => {
    root.append(authForm('Reset your password', [document.createDocumentFragment(), TC.identifierField('identifier', 'Account')], 'Continue',
      async (fd, form) => {
        const ident = fd.get('identifier'); const r = await TC.api.post('/api/auth/forgot', { identifier: ident });
        if (r.mode === 'email') { form.replaceChildren(h('p', {}, 'If that account exists, we sent a reset link to its email. It works for 1 hour.'), TC.link('/login', { class: 'btn' }, 'Back to log in')); return; }
        // no email delivery on this server: reset right here with one of the recovery codes saved from Settings
        const code = h('input', { class: 'input', name: 'code', placeholder: 'xxxxx-xxxxx-xxxxx', autocomplete: 'off', required: true }); const np = h('input', { class: 'input', type: 'password', name: 'np', autocomplete: 'new-password', minlength: 10, required: true }); const err = h('div', { class: 'err' });
        const f2 = h('form', { onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; try { await TC.api.post('/api/auth/reset-with-code', { identifier: ident, code: code.value, password: np.value }); f2.replaceChildren(h('p', {}, 'Password updated. You can log in now.'), TC.link('/login', { class: 'btn primary' }, 'Log in')); } catch (x) { err.textContent = x.message; } } },
          h('p', { class: 'muted small' }, 'Email is not set up on this server, so use one of the recovery codes you saved in Settings → Security.'), h('div', { class: 'field' }, h('label', {}, 'Recovery code'), code), h('div', { class: 'field' }, h('label', {}, 'New password (10+ characters)'), np), err, h('button', { class: 'btn primary', type: 'submit' }, 'Reset password'));
        form.replaceChildren(f2);
      }, h('p', { class: 'small muted center' }, TC.link('/login', { style: 'text-decoration:underline' }, 'Back to log in'))));
  });
  page(/^\/reset$/, { title: 'New password' }, (root) => {
    const token = new URLSearchParams(location.search).get('token') || '';
    root.append(authForm('Choose a new password', [field('New password', 'password', 'password', { autocomplete: 'new-password', required: true, minlength: 10 }), field('Repeat password', 'again', 'password', { autocomplete: 'new-password', required: true }), h('p', { class: 'muted small', style: 'margin-top:-6px' }, 'At least 10 characters with letters and numbers.')], 'Save password',
      async (fd, form) => {
        if (fd.get('password') !== fd.get('again')) throw new Error('The passwords do not match.');
        await TC.api.post('/api/auth/reset', { token, password: fd.get('password') });
        form.replaceChildren(h('p', {}, 'Password updated. You can log in now.'), TC.link('/login', { class: 'btn primary' }, 'Log in'));
      }));
  });
  const LEGAL_LINKS = [['/about', 'About'], ['/privacy', 'Privacy'], ['/terms', 'Terms'], ['/guidelines', 'Guidelines'], ['/copyright', 'Copyright'], ['/moderation', 'Moderation'], ['/contact', 'Contact']];
  TC.legalLinks = () => h('nav', { class: 'legal-links small muted', 'aria-label': 'Legal and company' }, LEGAL_LINKS.flatMap(([u, t], i) => [i ? ' · ' : '', TC.link(u, { style: 'text-decoration:underline' }, t)]));
  async function remoteLegal(slug, footerNodes) {
    const wrap = h('div', {}, h('p', { class: 'muted' }, 'Loading…'));
    TC.api.get('/api/public/pages/' + slug).then((r) => wrap.replaceChildren(legal(r.page.title, r.page.sections.map((x) => [x.h, x.p.join('\n\n')]), footerNodes))).catch((e) => wrap.replaceChildren(h('p', { class: 'err' }, e.message)));
    return wrap;
  }
  TC.remoteLegal = (slug, footer) => remoteLegal(slug, footer);
  function legal(title, sections, footerNodes) {
    return h('div', { class: 'legal' }, TC.link(state.me ? '/home' : '/', { class: 'brand', style: 'padding:0 0 20px' }, logo(32), 'Tokpat'), h('h1', {}, title),
      h('p', { class: 'pill' }, 'Draft — requires legal review before public launch'),
      ...sections.flatMap(([t, b]) => [h('h2', {}, t), ...String(b).split('\n\n').map((x) => h('p', {}, x))]), h('footer', {}, ...footerNodes, h('div', { style: 'margin-top:8px' }, TC.legalLinks())));
  }
  page(/^\/terms$/, { title: 'Terms & Policies' }, (root) => {
    // Hidden owner shortcut: the word "Platform" in this footer, clicked 7 times in a row, opens /tc-control.
    // This is only navigation. Access is enforced server-side by admin login + TOTP.
    let n = 0, last = 0;
    const k = h('span', { class: 'k', onclick: () => { const t = Date.now(); n = t - last < 3000 ? n + 1 : 1; last = t; if (n >= 7) { n = 0; TC.nav('/tc-control'); } } }, 'Platform');
    document.addEventListener('click', (e) => { if (e.target !== k) n = 0; }, true);
    remoteLegal('terms', ['© Tokpat · Tokpat ', k, ' Terms']).then((n) => root.append(n));
  });
  page(/^\/privacy$/, { title: 'Privacy' }, (root) => {
    remoteLegal('privacy', ['© Tokpat']).then((n) => root.append(n));
  });

  // ---------- home / explore ----------
  const TAB_HELP = { foryou: '', following: '', latest: '' };
  page(/^\/home$/, { auth: true, title: 'Home' }, async (main, _m, token) => {
    let tab = 'foryou', offset = 0, postCount = 0;
    const list = h('div', {}); const more = h('button', { class: 'btn', style: 'width:100%;margin-top:14px', hidden: true }, 'Load more'); const help = h('p', { class: 'muted small' }, TAB_HELP.foryou);
    const tabs = h('div', { class: 'tabs', role: 'tablist' }, [['foryou', 'For you'], ['following', 'Following'], ['latest', 'Latest']].map(([k, l]) => h('button', { class: 'tab' + (k === tab ? ' on' : ''), role: 'tab', 'data-k': k, onclick: () => { tab = k; offset = 0; tabs.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.k === k)); help.textContent = TAB_HELP[k]; load(true); } }, l)));
    async function load(reset) {
      if (reset) { list.replaceChildren(skeleton(2)); postCount = 0; } more.disabled = true;
      try {
        const [r, rr] = await Promise.all([TC.api.get(`/api/feed?tab=${tab}&offset=${offset}`), offset === 0 ? TC.api.get('/api/feed/reposts').catch(() => ({ reposts: [] })) : { reposts: [] }]); if (token !== undefined && !document.body.contains(list)) return;
        if (reset) list.replaceChildren(); const reps = rr.reposts.filter((x) => tab !== 'foryou' || true).map((x) => TC.postCard(x.post, { repost: x }));
        r.posts.forEach((p, i) => { if (offset === 0 && reps.length && i % 3 === 1) list.append(reps.shift()); list.append(postCard(p)); if (i === 4 && offset === 0 && tab !== 'latest' && TC.suggestionStrip) { const sl = h('div'); list.append(sl); TC.suggestionStrip().then((n) => n && sl.replaceWith(n)); }
          TC.adsAfter && TC.adsAfter('feed', ++postCount, (n) => list.append(n)); });
        reps.forEach((n) => list.append(n));
        if (reset && !r.posts.length && !rr.reposts.length) list.append(empty(tab === 'following' ? 'Nothing here yet' : 'No posts yet', tab === 'following' ? 'Follow people from Explore to fill this feed.' : 'Be the first to post something.', h('button', { class: 'btn primary', onclick: () => TC.compose() }, 'Create a post')));
        offset = r.next_offset || 0; more.hidden = !r.next_offset; more.disabled = false;
      } catch (e) { list.replaceChildren(empty('Could not load feed', e.message, h('button', { class: 'btn', onclick: () => load(true) }, 'Try again'))); }
    }
    more.onclick = () => load(false);
    const onPosted = (e) => { list.querySelector('.empty') && list.replaceChildren(); list.prepend(postCard(e.detail)); };
    document.addEventListener('tc:posted', onPosted);
    // The suggestions / switch-account panel sits at the top right of the page and scrolls away with the feed (it is not fixed to the screen).
    const sgp = TC.suggestionPanel ? TC.suggestionPanel() : null; 
    const feedPage = wrap(TC.storyTray ? TC.storyTray() : null, h('div', { class: 'card row', style: 'margin-bottom:14px' }, avatar(state.me), h('button', { class: 'input', style: 'text-align:left;color:var(--muted)', onclick: () => TC.compose() }, "What's on your mind?")), tabs, help, list, more);
    if (sgp) { feedPage.classList.add('has-sg'); feedPage.append(sgp); } // top-right of the page; scrolls away with the feed
    main.append(feedPage);
    load(true); return () => { document.removeEventListener('tc:posted', onPosted); sgp && sgp.remove(); };
  });
  page(/^\/explore$/, { auth: true, title: 'Explore' }, async (main) => {
    const box = wrap(h('h2', {}, 'Explore'), skeleton(2)); main.append(box);
    try {
      const r = await TC.api.get('/api/explore'); box.replaceChildren(h('h2', {}, 'Explore'));
      if (r.creators.length) box.append(h('h3', {}, 'People to follow'), h('div', { class: 'card' }, r.creators.map((u) => followRow(u))));
      box.append(h('h3', {}, 'Trending this week'), h('p', { class: 'muted small' }, 'Based on real likes and comments in the last 7 days.'));
      if (r.trending.length) r.trending.forEach((p) => box.append(postCard(p))); else box.append(empty('Nothing trending yet', 'As people like and comment, popular posts appear here.'));
    } catch (e) { box.append(TC.errState('Could not load Explore', e)); }
  });
  function followRow(u) {
    let on = false; const btn = h('button', { class: 'btn sm primary' }, 'Follow');
    btn.onclick = async () => { const was = on; on = !on; btn.textContent = on ? 'Following' : 'Follow'; btn.classList.toggle('primary', !on);
      try { await (was ? TC.api.del : TC.api.post)(`/api/users/${u.username}/follow`); } catch (e) { on = was; btn.textContent = on ? 'Following' : 'Follow'; btn.classList.toggle('primary', !on); err(e); } };
    return h('div', { class: 'row', style: 'padding:8px 0' }, TC.link('/u/' + u.username, {}, avatar(u)), h('div', { class: 'grow' }, TC.link('/u/' + u.username, {}, h('b', {}, u.username, TC.vtick(u))), h('div', { class: 'muted small' }, u.username + (u.followers != null ? ` · ${u.followers} follower${u.followers === 1 ? '' : 's'}` : ''))), btn);
  }

  // ---------- planned modules (honest placeholders) ----------
  const planned = (title, text, items) => (main) => main.append(wrap(h('h2', {}, title), h('div', { class: 'card' }, h('span', { class: 'pill' }, 'Not built yet'), h('p', {}, text), h('ul', { class: 'muted' }, items.map((i) => h('li', {}, i))))));

  // ---------- notifications ----------
  page(/^\/notifications$/, { auth: true, title: 'Notifications' }, async (main) => {
    const box = wrap(h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Notifications')), skeleton(1)); main.append(box);
    try {
      const r = await TC.api.get('/api/notifications');
      // Opening the page marks everything as read and clears the number on the bell, but the notifications that were new keep their "New" indicator
      // until you leave this page (it also survives a refresh), so you can still see what arrived.
      const KEY = 'tc_new_notifs'; let fresh = new Set(); try { fresh = new Set(JSON.parse(sessionStorage.getItem(KEY) || '[]')); } catch { /* ignore */ }
      r.notifications.forEach((n) => { if (!n.read) fresh.add(n.id); }); try { sessionStorage.setItem(KEY, JSON.stringify([...fresh])); } catch { /* ignore */ }
      if (r.notifications.some((n) => !n.read)) TC.api.post('/api/notifications/read').then(() => { state.unreadNotifs = 0; TC.hooks.badges(); }).catch(() => {});
      const list = h('div', { class: 'card' });
      const caught = () => empty('All caught up', 'Likes, comments and new followers show up here.');
      const clearBtn = h('button', { class: 'btn sm', onclick: () => { if (!confirm('Clear all notifications?')) return; TC.api.post('/api/notifications/clear').then(() => { state.unreadNotifs = 0; TC.hooks.badges(); list.remove(); clearBtn.remove(); box.append(caught()); }).catch((e) => err(e)); } }, 'Clear all');
      box.replaceChildren(h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Notifications'), r.notifications.length ? clearBtn : null));
      if (!r.notifications.length) return box.append(caught());
      const row = (n) => {
        const isNew = fresh.has(n.id);
        const menu = h('div', { class: 'card nmenu', style: 'position:absolute;right:8px;top:44px;z-index:5;padding:4px;min-width:140px', hidden: true },
          h('button', { class: 'btn sm', style: 'width:100%;justify-content:flex-start;background:none;color:var(--danger,#e5484d)', type: 'button', onclick: (ev) => { ev.stopPropagation(); TC.api.del('/api/notifications/' + n.id).then(() => { el.remove(); if (!list.children.length) { clearBtn.remove(); list.remove(); box.append(caught()); } }).catch((e) => err(e)); } }, 'Delete'));
        const dots = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'More options', 'aria-haspopup': 'menu', onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); const open = menu.hidden; list.querySelectorAll('.nmenu').forEach((m) => { m.hidden = true; }); menu.hidden = !open; } }, '⋯');
        const el = h('div', { style: 'position:relative' }, TC.link(n.url || (n.post_id ? '/post/' + n.post_id : '/u/' + n.username), { class: 'conv nrow', style: n.read && !isNew ? 'opacity:.6' : '' },
          avatar({ full_name: n.username || n.username, avatar_url: n.avatar_url }), h('div', { class: 'meta' }, h('div', {}, TC.notifText(n)), h('div', { class: 'small muted' }, ago(n.created_at))), n.type === 'follow' && n.username ? TC.followBack(n) : null, isNew ? h('span', { class: 'badge', title: 'New' }, '•') : null, dots), menu);
        return el;
      };
      list.append(...r.notifications.map(row)); box.append(list);
      document.addEventListener('click', () => list.querySelectorAll('.nmenu').forEach((m) => { m.hidden = true; }));
      return () => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } };
    } catch (e) { box.append(TC.errState('Could not load notifications', e)); }
  });

  // ---------- profiles & posts ----------
  page(/^\/profile$/, { auth: true }, () => TC.nav('/u/' + state.me.username, true));
  page(/^\/u\/([^/]+)$/, { auth: true, title: 'Profile' }, async (main, [username]) => {
    const box = wrap(TC.back('/home'), h('div', { style: 'height:10px' }), skeleton(1)); main.append(box);
    try {
      const pr = await TC.api.get('/api/users/' + encodeURIComponent(username)); if (pr.moved_to) return TC.nav('/u/' + pr.moved_to, true); const { profile: p } = pr; document.title = p.username + ' · Tokpat';
      let following = p.is_following, followers = p.followers; const fc = h('b', {}, String(followers));
      const label = () => (following ? 'Following' : p.follows_me ? 'Follow back' : 'Follow');
      const fbtn = h('button', { class: 'btn' + (following ? '' : ' primary') }, label());
      const doFollow = async (was) => { following = !was; followers += was ? -1 : 1; paint();
        try { await (was ? TC.api.del : TC.api.post)(`/api/users/${p.username}/follow`); } catch (e) { following = was; followers += was ? 1 : -1; paint(); err(e); } };
      fbtn.onclick = () => { if (!following) return doFollow(false); TC.confirmUnfollow(p, () => doFollow(true)); };
      const paint = () => { fbtn.textContent = label(); fbtn.classList.toggle('primary', !following); fc.textContent = followers; };
      const menuWrap = h('div', { class: 'rel' }); const mb = h('button', { class: 'icon-btn', 'aria-label': 'More' }, icon('more')); menuWrap.append(mb);
      mb.onclick = () => { const o = menuWrap.querySelector('.menu'); if (o) return o.remove(); const close = () => { m.remove(); document.removeEventListener('click', away, true); }; const away = (e) => { if (!menuWrap.contains(e.target)) close(); };
        const m = h('div', { class: 'menu' }, h('button', { onclick: async () => { close(); try { await (p.blocked ? TC.api.del : TC.api.post)(`/api/users/${p.username}/block`); toast(p.blocked ? 'Unblocked' : 'Blocked'); TC.render(); } catch (e) { err(e); } } }, p.blocked ? 'Unblock' : 'Block'),
          h('button', { onclick: () => { close(); reportModal('user', p.id); } }, 'Report')); menuWrap.append(m); setTimeout(() => document.addEventListener('click', away, true)); };
      const actions = p.is_me ? [h('button', { class: 'btn', onclick: () => TC.nav('/settings') }, icon('edit'), 'Edit profile'), h('button', { class: 'btn', onclick: () => TC.nav('/wallet') }, icon('wallet'), 'Wallet')]
        : [fbtn, h('button', { class: 'btn', onclick: () => TC.nav('/messages?u=' + encodeURIComponent(p.username)) }, icon('message'), 'Message'),
          p.monetized && TC.tipModal ? h('button', { class: 'btn', onclick: () => TC.tipModal(p) }, icon('gift'), 'Tip') : null, menuWrap];
      // avatar & cover (own profile: tap to change; uploads go to Supabase through the signed-URL flow)
      async function changeImage(field, label) {
        const conf = await TC.config(); if (!conf.uploads) return toast('Photo uploads are not set up yet. The administrator needs to connect Supabase storage.');
        const f = await TC.pickFile('image/jpeg,image/png,image/webp'); if (!f) return;
        const t = toast(label + '…', 0);
        try { f._maxDim = field === 'avatar_media_id' ? 640 : 1600; const up = await TC.upload(f, 'image'); const r = await TC.api.patch('/api/me', { [field]: up.media_id }); state.me = r.user; t.kill(); toast('Updated'); TC.render(); }
        catch (e) { t.kill(); toast(e.message); }
      }
      const av = h('div', { class: 'pf-av' }, avatar(p, 'lg'));
      if (p.is_me) av.append(h('button', { class: 'pf-edit', 'aria-label': 'Change profile photo', onclick: () => changeImage('avatar_media_id', 'Uploading photo') }, icon('camera')));
      av.firstChild.style.cursor = 'pointer';
      av.firstChild.onclick = () => TC.openStories ? TC.openStories(p.username) : null;
      const cover = h('div', { class: 'pf-cover', style: p.cover_url ? `background-image:url("${encodeURI(p.cover_url)}")` : '' });
      if (p.is_me) cover.append(h('button', { class: 'pf-cedit', onclick: () => changeImage('cover_media_id', 'Uploading cover') }, icon('camera'), 'Cover'));
      const posts = h('div', { style: 'margin-top:14px' }); let cache = null;
      const show = async (tab) => {
        posts.replaceChildren(skeleton(1));
        try {
          if (tab === 'saved') { const r = await TC.api.get('/api/saved'); posts.replaceChildren(...r.posts.map((x) => postCard(x))); if (!r.posts.length) posts.append(empty('Nothing saved', 'Tap the bookmark on any post to keep it here.')); return; }
          if (tab === 'reposts') { const r = await TC.api.get(`/api/users/${p.username}/reposts`); posts.replaceChildren(...r.reposts.map((x) => TC.postCard(x.post, { repost: x }))); if (!r.reposts.length) posts.append(empty('No reposts yet', p.is_me ? 'Tap the repost icon on a photo or video to share it with your followers.' : '')); return; }
          cache = cache || (await TC.api.get(`/api/users/${p.username}/posts`)).posts;
          const list = cache.filter((x) => (tab === 'reels' ? x.is_reel : !x.is_reel));
          posts.replaceChildren(...list.map((x) => postCard(x))); if (!list.length) posts.append(empty(tab === 'reels' ? 'No reels yet' : 'No posts yet', ''));
        } catch (e) { posts.replaceChildren(TC.errState('Unavailable', e)); }
      };
      box.replaceChildren(TC.back('/home'), h('div', { style: 'height:10px' }), h('div', { class: 'card pf' }, cover, h('div', { class: 'pf-body' }, av,
        h('div', { class: 'grow', style: 'min-width:0' },
          h('div', { class: 'row', style: 'flex-wrap:wrap' }, h('h2', { style: 'margin:0' }, p.username, TC.vtick(p)), p.role !== 'user' ? h('span', { class: 'pill' }, p.role) : null, p.monetized ? h('span', { class: 'pill' }, 'Creator') : null, p.is_private ? h('span', { class: 'pill' }, 'Private') : null),
          h('div', { class: 'muted' }, p.full_name),
          h('div', { class: 'stats' }, h('div', {}, h('b', {}, p.posts == null ? '–' : String(p.posts)), 'posts'), h('button', { class: 'statbtn', type: 'button', 'aria-label': 'View followers', onclick: () => TC.followList(p, 'followers') }, fc, 'followers'), h('button', { class: 'statbtn', type: 'button', 'aria-label': 'View following', onclick: () => TC.followList(p, 'following') }, h('b', {}, String(p.following)), 'following')),
          p.bio ? h('p', { class: 'pf-bio' }, p.bio) : (p.is_me ? h('p', { class: 'muted small' }, 'Add a bio in Edit profile.') : null),
          p.website ? h('a', { class: 'small', href: p.website, target: '_blank', rel: 'noopener noreferrer nofollow', style: 'color:var(--blue)' }, p.website.replace(/^https?:\/\//, '')) : null,
          h('div', { class: 'muted small' }, 'Joined ' + new Date(p.created_at * 1000).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
          h('div', { class: 'row', style: 'margin-top:12px;flex-wrap:wrap' }, actions)))));
      const tabNames = p.is_me ? [['posts', 'Posts'], ['reels', 'Reels'], ['reposts', 'Reposts'], ['saved', 'Saved']] : [['posts', 'Posts'], ['reels', 'Reels'], ['reposts', 'Reposts']];
      const t = h('div', { class: 'tabs', style: 'margin-top:14px' }, tabNames.map(([k, l], i) => h('button', { class: 'tab' + (i ? '' : ' on'), onclick: (e) => { t.querySelectorAll('.tab').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); show(k); } }, l)));
      box.append(TC.highlightsRow ? TC.highlightsRow(p) : null, t, posts);
      if (!p.can_view_posts) posts.append(empty('This account is private', 'Follow to see their posts.')); else show('posts');
      // story ring when active stories exist
      TC.api.get('/api/stories/user/' + p.username).then((r) => { if (r.stories.length) av.classList.add('has-story'); }).catch(() => {});
    } catch (e) { box.replaceChildren(TC.back('/home'), TC.errState('Profile unavailable', e)); }
  });
  page(/^\/post\/(\d+)$/, { auth: true, title: 'Post' }, async (main, [id]) => {
    const box = wrap(TC.back('/home'), skeleton(1)); main.append(box);
    try { const r = await TC.api.get('/api/posts/' + id); box.replaceChildren(TC.back('/home'), h('div', { style: 'height:10px' }), postCard(r.post, { expand: true, onDelete: () => TC.nav('/home') })); }
    catch (e) { box.replaceChildren(TC.errState('Post unavailable', e)); }
  });

  // ---------- settings ----------
  page(/^\/settings$/, { auth: true, title: 'Settings' }, (main) => {
    const me = state.me; const p = me.prefs;
    const toggle = (label, key, help) => h('label', { class: 'check', style: 'padding:8px 0;align-items:center;color:var(--text)' }, h('input', { type: 'checkbox', checked: !!p[key], onchange: (e) => TC.setPref({ [key]: e.target.checked }) }), h('span', {}, label, help ? h('div', { class: 'muted small' }, help) : null));
    const f = (name, label, val, ta) => h('div', { class: 'field' }, h('label', {}, label), ta ? h('textarea', { class: 'input', name, maxlength: 300 }, val || '') : h('input', { class: 'input', name, value: val || '', maxlength: 200 }));
    const msg = h('div', { class: 'err' });
    const unameNote = h('div', { class: 'small', 'aria-live': 'polite' }); let unameTimer;
    const unameInput = h('input', { class: 'input', name: 'username', value: me.username, maxlength: 24, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', pattern: '[A-Za-z0-9_]{3,24}', oninput: () => { clearTimeout(unameTimer); const v = unameInput.value.trim(); if (v === me.username) { unameNote.textContent = ''; return; } unameNote.style.color = ''; unameNote.textContent = 'Checking…';
      unameTimer = setTimeout(async () => { try { const r = await TC.api.get('/api/username-available?u=' + encodeURIComponent(v)); if (unameInput.value.trim() !== v) return; unameNote.style.color = r.available ? 'var(--ok)' : 'var(--danger,#f87171)'; unameNote.textContent = r.available ? 'Available' : r.reason; } catch (x) { unameNote.textContent = x.message; } }, 350); } });
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); const fd = new FormData(form); msg.style.color = ''; try { const r = await TC.api.patch('/api/me', { username: fd.get('username').trim(), full_name: fd.get('full_name'), bio: fd.get('bio'), website: fd.get('website'), is_private: form.is_private.checked }); state.me = r.user; msg.style.color = 'var(--ok)'; msg.textContent = 'Saved'; } catch (x) { msg.textContent = x.message; } } },
      f('full_name', 'Full name', me.full_name), h('div', { class: 'field' }, h('label', {}, 'Username'), unameInput, unameNote, document.createDocumentFragment()), f('bio', 'Bio', me.bio, true), f('website', 'Website (https://…)', me.website),
      h('label', { class: 'check', style: 'color:var(--text);margin-bottom:12px' }, h('input', { type: 'checkbox', name: 'is_private', checked: me.is_private }), h('span', {}, 'Private account', h('div', { class: 'muted small' }, 'Only followers can see your posts.'))), msg, h('button', { class: 'btn primary', type: 'submit' }, 'Save profile'));

    const BGS = [['default', 'Tokpat'], ['aurora', 'Aurora'], ['sunset', 'Sunset'], ['snap', 'Snap'], ['ocean', 'Ocean'], ['midnight', 'Midnight'], ['rose', 'Rose'], ['forest', 'Forest']];
    const curBg = p.bg_kind === 'preset' ? p.bg_value : p.bg_kind === 'image' ? 'image' : 'default';
    const bgGrid = h('div', {}, TC.link('/appearance', { class: 'btn primary' }, 'Choose theme & background'), document.createDocumentFragment());
    const pwMsg = h('div', { class: 'err' }); const pwForm = h('form', { onsubmit: async (e) => { e.preventDefault(); const fd = new FormData(pwForm); pwMsg.style.color = '';
      try { await TC.api.post('/api/auth/change-password', { current: fd.get('current'), next: fd.get('next') }); pwMsg.style.color = 'var(--ok)'; pwMsg.textContent = 'Password changed. Other devices were signed out.'; pwForm.reset(); } catch (x) { pwMsg.textContent = x.message; } } },
      f2('current', 'Current password'), f2('next', 'New password (10+ characters)'), pwMsg, h('button', { class: 'btn', type: 'submit' }, 'Change password'));
    function f2(name, label) { return h('div', { class: 'field' }, h('label', {}, label), h('input', { class: 'input', type: 'password', name, required: true, autocomplete: name === 'current' ? 'current-password' : 'new-password' })); }
    const rcMsg = h('div', { class: 'err' }); const rcBox = h('div', {}); const rcPw = h('input', { class: 'input', type: 'password', placeholder: 'Your password', autocomplete: 'current-password' });
    TC.api.get('/api/me/recovery-codes').then((r) => { rcBox.dataset.n = r.remaining; rcInfo.textContent = r.remaining ? `${r.remaining} unused recovery codes.` : 'You have no recovery codes yet.'; }).catch(() => {});
    const rcInfo = h('div', { class: 'muted small' }, '');
    const rcGo = h('button', { class: 'btn', type: 'button', onclick: async () => { rcMsg.textContent = ''; try { const r = await TC.api.post('/api/me/recovery-codes', { password: rcPw.value }); rcPw.value = ''; rcBox.replaceChildren(h('p', { class: 'notice' }, 'Save these codes now. They are shown only once. Each works one time to reset your password without email.'), h('pre', { style: 'user-select:all;white-space:pre-wrap' }, r.codes.join('\n')), h('button', { class: 'btn sm', type: 'button', onclick: () => { try { navigator.clipboard.writeText(r.codes.join('\n')); toast('Copied'); } catch { /* */ } } }, 'Copy')); rcInfo.textContent = '8 unused recovery codes.'; } catch (x) { rcMsg.textContent = x.message; } } }, 'Create new recovery codes');
    const rcCard = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Account recovery'), document.createDocumentFragment(), rcInfo, rcBox, h('div', { class: 'field' }, h('label', {}, 'Confirm with your password'), rcPw), rcMsg, rcGo);
    const pw = h('input', { class: 'input', type: 'password', placeholder: 'Your password', 'aria-label': 'Password to confirm deletion' });
    main.append(wrap(TC.pageHead('Settings', { fallback: '/home' }),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Profile'), form),
      TC.contactCard ? TC.contactCard() : null, rcCard,
      h('div', { class: 'card row' }, h('div', { class: 'grow' }, h('b', {}, 'Get verified'), h('div', { class: 'muted small' }, 'Blue tick for large accounts or $2/month.')), TC.link('/verified', { class: 'btn' }, 'Open')),
      TC.installCard ? TC.installCard() : null,
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Profile photo & cover'), document.createDocumentFragment(), h('button', { class: 'btn', onclick: () => TC.nav('/u/' + me.username) }, 'Go to my profile')),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Background'), h('p', { class: 'muted small', style: 'margin-top:0' }, 'Pick the default Tokpat colours, a colour mix, or use your own image.'), bgGrid),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Password'), pwForm),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Creator & business'), h('div', { class: 'row', style: 'flex-wrap:wrap' }, TC.link('/wallet', { class: 'btn' }, 'Wallet & monetization'), TC.link('/ads', { class: 'btn' }, 'Ads manager'), TC.link('/sell', { class: 'btn' }, 'Seller dashboard'), TC.link('/ai', { class: 'btn' }, 'AI assistant'))),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Language'), document.createDocumentFragment(), TC.i18n ? TC.i18n.button() : null),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Appearance & data'),
        h('div', { class: 'row', style: 'margin-bottom:8px' }, ['dark', 'light'].map((t) => h('button', { class: 'btn' + (p.theme === t ? ' primary' : ''), onclick: () => { TC.setPref({ theme: t }).then(() => TC.render()); } }, t === 'dark' ? 'Dark' : 'Light'))),
        toggle('Data saver / Lite mode', 'data_saver', 'Turns off animations and blur effects.')),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Messages & notifications'),
        toggle('Quiet mode', 'quiet_mode', 'Hide pop-up alerts. Unread badges still update.'), toggle('Message sound', 'message_sound'), toggle('Show message previews in alerts', 'message_preview'), toggle('Sound when I send a message', 'sound_sent'), toggle('Sound when I receive a message', 'sound_received'), toggle('Typing sound (a tick for every letter)', 'sound_typing')),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Account'),
        document.createDocumentFragment(),
        h('div', { class: 'row', style: 'flex-wrap:wrap' }, h('button', { class: 'btn', onclick: async () => { if (!confirm('Deactivate your account? You can come back by logging in again.')) return; try { await TC.api.post('/api/me/deactivate'); TC.messenger.stop(); state.me = null; TC.nav('/'); } catch (e) { err(e); } } }, 'Deactivate account'),
          h('button', { class: 'btn', onclick: () => TC.switchAccount && TC.switchAccount() }, 'Switch account'), h('button', { class: 'btn', onclick: () => TC.logout() }, 'Log out')),
        h('h4', { style: 'margin-bottom:6px;color:var(--danger)' }, 'Delete account permanently'), h('div', { class: 'row' }, pw, h('button', { class: 'btn danger', onclick: async () => {
          if (!confirm('This permanently deletes your profile, posts and messages. Continue?')) return;
          try { await TC.api.post('/api/me/delete', { password: pw.value }); TC.messenger.stop(); state.me = null; TC.nav('/'); } catch (e) { err(e); } } }, 'Delete')))));
  });
})();
