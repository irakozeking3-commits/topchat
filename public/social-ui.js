/* Verified tick, suggested accounts (feed strip + desktop right panel), verification page, "New chat". */
(() => {
  const TC = window.TC; const { h, avatar } = TC; const NS = 'http://www.w3.org/2000/svg';
  TC.vtick = (u) => { if (!u || !u.verified) return null; const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'vtick'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Verified account');
    s.innerHTML = '<title>Verified</title><path fill="#1d9bf0" d="M12 1.8l2.4 1.7 2.9-.2 1.2 2.7 2.6 1.4-.3 2.9L22 12l-1.2 2 .3 2.9-2.6 1.4-1.2 2.7-2.9-.2L12 22.2l-2.4-1.7-2.9.2-1.2-2.7-2.6-1.4.3-2.9L2 12l1.2-2-.3-2.9 2.6-1.4 1.2-2.7 2.9.2z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.3l2.7 2.7L16 9.5"/>'; return s; };
  const follow = async (u, btn) => { btn.disabled = true; try { await TC.api.post('/api/users/' + encodeURIComponent(u.username) + '/follow'); btn.textContent = 'Following'; btn.classList.remove('primary'); btn.classList.add('done'); } catch (e) { TC.toast(e.message); btn.disabled = false; } };
  const dismiss = (u, node) => { TC.api.post(`/api/suggestions/${u.id}/dismiss`).catch(() => {}); node.remove(); };
  const reasonOf = (u) => u.reason + (u.followers ? ` · ${TC.fmt ? TC.fmt.num(u.followers) : u.followers} followers` : '');
  let cache = null; const load = (force) => (!force && cache && Date.now() - cache.t < 60000 ? Promise.resolve(cache.r) : TC.api.get('/api/suggestions?limit=12').then((r) => { cache = { t: Date.now(), r }; return r; }));
  TC.suggestionStrip = async () => {
    let r; try { r = await load(); } catch { return null; } if (!r.suggestions.length) return null;
    const row = h('div', { class: 'sg-row' }); const box = h('section', { class: 'card sg-strip', 'aria-label': 'Suggested accounts' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Suggested for you'), h('button', { class: 'linkbtn small', onclick: () => box.remove() }, 'Hide')), row);
    for (const u of r.suggestions.slice(0, 10)) { const fb = h('button', { class: 'btn primary sm', style: 'width:100%' }, 'Follow'); fb.onclick = () => follow(u, fb);
      const card = h('div', { class: 'sg-card' }, h('button', { class: 'sg-x', 'aria-label': 'Dismiss suggestion', onclick: () => dismiss(u, card) }, '✕'), TC.link('/u/' + u.username, { class: 'sg-av' }, avatar(u, 56)), TC.link('/u/' + u.username, { class: 'sg-name' }, h('b', {}, u.username, TC.vtick(u))), h('div', { class: 'muted small sg-why' }, u.reason), fb); row.append(card); }
    return box;
  };
  TC.suggestionPanel = () => {
    const me = TC.state.me; const list = h('div', {}); const panel = h('aside', { class: 'sg-panel', 'aria-label': 'Suggested accounts' },
      h('div', { class: 'row', style: 'margin-bottom:14px' }, TC.link('/u/' + me.username, {}, avatar(me, 44)), h('div', { class: 'grow' }, TC.link('/u/' + me.username, {}, h('b', {}, me.username, TC.vtick(me))), h('div', { class: 'muted small' }, me.full_name || me.username)), h('button', { class: 'linkbtn small', style: 'color:#38BDF8;font-weight:700', onclick: () => TC.switchAccount && TC.switchAccount() }, 'Switch')),
      h('div', { class: 'row' }, h('b', { class: 'grow muted' }, 'Suggested for you'), h('button', { class: 'linkbtn small', onclick: () => draw(true) }, 'Refresh')), list, h('div', { class: 'muted small', style: 'margin-top:14px' }, TC.legalLinks ? TC.legalLinks() : null), h('div', { class: 'muted small' }, '© TopChat'));
    async function draw(force) { try { const r = await load(force); list.replaceChildren(...(r.suggestions.length ? r.suggestions.slice(0, 6).map((u) => { const fb = h('button', { class: 'btn sm primary' }, 'Follow'); fb.onclick = () => follow(u, fb);
        return h('div', { class: 'row sg-item' }, TC.link('/u/' + u.username, {}, avatar(u, 38)), h('div', { class: 'grow', style: 'min-width:0' }, TC.link('/u/' + u.username, {}, h('b', {}, u.username, TC.vtick(u))), h('div', { class: 'muted small ellip' }, u.reason)), fb); }) : [h('p', { class: 'muted small' }, 'No suggestions right now.')])); } catch { list.replaceChildren(); } }
    draw(); return panel;
  };
  TC.addPage(/^\/verified$/, { auth: true, title: 'Get verified' }, async (main) => {
    const box = h('div', { class: 'content' }, TC.pageHead ? TC.pageHead('Verified', { fallback: '/settings' }) : null, h('p', { class: 'muted' }, 'Loading…')); main.append(box);
    const s = await TC.api.get('/api/verified'); const bar = (l, [a, b]) => h('div', { style: 'margin:10px 0' }, h('div', { class: 'row small' }, h('span', { class: 'grow' }, l), h('b', {}, `${TC.fmt.num(a)} / ${TC.fmt.num(b)}`)), h('div', { class: 'progress-track' }, h('i', { style: `width:${Math.min(100, Math.round(a / b * 100))}%` })));
    const status = s.verified ? h('div', { class: 'notice' }, h('b', {}, 'You are verified ', TC.vtick({ verified: true })), h('div', { class: 'small' }, s.source === 'earned' ? 'Earned: you meet the follower, post and like requirements.' : s.source === 'paid' ? 'Subscription active until ' + new Date(s.until * 1000).toLocaleDateString() + '.' : 'Granted by TopChat.')) : null;
    const pay = h('button', { class: 'btn primary', disabled: !s.can_pay }, `Get verified — $${s.price_usd}/month`);
    pay.onclick = async () => { const ok = await TC.pay({ purpose: 'verified', ref_id: TC.state.me.id, amount_rwf: s.price_rwf, title: 'TopChat Verified — 30 days' }); if (ok) TC.nav('/verified', true); };
    box.replaceChildren(TC.pageHead ? TC.pageHead('Get verified', { fallback: '/settings' }) : h('h2', {}, 'Get verified'), status,
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Earn it for free'), h('p', { class: 'muted small' }, 'Reach all three and your blue tick appears automatically.'), bar('Followers', s.progress.followers), bar('Posts', s.progress.posts), bar('Likes', s.progress.likes)),
      s.blocked ? h('div', { class: 'card err' }, 'Verification is not available for this account.') : h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Or subscribe'), h('p', { class: 'muted small' }, `$${s.price_usd} per month${s.price_rwf ? ' (≈ RWF ' + TC.fmt.num(s.price_rwf) + ')' : ''}. ${s.note} Renew each month to keep the tick; we remind you before it ends.`),
        s.can_pay ? pay : h('p', { class: 'notice' }, 'The subscription is not available yet: the administrator must set the exchange rate (FX_RWF_PER_USD) so the price can be charged.')));
  });
  // New chat: search people and open a conversation
  TC.newChat = () => {
    const res = h('div', { class: 'sharelist' }); const e = h('div', { class: 'err' }); let timer;
    const q = h('input', { class: 'input', placeholder: 'Search people', 'aria-label': 'Search people', autofocus: true, oninput: () => { clearTimeout(timer); const s = q.value.trim(); if (s.length < 2) { sugg(); return; } timer = setTimeout(async () => { try { const r = await TC.api.get('/api/search?q=' + encodeURIComponent(s)); show(r.users || []); } catch (x) { e.textContent = x.message; } }, 250); } });
    const show = (users) => res.replaceChildren(...(users.length ? users.map((u) => h('button', { class: 'sharerow', type: 'button', onclick: () => { m.close(); TC.messenger.openWith(u.username, (cid) => { if (location.pathname.startsWith('/messages')) TC.nav('/messages/' + cid); }); } }, avatar(u, 36), h('span', { class: 'grow', style: 'text-align:left' }, h('b', {}, u.username, TC.vtick(u)), h('div', { class: 'muted small' }, u.username))) ) : [h('p', { class: 'muted small' }, 'No one found.')]));
    const sugg = () => load().then((r) => show(r.suggestions)).catch(() => res.replaceChildren());
    const m = TC.modal('New chat', h('div', {}, q, res, e, h('p', { class: 'muted small' }, 'Type a name or username. You can also pick someone from the suggestions.'))); sugg(); return m;
  };
})();
