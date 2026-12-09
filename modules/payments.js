'use strict';
// MTN MoMo (Collection "RequestToPay") and Airtel Money (USSD push) payments.
// SECURITY MODEL: a payment is only ever marked successful by asking the provider's own status API from the server.
// Provider callbacks only *trigger* that check; their body is never trusted. The browser's "success" screen is never trusted.
const crypto = require('node:crypto');

module.exports = (kit) => {
  const { route, db, A, bad, notFound, HttpError } = kit;
  const env = process.env;
  const mtn = () => ({ sub: env.MTN_SUBSCRIPTION_KEY, user: env.MTN_API_USER, key: env.MTN_API_KEY, base: (env.MTN_BASE_URL || 'https://sandbox.momodeveloper.mtn.com').replace(/\/+$/, ''), target: env.MTN_TARGET_ENV || 'sandbox', currency: env.MTN_CURRENCY || 'RWF' });
  const airtel = () => ({ id: env.AIRTEL_CLIENT_ID, secret: env.AIRTEL_CLIENT_SECRET, base: (env.AIRTEL_BASE_URL || 'https://openapiuat.airtel.africa').replace(/\/+$/, ''), country: env.AIRTEL_COUNTRY || 'RW', currency: env.AIRTEL_CURRENCY || 'RWF' });
  const mtnOn = () => { const c = mtn(); return !!(c.sub && c.user && c.key); };
  const airtelOn = () => { const c = airtel(); return !!(c.id && c.secret); };
  kit.features.payments = () => ({ mtn: mtnOn(), airtel: airtelOn() });
  kit.integrations.payments = () => ({ mtn: { configured: mtnOn(), env: mtn().target, base: mtn().base, currency: mtn().currency }, airtel: { configured: airtelOn(), base: airtel().base, currency: airtel().currency },
    callback_base: env.PUBLIC_URL || null, callback_secret_set: !!env.PAYMENT_CALLBACK_SECRET });

  async function http(url, opts = {}) {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 20000);
    try { const r = await fetch(url, { ...opts, signal: ac.signal }); let j = null; const text = await r.text(); try { j = text ? JSON.parse(text) : null; } catch { /* not json */ } return { ok: r.ok, status: r.status, json: j }; }
    catch { throw new HttpError(502, 'Could not reach the mobile-money provider.'); } finally { clearTimeout(t); }
  }

  // ---- MTN ----
  let mtnTok = { t: '', exp: 0 };
  async function mtnToken() {
    if (mtnTok.t && Date.now() < mtnTok.exp) return mtnTok.t; const c = mtn();
    const r = await http(`${c.base}/collection/token/`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${c.user}:${c.key}`).toString('base64'), 'Ocp-Apim-Subscription-Key': c.sub } });
    if (!r.ok || !r.json || !r.json.access_token) throw new HttpError(502, 'MTN MoMo rejected our credentials.');
    mtnTok = { t: r.json.access_token, exp: Date.now() + Math.max(60, (r.json.expires_in || 3600) - 120) * 1000 }; return mtnTok.t;
  }
  const mtnHeaders = async () => ({ Authorization: 'Bearer ' + await mtnToken(), 'Ocp-Apim-Subscription-Key': mtn().sub, 'X-Target-Environment': mtn().target });
  async function mtnInitiate(p, msisdn, note) {
    const c = mtn(); const h = { ...(await mtnHeaders()), 'X-Reference-Id': p.id, 'Content-Type': 'application/json' };
    if (c.target !== 'sandbox' && env.PUBLIC_URL) h['X-Callback-Url'] = `${env.PUBLIC_URL.replace(/\/+$/, '')}/api/payments/callback/mtn${env.PAYMENT_CALLBACK_SECRET ? '?s=' + encodeURIComponent(env.PAYMENT_CALLBACK_SECRET) : ''}`;
    const r = await http(`${c.base}/collection/v1_0/requesttopay`, { method: 'POST', headers: h, body: JSON.stringify({ amount: String(p.amount_rwf), currency: c.currency, externalId: p.id, payer: { partyIdType: 'MSISDN', partyId: msisdn.intl }, payerMessage: note, payeeNote: note }) });
    if (r.status !== 202) throw new HttpError(502, 'MTN MoMo could not start the payment' + (r.json && r.json.message ? ': ' + String(r.json.message).slice(0, 120) : '.'));
  }
  async function mtnStatus(p) {
    const r = await http(`${mtn().base}/collection/v1_0/requesttopay/${p.id}`, { headers: await mtnHeaders() });
    if (!r.ok || !r.json) return { state: 'pending' };
    const st = String(r.json.status || '').toUpperCase();
    if (st === 'SUCCESSFUL') return { state: 'success', amount: r.json.amount, currency: r.json.currency };
    if (st === 'FAILED') return { state: 'failed', reason: String(r.json.reason && (r.json.reason.message || r.json.reason) || 'Payment declined').slice(0, 120) };
    return { state: 'pending' };
  }

  // ---- Airtel ----
  let airTok = { t: '', exp: 0 };
  async function airtelToken() {
    if (airTok.t && Date.now() < airTok.exp) return airTok.t; const c = airtel();
    const r = await http(`${c.base}/auth/oauth2/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: c.id, client_secret: c.secret, grant_type: 'client_credentials' }) });
    if (!r.ok || !r.json || !r.json.access_token) throw new HttpError(502, 'Airtel Money rejected our credentials.');
    airTok = { t: r.json.access_token, exp: Date.now() + Math.max(60, (r.json.expires_in || 3600) - 120) * 1000 }; return airTok.t;
  }
  const airHeaders = async () => ({ Authorization: 'Bearer ' + await airtelToken(), 'X-Country': airtel().country, 'X-Currency': airtel().currency, 'Content-Type': 'application/json' });
  async function airtelInitiate(p, msisdn) {
    const c = airtel();
    const r = await http(`${c.base}/merchant/v2/payments/`, { method: 'POST', headers: await airHeaders(), body: JSON.stringify({ reference: p.id, subscriber: { country: c.country, currency: c.currency, msisdn: msisdn.national }, transaction: { amount: p.amount_rwf, country: c.country, currency: c.currency, id: p.id } }) });
    const ok = r.ok && r.json && r.json.status && (r.json.status.success === true || String(r.json.status.code) === '200');
    if (!ok) throw new HttpError(502, 'Airtel Money could not start the payment' + (r.json && r.json.status && r.json.status.message ? ': ' + String(r.json.status.message).slice(0, 120) : '.'));
  }
  async function airtelStatus(p) {
    const r = await http(`${airtel().base}/standard/v1/payments/${p.id}`, { headers: await airHeaders() });
    const t = r.json && r.json.data && r.json.data.transaction; if (!r.ok || !t) return { state: 'pending' };
    const st = String(t.status || '').toUpperCase();
    if (st === 'TS') return { state: 'success' };
    if (st === 'TF' || st === 'TE') return { state: 'failed', reason: String(t.message || 'Payment declined').slice(0, 120) };
    return { state: 'pending' }; // TIP / TA / unknown: keep waiting; the poller expires it
  }

  // ---- phone numbers (Rwanda) ----
  function msisdn(raw) {
    let d = String(raw || '').replace(/[^\d]/g, '');
    if (d.startsWith('250') && d.length === 12) d = d.slice(3); else if (d.startsWith('0') && d.length === 10) d = d.slice(1);
    if (!/^7\d{8}$/.test(d)) return null;
    return { national: d, intl: '250' + d, provider: /^7[89]/.test(d) ? 'mtn' : /^7[23]/.test(d) ? 'airtel' : null };
  }
  kit.msisdn = msisdn;

  // ---- core ----
  const pub = (p) => ({ ext_url: p.status === 'pending' ? p.ext_url || null : null, id: p.id, purpose: p.purpose, ref_id: p.ref_id, provider: p.provider, status: p.status, amount_rwf: p.amount_rwf, currency: p.currency, failure_reason: p.failure_reason || null, created_at: p.created_at });
  function finalize(id, status, reason) {
    db.exec('BEGIN');
    try {
      const r = db.prepare("UPDATE payments SET status=?, failure_reason=?, completed_at=unixepoch() WHERE id=? AND status='pending'").run(status, reason || null, id);
      if (r.changes) {
        const p = db.prepare('SELECT * FROM payments WHERE id=?').get(id); const hook = kit.payables[p.purpose];
        if (hook) { if (status === 'success' && hook.onSuccess) hook.onSuccess(p); if (status !== 'success' && hook.onFail) hook.onFail(p); }
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); console.error('[topchat] payment finalize failed, will retry:', e.message); }
  }
  kit.payProviders = { mtn: { status: (p) => mtnStatus(p), ttl: 1800 }, airtel: { status: (p) => airtelStatus(p), ttl: 1800 } };
  kit.payHttp = http; kit.payFinalize = finalize; kit.payPub = pub;
  async function check(id) {
    const p = db.prepare("SELECT * FROM payments WHERE id=? AND status='pending'").get(id); if (!p) return;
    db.prepare('UPDATE payments SET last_checked_at=unixepoch() WHERE id=?').run(id);
    let res; try { const pr = kit.payProviders[p.provider]; if (!pr || !pr.status) return; res = await pr.status(p); } catch (e) { return; } // provider down: try again later
    if (res.state === 'success') {
      if (res.amount !== undefined && Number(res.amount) !== p.amount_rwf) { finalize(id, 'failed', 'Amount mismatch — contact support'); console.error('[topchat] payment amount mismatch', id); return; }
      finalize(id, 'success');
    } else if (res.state === 'failed') finalize(id, 'failed', res.reason);
  }
  kit.checkPayment = check;

  // Keep the polling job single-flight. A slow provider or database must not
  // cause overlapping polling batches to pile up in the event loop.
  let paymentPollRunning = false;
  const paymentPoll = async () => {
    if (paymentPollRunning) return;
    paymentPollRunning = true;
    try {
      // Read provider in the same query instead of issuing one extra query per
      // pending payment. The partial index in the next migration supports this.
      const pending = db.prepare(
        "SELECT * FROM payments WHERE status='pending' AND last_checked_at < unixepoch() - 5 ORDER BY last_checked_at ASC LIMIT 100"
      ).all();
      for (const p of pending) {
        const pr = kit.payProviders[p.provider] || { ttl: 1800 };
        if (p.created_at < kit.now() - pr.ttl) finalize(p.id, 'expired', 'No payment received in time');
        else await check(p.id);
      }
    } catch (e) {
      // A transient Supabase timeout must not become an uncaught timer error
      // that terminates the whole Tokpat process. The next cycle retries.
      console.error('[topchat] payment polling failed; will retry:', e && e.message || e);
    } finally {
      paymentPollRunning = false;
    }
  };
  setInterval(paymentPoll, 8000).unref();

  route('POST', '/api/payments', async (c) => {
    if (!A.rateLimit('pay:' + c.user.id, Number(process.env.PAYMENT_LIMIT_PER_HOUR) || 12, 3600e3)) throw new HttpError(429, 'Too many payment attempts. Try again later.');
    const purpose = String(c.body.purpose || ''); const provider = c.body.provider === 'airtel' ? 'airtel' : c.body.provider === 'mtn' ? 'mtn' : null;
    const hook = kit.payables[purpose]; if (!hook) throw bad('Unknown payment purpose.'); if (!provider) throw bad('Choose MTN MoMo or Airtel Money here; other methods use /api/payments/start.');
    if (!(provider === 'mtn' ? mtnOn() : airtelOn())) throw new HttpError(503, `${provider === 'mtn' ? 'MTN MoMo' : 'Airtel Money'} payments are not configured on this server yet.`);
    const num = msisdn(c.body.phone); if (!num) throw bad('Enter a valid Rwandan mobile number, e.g. 0788 123 456.');
    if (num.provider !== provider) throw bad(`That number does not look like ${provider === 'mtn' ? 'an MTN (078/079)' : 'an Airtel (072/073)'} number. Pick the matching provider.`);
    const refId = kit.int(c.body.ref_id, 'reference');
    const info = hook.resolve(c.user, refId); // throws if the user may not pay this; returns the server-computed amount
    if (db.prepare("SELECT 1 FROM payments WHERE purpose=? AND ref_id=? AND status='success'").get(purpose, refId)) throw new HttpError(409, 'This was already paid.');
    const pend = db.prepare("SELECT * FROM payments WHERE purpose=? AND ref_id=? AND status='pending' AND created_at > unixepoch() - 600").get(purpose, refId);
    if (pend) return { payment: pub(pend), reused: true };
    const id = crypto.randomUUID(); const cur = provider === 'mtn' ? mtn().currency : airtel().currency;
    db.prepare('INSERT INTO payments(id,user_id,purpose,ref_id,provider,msisdn_last4,amount_rwf,currency) VALUES (?,?,?,?,?,?,?,?)').run(id, c.user.id, purpose, refId, provider, num.national.slice(-4), info.amount_rwf, cur);
    const p = db.prepare('SELECT * FROM payments WHERE id=?').get(id);
    try { if (provider === 'mtn') await mtnInitiate(p, num, info.description); else await airtelInitiate(p, num); }
    catch (e) { finalize(id, 'failed', e.message); throw e; }
    return { payment: pub(db.prepare('SELECT * FROM payments WHERE id=?').get(id)), message: 'Approve the payment prompt on your phone.' };
  });
  route('GET', '/api/payments/:id', async (c) => {
    let p = db.prepare('SELECT * FROM payments WHERE id=? AND user_id=?').get(String(c.params.id), c.user.id); if (!p) throw notFound('Payment not found');
    if (p.status === 'pending' && p.last_checked_at < kit.now() - 2) { await check(p.id); p = db.prepare('SELECT * FROM payments WHERE id=?').get(p.id); }
    return { payment: pub(p) };
  });
  route('*', '/api/payments/callback/:provider', { auth: false, webhook: true }, async (c) => {
    if (env.PAYMENT_CALLBACK_SECRET && c.query.get('s') !== env.PAYMENT_CALLBACK_SECRET) return { ok: true }; // ignore silently
    const b = c.body || {}; const cand = b.externalId || b.referenceId || (b.transaction && b.transaction.id) || (b.data && b.data.transaction && b.data.transaction.id) || '';
    if (/^[0-9a-f-]{36}$/i.test(String(cand))) await check(String(cand)); // re-verify with the provider; the callback body itself is ignored
    return { ok: true };
  });
  route('GET', '/api/tc/payments', { admin: true }, () => ({
    payments: db.prepare('SELECT p.id, p.purpose, p.ref_id, p.provider, p.proof, p.msisdn_last4, p.amount_rwf, p.currency, p.status, p.failure_reason, p.created_at, u.username FROM payments p JOIN users u ON u.id=p.user_id ORDER BY p.created_at DESC LIMIT 100').all(),
    totals: db.prepare("SELECT purpose, COALESCE(SUM(amount_rwf),0) rwf, COUNT(*) n FROM payments WHERE status='success' GROUP BY purpose").all() }));
};
