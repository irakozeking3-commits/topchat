/* Email verification page, Google / phone sign-in buttons, phone sign-up, and the account contact card in Settings. */
(() => {
  const TC = window.TC; const { h } = TC;
  const providers = () => (providers.p ||= TC.api.get('/api/auth/providers').catch(() => ({ google: false, phone: false, email_verification: false })));
  // buttons shown under the login / sign-up forms; only configured methods appear
  TC.providerButtons = () => {
    const box = h('div', { class: 'prov', style: 'display:grid;gap:8px;margin-top:12px' });
    const err = new URLSearchParams(location.search).get('error'); if (err) box.append(h('div', { class: 'err', role: 'alert' }, err));
    providers().then((p) => {
      if (p.google) box.append(h('a', { class: 'btn', href: '/api/auth/google/start', style: 'text-align:center' }, 'Continue with Google'));
      if (p.phone) box.append(TC.link('/signup?m=phone', { class: 'btn', style: 'text-align:center' }, 'Sign up with a phone number'));
    });
    return box;
  };
  TC.addPage(/^\/verify-email$/, { title: 'Verify email' }, async (root) => {
    const token = new URLSearchParams(location.search).get('token') || ''; const out = h('p', {}, 'Verifying…');
    root.append(h('div', { class: 'authwrap' }, h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'Email verification'), out, TC.link(TC.state.me ? '/home' : '/login', { class: 'btn primary' }, TC.state.me ? 'Go to Home' : 'Log in'))));
    try { await TC.api.post('/api/auth/verify-email', { token }); out.textContent = 'Your email address is verified. Thank you!'; if (TC.state.me) TC.state.me.email_verified = true; } catch (e) { out.className = 'err'; out.textContent = e.message; }
  });
  const countrySel = () => { const sel = h('select', { class: 'input', 'aria-label': 'Country code', style: 'max-width:170px' }, h('option', { value: '+250' }, 'Rwanda (+250)')); TC.loadCountries().then((m) => sel.replaceChildren(...m.countries.map((c) => h('option', { value: c.dial }, `${c.flag} ${c.name} (${c.dial})`)))); return sel; };
  const fullPhone = (cc, num) => cc + String(num).replace(/\D/g, '').replace(/^0+/, '');
  TC.addPage(/^\/signup\/phone$/, { title: 'Sign up' }, () => TC.nav('/signup?m=phone', true));
  // Settings card: email verification + phone
  TC.contactCard = () => {
    const me = TC.state.me; const box = h('div', { class: 'card' }); const msg = h('div', { class: 'small', 'aria-live': 'polite' });
    providers().then((p) => {
      const rows = [h('h3', { style: 'margin-top:0' }, 'Email & phone')];
      rows.push(h('p', { class: 'small' }, me.email ? ['Email: ', h('b', {}, me.email), ' — ', me.email_verified ? 'verified' : 'not verified'] : 'No email on this account.'));
      if (me.email && !me.email_verified) { const b = h('button', { class: 'btn sm', type: 'button' }, 'Send verification email'); b.onclick = () => TC.withBusy(b, async () => { try { await TC.api.post('/api/auth/verify-email/send'); msg.textContent = 'Verification email sent. Check your inbox.'; } catch (e) { msg.textContent = e.message; } }, 'Sending…'); rows.push(b); }
      rows.push(h('p', { class: 'small' }, me.phone ? ['Phone: ', h('b', {}, me.phone), me.phone_verified ? ' — verified (you can log in with it)' : ' — not verified'] : 'No phone number added.'));
      if (p.phone) { const cc = countrySel(), num = h('input', { class: 'input', type: 'tel', placeholder: 'Phone number' }), code = h('input', { class: 'input', placeholder: 'SMS code', inputmode: 'numeric', style: 'max-width:140px' });
        const s = h('button', { class: 'btn sm', type: 'button' }, 'Send code'), v = h('button', { class: 'btn sm primary', type: 'button' }, 'Verify');
        s.onclick = () => TC.withBusy(s, async () => { try { await TC.api.post('/api/me/phone/start', { phone: fullPhone(cc.value, num.value) }); msg.textContent = 'Code sent.'; } catch (e) { msg.textContent = e.message; } }, 'Sending…');
        v.onclick = () => TC.withBusy(v, async () => { try { const r = await TC.api.post('/api/me/phone/verify', { phone: fullPhone(cc.value, num.value), code: code.value.trim() }); me.phone = r.phone; me.phone_verified = true; msg.textContent = 'Phone verified.'; } catch (e) { msg.textContent = e.message; } }, 'Checking…');
        rows.push(h('div', { class: 'row', style: 'flex-wrap:wrap' }, cc, num, s), h('div', { class: 'row', style: 'margin-top:8px' }, code, v)); }
      else rows.push(h('p', { class: 'muted small' }, 'Phone verification is not set up on this server (administrator: see TWILIO_* in the setup guide).'));
      rows.push(msg); box.replaceChildren(...rows); });
    return box;
  };
})();
