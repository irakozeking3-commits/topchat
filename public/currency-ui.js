// Display currency. Amounts are stored in RWF; everything the user sees and types is converted to the currency they chose.
(() => {
  const { h } = TC; const KEY = 'tc_cur'; let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { data = null; }
  const by = () => Object.fromEntries(((data && data.currencies) || []).map((c) => [c.code, c]));
  const code = () => (data && by()[data.mine] ? data.mine : 'USD'); // RWF is shown only to people who chose it
  const cur = () => by()[code()] || { code: 'USD', decimals: 2, per_rwf: 1 / 1450, symbol: '$' };
  const round = (x, d) => { const m = Math.pow(10, d); return Math.round(x * m) / m; };
  const fromRwf = (n) => round(Number(n || 0) * cur().per_rwf, cur().decimals);
  const toRwf = (x) => Math.max(0, Math.round(Number(x || 0) / cur().per_rwf));
  const lang = () => (TC.i18n && TC.i18n.lang) || undefined;
  const fmt = (n) => {
    const c = cur(); const v = Number(n || 0) * c.per_rwf;
    if (c.code === 'RWF') return 'RWF ' + Math.round(v).toLocaleString('en-US');
    try { return new Intl.NumberFormat(lang(), { style: 'currency', currency: c.code, currencyDisplay: 'narrowSymbol', minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals }).format(v); }
    catch { return c.code + ' ' + v.toLocaleString('en-US', { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals }); }
  };
  // Server messages are written as "RWF 1,234"; show them in the user's currency.
  const localize = (s) => (typeof s === 'string' && code() !== 'RWF' ? s.replace(/RWF\s?(\d[\d,]*)/g, (m, n) => fmt(Number(n.replace(/,/g, '')))) : s);
  TC.cur = { code, symbol: () => cur().symbol, decimals: () => cur().decimals, fromRwf, toRwf, fmt, localize, list: () => (data && data.currencies) || [], info: () => data };
  TC.fmt.rwf = fmt;
  const save = (d) => { data = d; try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* ignore */ } };
  async function load() {
    try { const hadData = !!data; const d = await TC.api.get('/api/currency'); const before = code(); const guest = (() => { try { return localStorage.getItem('tc_cur_guest'); } catch { return null; } })();
      if (!TC.state.me && guest && d.currencies.some((c) => c.code === guest)) d.mine = guest; save(d); if ((before !== code() || !hadData) && TC.refreshPage) TC.refreshPage(); } catch { /* keep the cached table */ }
  }
  async function choose(c) {
    if (TC.state.me) { const d = await TC.api.put('/api/me/currency', { currency: c }); save(d); } else { try { localStorage.setItem('tc_cur_guest', c); } catch { /* ignore */ } save({ ...data, mine: c }); }
    if (TC.refreshPage) TC.refreshPage(); else location.reload();
  }
  TC.cur.choose = choose;
  // value typed by the user -> RWF; an untouched field keeps the exact stored RWF amount (no rounding drift)
  TC.cur.parse = (value, origRwf) => (origRwf != null && origRwf !== '' && String(value) === String(fromRwf(origRwf)) ? Number(origRwf) : toRwf(value));
  TC.cur.unit = () => code();
  // Never re-render before the app has finished starting (the profile is not known yet, which would bounce a signed-in person to the login page).
  TC.refreshPage = () => { if (TC.booted) TC.render(); };
  // <select> for Settings and headers
  TC.curSelect = (onDone) => { const s = h('select', { class: 'input', 'aria-label': 'Currency' }, TC.cur.list().map((c) => h('option', { value: c.code, selected: c.code === code() }, c.code + ' — ' + c.name)));
    s.onchange = async () => { try { await choose(s.value); if (onDone) onDone(); } catch (e) { TC.toast(e.message || 'Could not change currency'); } }; return s; };
  TC.curCard = () => { const info = data; const note = h('div', { class: 'muted small' }, 'Every price, balance and payment amount is shown in this currency, and amounts you type (prices, offers, withdrawals) are entered in it. Rates are ' + (info && info.source === 'live' ? 'updated automatically' : 'approximate') + '; the platform settles in RWF and each payment provider charges in its own currency.');
    return h('div', { class: 'card', style: 'margin-top:14px' }, h('b', {}, 'Currency'), TC.cur.list().length ? TC.curSelect() : h('div', { class: 'muted small' }, 'Loading…'), note); };
  // wrap toast so amounts inside messages follow the chosen currency
  if (TC.toast) { const t = TC.toast; TC.toast = (m, ...r) => t(localize(m), ...r); }
  load(); const t = setInterval(() => { if (TC.state.me && !TC.__curLoaded) { TC.__curLoaded = true; load(); clearInterval(t); } }, 1500); setTimeout(() => clearInterval(t), 60000);
})();
