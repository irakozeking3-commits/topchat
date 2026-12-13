'use strict';
// Display currency. Money is stored and settled in RWF; each user picks a currency and sees (and types) every amount in it.
// Rates: refreshed from a free public source (open.er-api.com) every 6 hours when the server can reach it, otherwise the last stored
// rates, otherwise the built-in indicative table below. FX_RWF_PER_USD (if set) always decides the RWF rate so it matches payments.
// The operator can pin any rate with the platform setting fx_overrides, e.g. {"KES":129.5}. Payments are still charged by each provider in its own currency.
// [code, name, symbol, decimals, indicative units per 1 USD]
const LIST = [
  ['RWF', 'Rwandan franc', 'RWF', 0, 1450], ['USD', 'US dollar', '$', 2, 1], ['EUR', 'Euro', '€', 2, 0.92], ['GBP', 'British pound', '£', 2, 0.78],
  ['KES', 'Kenyan shilling', 'KSh', 2, 129], ['UGX', 'Ugandan shilling', 'USh', 0, 3650], ['TZS', 'Tanzanian shilling', 'TSh', 0, 2600], ['BIF', 'Burundian franc', 'FBu', 0, 2950],
  ['CDF', 'Congolese franc', 'FC', 2, 2800], ['ETB', 'Ethiopian birr', 'Br', 2, 125], ['NGN', 'Nigerian naira', '₦', 2, 1550], ['GHS', 'Ghanaian cedi', 'GH₵', 2, 15],
  ['ZAR', 'South African rand', 'R', 2, 18], ['XOF', 'West African CFA franc', 'CFA', 0, 600], ['XAF', 'Central African CFA franc', 'FCFA', 0, 600], ['MAD', 'Moroccan dirham', 'MAD', 2, 10],
  ['EGP', 'Egyptian pound', 'E£', 2, 49], ['ZMW', 'Zambian kwacha', 'ZK', 2, 26], ['MWK', 'Malawian kwacha', 'MK', 2, 1750], ['AOA', 'Angolan kwanza', 'Kz', 2, 920],
  ['MZN', 'Mozambican metical', 'MT', 2, 64], ['INR', 'Indian rupee', '₹', 2, 84], ['CNY', 'Chinese yuan', '¥', 2, 7.2], ['JPY', 'Japanese yen', '¥', 0, 150],
  ['KRW', 'South Korean won', '₩', 0, 1380], ['AED', 'UAE dirham', 'AED', 2, 3.6725], ['SAR', 'Saudi riyal', 'SAR', 2, 3.75], ['QAR', 'Qatari riyal', 'QAR', 2, 3.64],
  ['TRY', 'Turkish lira', '₺', 2, 34], ['RUB', 'Russian ruble', '₽', 2, 95], ['BRL', 'Brazilian real', 'R$', 2, 5.6], ['MXN', 'Mexican peso', 'MX$', 2, 19.5],
  ['CAD', 'Canadian dollar', 'CA$', 2, 1.38], ['AUD', 'Australian dollar', 'A$', 2, 1.52], ['NZD', 'New Zealand dollar', 'NZ$', 2, 1.67], ['CHF', 'Swiss franc', 'CHF', 2, 0.88],
  ['SEK', 'Swedish krona', 'kr', 2, 10.5], ['NOK', 'Norwegian krone', 'kr', 2, 10.8], ['DKK', 'Danish krone', 'kr', 2, 6.9], ['PLN', 'Polish złoty', 'zł', 2, 4],
  ['SGD', 'Singapore dollar', 'S$', 2, 1.34], ['HKD', 'Hong Kong dollar', 'HK$', 2, 7.8], ['MYR', 'Malaysian ringgit', 'RM', 2, 4.4], ['IDR', 'Indonesian rupiah', 'Rp', 0, 15800],
  ['THB', 'Thai baht', '฿', 2, 35], ['PHP', 'Philippine peso', '₱', 2, 57], ['PKR', 'Pakistani rupee', 'Rs', 2, 278], ['BDT', 'Bangladeshi taka', '৳', 2, 120],
  ['ILS', 'Israeli shekel', '₪', 2, 3.7], ['UAH', 'Ukrainian hryvnia', '₴', 2, 41],
];
module.exports = (kit) => {
  const { route, db, bad, HttpError } = kit; const env = process.env;
  const codes = new Set(LIST.map((x) => x[0]));
  const getSetting = (k, d = '') => { try { const r = db.prepare('SELECT value FROM platform_settings WHERE key=?').get(k); return r ? r.value : d; } catch { return d; } };
  const putSetting = (k, v) => db.prepare('INSERT INTO platform_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
  function table() { // units per 1 USD
    const t = Object.fromEntries(LIST.map((x) => [x[0], x[4]])); let at = 0, source = 'indicative';
    try { const s = JSON.parse(getSetting('fx_rates', '{}')); if (s && s.rates) { for (const k of Object.keys(t)) if (Number(s.rates[k]) > 0) t[k] = Number(s.rates[k]); at = s.at || 0; source = 'live'; } } catch { /* use fallback */ }
    try { const o = JSON.parse(getSetting('fx_overrides', '{}')); for (const k of Object.keys(o || {})) if (codes.has(k) && Number(o[k]) > 0) t[k] = Number(o[k]); } catch { /* ignore */ }
    if (Number(env.FX_RWF_PER_USD) > 0) t.RWF = Number(env.FX_RWF_PER_USD);
    t.USD = 1; return { t, at, source };
  }
  const payload = (mine) => { const { t, at, source } = table(); return { base: 'RWF', updated_at: at, source, mine: codes.has(mine) ? mine : 'USD', // nobody sees RWF unless they chose it
    currencies: LIST.map((x) => ({ code: x[0], name: x[1], symbol: x[2], decimals: x[3], per_rwf: t[x[0]] / t.RWF })) }; };
  kit.currency = { list: LIST.map((x) => x[0]), fromRwf: (rwf, code) => { const { t } = table(); return Number(rwf) * t[code] / t.RWF; }, table };
  // Text written by the server ("... RWF 1,234 ...") shown in the reader's own currency (only RWF-choosers see RWF)
  kit.currency.localize = (userId, text) => {
    if (typeof text !== 'string' || !text.includes('RWF')) return text;
    let code = 'USD'; try { const r = db.prepare('SELECT currency FROM users WHERE id=?').get(userId); if (r && codes.has(r.currency)) code = r.currency; } catch { /* default */ }
    if (code === 'RWF') return text; const meta = LIST.find((x) => x[0] === code); const { t } = table();
    return text.replace(/RWF\s?(\d[\d,]*)/g, (m, n) => { const v = Number(n.replace(/,/g, '')) * t[code] / t.RWF; try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', minimumFractionDigits: meta[3], maximumFractionDigits: meta[3] }).format(v); } catch { return code + ' ' + v.toFixed(meta[3]); } });
  };
  route('GET', '/api/currency', { auth: false }, (c) => { let mine = null; if (c.user) { try { mine = db.prepare('SELECT currency FROM users WHERE id=?').get(c.user.id).currency; } catch { /* none */ } } return payload(mine); });
  route('PUT', '/api/me/currency', (c) => {
    const code = String(c.body.currency || '').toUpperCase(); if (!codes.has(code)) throw bad('Choose a currency from the list.');
    db.prepare('UPDATE users SET currency=? WHERE id=?').run(code, c.user.id); return payload(code);
  });
  async function refresh() {
    if (env.FX_REFRESH === 'off') return;
    try {
      const r = await fetch(env.FX_RATES_URL || 'https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); if (!j || !j.rates || !(Number(j.rates.EUR) > 0)) throw new Error('unexpected response');
      const keep = {}; for (const x of LIST) if (Number(j.rates[x[0]]) > 0) keep[x[0]] = Number(j.rates[x[0]]);
      putSetting('fx_rates', JSON.stringify({ at: Math.floor(Date.now() / 1000), source: 'open.er-api.com', rates: keep }));
    } catch (e) { console.warn('currency rates refresh failed (keeping the last known rates):', e.message); }
  }
  kit.currency.refresh = refresh;
  if (!env.NODE_TEST && env.NODE_ENV !== 'test') { setTimeout(() => refresh(), 8000).unref(); setInterval(() => refresh(), 6 * 3600e3).unref(); }
};
