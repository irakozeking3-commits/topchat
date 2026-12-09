'use strict';
// Automatic payouts: creators (from their wallet) and owners (from their private owner wallet) are paid straight from the platform's
// provider accounts. No administrator confirms anything. Every payout has one provider-side reference derived from its id, so a retry can
// never pay twice; a reconciler asks the provider for the final status; failed payouts are returned to the wallet they came from.
// NOTE: these adapters follow each provider's public API documentation but could not be exercised against live accounts from the
// development environment. Test each one in the provider's sandbox with a very small amount before enabling it in production.
const crypto = require('node:crypto');

module.exports = (kit) => {
  const { route, db, A, bad, forbidden, HttpError, notifySystem, settingNum } = kit; const env = process.env;
  const fx = () => Number(env.FX_RWF_PER_USD) || 0; // RWF per 1 USD
  const uuidFor = (id) => { const h = crypto.createHash('sha256').update('tokpat-payout-' + id).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
  const rates = (raw) => Object.fromEntries(String(raw || '').split(',').map((x) => x.trim().split('=')).filter((x) => x[0] && Number(x[1]) > 0).map(([k, v]) => [k.toUpperCase(), Number(v)])); // "KES=11.2" = RWF per 1 KES
  const definitive = (m) => Object.assign(new Error(m), { definitive: true });
  const text = (v, max = 80) => String(v == null ? '' : v).trim().slice(0, max);
  const tail = (s) => '••' + String(s).slice(-4);
  const http = (url, opts) => kit.payHttp(url, opts);
  // statuses from HTTP: 4xx (except auth/rate/timeouts) is a definitive rejection, anything else is retried
  const classify = (r, what) => { if (r.ok) return; if ([400, 402, 403, 404, 422].includes(r.status)) throw definitive(`${what} rejected the payout${r.json && (r.json.message || r.json.error_description || r.json.error) ? ': ' + String(r.json.message || r.json.error_description || (r.json.error && r.json.error.message) || r.json.error).slice(0, 120) : '.'}`); throw new Error(`${what} is not available right now (${r.status}).`); };

  // ---------- MTN MoMo Disbursement ----------
  const mtn = () => ({ sub: env.MTN_DISB_SUBSCRIPTION_KEY, user: env.MTN_DISB_API_USER, key: env.MTN_DISB_API_KEY, base: (env.MTN_DISB_BASE_URL || env.MTN_BASE_URL || 'https://sandbox.momodeveloper.mtn.com').replace(/\/+$/, ''), target: env.MTN_TARGET_ENV || 'sandbox', currency: env.MTN_DISB_CURRENCY || 'RWF' });
  let mtnTok = { t: '', exp: 0 };
  async function mtnHeaders() {
    const c = mtn();
    if (!mtnTok.t || Date.now() > mtnTok.exp) {
      const r = await http(`${c.base}/disbursement/token/`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${c.user}:${c.key}`).toString('base64'), 'Ocp-Apim-Subscription-Key': c.sub } });
      if (!r.ok || !r.json || !r.json.access_token) throw new Error('MTN rejected the disbursement credentials.'); mtnTok = { t: r.json.access_token, exp: Date.now() + Math.max(60, (r.json.expires_in || 3600) - 120) * 1000 };
    }
    return { Authorization: 'Bearer ' + mtnTok.t, 'Ocp-Apim-Subscription-Key': c.sub, 'X-Target-Environment': c.target };
  }

  // ---------- Airtel Money Disbursement (PIN is RSA-encrypted with Airtel's public key) ----------
  const air = () => ({ id: env.AIRTEL_CLIENT_ID, secret: env.AIRTEL_CLIENT_SECRET, pin: env.AIRTEL_DISB_PIN, base: (env.AIRTEL_BASE_URL || 'https://openapiuat.airtel.africa').replace(/\/+$/, ''), country: env.AIRTEL_COUNTRY || 'RW', currency: env.AIRTEL_CURRENCY || 'RWF' });
  let airTok = { t: '', exp: 0 };
  async function airHeaders() {
    const c = air();
    if (!airTok.t || Date.now() > airTok.exp) {
      const r = await http(`${c.base}/auth/oauth2/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: c.id, client_secret: c.secret, grant_type: 'client_credentials' }) });
      if (!r.ok || !r.json || !r.json.access_token) throw new Error('Airtel rejected our credentials.'); airTok = { t: r.json.access_token, exp: Date.now() + Math.max(60, (r.json.expires_in || 3600) - 120) * 1000 };
    }
    return { Authorization: 'Bearer ' + airTok.t, 'X-Country': c.country, 'X-Currency': c.currency, 'Content-Type': 'application/json' };
  }
  async function airPin() {
    const r = await http(`${air().base}/v1/rsa/encryption-keys`, { headers: await airHeaders() }); const k = r.json && r.json.data && r.json.data.key; if (!r.ok || !k) throw new Error('Could not fetch Airtel encryption key.');
    const pem = `-----BEGIN PUBLIC KEY-----\n${String(k).match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
    return crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(air().pin)).toString('base64');
  }

  // ---------- PayPal Payouts ----------
  const ppBase = () => (env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');
  let ppTok = { t: '', exp: 0 };
  async function ppHeaders() {
    if (!ppTok.t || Date.now() > ppTok.exp) {
      const r = await http(ppBase() + '/v1/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
      if (!r.ok || !r.json || !r.json.access_token) throw new Error('PayPal rejected our credentials.'); ppTok = { t: r.json.access_token, exp: Date.now() + Math.max(60, (r.json.expires_in || 300) - 30) * 1000 };
    }
    return { Authorization: 'Bearer ' + ppTok.t, 'Content-Type': 'application/json' };
  }

  // ---------- adapter catalogue ----------
  const flwCur = () => rates(env.FLW_PAYOUT_RATES); const pstCur = () => rates(env.PAYSTACK_PAYOUT_RATES || '');
  const M = {
    mtn_momo: {
      label: 'MTN MoMo (Rwanda)', group: 'mobile', fields: [{ name: 'phone', label: 'MTN number', type: 'tel', placeholder: '078 123 4567' }],
      configured: () => !!(mtn().sub && mtn().user && mtn().key), needs: 'MTN_DISB_SUBSCRIPTION_KEY, MTN_DISB_API_USER, MTN_DISB_API_KEY',
      quote: (rwf) => ({ currency: mtn().currency, ext_amount: String(rwf) }),
      check(d) { const n = kit.msisdn(d.phone); if (!n || n.provider !== 'mtn') throw bad('Enter a valid MTN number (078 / 079).'); return { details: { msisdn: n.intl }, label: 'MTN MoMo ' + tail(n.national) }; },
      async send(p) {
        const d = JSON.parse(p.details); const r = await http(`${mtn().base}/disbursement/v1_0/transfer`, { method: 'POST', headers: { ...(await mtnHeaders()), 'X-Reference-Id': uuidFor(p.id), 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: String(p.ext_amount), currency: p.currency, externalId: 'tokpat-' + p.id, payee: { partyIdType: 'MSISDN', partyId: d.msisdn }, payerMessage: 'Tokpat payout', payeeNote: 'Tokpat payout' }) });
        if (r.status === 202 || r.status === 409) return { state: 'processing', ext_ref: uuidFor(p.id) }; classify(r, 'MTN MoMo'); return { state: 'processing', ext_ref: uuidFor(p.id) };
      },
      async status(p) {
        const r = await http(`${mtn().base}/disbursement/v1_0/transfer/${uuidFor(p.id)}`, { headers: await mtnHeaders() }); if (!r.ok || !r.json) return { state: 'pending' };
        const s = String(r.json.status || '').toUpperCase(); if (s === 'SUCCESSFUL') return { state: 'paid' }; if (s === 'FAILED') return { state: 'failed', reason: String(r.json.reason && (r.json.reason.message || r.json.reason) || 'Declined by MTN').slice(0, 120) }; return { state: 'pending' };
      } },
    airtel_money: {
      label: 'Airtel Money (Rwanda)', group: 'mobile', experimental: true, fields: [{ name: 'phone', label: 'Airtel number', type: 'tel', placeholder: '072 123 4567' }],
      configured: () => !!(air().id && air().secret && air().pin), needs: 'AIRTEL_CLIENT_ID, AIRTEL_CLIENT_SECRET, AIRTEL_DISB_PIN',
      quote: (rwf) => ({ currency: air().currency, ext_amount: String(rwf) }),
      check(d) { const n = kit.msisdn(d.phone); if (!n || n.provider !== 'airtel') throw bad('Enter a valid Airtel number (072 / 073).'); return { details: { msisdn: n.national }, label: 'Airtel Money ' + tail(n.national) }; },
      async send(p) {
        const d = JSON.parse(p.details); const r = await http(`${air().base}/standard/v2/disbursements/`, { method: 'POST', headers: await airHeaders(),
          body: JSON.stringify({ payee: { msisdn: d.msisdn }, reference: 'tokpat-' + p.id, pin: await airPin(), transaction: { amount: Number(p.ext_amount), id: 'tkp' + p.id } }) });
        if (r.json && r.json.status && /duplicate/i.test(String(r.json.status.message || ''))) return { state: 'processing', ext_ref: 'tkp' + p.id }; classify(r, 'Airtel Money');
        const ok = r.json && r.json.status && (r.json.status.success === true || String(r.json.status.code) === '200'); if (!ok) throw definitive('Airtel Money rejected the payout.'); return { state: 'processing', ext_ref: 'tkp' + p.id };
      },
      async status(p) {
        const r = await http(`${air().base}/standard/v1/disbursements/${encodeURIComponent('tkp' + p.id)}`, { headers: await airHeaders() }); const t = r.json && r.json.data && r.json.data.transaction; if (!r.ok || !t) return { state: 'pending' };
        const s = String(t.status || '').toUpperCase(); if (s === 'TS') return { state: 'paid' }; if (s === 'TF' || s === 'TE') return { state: 'failed', reason: String(t.message || 'Declined by Airtel').slice(0, 120) }; return { state: 'pending' };
      } },
    paypal: {
      label: 'PayPal (worldwide)', group: 'international', fields: [{ name: 'email', label: 'PayPal email', type: 'email', placeholder: 'you@example.com' }],
      configured: () => !!(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && fx()), needs: 'PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, FX_RWF_PER_USD (and Payouts enabled on the PayPal account)',
      quote: (rwf) => ({ currency: 'USD', ext_amount: (Math.floor(rwf / fx() * 100) / 100).toFixed(2) }),
      check(d) { const e = text(d.email, 120).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw bad('Enter the email of your PayPal account.'); return { details: { email: e }, label: 'PayPal ' + e.replace(/^(.).*(@.*)$/, '$1•••$2') }; },
      async send(p) {
        const d = JSON.parse(p.details); const r = await http(ppBase() + '/v1/payments/payouts', { method: 'POST', headers: await ppHeaders(), body: JSON.stringify({ sender_batch_header: { sender_batch_id: 'tokpat-' + p.id, email_subject: 'Your Tokpat payout' },
          items: [{ recipient_type: 'EMAIL', receiver: d.email, sender_item_id: 'tokpat-' + p.id, amount: { value: p.ext_amount, currency: 'USD' }, note: 'Tokpat payout' }] }) });
        if (r.status === 201 || r.status === 200) return { state: 'processing', ext_ref: r.json.batch_header.payout_batch_id }; if (r.status === 422 && r.json && r.json.name === 'USER_BUSINESS_ERROR' && /duplicate/i.test(JSON.stringify(r.json))) throw new Error('duplicate batch; waiting');
        classify(r, 'PayPal'); throw new Error('PayPal returned an unexpected answer.');
      },
      async status(p) {
        if (!p.ext_ref) return { state: 'pending' }; const r = await http(`${ppBase()}/v1/payments/payouts/${encodeURIComponent(p.ext_ref)}`, { headers: await ppHeaders() }); if (!r.ok || !r.json) return { state: 'pending' };
        const it = r.json.items && r.json.items[0]; const s = String(it && it.transaction_status || r.json.batch_header && r.json.batch_header.batch_status || '').toUpperCase();
        if (s === 'SUCCESS') return { state: 'paid' }; if (['FAILED', 'DENIED', 'RETURNED', 'BLOCKED', 'REFUNDED', 'REVERSED'].includes(s)) return { state: 'failed', reason: 'PayPal could not deliver the payout (' + s.toLowerCase() + ')' }; return { state: 'pending' };
      } },
    flutterwave: {
      label: 'Bank or mobile money in Africa (Flutterwave)', group: 'international', fields: [{ name: 'currency', label: 'Currency', type: 'select', options: () => Object.keys(flwCur()) }, { name: 'account_bank', label: 'Bank / network code', type: 'text', placeholder: 'e.g. 044, MPS, MTN' }, { name: 'account_number', label: 'Account or phone number', type: 'text' }, { name: 'beneficiary_name', label: 'Account holder name', type: 'text' }],
      configured: () => !!(env.FLW_SECRET_KEY && Object.keys(flwCur()).length), needs: 'FLW_SECRET_KEY and FLW_PAYOUT_RATES (for example RWF=1,KES=11.2,NGN=0.95,GHS=95)',
      quote(rwf, d) { const cur = text(d && d.currency, 6).toUpperCase(); const r = flwCur()[cur]; if (!r) throw bad('Choose one of the supported currencies.'); return { currency: cur, ext_amount: (Math.floor(rwf / r * 100) / 100).toFixed(2) }; },
      check(d) { const bank = text(d.account_bank, 20), acc = text(d.account_number, 30).replace(/\s+/g, ''), name = text(d.beneficiary_name, 80); if (!bank || !/^[A-Za-z0-9+]{4,30}$/.test(acc) || !name) throw bad('Fill in the bank or network code, the account number and the account holder name.'); return { details: { account_bank: bank, account_number: acc, beneficiary_name: name }, label: `${bank} ${tail(acc)}` }; },
      async send(p) {
        const d = JSON.parse(p.details); const r = await http('https://api.flutterwave.com/v3/transfers', { method: 'POST', headers: { Authorization: 'Bearer ' + env.FLW_SECRET_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ account_bank: d.account_bank, account_number: d.account_number, amount: Number(p.ext_amount), currency: p.currency, narration: 'Tokpat payout', reference: 'tokpat-payout-' + p.id, beneficiary_name: d.beneficiary_name }) });
        if (r.json && /duplicate|already/i.test(String(r.json.message || ''))) return { state: 'processing', ext_ref: 'tokpat-payout-' + p.id }; classify(r, 'Flutterwave');
        if (r.json && r.json.status === 'success') return { state: 'processing', ext_ref: String(r.json.data && r.json.data.id || 'tokpat-payout-' + p.id) }; throw definitive('Flutterwave rejected the payout' + (r.json && r.json.message ? ': ' + String(r.json.message).slice(0, 120) : '.'));
      },
      async status(p) {
        const r = await http('https://api.flutterwave.com/v3/transfers?reference=' + encodeURIComponent('tokpat-payout-' + p.id), { headers: { Authorization: 'Bearer ' + env.FLW_SECRET_KEY } }); const t = r.json && r.json.data && r.json.data[0]; if (!r.ok || !t) return { state: 'pending' };
        const s = String(t.status || '').toUpperCase(); if (s === 'SUCCESSFUL') return { state: 'paid' }; if (s === 'FAILED') return { state: 'failed', reason: String(t.complete_message || 'Transfer failed').slice(0, 120) }; return { state: 'pending' };
      } },
    paystack: {
      label: 'Bank or mobile money (Paystack: Nigeria, Ghana, Kenya, South Africa)', group: 'international', fields: [{ name: 'currency', label: 'Currency', type: 'select', options: () => Object.keys(pstCur()) }, { name: 'type', label: 'Type', type: 'select', options: () => ['bank', 'mobile_money'] }, { name: 'bank_code', label: 'Bank / network code', type: 'text' }, { name: 'account_number', label: 'Account or phone number', type: 'text' }, { name: 'beneficiary_name', label: 'Account holder name', type: 'text' }],
      configured: () => !!(env.PAYSTACK_SECRET_KEY && Object.keys(pstCur()).length), needs: 'PAYSTACK_SECRET_KEY and PAYSTACK_PAYOUT_RATES (for example NGN=0.95,GHS=95,KES=11.2,ZAR=78)',
      quote(rwf, d) { const cur = text(d && d.currency, 6).toUpperCase(); const r = pstCur()[cur]; if (!r) throw bad('Choose one of the supported currencies.'); return { currency: cur, ext_amount: (Math.floor(rwf / r * 100) / 100).toFixed(2) }; },
      check(d) { const type = d.type === 'mobile_money' ? 'mobile_money' : 'nuban', bank = text(d.bank_code, 20), acc = text(d.account_number, 30).replace(/\s+/g, ''), name = text(d.beneficiary_name, 80); if (!bank || !/^[A-Za-z0-9+]{4,30}$/.test(acc) || !name) throw bad('Fill in the bank or network code, the account number and the account holder name.'); return { details: { type, bank_code: bank, account_number: acc, beneficiary_name: name }, label: `${bank} ${tail(acc)}` }; },
      async send(p) {
        const d = JSON.parse(p.details); const h = { Authorization: 'Bearer ' + env.PAYSTACK_SECRET_KEY, 'Content-Type': 'application/json' };
        const rc = await http('https://api.paystack.co/transferrecipient', { method: 'POST', headers: h, body: JSON.stringify({ type: d.type, name: d.beneficiary_name, account_number: d.account_number, bank_code: d.bank_code, currency: p.currency }) }); classify(rc, 'Paystack');
        const code = rc.json && rc.json.data && rc.json.data.recipient_code; if (!code) throw definitive('Paystack could not register the account.');
        const ref = 'tokpat-payout-' + String(p.id).padStart(8, '0'); const r = await http('https://api.paystack.co/transfer', { method: 'POST', headers: h, body: JSON.stringify({ source: 'balance', amount: Math.round(Number(p.ext_amount) * 100), recipient: code, reason: 'Tokpat payout', reference: ref }) });
        if (r.json && /duplicate/i.test(String(r.json.message || ''))) return { state: 'processing', ext_ref: ref }; classify(r, 'Paystack'); return { state: 'processing', ext_ref: ref };
      },
      async status(p) {
        const ref = 'tokpat-payout-' + String(p.id).padStart(8, '0'); const r = await http('https://api.paystack.co/transfer/verify/' + encodeURIComponent(ref), { headers: { Authorization: 'Bearer ' + env.PAYSTACK_SECRET_KEY } }); const t = r.json && r.json.data; if (!r.ok || !t) return { state: 'pending' };
        const s = String(t.status || '').toLowerCase(); if (s === 'success') return { state: 'paid' }; if (['failed', 'reversed', 'rejected'].includes(s)) return { state: 'failed', reason: 'Paystack could not complete the transfer (' + s + ')' }; return { state: 'pending' };
      } },
  };
  const pub = (id) => ({ id, label: M[id].label, group: M[id].group, experimental: !!M[id].experimental, configured: M[id].configured(), needs: M[id].configured() ? null : M[id].needs,
    fields: M[id].fields.map((f) => ({ name: f.name, label: f.label, type: f.type, placeholder: f.placeholder || '', options: f.options ? f.options() : undefined })) });
  const catalog = () => Object.keys(M).map(pub);
  kit.features.payouts = () => Object.fromEntries(Object.keys(M).map((id) => [id, M[id].configured()]));
  kit.integrations.payouts = () => Object.fromEntries(Object.keys(M).map((id) => [id, { configured: M[id].configured(), needs: M[id].needs, experimental: !!M[id].experimental }]));

  // validates a request and returns what to store; throws a 400 for anything the user must fix
  function prepare(method, details, amountRwf) {
    const m = M[method]; if (!m) throw bad('Choose a payout method.'); if (!m.configured()) throw new HttpError(503, `${m.label} payouts are not set up on this server yet.`);
    const d = details && typeof details === 'object' ? details : {}; const c = m.check(d); const q = m.quote(amountRwf, d);
    if (!(Number(q.ext_amount) > 0)) throw bad('That amount is too small for this method.'); return { method, details: c.details, label: c.label, currency: q.currency, ext_amount: q.ext_amount };
  }

  // ---------- worker ----------
  const now = () => kit.now();
  function markPaid(p) {
    db.exec('BEGIN'); try {
      const r = db.prepare("UPDATE payouts SET status='paid', completed_at=unixepoch(), updated_at=unixepoch(), failure_reason=NULL WHERE id=? AND status IN ('sending','processing','stuck','queued')").run(p.id);
      if (r.changes && p.kind === 'owner') kit.fin.ownerPayoutDone(p); db.exec('COMMIT'); if (r.changes) notifySystem(p.user_id, 'withdrawal', `Your withdrawal of RWF ${p.amount_rwf.toLocaleString('en-US')} was paid (${p.label}).`, p.kind === 'owner' ? '/tc-control' : '/wallet');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function markFailed(p, reason) {
    db.exec('BEGIN'); try {
      const r = db.prepare("UPDATE payouts SET status='failed', failure_reason=?, completed_at=unixepoch(), updated_at=unixepoch() WHERE id=? AND status IN ('sending','processing','stuck','queued')").run(String(reason || 'Declined').slice(0, 200), p.id);
      if (r.changes) { if (p.kind === 'owner') kit.fin.ownerPayoutFailed(p); else kit.creditWallet(p.user_id, 'withdrawal_refund', p.amount_rwf, 'p:' + p.id, 'Withdrawal failed: returned to your wallet'); }
      db.exec('COMMIT'); if (r.changes) notifySystem(p.user_id, 'withdrawal', `Your withdrawal of RWF ${p.amount_rwf.toLocaleString('en-US')} could not be completed and was returned to your ${p.kind === 'owner' ? 'owner ' : ''}wallet: ${reason}`, p.kind === 'owner' ? '/tc-control' : '/wallet');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  let busy = false;
  async function work() {
    if (busy) return; busy = true;
    try {
      const t = now();
      db.prepare("UPDATE payouts SET status='queued', next_run_at=?, updated_at=unixepoch() WHERE status='sending' AND updated_at < unixepoch() - 120").run(t); // a crashed send is retried with the same reference
      for (const p of db.prepare("SELECT * FROM payouts WHERE status='queued' AND next_run_at <= ? ORDER BY id LIMIT 20").all(t)) {
        const m = M[p.method]; if (!m || !m.configured()) { db.prepare('UPDATE payouts SET next_run_at=? WHERE id=?').run(t + 300, p.id); continue; }
        if (!db.prepare("UPDATE payouts SET status='sending', attempts=attempts+1, updated_at=unixepoch() WHERE id=? AND status='queued'").run(p.id).changes) continue;
        try {
          const r = await m.send({ ...p, attempts: p.attempts + 1 });
          if (r.state === 'paid') markPaid(p); else db.prepare("UPDATE payouts SET status='processing', ext_ref=?, next_run_at=?, updated_at=unixepoch() WHERE id=?").run(r.ext_ref || null, t + 15, p.id);
        } catch (e) {
          if (e && e.definitive) markFailed(p, e.message);
          else if (p.attempts + 1 >= 6) db.prepare("UPDATE payouts SET status='stuck', failure_reason=?, next_run_at=?, updated_at=unixepoch() WHERE id=?").run(String(e && e.message || e).slice(0, 200), t + 1800, p.id);
          else db.prepare("UPDATE payouts SET status='queued', failure_reason=?, next_run_at=?, updated_at=unixepoch() WHERE id=?").run(String(e && e.message || e).slice(0, 200), t + 60 * (p.attempts + 1), p.id);
        }
      }
      for (const p of db.prepare("SELECT * FROM payouts WHERE status IN ('processing','stuck') AND next_run_at <= ? ORDER BY id LIMIT 30").all(t)) {
        const m = M[p.method]; if (!m || !m.configured()) continue;
        try {
          const r = await m.status(p);
          if (r.state === 'paid') markPaid(p); else if (r.state === 'failed') markFailed(p, r.reason);
          else if (p.status === 'processing' && t - p.created_at > 72 * 3600) db.prepare("UPDATE payouts SET status='stuck', next_run_at=?, updated_at=unixepoch() WHERE id=?").run(t + 1800, p.id);
          else db.prepare('UPDATE payouts SET next_run_at=? WHERE id=?').run(t + (p.status === 'stuck' ? 1800 : Math.min(600, 20 + (t - p.created_at) / 10)), p.id);
        } catch { db.prepare('UPDATE payouts SET next_run_at=? WHERE id=?').run(t + 120, p.id); }
      }
    } catch (e) { console.error('[tokpat] payout worker error; will retry:', e && e.message || e); } finally { busy = false; }
  }
  setInterval(work, 15000).unref(); setTimeout(work, 12000).unref();
  const kick = () => setTimeout(work, 50).unref();
  kit.payouts = { catalog, prepare, kick, methods: M };

  // ---------- creator withdrawals (own wallet only; the caller's id is the only id ever used) ----------
  const balanceOf = (uid) => db.prepare('SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE user_id=?').get(uid).n;
  kit.requestCreatorPayout = (c) => {
    const uid = c.user.id; const eligible = !!db.prepare("SELECT 1 FROM monetization_applications WHERE user_id=? AND status='approved'").get(uid) || !!db.prepare("SELECT 1 FROM shops WHERE owner_id=? AND status='active'").get(uid) || kit.hasRefundCredit(uid);
    if (!eligible) throw forbidden('Withdrawals are available to monetized creators and shop owners.');
    const st = db.prepare('SELECT status FROM monetization_applications WHERE user_id=?').get(uid); if (st && st.status === 'suspended') throw forbidden('Monetization is suspended for your account.');
    if (!A.rateLimit('wd:' + uid, 5, 86400e3)) throw new HttpError(429, 'Daily withdrawal limit reached.');
    const amount = Number(c.body.amount); const min = settingNum('min_withdrawal_rwf', 5000); if (!Number.isInteger(amount) || amount < min) throw bad(`The minimum withdrawal is RWF ${min.toLocaleString('en-US')}.`);
    const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(uid); if (!A.verifyPassword(String(c.body.password || ''), u.password_hash)) throw new HttpError(403, 'Your password is incorrect.'); // 403, never 401: a wrong password must not sign the user out
    const q = prepare(String(c.body.method || ''), c.body.details || {}, amount); let id;
    db.exec('BEGIN'); try {
      if (balanceOf(uid) < amount) throw bad('Your wallet balance is too low.');
      const r = db.prepare("INSERT INTO payouts(kind,user_id,method,amount_rwf,currency,ext_amount,details,label) VALUES ('creator',?,?,?,?,?,?,?)").run(uid, q.method, amount, q.currency, q.ext_amount, JSON.stringify(q.details), q.label); id = Number(r.lastInsertRowid);
      db.prepare("INSERT INTO wallet_ledger(user_id,kind,amount_rwf,ref,note) VALUES (?, 'withdrawal', ?, ?, ?)").run(uid, -amount, 'p:' + id, 'Withdrawal to ' + q.label);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    kick(); return { ok: true, payout_id: id, balance_rwf: balanceOf(uid) };
  };
  kit.walletPayoutInfo = (uid) => ({ methods: catalog(), payouts: db.prepare('SELECT id, method, label, amount_rwf, currency, ext_amount, status, failure_reason, created_at, completed_at FROM payouts WHERE kind=? AND user_id=? ORDER BY id DESC LIMIT 30').all('creator', uid) });

  // read-only monitor for administrators (no approve / reject controls exist)
  route('GET', '/api/tc/payouts', { admin: true }, (c) => ({
    creator_payouts: db.prepare("SELECT p.id, p.method, p.label, p.amount_rwf, p.status, p.failure_reason, p.created_at, p.completed_at, u.username FROM payouts p JOIN users u ON u.id=p.user_id WHERE p.kind='creator' ORDER BY p.id DESC LIMIT 100").all(),
    methods: catalog(), mine: c.admin.id }));
};
