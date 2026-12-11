'use strict';
// More ways to pay: PayPal, cards (Stripe Checkout), Flutterwave (cards / bank / M-Pesa / African mobile money) and manual bank transfer.
// Nothing is ever marked paid because the browser said so: hosted-checkout payments are verified with the provider's own API from the server
// (the poller re-checks every few seconds), and bank transfers are only confirmed by an administrator. Methods without keys are reported as "not configured".
module.exports = (kit) => {
  const { route, db, A, bad, notFound, forbidden, HttpError } = kit; const env = process.env; const crypto = require('node:crypto');
  const fx = () => Number(env.FX_RWF_PER_USD) || 0; // RWF per 1 USD; set by the operator (PayPal and Stripe do not support RWF)
  const usd = (rwf) => { const r = fx(); return r ? Math.ceil((rwf / r) * 100) / 100 : null; };
  const ppBase = () => (env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');
  const on = {
    paypal: () => !!(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && fx()), stripe: () => !!(env.STRIPE_SECRET_KEY && fx()), flutterwave: () => !!env.FLW_SECRET_KEY,
    bank: () => !!(env.BANK_ACCOUNT_NUMBER && env.BANK_ACCOUNT_NAME && env.BANK_NAME),
  };
  const flwCur = () => (env.FLW_CURRENCY || 'RWF').toUpperCase(); const flwRate = () => (flwCur() === 'RWF' ? 1 : Number(env.FLW_RWF_PER_UNIT) || 0);
  const labels = { paypal: 'PayPal', stripe: 'Credit / debit card', flutterwave: 'More ways to pay (mobile money, card, bank)', bank: 'Bank transfer' };
  const needs = { paypal: 'PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET and FX_RWF_PER_USD', stripe: 'STRIPE_SECRET_KEY and FX_RWF_PER_USD', flutterwave: 'FLW_SECRET_KEY', bank: 'BANK_NAME, BANK_ACCOUNT_NAME and BANK_ACCOUNT_NUMBER' };
  const prev = kit.features.payments; kit.features.payments = () => ({ ...prev(), paypal: on.paypal(), stripe: on.stripe(), flutterwave: on.flutterwave(), bank: on.bank() });
  const prevI = kit.integrations.payments; kit.integrations.payments = () => ({ ...prevI(), paypal: { configured: on.paypal(), env: env.PAYPAL_ENV === 'live' ? 'live' : 'sandbox' }, stripe: { configured: on.stripe() }, flutterwave: { configured: on.flutterwave(), currency: flwCur() }, bank: { configured: on.bank() }, fx_rwf_per_usd: fx() || null });

  const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined)).toString();
  // ----- PayPal (Orders v2) -----
  let ppTok = { t: '', exp: 0 };
  async function ppToken() { if (ppTok.exp > Date.now() + 30000) return ppTok.t; const r = await kit.payHttp(ppBase() + '/v1/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(env.PAYPAL_CLIENT_ID + ':' + env.PAYPAL_CLIENT_SECRET).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
    if (!r.ok || !r.json || !r.json.access_token) throw new HttpError(502, 'PayPal rejected our credentials.'); ppTok = { t: r.json.access_token, exp: Date.now() + (r.json.expires_in || 300) * 1000 }; return ppTok.t; }
  const ppHeaders = async () => ({ Authorization: 'Bearer ' + await ppToken(), 'Content-Type': 'application/json' });
  async function ppStart(p, info, req, amt) {
    const base = kit.baseUrl(req); const r = await kit.payHttp(ppBase() + '/v2/checkout/orders', { method: 'POST', headers: { ...(await ppHeaders()), 'PayPal-Request-Id': p.id }, body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ custom_id: p.id, description: String(info.description || 'Tokpat').slice(0, 120), amount: { currency_code: 'USD', value: amt.toFixed(2) } }], payment_source: { paypal: { experience_context: { return_url: `${base}/pay-return?p=${p.id}`, cancel_url: `${base}/pay-return?p=${p.id}&cancelled=1`, user_action: 'PAY_NOW', brand_name: 'Tokpat' } } } }) });
    const link = r.json && (r.json.links || []).find((l) => l.rel === 'payer-action' || l.rel === 'approve'); if (!r.ok || !link) throw new HttpError(502, 'PayPal could not start the payment' + (r.json && r.json.message ? ': ' + String(r.json.message).slice(0, 120) : '.'));
    return { ext_ref: r.json.id, ext_url: link.href };
  }
  async function ppStatus(p) {
    const h = await ppHeaders(); let r = await kit.payHttp(`${ppBase()}/v2/checkout/orders/${encodeURIComponent(p.ext_ref)}`, { headers: h }); if (!r.ok || !r.json) return { state: 'pending' };
    if (r.json.status === 'APPROVED') { r = await kit.payHttp(`${ppBase()}/v2/checkout/orders/${encodeURIComponent(p.ext_ref)}/capture`, { method: 'POST', headers: { ...h, 'PayPal-Request-Id': p.id + '-cap' }, body: '{}' }); if (!r.json) return { state: 'pending' }; }
    if (r.json.status === 'COMPLETED') { const cap = r.json.purchase_units && r.json.purchase_units[0] && r.json.purchase_units[0].payments && r.json.purchase_units[0].payments.captures && r.json.purchase_units[0].payments.captures[0];
      if (!cap || cap.status !== 'COMPLETED' || cap.amount.currency_code !== p.ext_currency || Number(cap.amount.value) < Number(p.ext_amount)) return { state: 'failed', reason: 'Paid amount did not match — contact support' }; return { state: 'success' }; }
    if (r.json.status === 'VOIDED') return { state: 'failed', reason: 'PayPal payment was cancelled' }; return { state: 'pending' };
  }
  // ----- Stripe Checkout -----
  const stripe = (path, opts = {}) => kit.payHttp('https://api.stripe.com' + path, { ...opts, headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded', ...(opts.headers || {}) } });
  async function stStart(p, info, req, amt) {
    const base = kit.baseUrl(req); const r = await stripe('/v1/checkout/sessions', { method: 'POST', headers: { 'Idempotency-Key': p.id }, body: form({ mode: 'payment', client_reference_id: p.id, success_url: `${base}/pay-return?p=${p.id}`, cancel_url: `${base}/pay-return?p=${p.id}&cancelled=1`, 'line_items[0][quantity]': 1, 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': Math.round(amt * 100), 'line_items[0][price_data][product_data][name]': String(info.description || 'Tokpat').slice(0, 120), 'metadata[payment_id]': p.id, expires_at: Math.floor(Date.now() / 1000) + 3600 }) });
    if (!r.ok || !r.json || !r.json.url) throw new HttpError(502, 'Stripe could not start the payment' + (r.json && r.json.error ? ': ' + String(r.json.error.message).slice(0, 120) : '.')); return { ext_ref: r.json.id, ext_url: r.json.url };
  }
  async function stStatus(p) {
    const r = await stripe('/v1/checkout/sessions/' + encodeURIComponent(p.ext_ref)); if (!r.ok || !r.json) return { state: 'pending' };
    if (r.json.payment_status === 'paid') return r.json.currency === 'usd' && r.json.amount_total >= Math.round(Number(p.ext_amount) * 100) ? { state: 'success' } : { state: 'failed', reason: 'Paid amount did not match — contact support' };
    if (r.json.status === 'expired') return { state: 'failed', reason: 'The card checkout expired' }; return { state: 'pending' };
  }
  // ----- Flutterwave (hosted checkout) -----
  async function flwStart(p, info, req, user) {
    const base = kit.baseUrl(req); const amt = Number(p.ext_amount); const em = db.prepare('SELECT email FROM users WHERE id=?').get(user.id);
    const r = await kit.payHttp('https://api.flutterwave.com/v3/payments', { method: 'POST', headers: { Authorization: 'Bearer ' + env.FLW_SECRET_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ tx_ref: p.id, amount: amt, currency: flwCur(), redirect_url: `${base}/pay-return?p=${p.id}`, customer: { email: em && em.email, name: user.full_name }, customizations: { title: 'Tokpat', description: String(info.description || '').slice(0, 100) } }) });
    if (!r.ok || !r.json || !r.json.data || !r.json.data.link) throw new HttpError(502, 'Flutterwave could not start the payment' + (r.json && r.json.message ? ': ' + String(r.json.message).slice(0, 120) : '.')); return { ext_ref: p.id, ext_url: r.json.data.link };
  }
  async function flwStatus(p) {
    const r = await kit.payHttp('https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=' + encodeURIComponent(p.id), { headers: { Authorization: 'Bearer ' + env.FLW_SECRET_KEY } }); const d = r.json && r.json.data; if (!r.ok || !d) return { state: 'pending' };
    if (d.status === 'successful') return d.currency === p.ext_currency && Number(d.amount) >= Number(p.ext_amount) ? { state: 'success' } : { state: 'failed', reason: 'Paid amount did not match — contact support' };
    if (d.status === 'failed' || d.status === 'cancelled') return { state: 'failed', reason: 'Payment was not completed' }; return { state: 'pending' };
  }
  kit.payProviders.paypal = { status: ppStatus, ttl: 3600 }; kit.payProviders.stripe = { status: stStatus, ttl: 3600 }; kit.payProviders.flutterwave = { status: flwStatus, ttl: 3600 }; kit.payProviders.bank = { ttl: 7 * 86400 };

  const bankInfo = (p) => ({ bank_name: env.BANK_NAME, account_name: env.BANK_ACCOUNT_NAME, account_number: env.BANK_ACCOUNT_NUMBER, swift: env.BANK_SWIFT || null, branch: env.BANK_BRANCH || null, instructions: env.BANK_INSTRUCTIONS || null, reference: 'TC-' + p.id.slice(0, 8).toUpperCase(), amount_rwf: p.amount_rwf, currency: p.currency });

  route('GET', '/api/payment-methods', () => ({
    methods: [{ id: 'mtn', label: 'MTN MoMo', kind: 'mobile', configured: kit.features.payments().mtn }, { id: 'airtel', label: 'Airtel Money', kind: 'mobile', configured: kit.features.payments().airtel },
      ...['paypal', 'stripe', 'flutterwave', 'bank'].map((id) => ({ id, label: labels[id], kind: id === 'bank' ? 'manual' : 'redirect', configured: on[id](), needs: on[id]() ? null : needs[id] }))],
    fx_rwf_per_usd: fx() || null, flutterwave_currency: flwCur() }));

  route('POST', '/api/payments/start', async (c) => {
    if (!A.rateLimit('pay:' + c.user.id, 12, 3600e3)) throw new HttpError(429, 'Too many payment attempts. Try again later.');
    const provider = String(c.body.provider || ''); if (!['paypal', 'stripe', 'flutterwave', 'bank'].includes(provider)) throw bad('Unknown payment method.');
    if (!on[provider]()) throw new HttpError(503, `${labels[provider]} is not configured on this server yet.`);
    const purpose = String(c.body.purpose || ''); const hook = kit.payables[purpose]; if (!hook) throw bad('Unknown payment purpose.'); const refId = kit.int(c.body.ref_id, 'reference');
    const info = hook.resolve(c.user, refId); if (db.prepare("SELECT 1 FROM payments WHERE purpose=? AND ref_id=? AND status='success'").get(purpose, refId)) throw new HttpError(409, 'This was already paid.');
    const pend = db.prepare("SELECT * FROM payments WHERE purpose=? AND ref_id=? AND status='pending' AND user_id=?").get(purpose, refId, c.user.id);
    if (pend) { if (pend.provider !== provider) throw new HttpError(409, `A ${labels[pend.provider] || pend.provider} payment for this is already in progress. Finish or wait for it to expire first.`); return { payment: kit.payPub(pend), bank: provider === 'bank' ? bankInfo(pend) : undefined, reused: true }; }
    let amt = null, extCur = null;
    if (provider === 'paypal' || provider === 'stripe') { amt = usd(info.amount_rwf); extCur = 'USD'; }
    if (provider === 'flutterwave') { extCur = flwCur(); if (extCur === 'RWF') amt = info.amount_rwf; else { const r = flwRate(); if (!r) throw new HttpError(503, 'Flutterwave currency conversion is not configured (FLW_RWF_PER_UNIT).'); amt = Math.ceil((info.amount_rwf / r) * 100) / 100; } }
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO payments(id,user_id,purpose,ref_id,provider,msisdn_last4,amount_rwf,currency,ext_amount,ext_currency) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, c.user.id, purpose, refId, provider, '', info.amount_rwf, 'RWF', amt === null ? null : String(amt), extCur);
    let p = db.prepare('SELECT * FROM payments WHERE id=?').get(id);
    try {
      if (provider === 'bank') return { payment: kit.payPub(p), bank: bankInfo(p), message: 'Transfer the exact amount using the reference below, then tell us your transfer reference.' };
      const ext = provider === 'paypal' ? await ppStart(p, info, c.req, amt) : provider === 'stripe' ? await stStart(p, info, c.req, amt) : await flwStart(p, info, c.req, c.user);
      db.prepare('UPDATE payments SET ext_ref=?, ext_url=? WHERE id=?').run(ext.ext_ref, ext.ext_url, id);
    } catch (e) { kit.payFinalize(id, 'failed', e.message); throw e; }
    p = db.prepare('SELECT * FROM payments WHERE id=?').get(id);
    return { payment: kit.payPub(p), charge: amt === null ? null : { amount: amt, currency: extCur }, message: 'Complete the payment in the window that opens.' };
  });
  route('GET', '/api/payments/:id/bank', (c) => { const p = db.prepare("SELECT * FROM payments WHERE id=? AND user_id=? AND provider='bank'").get(String(c.params.id), c.user.id); if (!p) throw notFound('Payment not found'); return { payment: kit.payPub(p), bank: bankInfo(p), proof: p.proof }; });
  route('POST', '/api/payments/:id/proof', (c) => {
    const p = db.prepare("SELECT * FROM payments WHERE id=? AND user_id=? AND provider='bank' AND status='pending'").get(String(c.params.id), c.user.id); if (!p) throw notFound('Pending bank transfer not found');
    const ref = kit.clip(c.body.reference, 120, 'Transfer reference'); db.prepare('UPDATE payments SET proof=? WHERE id=?').run(ref, p.id);
    for (const a of db.prepare("SELECT id FROM users WHERE role='admin'").all()) kit.notifySystem(a.id, 'payment', `Bank transfer awaiting review (${p.amount_rwf} RWF)`, '/tc-control'); return { ok: true };
  });
  // Admin: confirm or reject a manual bank transfer (only after the money really arrived in the account). Audited.
  route('POST', '/api/tc/payments/:id/review', { admin: true }, (c) => {
    const p = db.prepare("SELECT * FROM payments WHERE id=? AND provider='bank' AND status='pending'").get(String(c.params.id)); if (!p) throw notFound('Pending bank transfer not found');
    const act = c.body.action; if (!['confirm', 'reject'].includes(act)) throw bad('Choose confirm or reject.');
    if (act === 'confirm' && !p.proof) throw bad('The customer has not submitted a transfer reference yet.');
    db.prepare('UPDATE payments SET reviewed_by=? WHERE id=?').run(c.admin.id, p.id); kit.payFinalize(p.id, act === 'confirm' ? 'success' : 'failed', act === 'reject' ? String(c.body.reason || 'Transfer not received').slice(0, 120) : null);
    A.audit(c.admin.id, 'payment.bank.' + act, p.id, `${p.amount_rwf} RWF user ${p.user_id}`, c.ip); return { ok: true };
  });
  // The page providers send the customer back to after checkout; the real confirmation always comes from the server-side verification above.
};
