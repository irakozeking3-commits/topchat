'use strict';
/* Instagram-style follow UI: Follow / Follow back / Following (+ Unfollow confirm), followers & following lists with search. */
(() => {
  const TC = window.TC; const { h, avatar } = TC;
  const stateLabel = (u) => (u.is_following ? 'Following' : u.follows_me ? 'Follow back' : 'Follow');
  TC.confirmUnfollow = (p, onYes) => {
    const m = TC.modal('Unfollow', h('div', {}, h('p', {}, `Unfollow @${p.username}?`), h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end' },
      h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn danger', onclick: () => { m.close(); onYes(); } }, 'Unfollow'))));
  };
  // inline Follow / Follow back / Following button for any user-shaped object; Following asks before unfollowing
  function followBtn(u, onChange) {
    const b = h('button', { class: 'btn sm' + (u.is_following ? '' : ' primary'), type: 'button' }, stateLabel(u)); let busy = false;
    const paint = () => { b.textContent = stateLabel(u); b.classList.toggle('primary', !u.is_following); };
    const run = async (was) => { if (busy) return; busy = true; b.disabled = true; try { await (was ? TC.api.del : TC.api.post)('/api/users/' + encodeURIComponent(u.username) + '/follow'); u.is_following = !was; paint(); if (onChange) onChange(u); } catch (e) { TC.toast(e.message); } busy = false; b.disabled = false; };
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); if (u.is_following) TC.confirmUnfollow(u, () => run(true)); else run(false); };
    return b;
  }
  TC.followBtn = followBtn;
  // button on follow notifications: "Follow back" or "Following"
  TC.followBack = (n) => followBtn({ username: n.username, is_following: !!n.is_following, follows_me: n.follows_me !== false });
  TC.followList = (p, kind) => {
    const q = h('input', { class: 'input', type: 'search', placeholder: 'Search', 'aria-label': 'Search ' + kind }); const box = h('div', { style: 'max-height:55vh;overflow:auto;margin-top:10px' });
    const m = TC.modal(kind === 'followers' ? 'Followers' : 'Following', h('div', {}, q, box)); let seq = 0, tm;
    const row = (u) => {
      const right = []; if (!u.is_me) right.push(followBtn(u));
      if (kind === 'followers' && p.is_me && !u.is_me) { const rm = h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { await TC.api.del('/api/me/followers/' + encodeURIComponent(u.username)); r.remove(); TC.toast('Removed'); } catch (e) { TC.toast(e.message); } } }, 'Remove'); right.push(rm); }
      const r = h('div', { class: 'row', style: 'padding:8px 0;gap:10px' }, TC.link('/u/' + u.username, { onclick: () => m.close() }, avatar(u)), h('div', { class: 'grow', style: 'min-width:0' }, TC.link('/u/' + u.username, { onclick: () => m.close() }, h('b', {}, u.username, TC.vtick(u))), h('div', { class: 'muted small' }, u.full_name)), ...right); return r; };
    const load = async () => { const my = ++seq; box.replaceChildren(TC.skeleton ? TC.skeleton(1) : 'Loading…');
      try { const r = await TC.api.get(`/api/users/${encodeURIComponent(p.username)}/${kind}?q=${encodeURIComponent(q.value.trim())}`); if (my !== seq) return;
        box.replaceChildren(...(r.users.length ? r.users.map(row) : [h('p', { class: 'muted center' }, q.value ? 'No results' : kind === 'followers' ? 'No followers yet' : 'Not following anyone yet')])); }
      catch (e) { if (my === seq) box.replaceChildren(h('p', { class: 'err' }, e.message)); } };
    q.oninput = () => { clearTimeout(tm); tm = setTimeout(load, 250); }; load();
  };
})();
