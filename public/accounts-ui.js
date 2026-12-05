'use strict';
/* Switch account (v1.7). Remembers ONLY username / name / avatar of accounts used in this browser (localStorage).
   Passwords and session tokens are never stored: switching signs out and opens the login page with the username filled in. */
(function () {
  const { h, avatar, toast } = TC; const KEY = 'tc_accounts';
  const read = () => { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.filter((x) => x && typeof x.username === 'string').slice(0, 8) : []; } catch { return []; } };
  const write = (a) => { try { localStorage.setItem(KEY, JSON.stringify(a.slice(0, 8))); } catch { /* storage blocked */ } };
  function remember(me) {
    if (!me || !me.username) return; const a = read(); const cur = { username: me.username, full_name: me.full_name || '', avatar_url: me.avatar_url || null };
    const i = a.findIndex((x) => x.username === me.username); if (i >= 0 && JSON.stringify(a[i]) === JSON.stringify(cur)) return;
    if (i >= 0) a.splice(i, 1); a.unshift(cur); write(a);
  }
  TC.switchAccount = () => {
    const me = TC.state.me; if (me) remember(me);
    const body = h('div', {}); let m;
    const draw = () => { const list = read(); body.replaceChildren(
      ...list.map((a) => { const isMe = me && a.username === me.username;
        return h('div', { class: 'conv', style: 'align-items:center' },
          h('button', { class: 'row grow', type: 'button', style: 'text-align:start;gap:10px;background:none;border:0;color:inherit;cursor:pointer', 'aria-label': isMe ? a.username + ' (current account)' : 'Switch to ' + a.username,
            onclick: () => { if (isMe) return m.close(); m.close(); go(a.username); } }, avatar(a, 'sm'), h('div', { class: 'meta' }, h('div', { class: 'nm', 'data-notranslate': '' }, a.username), h('div', { class: 'pv', 'data-notranslate': '' }, a.full_name || ''))),
          isMe ? h('span', { class: 'pill' }, 'Current') : h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Remove ' + a.username, onclick: () => { write(read().filter((x) => x.username !== a.username)); draw(); } }, '✕')); }),
      h('button', { class: 'btn', type: 'button', style: 'width:100%;margin-top:10px', onclick: () => { m.close(); go(''); } }, 'Log in to another account'),
      h('p', { class: 'muted small' }, 'For your security TopChat never saves passwords here. You will be asked for the password of the account you switch to.')); };
    m = TC.modal('Switch account', body); draw();
  };
  function go(username) {
    const next = '/login' + (username ? '?u=' + encodeURIComponent(username) : '');
    if (TC.state.me && TC.logout) { TC.logout(next); } else TC.nav(next);
  }
  // prefill the login form from ?u=
  function prefill() {
    if (location.pathname !== '/login') return; const u = new URLSearchParams(location.search).get('u'); if (!u) return;
    let n = 0; const t = setInterval(() => { const inp = document.querySelector('input[aria-label="Username or email"]'); if (inp || ++n > 20) { clearInterval(t); if (!inp) return; inp.value = u; inp.dispatchEvent(new Event('input', { bubbles: true })); const pw = document.getElementById('f_password'); pw && pw.focus(); } }, 100);
  }
  document.addEventListener('tc:navigated', () => { if (TC.state.me) remember(TC.state.me); prefill(); });
})();
