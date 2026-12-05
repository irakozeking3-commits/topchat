'use strict';
// Full Messages page (sidebar "Messages"). The floating messenger stays available on every other page.
(function () {
  const { h, icon } = TC; const M = TC.messenger;
  TC.addPage(/^\/messages(?:\/(\d+))?$/, { auth: true, title: 'Messages' }, (main, [id]) => {
    document.body.classList.add('on-messages');
    const chat = h('div', { class: 'mp-chat' }); let current = null;
    const L = M.makeList({ onOpen: (cid, extra) => select(cid, extra) });
    const root = h('div', { class: 'mpage' + (id ? ' open' : '') }, h('aside', { class: 'mp-side' }, h('div', { class: 'pagehead' }, TC.back('/home'), h('h2', { class: 'grow' }, 'Messages'), h('button', { class: 'icon-btn', 'aria-label': 'New chat', title: 'New chat', onclick: () => TC.newChat() }, icon('message')), h('button', { class: 'icon-btn', 'aria-label': 'New group', title: 'New group', onclick: () => M.newGroup() }, icon('users2'))), L.el), chat);
    const placeholder = () => chat.replaceChildren(h('div', { class: 'mp-empty' }, icon('message'), h('h3', {}, 'Your messages'), h('p', { class: 'muted' }, 'Pick a conversation, or search for someone to start chatting. Send text, emojis, photos, videos, voice notes and documents.'), h('div', { class: 'row', style: 'justify-content:center;flex-wrap:wrap' }, h('button', { class: 'btn primary', onclick: () => TC.newChat() }, icon('message'), 'New chat'), h('button', { class: 'btn', onclick: () => M.newGroup() }, icon('users2'), 'New group'))));
    async function select(cid, extra) { current = cid; root.classList.add('open'); history.replaceState({}, '', '/messages/' + cid); chat.replaceChildren(); await M.openInPage(cid, chat, extra || {}); L.refresh(); }
    const back = () => { current = null; M.leavePage(); root.classList.remove('open'); history.replaceState({}, '', '/messages'); placeholder(); L.refresh(); };
    M.pageSelect = select; M.onPageBack = back; M.onPageGone = back; M.onList = () => {};
    placeholder(); M.loadConvs(); main.append(root);
    if (id) select(Number(id));
    else { const u = new URLSearchParams(location.search).get('u'); if (u) { history.replaceState({}, '', '/messages'); M.openWith(u, (cid) => select(cid)); } }
    return () => { M.pageSelect = null; M.onList = null; M.onPageBack = null; M.onPageGone = null; M.lists.delete(L); M.leavePage(); document.body.classList.remove('on-messages'); };
  });
})();
