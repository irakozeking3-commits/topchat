'use strict';
/* Sign-up: full name first, then username (live availability + suggestions), email OR phone (searchable country picker with flag + dial code),
   gender, birth year + month, password. Country decides the minimum age (checked again on the server). */
(() => {
  const TC = window.TC; const { h } = TC;
  let countriesP; const countries = () => (countriesP ||= TC.api.get('/api/countries').catch((e) => { countriesP = null; throw e; }));
  // Searchable country picker (flag + name + dial code). Returns { el, get(), set(code) }.
  function countryPicker(list, onChange, opts = {}) {
    let sel = null; const btn = h('button', { type: 'button', class: 'input cpick-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }, 'Select country');
    const search = h('input', { class: 'input', placeholder: 'Search country or code', 'aria-label': 'Search countries', autocomplete: 'off' }); const ul = h('div', { class: 'cpick-list', role: 'listbox' });
    const pop = h('div', { class: 'cpick-pop', hidden: true }, search, ul); const el = h('div', { class: 'cpick' }, btn, pop);
    const paint = () => { const q = search.value.trim().toLowerCase().replace(/^\+/, ''); const rows = list.filter((c) => !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q || c.dial.slice(1).startsWith(q));
      ul.replaceChildren(...rows.slice(0, 80).map((c) => h('button', { type: 'button', role: 'option', class: 'cpick-opt', onclick: () => set(c.code, true) }, h('span', { class: 'cflag' }, c.flag), h('span', { class: 'grow' }, c.name), h('span', { class: 'muted' }, opts.showDial === false ? '' : c.dial))));
      if (!rows.length) ul.replaceChildren(h('div', { class: 'muted small', style: 'padding:8px' }, 'No match')); };
    const close = () => { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', away, true); };
    const away = (e) => { if (!el.contains(e.target)) close(); };
    btn.onclick = () => { if (!pop.hidden) return close(); pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); search.value = ''; paint(); search.focus(); setTimeout(() => document.addEventListener('click', away, true)); };
    search.oninput = paint; search.onkeydown = (e) => { if (e.key === 'Escape') { close(); btn.focus(); } if (e.key === 'Enter') { e.preventDefault(); const f = ul.querySelector('.cpick-opt'); if (f) f.click(); } };
    function set(code, user) { const c = list.find((x) => x.code === code); if (!c) return; sel = c; btn.replaceChildren(h('span', { class: 'cflag' }, c.flag), ' ' + c.name + (opts.showDial === false ? '' : ' (' + c.dial + ')')); close(); if (onChange) onChange(c, user); }
    return { el, get: () => sel, set };
  }
  TC.countryPicker = countryPicker; TC.loadCountries = countries;
  // Login / reset field: "Username or email" OR "Phone number" with a searchable country picker (flag + name) so nobody types +code.
  // Contains a hidden input named `name` holding the final identifier (username/email, or +<dial><digits>).
  TC.identifierField = (name = 'identifier', label = 'Username, email or phone') => {
    let mode = 'text'; const hid = h('input', { type: 'hidden', name }); const err = h('div', { class: 'small', style: 'color:var(--red,#ef4444)' });
    const text = h('input', { class: 'input', type: 'text', required: true, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Username or email' });
    const num = h('input', { class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'tel-national', placeholder: 'Phone number', 'aria-label': 'Phone number' });
    const dial = h('span', { class: 'input dialtag' }, '+—'); const holder = h('div', { class: 'cpick-holder' }); let picker = null;
    const phoneRow = h('div', { hidden: true }, holder, h('div', { class: 'row', style: 'gap:6px;flex-wrap:nowrap;margin-top:6px' }, dial, num));
    const sync = () => { if (mode === 'text') hid.value = text.value.trim(); else { const c = picker && picker.get(); hid.value = c ? c.dial + String(num.value).replace(/\D/g, '').replace(/^0+/, '') : ''; } };
    text.oninput = num.oninput = sync;
    const tabs = h('div', { class: 'row', role: 'tablist', style: 'gap:8px;margin-bottom:8px' }); const paintTabs = () => tabs.replaceChildren(...[['text', 'Username or email'], ['phone', 'Phone number']].map(([m, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === m), class: 'btn sm' + (mode === m ? ' primary' : ''), onclick: () => { mode = m; apply(); } }, t)));
    const apply = () => { text.hidden = mode !== 'text'; phoneRow.hidden = mode !== 'phone'; text.required = mode === 'text'; num.required = mode === 'phone'; paintTabs(); sync(); (mode === 'text' ? text : num).focus?.(); };
    countries().then((meta) => {
      picker = countryPicker(meta.countries, (c) => { dial.textContent = c.dial; sync(); });
      holder.append(picker.el); const pre = '';
      const guess = (navigator.language || '').split('-')[1]; const code = [pre, guess && guess.toUpperCase(), 'RW'].find((c) => c && meta.countries.some((x) => x.code === c)); if (code) picker.set(code);
    }).catch(() => { holder.append(h('div', { class: 'small muted' }, 'Could not load the country list.')); });
    paintTabs();
    return h('div', { class: 'field' }, h('label', {}, label), tabs, text, phoneRow, hid, err);
  };


  async function signupPage(root) {
    const meta = await countries(); const list = meta.countries; const params = new URLSearchParams(location.search);
    let method = params.get('m') === 'phone' ? 'phone' : 'email'; let otpSent = false;
    const err = h('div', { class: 'err', role: 'alert' });
    const fld = (label, el, hint) => h('div', { class: 'field' }, h('label', {}, label), el, hint || null);
    const full = h('input', { class: 'input', name: 'full_name', required: true, maxlength: 50, autocomplete: 'name' });
    const un = h('input', { class: 'input', name: 'username', required: true, maxlength: 24, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
    const unNote = h('div', { class: 'small', 'aria-live': 'polite' }); const sugg = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:6px' });
    const email = h('input', { class: 'input', type: 'email', autocomplete: 'email' });
    const num = h('input', { class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'tel-national', placeholder: 'Phone number' });
    const dialTag = h('span', { class: 'input dialtag' }, '+—');
    const code = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: 'SMS code', maxlength: 10 });
    const sendBtn = h('button', { type: 'button', class: 'btn' }, 'Send code');
    const gender = h('select', { class: 'input', name: 'gender', required: true }, h('option', { value: '' }, 'Select gender'), ...meta.genders.map((g) => h('option', { value: g }, ({ male: 'Male', female: 'Female', non_binary: 'Non-binary', prefer_not_to_say: 'Prefer not to say' })[g])));
    const thisYear = new Date().getFullYear();
    const year = h('select', { class: 'input', required: true, 'aria-label': 'Birth year' }, h('option', { value: '' }, 'Year'), ...Array.from({ length: 105 }, (_, i) => h('option', { value: String(thisYear - i) }, String(thisYear - i))));
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const month = h('select', { class: 'input', required: true, 'aria-label': 'Birth month' }, h('option', { value: '' }, 'Month'), ...MONTHS.map((m, i) => h('option', { value: String(i + 1) }, m)));
    const ageNote = h('div', { class: 'small muted' });
    const pw = h('input', { class: 'input', type: 'password', name: 'password', required: true, minlength: 8, autocomplete: 'new-password' }); const pw2 = h('input', { class: 'input', type: 'password', required: true, autocomplete: 'new-password' });
    const terms = h('input', { type: 'checkbox', required: true });
    let picker; const updateAge = () => { const c = picker && picker.get(); ageNote.textContent = c ? `Minimum age in ${c.name}: ${c.min_age}.` : ''; };
    picker = countryPicker(list, (c) => { dialTag.textContent = c.dial; updateAge(); });
    const guess = (navigator.language || '').split('-')[1]; if (guess && list.some((c) => c.code === guess.toUpperCase())) picker.set(guess.toUpperCase());
    // live username availability + suggestions
    let tm, seq = 0; const showSugg = (arr) => sugg.replaceChildren(...arr.map((s) => h('button', { type: 'button', class: 'chip', onclick: () => { un.value = s; check(); } }, s)));
    const check = async () => { const v = un.value.trim(); const my = ++seq; sugg.replaceChildren(); if (v.length < 3) { unNote.textContent = ''; return; }
      try { const r = await TC.api.get(`/api/username-available?u=${encodeURIComponent(v)}&n=${encodeURIComponent(full.value)}`); if (my !== seq) return; unNote.textContent = r.available ? '✓ Available' : r.reason; unNote.style.color = r.available ? 'var(--green,#22c55e)' : 'var(--red,#ef4444)'; showSugg(r.suggestions || []); } catch { /* ignore */ } };
    un.oninput = () => { clearTimeout(tm); tm = setTimeout(check, 350); };
    const emailBox = fld('Email', email); const phoneBox = fld('Phone number', h('div', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' }, dialTag, num, meta.phone_verification ? sendBtn : null), meta.phone_verification ? null : h('div', { class: 'small muted' }, 'Your number is saved without an SMS check because SMS verification is not enabled on this server.'));
    const codeBox = meta.phone_verification ? fld('SMS code', code) : null;
    const tabs = h('div', { class: 'row', role: 'tablist', style: 'gap:8px;margin-bottom:12px' });
    const apply = () => { emailBox.hidden = method !== 'email'; phoneBox.hidden = method !== 'phone'; if (codeBox) codeBox.hidden = method !== 'phone'; email.required = method === 'email'; num.required = method === 'phone';
      tabs.replaceChildren(...['email', 'phone'].map((m) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(method === m), class: 'btn sm' + (method === m ? ' primary' : ''), onclick: () => { method = m; apply(); } }, m === 'email' ? 'Email' : 'Phone'))); };
    const phoneFull = () => { const c = picker.get(); return c ? c.dial + String(num.value).replace(/\D/g, '').replace(/^0+/, '') : ''; };
    sendBtn.onclick = async () => { err.textContent = ''; if (!picker.get()) { err.textContent = 'Select your country first.'; return; } sendBtn.disabled = true; try { await TC.api.post('/api/auth/phone/start', { phone: phoneFull() }); otpSent = true; TC.toast('Code sent'); } catch (e) { err.textContent = e.message; } sendBtn.disabled = false; };
    const btn = h('button', { class: 'btn primary', style: 'width:100%', type: 'submit' }, 'Create account'); let busy = false;
    const form = h('form', { onsubmit: async (ev) => {
      ev.preventDefault(); if (busy) return; err.textContent = '';
      if (pw.value !== pw2.value) { err.textContent = 'Passwords do not match.'; return; } if (!picker.get()) { err.textContent = 'Select your country.'; return; }
      busy = true; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); TC.busy.show('Creating your account…', { untilNav: true });
      try {
        const body = { method, full_name: full.value.trim(), username: un.value.trim(), country: picker.get().code, gender: gender.value, birth_year: Number(year.value), birth_month: Number(month.value), password: pw.value, password_confirm: pw2.value, accept_terms: terms.checked, language: (TC.i18n && TC.i18n.lang) || 'en' };
        if (method === 'email') body.email = email.value.trim(); else { body.phone = phoneFull(); if (meta.phone_verification) body.code = code.value.trim(); }
        const r = await TC.api.post('/api/auth/signup', body); TC.state.me = r.user; TC.applyPrefs(); TC.nav('/home', true);
      } catch (e) { err.textContent = e.message; if (e.data && e.data.suggestions) showSugg(e.data.suggestions); TC.busy.hide(); busy = false; btn.disabled = false; btn.removeAttribute('aria-busy'); }
    } }, tabs, fld('Full name', full), fld('Username', un, h('div', {}, unNote, sugg)), emailBox, fld('Country', picker.el, ageNote), phoneBox, codeBox,
      fld('Gender', gender), fld('Date of birth', h('div', { class: 'row', style: 'gap:8px' }, month, year), h('div', { class: 'small muted' }, 'Only year and month are collected. Your age is never shown publicly.')),
      fld('Password (8+ characters)', pw), fld('Confirm password', pw2),
      h('label', { class: 'check', style: 'margin-bottom:14px' }, terms, h('span', {}, 'I accept the ', TC.link('/terms', { style: 'text-decoration:underline' }, 'Terms & Policies'), ' and ', TC.link('/privacy', { style: 'text-decoration:underline' }, 'Privacy Policy'))), err, btn);
    apply(); updateAge();
    root.append(h('div', { class: 'authwrap' }, h('div', { class: 'card' }, TC.i18n && TC.i18n.button ? h('div', { class: 'auth-lang', 'data-notranslate': '' }, TC.i18n.button()) : null, h('div', { class: 'brand', style: 'padding:0 0 14px' }, TC.logo(34), 'TopChat'), h('h2', { style: 'margin:0 0 16px' }, 'Create your account'), form,
      h('p', { class: 'small muted center' }, 'Already registered? ', TC.link('/login', { style: 'text-decoration:underline' }, 'Log in')), TC.providerButtons ? TC.providerButtons(true) : null)));
  }
  TC.signupPage = signupPage;
})();
