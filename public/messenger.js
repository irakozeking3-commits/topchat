'use strict';
// Messenger v2: floating dock + the full Messages page share this component.
// 1:1 and group chats, requests, replies, reactions, forward, unsend, voice notes, files, search, mute/pin, typing, presence,
// and Sent / Delivered / Seen indicators that are shown only when the server has recorded the event.
(function () {
  const { h, icon, avatar, ago, toast, state } = TC;
  const EMOJIS = ['😀', '😂', '😍', '🥰', '😎', '🤔', '😢', '😮', '🙏', '👍', '👏', '🔥', '🎉', '❤️', '💜', '✨', '😅', '🤣', '😭', '😡', '🤝', '💯', '👀', '🙌'];
  const REACT = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🙏', '👏'];
  const isMobile = () => window.matchMedia('(max-width: 860px)').matches;
  const M = (TC.messenger = { panelOpen: false, convs: [], requests: [], requestsCount: 0, wins: [], toasts: new Map(), es: null, wasDown: false, ready: false, lists: new Set(), pageId: null });
  const me = () => state.me;
  const allConvs = () => [...M.convs, ...M.requests];
  const convOf = (id) => allConvs().find((c) => c.id === id);
  const winOf = (id) => M.wins.find((w) => w.id === id);
  const winVisible = (w) => w && !w.min && document.visibilityState === 'visible' && !(w.panel && M.panel.hidden);
  const err = (e) => toast(e.message || 'Something went wrong');
  const uid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const cname = (c) => (c.is_group ? c.title || 'Group' : c.user ? c.user.username : 'Chat');
  const cnameT = (c) => (c.is_group || !c.user || !TC.vtick ? cname(c) : [cname(c), TC.vtick(c.user)]);
  const cav = (c, cls) => (c.is_group ? (c.image_url ? avatar({ full_name: c.title, avatar_url: c.image_url }, cls) : h('span', { class: 'av ' + (cls || '') }, icon('users2'))) : avatar(c.user, cls));
  const lastSeen = (u) => (!u ? '' : u.online ? 'Active now' : u.last_seen_at ? (ago(u.last_seen_at) === 'now' ? 'Active now' : 'Active ' + ago(u.last_seen_at) + ' ago') : '@' + u.username);
  const csub = (c) => (c.is_group ? `${(c.members || []).length} members` : lastSeen(c.user));
  const memberOf = (c, id) => (c.members || []).find((m) => m.id === id) || (c.user && c.user.id === id ? c.user : null);
  const LABEL = { image: '📷 Photo', video: '🎬 Video', audio: '🎤 Voice message', file: '📎 File', product: '🛍 Product', story: '📖 Story', post: '🖼 Post', community: '👥 Community', community_post: '💬 Community post' };
  const msgLabel = (m) => (m.deleted ? 'Message unsent' : m.body || (m.attachment ? LABEL[m.attachment.kind] || '📎 Attachment' : ''));
  function badges() { state.unreadMsgs = M.convs.reduce((a, x) => a + (x.muted ? 0 : x.unread), 0); TC.hooks.badges && TC.hooks.badges(); }
  function persist() { try { localStorage.setItem('tc_wins', JSON.stringify(M.wins.filter((w) => !w.host).map((w) => ({ id: w.id, min: w.min })))); } catch { /* ignore */ } }

  // ---------- data ----------
  async function loadConvs() {
    try {
      const [p, r] = await Promise.all([TC.api.get('/api/conversations'), TC.api.get('/api/conversations?folder=requests')]);
      M.convs = p.conversations; M.requests = r.conversations; M.requestsCount = r.requests_count; badges();
    } catch { /* keep stale */ }
    refreshLists(); M.wins.forEach((w) => w.el && paintHead(w));
  }
  const refreshLists = () => { M.lists.forEach((l) => l.refresh()); if (M.onList) M.onList(); };

  // ---------- conversation list component (used by the dock panel and the Messages page) ----------
  M.makeList = (opts = {}) => {
    const st = { q: '', tab: 'primary', people: [], msgs: [] }; let timer;
    const list = h('div', { class: 'list' });
    const input = h('input', { class: 'input', placeholder: 'Search people, chats or messages', 'aria-label': 'Search conversations', oninput: () => { st.q = input.value.trim(); clearTimeout(timer); if (st.q.length < 2) { st.people = []; st.msgs = []; return draw(); } draw();
      timer = setTimeout(async () => { try { const q = st.q; const [u, m] = await Promise.all([TC.api.get('/api/search?q=' + encodeURIComponent(q)), TC.api.get('/api/messages/search?q=' + encodeURIComponent(q))]); if (q !== st.q) return; st.people = u.users.filter((x) => x.id !== me().id); st.msgs = m.results; draw(); } catch { /* ignore */ } }, 250); } });
    const tabs = h('div', { class: 'ltabs', role: 'tablist' });
    const open = (id, extra) => (opts.onOpen ? opts.onOpen(id, extra) : openConv(id, extra));
    const row = (c) => {
      const last = c.last_message; const prev = last ? (last.system ? '' : (last.sender_id === me().id ? 'You: ' : c.is_group && memberOf(c, last.sender_id) ? memberOf(c, last.sender_id).username.split(' ')[0] + ': ' : '') + last.body) : 'Say hello 👋';
      const menu = h('button', { class: 'icon-btn rowmenu', 'aria-label': 'Chat options', onclick: (e) => { e.stopPropagation(); rowMenu(c, e.currentTarget); } }, icon('more'));
      return h('div', { class: 'convwrap' }, h('button', { class: 'conv' + (c.unread ? ' unread' : '') + (M.pageId === c.id ? ' sel' : ''), onclick: () => open(c.id) },
        cav(c), h('div', { class: 'meta' }, h('div', { class: 'nm' }, cnameT(c), c.pinned ? h('span', { class: 'mini', title: 'Pinned' }, icon('pin')) : null, c.muted ? h('span', { class: 'mini', title: 'Muted' }, icon('bellOff')) : null), h('div', { class: 'pv' }, prev)),
        h('div', { class: 'small muted' }, last ? ago(last.created_at) : ''), c.unread ? h('span', { class: 'badge' }, c.unread > 99 ? '99+' : c.unread) : null), menu);
    };
    function rowMenu(c, anchor) {
      document.querySelectorAll('.rowpop').forEach((x) => x.remove());
      const pop = h('div', { class: 'menu rowpop' }, h('button', { onclick: () => { pop.remove(); doPin(c); } }, c.pinned ? 'Unpin' : 'Pin to top'), h('button', { onclick: () => { pop.remove(); doMute(c, c.muted ? 'off' : 'forever'); } }, c.muted ? 'Unmute' : 'Mute'),
        h('button', { class: 'danger', onclick: async () => { pop.remove(); if (await TC.confirm('Delete chat?', 'This removes the chat from your inbox only. Other people keep their copy.', 'Delete', true)) doDelete(c); } }, 'Delete chat'));
      anchor.parentNode.append(pop); setTimeout(() => document.addEventListener('click', () => pop.remove(), { once: true }));
    }
    // Call history: who called, answered / missed / declined / cancelled, how long
    const CALL_LABEL = { answered: 'Answered', missed: 'Missed', declined: 'Declined', cancelled: 'Cancelled' };
    const dur = (s) => (s >= 3600 ? Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min' : s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60) + ' s' : s + ' s');
    // number of missed calls you have not looked at yet (shown next to "Calls"); loaded in the background, cleared when the tab is opened
    const loadMissed = () => TC.api.get('/api/calls/history').then((d) => { st.calls = d.calls; st.missed = st.tab === 'calls' ? 0 : d.missed || 0; if (st.tab !== 'calls') draw(); }).catch(() => {});
    async function drawCalls() {
      if (!st.calls) { list.replaceChildren(h('p', { class: 'muted small', style: 'padding:14px' }, 'Loading…')); try { const d = await TC.api.get('/api/calls/history'); st.calls = d.calls; } catch (e) { st.calls = []; } if (st.tab !== 'calls') return; }
      if (st.missed) { st.missed = 0; TC.api.post('/api/calls/history/seen').catch(() => {}); tabs.querySelectorAll('.cbadge').forEach((b) => b.remove()); }
      const q = st.q.toLowerCase(); const rows = st.calls.filter((r) => !q || (r.user.full_name || '').toLowerCase().includes(q) || r.user.username.toLowerCase().includes(q));
      if (!rows.length) return list.replaceChildren(TC.empty('No calls yet', 'Audio and video calls you make or receive appear here.'));
      const clearAll = h('button', { class: 'btn sm', type: 'button', onclick: () => { if (!confirm('Clear all call history?')) return; TC.api.post('/api/calls/history/clear').then(() => { st.calls = []; drawCalls(); }).catch((e) => TC.toast(e.message)); } }, 'Clear all');
      const closeMenus = () => list.querySelectorAll('.cmenu').forEach((m) => { m.hidden = true; });
      list.replaceChildren(h('div', { class: 'row', style: 'justify-content:flex-end;padding:6px 10px' }, clearAll), ...rows.map((r) => {
        const bad = r.status === 'missed' || r.status === 'cancelled' && r.direction === 'incoming' || (r.status === 'declined' && r.direction === 'incoming');
        const label = r.status === 'answered' ? (r.direction === 'outgoing' ? 'Outgoing' : 'Incoming') + ' · ' + dur(r.duration) : r.direction === 'outgoing' ? (r.status === 'missed' ? 'No answer' : r.status === 'declined' ? 'Declined by them' : 'Cancelled') : (r.status === 'cancelled' ? 'Missed' : CALL_LABEL[r.status]);
        const menu = h('div', { class: 'card cmenu', style: 'position:absolute;right:8px;top:44px;z-index:5;padding:4px;min-width:130px', hidden: true },
          h('button', { class: 'btn sm', type: 'button', style: 'width:100%;justify-content:flex-start;background:none;color:var(--danger,#e5484d)', onclick: (ev) => { ev.stopPropagation(); TC.api.del('/api/calls/history/' + r.id).then(() => { st.calls = st.calls.filter((x) => x.id !== r.id); drawCalls(); }).catch((e) => TC.toast(e.message)); } }, 'Delete'));
        const dots = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'More options', onclick: (ev) => { ev.stopPropagation(); const open = menu.hidden; closeMenus(); menu.hidden = !open; } }, '⋯');
        return h('div', { style: 'position:relative' }, h('div', { class: 'conv', style: 'cursor:default' }, avatar(r.user), h('div', { class: 'meta' }, h('div', { class: 'nm', style: bad ? 'color:var(--danger,#e5484d)' : '' }, r.user.full_name || r.user.username), h('div', { class: 'pv' }, (r.direction === 'outgoing' ? '↗ ' : '↙ ') + (r.video ? 'Video · ' : 'Audio · ') + label + ' · ' + ago(r.at))),
          TC.calls && TC.calls.supported() && r.conversation_id ? h('button', { class: 'icon-btn', 'aria-label': 'Call back', title: 'Call back', onclick: () => { st.calls = null; TC.calls.start(r.conversation_id, r.video, r.user.full_name || r.user.username); } }, r.video ? '🎥' : '📞') : null, dots), menu);
      }));
      if (!list._cm) { list._cm = true; document.addEventListener('click', () => list.querySelectorAll('.cmenu').forEach((m) => { m.hidden = true; })); }
    }
    function draw() {
      const q = st.q.toLowerCase(); const src = st.tab === 'requests' ? M.requests : M.convs;
      const convs = src.filter((c) => !q || cname(c).toLowerCase().includes(q) || (c.user && c.user.username.toLowerCase().includes(q)));
      const people = st.people.filter((u) => !allConvs().some((c) => c.user && c.user.id === u.id));
      tabs.replaceChildren(h('button', { class: 'ltab' + (st.tab === 'primary' ? ' on' : ''), role: 'tab', onclick: () => { st.tab = 'primary'; draw(); } }, 'Primary'),
        h('button', { class: 'ltab' + (st.tab === 'calls' ? ' on' : ''), role: 'tab', onclick: () => { st.tab = 'calls'; draw(); } }, 'Calls', st.missed ? h('span', { class: 'badge cbadge' }, String(st.missed)) : null),
        h('button', { class: 'ltab' + (st.tab === 'requests' ? ' on' : ''), role: 'tab', onclick: () => { st.tab = 'requests'; draw(); } }, 'Requests', M.requestsCount ? h('span', { class: 'badge', style: 'margin-left:6px' }, M.requestsCount) : null));
      if (st.tab === 'calls') return drawCalls();
      const out = []; if (st.tab === 'requests' && convs.length) out.push(h('p', { class: 'muted small', style: 'padding:6px 10px' }, 'People you do not follow back. They cannot see if you read their message until you accept.'));
      convs.forEach((c) => out.push(row(c)));
      if (people.length && st.tab === 'primary') out.push(h('div', { class: 'small muted', style: 'padding:10px 10px 4px' }, 'People'), ...people.map((u) => h('button', { class: 'conv', onclick: () => openWith(u.username, opts.onOpen) }, avatar(u), h('div', { class: 'meta' }, h('div', { class: 'nm' }, u.username), h('div', { class: 'pv' }, '@' + u.username)))));
      if (st.msgs.length && st.tab === 'primary') out.push(h('div', { class: 'small muted', style: 'padding:10px 10px 4px' }, 'Messages'), ...st.msgs.map((r) => h('button', { class: 'conv', onclick: () => open(r.conversation.id, { jump: r.id }) }, r.conversation.is_group ? h('span', { class: 'av' }, icon('users2')) : avatar(r.conversation.user), h('div', { class: 'meta' }, h('div', { class: 'nm' }, r.conversation.is_group ? r.conversation.title : r.conversation.user.username), h('div', { class: 'pv' }, r.body)), h('div', { class: 'small muted' }, ago(r.created_at)))));
      if (!out.length) out.push(TC.empty(q ? 'No matches' : st.tab === 'requests' ? 'No message requests' : 'No conversations yet', q ? 'Try another name.' : st.tab === 'requests' ? '' : 'Search for someone above, or tap the new message button.'));
      list.replaceChildren(...out);
    }
    const bar = h('div', { class: 'lbar' }, input, h('button', { class: 'icon-btn', 'aria-label': 'New chat', title: 'New chat', onclick: () => TC.newChat() }, icon('message')), h('button', { class: 'icon-btn', 'aria-label': 'New group', title: 'New group', onclick: newGroup }, icon('users2')));
    const el = h('div', { class: 'mlist' }, h('div', { style: 'padding:0 12px 6px' }, bar), tabs, list);
    const api = { el, refresh: draw, st, loadMissed }; M.lists.add(api); draw(); loadMissed(); return api;
  };
  async function doPin(c) { try { const r = await TC.api.post(`/api/conversations/${c.id}/pin`, { pinned: !c.pinned }); Object.assign(c, r.conversation); await loadConvs(); } catch (e) { err(e); } }
  async function doMute(c, duration) { try { const r = await TC.api.post(`/api/conversations/${c.id}/mute`, { duration }); Object.assign(c, r.conversation); badges(); refreshLists(); const w = winOf(c.id); w && paintHead(w); } catch (e) { err(e); } }
  async function doDelete(c) { try { await TC.api.del('/api/conversations/' + c.id); const w = winOf(c.id); w && closeWin(w); if (M.onPageGone && M.pageId === c.id) M.onPageGone(); await loadConvs(); } catch (e) { err(e); } }

  function newGroup() {
    const picked = new Map(); const title = h('input', { class: 'input', placeholder: 'Group name', maxlength: 60, 'aria-label': 'Group name' }); const chips = h('div', { class: 'chips' }); const res = h('div', { class: 'sharelist' }); const e = h('div', { class: 'err', role: 'alert' }); let timer;
    const paintChips = () => chips.replaceChildren(...[...picked.values()].map((u) => h('button', { class: 'chip', type: 'button', onclick: () => { picked.delete(u.username); paintChips(); } }, u.username, ' ✕')));
    const q = h('input', { class: 'input', placeholder: 'Add people', 'aria-label': 'Add people', oninput: () => { clearTimeout(timer); const s = q.value.trim(); if (s.length < 2) return res.replaceChildren(); timer = setTimeout(async () => { try { const r = await TC.api.get('/api/search?q=' + encodeURIComponent(s)); res.replaceChildren(...r.users.filter((u) => u.id !== me().id).map((u) => h('button', { class: 'conv', type: 'button', onclick: () => { picked.set(u.username, u); paintChips(); q.value = ''; res.replaceChildren(); } }, avatar(u), h('div', { class: 'meta' }, h('div', { class: 'nm' }, u.username), h('div', { class: 'pv' }, '@' + u.username))))); } catch { /* ignore */ } }, 250); } });
    const go = h('button', { class: 'btn primary', style: 'width:100%;margin-top:10px', onclick: async () => { e.textContent = ''; go.disabled = true; try { const r = await TC.api.post('/api/groups', { title: title.value, usernames: [...picked.keys()] }); m.close(); await loadConvs(); openConv(r.conversation.id); } catch (x) { e.textContent = x.message; go.disabled = false; } } }, 'Create group');
    const m = TC.modal('New group', h('div', {}, title, h('div', { style: 'height:8px' }), chips, q, res, e, go, h('p', { class: 'muted small' }, 'Add at least 2 people. Groups hold up to 50.')));
  }

  // ---------- floating dock ----------
  M.launcher = h('button', { class: 'launcher', 'aria-label': 'Open messages', onclick: () => togglePanel() }, icon('message'), 'Messages', h('span', { class: 'badge', hidden: true }));
  M.panel = h('section', { class: 'mpanel', hidden: true, 'aria-label': 'Messages' });
  M.chats = h('div', { class: 'chats' });
  const dockList = M.makeList();
  M.panel.append(h('div', { class: 'hd' }, 'Messages', h('div', {}, h('button', { class: 'icon-btn', 'aria-label': 'Open full Messages page', title: 'Open full page', onclick: () => { togglePanel(false); TC.nav('/messages'); } }, icon('expand')), h('button', { class: 'icon-btn', 'aria-label': 'Close messages', onclick: () => togglePanel(false) }, icon('x')))), dockList.el);
  // Instagram-style single container: the same panel shows the chat list, and a tapped conversation replaces it (with a back arrow).
  M.pview = h('div', { class: 'pview', hidden: true }); M.panel.append(M.pview);
  const showConv = (on) => { M.panel.classList.toggle('inconv', on); M.pview.hidden = !on; };
  function togglePanel(open) { M.panelOpen = open === undefined ? !M.panelOpen : open; M.panel.hidden = !M.panelOpen; if (M.panelOpen) loadConvs(); }
  M.togglePanel = togglePanel;

  // ---------- windows ----------
  const newWin = (id, extra) => ({ id, min: false, msgs: [], pending: [], hasMore: false, replyTo: null, loaded: false, typing: {}, ...extra });
  async function openWith(username, onOpen) {
    try { const r = await TC.api.post('/api/conversations', { username }); if (!convOf(r.conversation.id)) (r.conversation.request ? M.requests : M.convs).unshift(r.conversation); onOpen ? onOpen(r.conversation.id) : await openConv(r.conversation.id); }
    catch (e) { toast(e.message); }
  }
  async function openConv(id, opts = {}) {
    if (M.pageSelect && !opts.floating) return M.pageSelect(id, opts);
    M.wins.filter((x) => x.host === M.pview && x.id !== id).forEach((x) => closeWin(x));
    let w = winOf(id); if (w && w.host !== M.pview) { closeWin(w); w = null; }
    if (!w) { w = newWin(id, { host: M.pview, panel: true }); M.wins.push(w); }
    w.host = M.pview; w.panel = true; w.min = false; M.panel.hidden = false; M.panelOpen = true; showConv(true);
    renderWins();
    if (!w.loaded || opts.jump) await loadMsgs(w, opts.jump); else markRead(w);
    if (w.input && !isMobile()) w.input.focus();
  }
  function closeWin(w) { M.wins = M.wins.filter((x) => x !== w); w.el && w.el.remove(); persist(); if (w.panel && !M.wins.some((x) => x.panel)) { showConv(false); refreshLists(); } }
  async function openInPage(id, host, opts = {}) {
    M.wins.filter((x) => x.host && x.id !== id).forEach((x) => closeWin(x));
    let w = winOf(id); if (w && (!w.host || w.panel)) { closeWin(w); w = null; }
    if (!w) { w = newWin(id, { host }); M.wins.push(w); } w.host = host; M.pageId = id; renderWins(); refreshLists();
    if (!w.loaded || opts.jump) await loadMsgs(w, opts.jump); else markRead(w);
    if (w.input && !isMobile()) w.input.focus();
  }
  M.openInPage = openInPage; M.leavePage = () => { M.pageId = null; M.wins.filter((x) => x.host && !x.panel).forEach((x) => closeWin(x)); };
  function renderWins() {
    M.wins.forEach((w) => { if (!w.el) buildWin(w); w.el.classList.toggle('min', w.min); const host = w.host || M.chats; if (w.el.parentNode !== host) host.append(w.el); });
    M.wins.filter((w) => !w.host).forEach((w) => M.chats.append(w.el));
  }

  function buildWin(w) {
    w.listEl = h('div', { class: 'msgs', onscroll: () => { if (w.listEl.scrollTop < 40 && w.hasMore && !w.loadingOlder) loadOlder(w); } });
    w.replyEl = h('div', { class: 'replying', hidden: true });
    w.input = h('textarea', { class: 'input', rows: 1, placeholder: 'Message…', 'aria-label': 'Write a message', onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(w); } },
      oninput: (ev) => { TC.msgSound && TC.msgSound.key(ev); w.input.style.height = 'auto'; w.input.style.height = Math.min(100, w.input.scrollHeight) + 'px'; typingPing(w); w.sendBtn && w.sendBtn.classList.toggle('hidden', !w.input.value.trim()); w.micBtn && w.micBtn.classList.toggle('hidden', !!w.input.value.trim()); } });
    w.titleEl = h('div', { class: 'ch-t t' });
    w.headEl = h('div', { class: 'ch', onclick: (e) => { if (e.target.closest('button')) return; if (w.host) return; w.min = !w.min; persist(); renderWins(); if (!w.min) markRead(w); } },
      h('button', { class: 'icon-btn only-m', 'aria-label': 'Back to conversations', onclick: () => { if (w.panel) return closeWin(w); if (w.host) return M.onPageBack && M.onPageBack(w); closeWin(w); togglePanel(true); } }, icon('back')),
      h('span', { class: 'hdav' }), w.titleEl,
      ...(() => { const c = convOf(w.id); if (!c || c.is_group || !c.user || !(TC.calls && TC.calls.supported())) return []; return [h('button', { class: 'icon-btn', 'aria-label': 'Audio call', title: 'Audio call', onclick: () => TC.calls.start(w.id, false, cname(c)) }, '📞'), h('button', { class: 'icon-btn', 'aria-label': 'Video call', title: 'Video call', onclick: () => TC.calls.start(w.id, true, cname(c)) }, '🎥')]; })(),
      h('button', { class: 'icon-btn', 'aria-label': 'Conversation details', title: 'Details', onclick: () => openDetails(w) }, icon('info')),
      h('button', { class: 'icon-btn', 'aria-label': 'Minimize', onclick: () => { w.min = true; persist(); renderWins(); } }, icon('minus')),
      h('button', { class: 'icon-btn', 'aria-label': 'Close chat', onclick: () => closeWin(w) }, icon('x')));
    w.sendBtn = h('button', { class: 'btn primary sm hidden', 'aria-label': 'Send', onclick: () => submit(w) }, icon('send'));
    w.micBtn = h('button', { class: 'icon-btn', 'aria-label': 'Record voice message', title: 'Voice message', onclick: () => recordVoice(w) }, icon('mic'));
    w.composeEl = h('div', { class: 'compose' }, h('button', { class: 'icon-btn', 'aria-label': 'Attach photos, videos or files', title: 'Attach', onclick: () => attach(w) }, icon('clip')),
      h('button', { class: 'icon-btn', 'aria-label': 'Emoji', onclick: () => toggleEmoji(w) }, icon('smile')), w.input, w.micBtn, w.sendBtn);
    w.reqEl = h('div', { class: 'reqbar', hidden: true });
    w.typingEl = h('div', { class: 'typing', hidden: true });
    w.el = h('div', { class: 'chat' + (w.host ? ' pagechat' : '') + (w.panel ? ' panelchat' : ''), role: 'dialog', 'aria-label': 'Chat' }, w.headEl, w.listEl, w.typingEl, w.replyEl, w.reqEl, w.composeEl);
    w.el.addEventListener('dragover', (e) => e.preventDefault()); w.el.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) sendFiles(w, [...e.dataTransfer.files]); });
    paintHead(w);
  }
  function paintHead(w) {
    const c = convOf(w.id); if (!c || !w.headEl) return;
    w.headEl.querySelector('.hdav').replaceWith((w.avEl = h('span', { class: 'hdav' }, cav(c, 'sm'))));
    const typers = Object.entries(w.typing).filter(([, t]) => t > Date.now()).map(([id]) => (memberOf(c, Number(id)) || { username: 'Someone' }).username);
    w.titleEl.replaceChildren(...[].concat(cnameT(c)), h('small', {}, typers.length ? (c.is_group ? typers.join(', ') + ' typing…' : 'typing…') : csub(c)));
    w.reqEl.hidden = !c.request; w.composeEl.hidden = !!c.request;
    if (c.request) w.reqEl.replaceChildren(h('p', { class: 'small' }, `${cname(c)} wants to message you. They will not see that you read it until you accept.`),
      h('div', { class: 'row', style: 'justify-content:center;flex-wrap:wrap' }, h('button', { class: 'btn primary sm', onclick: () => respond(w, 'accept') }, 'Accept'), h('button', { class: 'btn sm', onclick: () => respond(w, 'decline') }, 'Decline'), h('button', { class: 'btn sm danger', onclick: () => respond(w, 'block') }, 'Block')));
    w.typingEl.hidden = !typers.length; w.typingEl.textContent = typers.length ? (c.is_group ? typers.join(', ') + ' typing…' : cname(c) + ' is typing…') : '';
  }
  async function respond(w, what) {
    const c = convOf(w.id);
    try {
      if (what === 'accept') await TC.api.post(`/api/conversations/${w.id}/accept`);
      else { if (what === 'block' && c.user) await TC.api.post(`/api/users/${c.user.username}/block`); await TC.api.post(`/api/conversations/${w.id}/decline`); closeWin(w); if (M.onPageBack && w.host) M.onPageBack(w); }
      await loadConvs(); if (what === 'accept') { paintHead(w); w.needsRead = true; markRead(w); }
    } catch (e) { err(e); }
  }
  function toggleEmoji(w) {
    if (w.emojiEl) { w.emojiEl.remove(); w.emojiEl = null; return; }
    w.emojiEl = h('div', { class: 'emoji' }, EMOJIS.map((e) => h('button', { 'aria-label': e, onclick: () => { w.input.setRangeText(e, w.input.selectionStart, w.input.selectionEnd, 'end'); w.input.focus(); w.input.dispatchEvent(new Event('input')); } }, e)));
    w.composeEl.append(w.emojiEl);
  }
  let lastTypingPing = 0;
  function typingPing(w) { if (!w.input.value.trim() || Date.now() - lastTypingPing < 3000) return; lastTypingPing = Date.now(); TC.api.post(`/api/conversations/${w.id}/typing`).catch(() => {}); }

  // ---------- loading ----------
  async function loadMsgs(w, jump) {
    try {
      const r = await TC.api.get(`/api/conversations/${w.id}/messages` + (jump ? `?around=${jump}` : ''));
      w.msgs = r.messages; w.hasMore = r.has_more; w.loaded = true; const c = convOf(w.id); if (c) Object.assign(c, r.summary); else (r.summary.request ? M.requests : M.convs).unshift(r.summary);
      paintHead(w); renderMsgs(w, !jump); if (jump) flash(w, jump); else markRead(w);
    } catch (e) { if (e.status === 404) { closeWin(w); if (w.host && M.onPageBack) M.onPageBack(w); } else toast(e.message); }
  }
  function flash(w, id) { const el = w.listEl.querySelector(`[data-id="${id}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1800); } }
  async function loadOlder(w) {
    w.loadingOlder = true; const first = w.msgs[0]; if (!first) return;
    try { const r = await TC.api.get(`/api/conversations/${w.id}/messages?before=${first.id}`); const before = w.listEl.scrollHeight; w.msgs = [...r.messages, ...w.msgs]; w.hasMore = r.has_more; renderMsgs(w, false); w.listEl.scrollTop += w.listEl.scrollHeight - before; }
    catch { /* ignore */ } finally { w.loadingOlder = false; }
  }

  // ---------- rendering ----------
  function statusFor(w, m) {
    if (m.state === 'sending') return h('div', { class: 'mstate' }, 'Sending…');
    if (m.state === 'failed') return h('button', { class: 'mstate fail', onclick: () => transmit(w, m) }, 'Not sent — tap to retry');
    const c = convOf(w.id); if (!c) return null; const rc = c.receipts || [];
    if (!c.is_group) { const r = rc[0] || { read: c.other_last_read || 0, delivered: 0 }; return h('div', { class: 'mstate' }, r.read >= m.id ? [icon('checks'), ' Seen'] : r.delivered >= m.id ? [icon('checks'), ' Delivered'] : [icon('check'), ' Sent']); }
    const readers = rc.filter((r) => r.read >= m.id).length;
    return h('div', { class: 'mstate' }, readers ? `Seen by ${readers === rc.length ? 'everyone' : readers}` : rc.length && rc.every((r) => r.delivered >= m.id) ? 'Delivered' : 'Sent');
  }
  const dayLabel = (ts) => { const d = new Date(ts * 1000); const t = new Date(); const y = new Date(Date.now() - 864e5); return d.toDateString() === t.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); };
  function attNode(a) {
    if (a.uploading) return h('div', { class: 'att up' }, 'Uploading ' + (a.name || 'file') + '…', h('div', { class: 'bar' }, h('i', { style: `width:${Math.round((a.progress || 0) * 100)}%` })));
    if (a.kind === 'image') return h('img', { class: 'att img', src: a.url, alt: a.name || 'Photo', loading: 'lazy', onclick: () => TC.modal(a.name || 'Photo', h('img', { src: a.url, alt: '', style: 'max-width:100%;border-radius:12px' })) });
    if (a.kind === 'video') return h('video', { class: 'att vid', src: a.url, controls: true, playsinline: true, preload: 'metadata' });
    if (a.kind === 'audio') return h('audio', { class: 'att', src: a.url, controls: true });
    if (a.kind === 'product') return TC.link('/product/' + a.id, { class: 'att prod' }, a.image_url ? h('img', { src: a.image_url, alt: '' }) : h('span', { class: 'ph' }, icon('bag')), h('span', { class: 'pi' }, h('b', {}, a.title), h('span', {}, TC.fmt.rwf(a.price_rwf)), h('small', {}, a.shop_name || '')));
    if (a.kind === 'story') { const gone = a.expires_at && a.expires_at * 1000 < Date.now(); return h('button', { class: 'att shared', type: 'button', disabled: gone, onclick: () => TC.openStoryById && TC.openStoryById(a.story_id) }, a.preview_url ? h('img', { src: a.preview_url, alt: '' }) : h('span', { class: 'ph g1' }, icon('film')), h('span', { class: 'pi' }, h('b', {}, gone ? 'Story expired' : 'Story by ' + a.owner.username), h('small', {}, a.caption || (gone ? '' : 'Tap to view')))); }
    if (a.kind === 'community') return TC.link('/c/' + a.slug, { class: 'att shared' }, a.avatar_url ? h('img', { src: a.avatar_url, alt: '' }) : h('span', { class: 'ph' }, icon('users')), h('span', { class: 'pi' }, h('b', {}, a.name), h('small', {}, (a.members || 0) + ' members · ' + a.privacy)));
    if (a.kind === 'community_post') return TC.link('/c/' + a.slug, { class: 'att shared' }, h('span', { class: 'ph' }, icon('users')), h('span', { class: 'pi' }, h('b', {}, 'Post by @' + a.author.username + ' in ' + a.community), h('small', {}, a.text || 'Tap to view')));
    if (a.kind === 'post') return TC.link('/post/' + a.post_id, { class: 'att shared' }, a.preview_url ? h('img', { src: a.preview_url, alt: '' }) : h('span', { class: 'ph' }, icon(a.media_kind === 'video' ? 'film' : 'image2')), h('span', { class: 'pi' }, h('b', {}, (a.is_reel ? 'Reel' : 'Post') + ' by ' + a.author.username), h('small', {}, a.text || 'Tap to view')));
    return h('a', { class: 'att file', href: a.url, target: '_blank', rel: 'noopener noreferrer', download: a.name || '' }, icon('file'), h('span', {}, a.name || 'File', a.size ? h('small', {}, ' ' + TC.fmt.bytes(a.size)) : null));
  }
  function bubble(w, m, mine, c, showName) {
    if (m.system) return h('div', { class: 'msys' }, m.body);
    const quoted = m.reply_to_id && w.msgs.find((x) => x.id === m.reply_to_id);
    const rx = {}; (m.reactions || []).forEach((r) => (rx[r.emoji] = (rx[r.emoji] || 0) + 1));
    const who = !mine && c && c.is_group ? memberOf(c, m.sender_id) : null;
    const tools = m.id && !m.deleted ? h('div', { class: 'mtools' }, h('button', { 'aria-label': 'React', title: 'React', onclick: (e) => reactPicker(w, m, e.currentTarget) }, '☺'), h('button', { 'aria-label': 'Reply', title: 'Reply', onclick: () => setReply(w, m) }, icon('reply')), h('button', { 'aria-label': 'More', title: 'More', onclick: (e) => msgMenu(w, m, mine, e.currentTarget) }, icon('more'))) : null;
    const inner = m.deleted ? h('span', { class: 'unsent' }, mine ? 'You unsent a message' : 'Message unsent') : [m.forwarded ? h('div', { class: 'fwd' }, icon('fwd'), ' Forwarded') : null, quoted ? h('div', { class: 'q' }, quoted.deleted ? 'Message unsent' : quoted.body || LABEL[(quoted.attachment || {}).kind] || '📎 Attachment') : null, m.attachment ? attNode(m.attachment) : null, m.body ? h('span', { 'data-notranslate': '' }, m.body) : null];
    return h('div', { class: 'mrow' + (mine ? ' me' : ''), 'data-id': m.id || '' }, who ? h('span', { class: 'mav' }, showName ? avatar(who, 'sm') : null) : null,
      h('div', { class: 'mwrap' + (mine ? ' me' : '') }, who && showName ? h('div', { class: 'mname' }, who.username, TC.vtick(who)) : null, tools,
        h('div', { class: 'm' + (mine ? ' me' : '') + (m.deleted ? ' gone' : ''), title: m.created_at ? new Date(m.created_at * 1000).toLocaleString() : '', onclick: (e) => { if (isMobile() && !e.target.closest('a,button,video,audio,img')) e.currentTarget.parentNode.classList.toggle('tap'); } }, inner,
          Object.keys(rx).length ? h('span', { class: 'rx' }, Object.entries(rx).map(([e, n]) => e + (n > 1 ? n : '')).join(' ')) : null)));
  }
  function reactPicker(w, m, anchor) {
    document.querySelectorAll('.rxpick').forEach((x) => x.remove());
    const pick = h('div', { class: 'rxpick' }, REACT.map((e) => h('button', { onclick: () => { pick.remove(); react(w, m, e); } }, e))); placePop(pick, anchor, anchor.closest('.mwrap').classList.contains('me')); setTimeout(() => document.addEventListener('click', () => pick.remove(), { once: true }));
  }
  // Fixed-position popup that always stays inside the viewport (works for received messages on the left edge and for messages near the bottom)
  function placePop(pop, anchor, mine) {
    document.body.append(pop); pop.style.position = 'fixed'; pop.style.right = 'auto'; pop.style.top = '0'; pop.style.left = '0'; pop.style.zIndex = '9000';
    const a = anchor.getBoundingClientRect(); const pw = pop.offsetWidth, ph = pop.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, pad = 8;
    let left = mine ? a.right - pw : a.left; left = Math.max(pad, Math.min(left, vw - pw - pad));
    let top = a.bottom + 4; if (top + ph > vh - pad) top = Math.max(pad, a.top - ph - 4);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  function msgMenu(w, m, mine, anchor) {
    document.querySelectorAll('.rowpop').forEach((x) => x.remove());
    const it = (label, fn, cls) => h('button', { class: cls || '', onclick: () => { pop.remove(); fn(); } }, label);
    const pop = h('div', { class: 'menu rowpop msgpop' }, m.body ? it('Copy text', () => navigator.clipboard.writeText(m.body).then(() => toast('Copied'), () => toast('Could not copy'))) : null,
      it('Forward', () => TC.shareSheet({ title: 'Forward message', onSend: (t) => TC.api.post(`/api/messages/${m.id}/forward`, t) })),
      it('Delete for me', async () => { if (await TC.confirm('Delete for you?', 'This removes the message from your view only. Others in the chat still see it.', 'Delete', true)) { try { await TC.api.post(`/api/messages/${m.id}/hide`); w.msgs = w.msgs.filter((x) => x.id !== m.id); renderMsgs(w); refreshLists(); } catch (e) { err(e); } } }, 'danger'),
      mine ? it('Unsend', async () => { if (await TC.confirm('Unsend message?', 'It disappears for everyone in this chat.', 'Unsend', true)) { try { await TC.api.del('/api/messages/' + m.id); } catch (e) { err(e); } } }, 'danger') : it('Report', () => reportMsg(m), ''));
    placePop(pop, anchor, mine); setTimeout(() => document.addEventListener('click', () => pop.remove(), { once: true })); w.listEl.addEventListener('scroll', () => pop.remove(), { once: true });
  }
  function reportMsg(m) { const ta = h('textarea', { class: 'input', placeholder: 'What is wrong? (required)', maxlength: 400 }); const e = h('div', { class: 'err' });
    const mm = TC.modal('Report message', h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { try { await TC.api.post('/api/reports', { target_type: 'user', target_id: m.sender_id, reason: `Message #${m.id}: ${ta.value}`.slice(0, 500) }); mm.close(); toast('Thanks — our moderators will review this.'); } catch (x) { e.textContent = x.message; } } }, 'Send report'))); }
  function renderMsgs(w, bottom) {
    const l = w.listEl; const near = bottom || l.scrollHeight - l.scrollTop - l.clientHeight < 90; const c = convOf(w.id);
    const all = [...w.msgs, ...w.pending]; const lastMine = [...all].reverse().find((m) => m.sender_id === me().id && !m.system && !m.deleted);
    const nodes = []; let prevDay = '', prevSender = null;
    if (!all.length && w.loaded) nodes.push(h('div', { class: 'empty small' }, c && c.request ? '' : 'No messages yet. Say hi!'));
    all.forEach((m) => { const mine = m.sender_id === me().id; const day = m.created_at ? dayLabel(m.created_at) : 'Today'; if (day !== prevDay) { nodes.push(h('div', { class: 'dayhd' }, day)); prevDay = day; prevSender = null; }
      nodes.push(bubble(w, m, mine, c, prevSender !== m.sender_id || m.system)); prevSender = m.system ? null : m.sender_id; if (mine && m === lastMine) nodes.push(statusFor(w, m)); });
    l.replaceChildren(...nodes); if (near) l.scrollTop = l.scrollHeight;
  }
  function setReply(w, m) {
    w.replyTo = m; w.replyEl.hidden = false; const c = convOf(w.id); const who = m.sender_id === me().id ? 'yourself' : (memberOf(c, m.sender_id) || { full_name: 'them' }).username;
    w.replyEl.replaceChildren(h('span', {}, `Replying to ${who}: ` + msgLabel(m).slice(0, 60)), h('button', { 'aria-label': 'Cancel reply', onclick: () => { w.replyTo = null; w.replyEl.hidden = true; } }, '✕')); w.input.focus();
  }
  async function react(w, m, emoji) { try { const r = await TC.api.post(`/api/messages/${m.id}/react`, { emoji }); m.reactions = r.reactions; renderMsgs(w); } catch (e) { err(e); } }

  // ---------- sending ----------
  function submit(w) {
    const body = w.input.value.trim(); if (!body) return; TC.msgSound && TC.msgSound.sent(); w.input.value = ''; w.input.style.height = 'auto'; w.sendBtn.classList.add('hidden'); w.micBtn.classList.remove('hidden');
    const p = { client_id: uid(), sender_id: me().id, body, reply_to_id: w.replyTo ? w.replyTo.id : null, state: 'sending' }; w.replyTo = null; w.replyEl.hidden = true; w.pending.push(p); renderMsgs(w, true); transmit(w, p);
  }
  async function transmit(w, p) {
    p.state = 'sending'; renderMsgs(w);
    try { const r = await TC.api.post(`/api/conversations/${w.id}/messages`, { body: p.body, client_id: p.client_id, reply_to_id: p.reply_to_id, ...(p.extra || {}) }); w.pending = w.pending.filter((x) => x !== p); addMsg(w, r.message); renderMsgs(w, true); touchConv(w.id, r.message, false); }
    catch (e) { if (e.status === 403 || e.status === 404) { w.pending = w.pending.filter((x) => x !== p); renderMsgs(w); toast(e.message); loadConvs(); } else { p.state = 'failed'; renderMsgs(w); if (!e.network) toast(e.message); } }
  }
  async function attach(w) { const fs = await TC.pickFile('image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip', true); if (fs && fs.length) sendFiles(w, fs.slice(0, 10)); }
  async function sendFiles(w, files) {
    const cfg = await TC.config(); if (!cfg.uploads) return toast('File sending needs Supabase storage to be connected by the administrator.');
    let text = w.input.value.trim(); w.input.value = '';
    for (const f of files) { // several attachments are sent as separate messages, in order
      const kind = TC.kindOf(f); const att = { kind, name: f.name, uploading: true, progress: 0 };
      const p = { client_id: uid(), sender_id: me().id, body: text, state: 'sending', attachment: att }; text = ''; w.pending.push(p); renderMsgs(w, true);
      try { const up = await TC.upload(f, kind, (pr) => { att.progress = pr; const b = w.listEl.querySelector('.att.up .bar i'); if (b) b.style.width = Math.round(pr * 100) + '%'; }); p.extra = { media_id: up.media_id, file_name: f.name }; p.attachment = { kind, url: up.url, name: f.name, size: f.size }; await transmit(w, p); }
      catch (e) { w.pending = w.pending.filter((x) => x !== p); renderMsgs(w); toast(e.message); }
    }
  }
  async function recordVoice(w) {
    const cfg = await TC.config(); if (!cfg.uploads) return toast('Voice messages need Supabase storage to be connected by the administrator.');
    if (!navigator.mediaDevices || !window.MediaRecorder) return toast('Voice recording is not supported in this browser.');
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Microphone permission was denied.'); }
    const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : ''; const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); const chunks = []; let t0 = Date.now(); let cancelled = false;
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const bar = h('div', { class: 'recbar' }, h('span', { class: 'recdot' }), h('span', { class: 'rt' }, '0:00'), h('div', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => { cancelled = true; rec.stop(); } }, 'Cancel'), h('button', { class: 'btn primary sm', onclick: () => rec.stop() }, 'Send'));
    const tick = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); bar.querySelector('.rt').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); if (s >= 180) rec.stop(); }, 500);
    w.composeEl.hidden = true; w.el.insertBefore(bar, w.composeEl);
    rec.onstop = async () => { clearInterval(tick); stream.getTracks().forEach((x) => x.stop()); bar.remove(); w.composeEl.hidden = false; if (cancelled || !chunks.length) return;
      const ext = (rec.mimeType || mime).includes('mp4') ? 'm4a' : 'webm'; const f = new File([new Blob(chunks)], 'voice-message.' + ext, { type: ext === 'm4a' ? 'audio/mp4' : 'audio/webm' }); sendFiles(w, [f]); };
    rec.start();
  }
  function addMsg(w, m) { w.pending = w.pending.filter((p) => p.client_id !== m.client_id); const i = w.msgs.findIndex((x) => x.id === m.id); if (i < 0) { w.msgs.push(m); w.msgs.sort((a, b) => a.id - b.id); } else w.msgs[i] = m; }
  function touchConv(id, m, incoming) {
    const c = convOf(id); if (!c) return; c.last_message = { id: m.id, sender_id: m.sender_id, body: msgLabel(m), created_at: m.created_at, system: m.system };
    if (!incoming) c.unread = 0; const arr = c.request ? M.requests : M.convs; const rest = arr.filter((x) => x !== c); const pins = rest.filter((x) => x.pinned);
    const next = c.pinned ? [c, ...rest] : [...pins, c, ...rest.filter((x) => !x.pinned)]; if (c.request) M.requests = next; else M.convs = next; refreshLists();
  }
  async function markRead(w) {
    const c = convOf(w.id); if (!winVisible(w) || !c || c.request || !(c.unread || w.needsRead)) return; w.needsRead = false;
    c.unread = 0; badges(); refreshLists(); try { await TC.api.post(`/api/conversations/${w.id}/read`); } catch { /* retried on next open */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') M.wins.forEach(markRead); });

  // ---------- conversation details ----------
  async function openDetails(w) {
    const c = convOf(w.id); if (!c) return; if (w.det) { w.det.remove(); w.det = null; return; }
    const root = h('div', { class: 'cdetails', role: 'dialog', 'aria-label': 'Conversation details' }); w.det = root; w.el.append(root);
    const close = () => { root.remove(); w.det = null; };
    async function draw() {
      const c = convOf(w.id); if (!c) return close(); const admin = c.is_group && c.my_role === 'admin';
      const mute = h('select', { class: 'input', 'aria-label': 'Mute notifications', onchange: () => doMute(c, mute.value).then(draw) }, [['off', c.muted ? 'Muted — tap to change' : 'Notifications on'], ['1h', 'Mute for 1 hour'], ['8h', 'Mute for 8 hours'], ['1w', 'Mute for 1 week'], ['forever', 'Mute until I turn it on']].map(([v, l]) => h('option', { value: v }, l)));
      const sq = h('input', { class: 'input', placeholder: 'Search in conversation', 'aria-label': 'Search in conversation' }); const sres = h('div', {}); let st;
      sq.oninput = () => { clearTimeout(st); const q = sq.value.trim(); if (q.length < 2) return sres.replaceChildren(); st = setTimeout(async () => { try { const r = await TC.api.get(`/api/conversations/${w.id}/search?q=${encodeURIComponent(q)}`); sres.replaceChildren(...r.results.map((x) => h('button', { class: 'conv', onclick: () => { close(); loadMsgs(w, x.id); } }, h('div', { class: 'meta' }, h('div', { class: 'pv' }, x.body), h('div', { class: 'small muted' }, TC.fmt.dt(x.created_at))))), r.results.length ? null : h('p', { class: 'muted small' }, 'No messages found.')); } catch { /* ignore */ } }, 250); };
      const media = h('div', { class: 'mgrid' });
      TC.api.get(`/api/conversations/${w.id}/media`).then((r) => {
        const items = r.items.slice(0, 18).map((x) => (x.kind === 'image'
          ? h('img', { src: x.url, alt: '', loading: 'lazy', onclick: () => TC.modal('Photo', h('img', { src: x.url, alt: '', style: 'max-width:100%' })) })
          : h('a', { class: 'mfile', href: x.url, target: '_blank', rel: 'noopener noreferrer' }, icon(x.kind === 'video' ? 'film' : x.kind === 'audio' ? 'mic' : 'file'), h('span', {}, x.name || x.kind))));
        media.replaceChildren(...items); if (!items.length) media.replaceChildren(h('p', { class: 'muted small' }, 'No shared media yet.'));
      }).catch(() => {});
      const mem = c.is_group ? h('div', {}, h('h4', {}, `Members (${c.members.length})`), ...c.members.map((m) => h('div', { class: 'conv' }, avatar(m), h('div', { class: 'meta' }, h('div', { class: 'nm' }, m.username + (m.id === me().id ? ' (you)' : '')), h('div', { class: 'pv' }, m.role === 'admin' ? 'Admin' : '@' + m.username)),
        admin && m.id !== me().id ? h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: async () => { try { await TC.api.post(`/api/conversations/${w.id}/members/${m.id}/role`, { role: m.role === 'admin' ? 'member' : 'admin' }); await loadConvs(); draw(); } catch (e) { err(e); } } }, m.role === 'admin' ? 'Remove admin' : 'Make admin'), h('button', { class: 'btn sm danger', onclick: async () => { try { await TC.api.del(`/api/conversations/${w.id}/members/${m.id}`); await loadConvs(); draw(); } catch (e) { err(e); } } }, 'Remove')) : null)),
        admin ? h('button', { class: 'btn', style: 'margin-top:8px', onclick: () => addMembers(w, draw) }, icon('plus'), 'Add people') : null) : null;
      const title = admin ? h('div', { class: 'row' }, (() => { const i = h('input', { class: 'input', value: c.title || '', maxlength: 60, 'aria-label': 'Group name' }); return [i, h('button', { class: 'btn sm', onclick: async () => { try { await TC.api.patch('/api/conversations/' + w.id, { title: i.value }); await loadConvs(); draw(); } catch (e) { err(e); } } }, 'Rename')]; })()) : null;
      const photoBtn = admin ? h('button', { class: 'btn sm', onclick: async () => { const cfg = await TC.config(); if (!cfg.uploads) return toast('Photo uploads need Supabase storage.'); const f = await TC.pickFile('image/jpeg,image/png,image/webp'); if (!f) return; try { f._maxDim = 640; const up = await TC.upload(f, 'image'); await TC.api.patch('/api/conversations/' + w.id, { image_media_id: up.media_id }); await loadConvs(); draw(); } catch (e) { err(e); } } }, icon('camera'), 'Change group photo') : null;
      root.replaceChildren(h('div', { class: 'cd-head' }, h('button', { class: 'icon-btn', 'aria-label': 'Close details', onclick: close }, icon('back')), h('b', {}, 'Details')),
        h('div', { class: 'cd-body' }, h('div', { class: 'center' }, cav(c, 'lg'), h('h3', { style: 'margin:8px 0 0' }, cnameT(c)), h('div', { class: 'muted small' }, csub(c)), photoBtn),
          title, c.user ? h('div', { class: 'row', style: 'margin:10px 0;justify-content:center' }, TC.link('/u/' + c.user.username, { class: 'btn sm', onclick: close }, 'View profile')) : null,
          h('div', { class: 'cd-sec' }, mute, h('button', { class: 'btn', style: 'width:100%;margin-top:8px', onclick: () => doPin(c).then(draw) }, icon('pin'), c.pinned ? 'Unpin chat' : 'Pin chat')),
          h('div', { class: 'cd-sec' }, sq, sres), mem, h('h4', {}, 'Shared media & files'), media,
          h('div', { class: 'cd-sec danger-zone' }, c.is_group ? h('button', { class: 'btn danger', onclick: async () => { if (!(await TC.confirm('Leave group?', 'You will stop receiving messages from this group.', 'Leave', true))) return; try { await TC.api.post(`/api/conversations/${w.id}/leave`); close(); closeWin(w); M.onPageBack && w.host && M.onPageBack(w); loadConvs(); } catch (e) { err(e); } } }, 'Leave group')
            : [h('button', { class: 'btn danger', onclick: async () => { try { const prof = (await TC.api.get('/api/users/' + c.user.username)).profile; if (prof.blocked) { await TC.api.del(`/api/users/${c.user.username}/block`); toast('Unblocked'); } else if (await TC.confirm('Block ' + c.user.username + '?', 'They will not be able to message you or see your profile.', 'Block', true)) { await TC.api.post(`/api/users/${c.user.username}/block`); toast('Blocked'); close(); closeWin(w); loadConvs(); } } catch (e) { err(e); } } }, 'Block / unblock'),
              h('button', { class: 'btn', onclick: () => { const ta = h('textarea', { class: 'input', placeholder: 'What is wrong? (required)', maxlength: 400 }); const e = h('div', { class: 'err' }); const mm = TC.modal('Report ' + c.user.username, h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { try { await TC.api.post('/api/reports', { target_type: 'user', target_id: c.user.id, reason: ta.value }); mm.close(); toast('Thanks — our moderators will review this.'); } catch (x) { e.textContent = x.message; } } }, 'Send report'))); } }, 'Report')],
            h('button', { class: 'btn danger', onclick: async () => { if (await TC.confirm('Delete chat?', 'Removes it from your inbox only. Other people keep their copy.', 'Delete', true)) { close(); doDelete(c); } } }, 'Delete chat'))));
    }
    draw();
  }
  function addMembers(w, after) {
    const picked = new Map(); const chips = h('div', { class: 'chips' }); const res = h('div', { class: 'sharelist' }); const e = h('div', { class: 'err' }); let timer;
    const paint = () => chips.replaceChildren(...[...picked.values()].map((u) => h('button', { class: 'chip', onclick: () => { picked.delete(u.username); paint(); } }, u.username, ' ✕')));
    const q = h('input', { class: 'input', placeholder: 'Search people', oninput: () => { clearTimeout(timer); const s = q.value.trim(); if (s.length < 2) return res.replaceChildren(); timer = setTimeout(async () => { const r = await TC.api.get('/api/search?q=' + encodeURIComponent(s)); res.replaceChildren(...r.users.filter((u) => u.id !== me().id).map((u) => h('button', { class: 'conv', onclick: () => { picked.set(u.username, u); paint(); q.value = ''; res.replaceChildren(); } }, avatar(u), h('div', { class: 'meta' }, h('div', { class: 'nm' }, u.username))))); }, 250); } });
    const m = TC.modal('Add people', h('div', {}, chips, q, res, e, h('button', { class: 'btn primary', style: 'width:100%;margin-top:10px', onclick: async () => { try { await TC.api.post(`/api/conversations/${w.id}/members`, { usernames: [...picked.keys()] }); m.close(); await loadConvs(); after(); } catch (x) { e.textContent = x.message; } } }, 'Add')));
  }

  // ---------- incoming ----------
  function beep() { try { const ctx = new (window.AudioContext || window.webkitAudioContext)(); const o = ctx.createOscillator(); const g = ctx.createGain(); o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25); o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.26); } catch { /* audio blocked */ } }
  function incomingToast(c, m, from) {
    const p = me().prefs; if (p.quiet_mode || c.muted) return; const old = M.toasts.get(c.id); if (old) old.kill();
    const input = h('input', { class: 'input', placeholder: 'Reply…', 'aria-label': 'Reply to ' + cname(c), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); quick(); } } });
    const quick = async () => { const body = input.value.trim(); if (!body) return; try { await TC.api.post(`/api/conversations/${c.id}/messages`, { body, client_id: uid() }); el.kill(); } catch (e) { toast(e.message); } };
    const sender = c.is_group && from ? from.username + ': ' : '';
    const el = TC.toast(h('div', {}, h('div', { class: 'row' }, cav(c), h('div', { class: 'grow', style: 'min-width:0;cursor:pointer', onclick: () => { el.kill(); openConv(c.id); } }, h('b', {}, cnameT(c)), c.request ? h('span', { class: 'pill', style: 'margin-left:6px' }, 'Request') : null,
      h('div', { class: 'small muted', style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, p.message_preview ? sender + msgLabel(m) : 'New message')), h('button', { class: 'icon-btn', 'aria-label': 'Dismiss', onclick: () => el.kill() }, icon('x'))),
      c.request ? null : h('div', { class: 'reply' }, input, h('button', { class: 'btn primary sm', onclick: quick }, 'Send'))), 9000);
    M.toasts.set(c.id, el); if (p.message_sound) beep();
  }
  async function onMessage(data) {
    const m = data.message; const mine = m.sender_id === me().id; const w = winOf(m.conversation_id);
    if (!mine && !m.system && TC.msgSound) TC.msgSound.received();
    if (w && w.loaded) { addMsg(w, m); renderMsgs(w); } if (w && !mine) { delete w.typing[m.sender_id]; paintHead(w); }
    let c = convOf(m.conversation_id);
    if (!c) { await loadConvs(); c = convOf(m.conversation_id); if (!c) return; if (!mine && !m.system && !winVisible(w)) incomingToast(c, m, data.from); else if (w) markRead(w); return; }
    const visible = winVisible(w); touchConv(m.conversation_id, m, !mine && !m.system);
    if (!mine && !m.system) { if (visible && !c.request) markRead(w); else { c.unread += 1; if (c.request) M.requestsCount = M.requests.reduce((a, x) => a + (x.unread ? 1 : 0), 0) || M.requests.length; badges(); refreshLists(); incomingToast(c, m, data.from); } }
  }
  const receipt = (cid, userId, patch) => { const c = convOf(cid); if (!c || userId === me().id) return; c.receipts = c.receipts || []; let r = c.receipts.find((x) => x.user_id === userId); if (!r) c.receipts.push((r = { user_id: userId, read: 0, delivered: 0 })); Object.assign(r, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, Math.max(r[k] || 0, v)]))); if (!c.is_group) c.other_last_read = (c.receipts[0] || {}).read || 0; const w = winOf(cid); w && w.loaded && renderMsgs(w); };
  function onSSE() {
    const es = new EventSource('/api/stream'); M.es = es; const on = (n, f) => es.addEventListener(n, (e) => f(JSON.parse(e.data)));
    es.addEventListener('hello', (e) => { const d = JSON.parse(e.data); state.unreadNotifs = d.unread_notifications; badges(); hideBanner(); if (M.wasDown) { M.wasDown = false; loadConvs(); M.wins.forEach((w) => w.loaded && loadMsgs(w)); } });
    on('message', onMessage);
    on('call', (d) => { if (d && d.type === 'end') setTimeout(() => { M.lists.forEach((l) => { l.st.calls = null; if (l.st.tab === 'calls') l.refresh(); else if (l.loadMissed) l.loadMissed(); }); }, 600); if (TC.calls) TC.calls.onSignal(d).catch((e) => TC.toast(e.message)); });
    on('read', (d) => receipt(d.conversation_id, d.user_id, { read: d.last_read_message_id }));
    on('delivered', (d) => receipt(d.conversation_id, d.user_id, { delivered: d.last_delivered_message_id }));
    on('read-self', (d) => { const c = convOf(d.conversation_id); if (c && c.unread) { c.unread = 0; badges(); refreshLists(); } });
    on('reaction', (d) => { const w = winOf(d.conversation_id); const m = w && w.msgs.find((x) => x.id === d.message_id); if (m) { m.reactions = d.reactions; renderMsgs(w); } });
    on('message-deleted', (d) => { const w = winOf(d.conversation_id); const m = w && w.msgs.find((x) => x.id === d.message_id); if (m) { m.deleted = true; m.body = ''; m.attachment = null; m.reactions = []; renderMsgs(w); } const c = convOf(d.conversation_id); if (c && c.last_message && c.last_message.id === d.message_id) { c.last_message.body = 'Message unsent'; refreshLists(); } });
    on('typing', (d) => { const w = winOf(d.conversation_id); if (!w) return; w.typing[d.user.id] = Date.now() + 4000; paintHead(w); setTimeout(() => paintHead(w), 4100); });
    on('presence', (d) => { let hit = false; allConvs().forEach((c) => { if (c.user && c.user.id === d.user_id) { c.user.online = d.online; if (d.last_seen_at) c.user.last_seen_at = d.last_seen_at; hit = true; } (c.members || []).forEach((m) => { if (m.id === d.user_id) m.online = d.online; }); }); if (hit) { refreshLists(); M.wins.forEach((w) => w.el && paintHead(w)); } });
    on('conv-updated', (d) => { loadConvs().then(() => { const w = winOf(d.conversation_id); if (d.removed && w) closeWin(w); else if (w) paintHead(w); }); });
    on('notification', (n) => { state.unreadNotifs += 1; badges(); if (!me().prefs.quiet_mode) toast(h('div', { class: 'row' }, h('div', { class: 'grow' }, TC.notifText(n)), TC.link(n.url || (n.post_id ? '/post/' + n.post_id : '/notifications'), { class: 'btn sm' }, 'View')), 6000); });
    es.onerror = () => { M.wasDown = true; showBanner(); };
  }
  let bannerEl;
  function showBanner() { if (!bannerEl) { bannerEl = h('div', { class: 'banner', role: 'alert' }, 'Reconnecting…'); document.body.append(bannerEl); } }
  function hideBanner() { if (bannerEl) { bannerEl.remove(); bannerEl = null; } }
  TC.notifText = (n) => {
    if (n.message) return h('span', {}, TC.cur ? TC.cur.localize(n.message) : n.message);
    const who = n.actor ? n.actor.username : n.username; const t = { like: 'liked your post', comment: 'commented on your post', reply: 'replied to your comment', follow: 'started following you', repost: 'reposted your post' }[n.type] || 'sent you an update';
    return h('span', {}, h('b', {}, who || 'Someone'), (n.actor && n.actor.verified) || n.verified ? TC.vtick({ verified: true }) : null, ' ' + t);
  };

  // ---------- lifecycle ----------
  M.start = async () => {
    if (M.ready) return; M.ready = true; await loadConvs(); onSSE();
    let saved = []; try { saved = JSON.parse(localStorage.getItem('tc_wins') || '[]'); } catch { /* ignore */ }
  };
  M.stop = () => { if (M.es) M.es.close(); M.es = null; M.ready = false; M.convs = []; M.requests = []; M.wins.forEach((w) => w.el && w.el.remove()); M.wins = []; M.panel.hidden = true; M.panelOpen = false; showConv(false); hideBanner(); try { localStorage.removeItem('tc_wins'); } catch { /* ignore */ } };
  M.openWith = openWith; M.openConv = openConv; M.loadConvs = loadConvs; M.newGroup = newGroup; M.listNode = () => dockList.el;
})();
