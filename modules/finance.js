'use strict';
// Platform finance: a small double-entry ledger (micro-RWF integers, every transaction sums to zero), automatic daily settlement
// of advertising revenue, and the two private owner wallets.
//
// Money flow (all automatic, no administrator confirmation anywhere):
//   advertiser pays (provider-verified) -> escrow:ad:<campaign>
//   every valid (billable) ad view releases unit price from the escrow; 65% goes to the creators' pool, 35% to the owners (equal split)
//   once a UTC day has closed (+ hold), the WHOLE creators' pool is shared by that day's valid post views (copyright-eligible, unique viewer/day):
//        monetized creators receive their proportional part, everybody else's part goes to the owners, rounding dust stays in the pool
//   creators' parts are credited to their wallets in whole RWF (wallet_ledger kind 'adjustment', ref 'adshare:...')
//   verified-badge payments and fees go to the owners (equal split) immediately
// Accounts: ext:in (money received, negative), ext:out (paid out), escrow:ad:<id>, pool:creators, creator:<uid> (accrued, < 1 RWF), walletad:<uid>
// (credited to a creator wallet), owner:<uid> (private owner wallet), hold:payout:<id> (owner payout in flight), refund_due:<ref>, platform:holding.
const U = 1e6; // micro-RWF per RWF

module.exports = (kit) => {
  const { route, db, A, bad, forbidden, notFound, int, HttpError, notifySystem, setting, settingNum } = kit;
  const num = (v) => Number(v || 0);

  // ---------- ledger primitives (callers wrap in their own transaction) ----------
  function post(ref, kind, entries, note) {
    let sum = 0; for (const [, a] of entries) { if (!Number.isSafeInteger(a)) throw new Error('finance: non-integer amount in ' + ref); sum += a; }
    if (sum !== 0) throw new Error(`finance: unbalanced transaction ${ref} (${sum})`);
    const r = db.prepare('INSERT OR IGNORE INTO fin_txns(ref,kind,note) VALUES (?,?,?)').run(ref, kind, note || null);
    if (!r.changes) return false; // already posted: idempotent
    const id = Number(r.lastInsertRowid);
    for (const [acc, a] of entries) if (a !== 0) db.prepare('INSERT INTO fin_entries(txn_id,account,amount_u) VALUES (?,?,?)').run(id, acc, a);
    return true;
  }
  const bal = (acc) => num(db.prepare('SELECT COALESCE(SUM(amount_u),0) n FROM fin_entries WHERE account=?').get(acc).n);
  const balLike = (pat) => num(db.prepare('SELECT COALESCE(SUM(amount_u),0) n FROM fin_entries WHERE account LIKE ?').get(pat).n);

  // ---------- owners ----------
  function owners() {
    const override = String(setting('owner_user_ids', '') || '').split(',').map((x) => parseInt(x, 10)).filter(Boolean);
    const rows = db.prepare("SELECT id FROM users WHERE role='admin' AND status='active' ORDER BY id").all().map((r) => r.id);
    return (override.length ? rows.filter((i) => override.includes(i)) : rows);
  }
  const hash32 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  // entries that split `amount_u` equally between the owners (dust goes to a rotating owner so nobody is favoured); balanced by the caller
  function ownerSplit(amount_u, ref) {
    if (amount_u <= 0) return [];
    const o = owners(); if (!o.length) return [['platform:holding', amount_u]];
    const each = Math.floor(amount_u / o.length); let rem = amount_u - each * o.length; const start = hash32(ref) % o.length; const out = o.map((id) => ['owner:' + id, each]);
    for (let i = 0; rem > 0; i++, rem--) out[(start + i) % o.length][1] += 1; return out;
  }
  function sweepHolding() { // money that arrived while no owner account existed is shared as soon as one does
    const b = bal('platform:holding'); if (b <= 0 || !owners().length) return;
    db.exec('BEGIN'); try { post('sweep:' + kit.now() + ':' + b, 'holding_sweep', [['platform:holding', -b], ...ownerSplit(b, 'sweep:' + b)]); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  // ---------- inflows ----------
  // Platform revenue (verified subscriptions, fees): the payment provider received it on the platform's account; it belongs to the owners.
  function revenue(ref, kind, rwf, note) {
    if (!(rwf > 0)) return false; const u = Math.round(rwf * U);
    return post('rev:' + ref, kind, [['ext:in', -u], ...ownerSplit(u, ref)], note);
  }
  function adPaid(campaign, payment) { // call inside the payment transaction
    const u = Math.round(payment.amount_rwf * U);
    if (campaign && campaign.status === 'active') post('adpay:' + payment.id, 'ad_payment', [['ext:in', -u], ['escrow:ad:' + campaign.id, u]], 'Ad campaign ' + campaign.id);
    else post('adpay:' + payment.id, 'ad_payment_refundable', [['ext:in', -u], ['refund_due:ad:' + (campaign ? campaign.id : 'pay' + payment.id), u]], 'Payment that could not start a campaign');
  }
  const unitU = (c) => Math.floor(c.price_rwf * U / c.target_views);

  // ---------- campaign close-out: leftover escrow after the last settlement ----------
  function closeCampaigns() {
    const rows = db.prepare(`SELECT a.* FROM ad_campaigns a WHERE a.status IN ('completed','ended') AND a.paid=1 AND a.ended_at IS NOT NULL AND a.ended_at < unixepoch() - ?
      AND NOT EXISTS (SELECT 1 FROM ad_events e WHERE e.campaign_id=a.id AND e.billable=1 AND e.settled=0)`).all(Math.max(3600, settingNum('fin_hold_hours', 12) * 3600 + 3600));
    for (const a of rows) {
      const left = bal('escrow:ad:' + a.id); if (left <= 0) continue;
      const rf = db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM refunds WHERE source='ad' AND source_id=?").get(a.id).n;
      const refundU = Math.min(left, Math.round(num(rf) * U)); const dust = left - refundU;
      db.exec('BEGIN'); try {
        const e = [['escrow:ad:' + a.id, -left]]; if (refundU > 0) e.push(['refund_due:ad:' + a.id, refundU]); e.push(...ownerSplit(dust, 'close:' + a.id));
        post('close:' + a.id, 'ad_closeout', e, 'Campaign ' + a.id + ' closed'); db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
    }
  }
  kit.fin_refundToWallet = (r) => { // an ad refund paid into the advertiser's wallet automatically
    const u = Math.round(r.amount_rwf * U); const due = bal('refund_due:ad:' + r.source_id); const amt = Math.min(due, u); if (amt <= 0) return;
    post('refund:' + r.id, 'refund_to_wallet', [['refund_due:ad:' + r.source_id, -amt], ['walletref:' + r.user_id, amt]]);
  };
  kit.fin_refundProcessed = (r) => { // an administrator sent a refund by hand (refunds are the only manual money action that remains)
    if (r.source !== 'ad') return; const u = Math.round(r.amount_rwf * U); const due = bal('refund_due:ad:' + r.source_id);
    const amt = Math.min(due, u); if (amt <= 0) return;
    db.exec('BEGIN'); try { post('refund:' + r.id, 'refund_paid', [['refund_due:ad:' + r.source_id, -amt], ['ext:out', amt]]); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); }
  };

  // ---------- daily settlement ----------
  const dayStr = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
  const ELIG = () => kit.copyrightEligibleSql || "('approved','cleared')";
  function settleDay(day) {
    const start = Date.parse(day + 'T00:00:00Z') / 1000; const end = start + 86400; const pct = Math.min(100, Math.max(0, settingNum('creator_share_percent', 65)));
    const camps = db.prepare(`SELECT e.campaign_id cid, COUNT(*) k, a.price_rwf, a.target_views FROM ad_events e JOIN ad_campaigns a ON a.id=e.campaign_id
      WHERE e.billable=1 AND e.settled=0 AND e.created_at < ? GROUP BY e.campaign_id, a.price_rwf, a.target_views`).all(end);
    const views = db.prepare(`SELECT p.user_id uid, COUNT(*) n, MAX(CASE WHEN m.status='approved' AND u.status='active' THEN 1 ELSE 0 END) monetized
      FROM post_views v JOIN posts p ON p.id=v.post_id JOIN content_copyright cc ON cc.post_id=p.id AND cc.status IN ${ELIG()} JOIN users u ON u.id=p.user_id
      LEFT JOIN monetization_applications m ON m.user_id=p.user_id WHERE v.day=? AND p.status='published' GROUP BY p.user_id`).all(day);
    const first = !db.prepare('SELECT 1 FROM fin_days WHERE day=?').get(day); const stamp = Date.now();
    db.exec('BEGIN');
    try {
      // 1) release earned ad revenue from the campaign escrows
      let revenueU = 0; const entries = [];
      for (const c of camps) {
        const want = c.k * unitU(c); const have = bal('escrow:ad:' + c.cid); const take = Math.min(want, Math.max(0, have));
        if (take > 0) { entries.push(['escrow:ad:' + c.cid, -take]); revenueU += take; }
        db.prepare("UPDATE ad_events SET settled=1 WHERE campaign_id=? AND billable=1 AND settled=0 AND created_at < ?").run(c.cid, end);
      }
      const poolAdd = Math.floor(revenueU * pct / 100); const ownersU = revenueU - poolAdd;
      if (revenueU > 0) { entries.push(['pool:creators', poolAdd], ...ownerSplit(ownersU, 'rev:' + day)); post('rev:' + day + ':' + stamp, 'ad_revenue', entries, `${camps.length} campaign(s)`); }
      // 2) share the whole pool by that day's valid views (only when there were views; otherwise it rolls over untouched)
      const pool = bal('pool:creators'); const total = views.reduce((a, r) => a + num(r.n), 0); let distributed = 0; let platformU = 0;
      if (first && pool > 0 && total > 0) {
        const e2 = []; let used = 0;
        for (const r of views) {
          const part = Math.floor(pool * num(r.n) / total); if (part <= 0) continue; used += part;
          if (num(r.monetized) === 1) { e2.push(['creator:' + r.uid, part]); distributed += part; db.prepare('INSERT OR IGNORE INTO creator_earnings(day,user_id,views,amount_u) VALUES (?,?,?,?)').run(day, r.uid, num(r.n), part); }
          else platformU += part;
        }
        if (used > 0) { e2.unshift(['pool:creators', -used]); if (platformU > 0) e2.push(...ownerSplit(platformU, 'pool:' + day)); post('pool:' + day, 'pool_distribution', e2, `${total} valid views`); }
      }
      db.prepare('INSERT OR IGNORE INTO fin_days(day,revenue_u,creator_pool_u,distributed_u,platform_u,rolled_u,views_total,views_monetized) VALUES (?,?,?,?,?,?,?,?)')
        .run(day, revenueU, poolAdd, distributed, ownersU + platformU, bal('pool:creators'), total, views.filter((r) => num(r.monetized) === 1).reduce((a, r) => a + num(r.n), 0));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    creditWallets(day);
  }
  // accrued micro-RWF -> whole RWF in the creator's wallet
  function creditWallets(day) {
    const rows = db.prepare("SELECT account, COALESCE(SUM(amount_u),0) b FROM fin_entries WHERE account LIKE 'creator:%' GROUP BY account HAVING COALESCE(SUM(amount_u),0) >= ?").all(U);
    for (const r of rows) {
      const uid = parseInt(String(r.account).slice(8), 10); const whole = Math.floor(num(r.b) / U); if (!uid || whole < 1) continue; const ref = 'adshare:' + day + ':' + uid;
      db.exec('BEGIN'); try {
        if (post('w:' + ref, 'wallet_credit', [['creator:' + uid, -whole * U], ['walletad:' + uid, whole * U]])) {
          kit.creditWallet(uid, 'adjustment', whole, ref, 'Ad revenue share'); notifySystem(uid, 'wallet', `RWF ${whole.toLocaleString('en-US')} of ad revenue was added to your wallet.`, '/wallet');
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); console.error('[tokpat] wallet credit failed:', e.message); }
    }
  }
  let running = false;
  async function settle(force) {
    if (running) return { ran: false }; running = true;
    try {
      const hold = settingNum('fin_hold_hours', 12) * 3600; const now = kit.now(); const today = dayStr(now);
      const lastDay = (db.prepare('SELECT MAX(day) d FROM fin_days').get() || {}).d || '0000-00-00';
      const ev = db.prepare('SELECT MIN(created_at) t FROM ad_events WHERE billable=1 AND settled=0').get(); const pv = db.prepare('SELECT MIN(day) d FROM post_views WHERE day > ?').get(lastDay);
      const days = new Set();
      if (ev && ev.t) days.add(dayStr(num(ev.t)));
      for (const r of db.prepare('SELECT DISTINCT day d FROM post_views WHERE day > ? AND day < ? ORDER BY day LIMIT 40').all(lastDay, today)) days.add(r.d);
      void pv; let done = 0;
      for (const d of [...days].sort()) {
        if (d >= today) continue; const closes = Date.parse(d + 'T00:00:00Z') / 1000 + 86400;
        if (!force && closes + hold > now) continue; if (db.prepare('SELECT 1 FROM fin_days WHERE day=?').get(d)) { if (!db.prepare('SELECT 1 FROM ad_events WHERE billable=1 AND settled=0 AND created_at < ? LIMIT 1').get(closes)) continue; }
        settleDay(d); done++;
      }
      sweepHolding(); closeCampaigns(); return { ran: true, days: done };
    } catch (e) { console.error('[tokpat] settlement failed; will retry:', e && e.message || e); return { ran: false, error: String(e && e.message || e) }; }
    finally { running = false; }
  }
  setInterval(() => { settle(false); }, 10 * 60e3).unref(); setTimeout(() => { settle(false); }, 20e3).unref();

  // ---------- integrity audit ----------
  function audit() {
    const checks = []; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
    const unbalanced = db.prepare('SELECT COUNT(*) n FROM (SELECT txn_id FROM fin_entries GROUP BY txn_id HAVING SUM(amount_u) <> 0) t').get().n;
    add('Every transaction balances to zero', num(unbalanced) === 0, num(unbalanced) + ' unbalanced');
    const neg = db.prepare("SELECT account, SUM(amount_u) b FROM fin_entries WHERE account <> 'ext:in' GROUP BY account HAVING SUM(amount_u) < 0").all();
    add('No account is overdrawn', neg.length === 0, neg.length ? neg.slice(0, 3).map((r) => r.account).join(', ') : 'ok');
    const all = num(db.prepare('SELECT COALESCE(SUM(amount_u),0) n FROM fin_entries').get().n); add('Money in = money held + money paid out', all === 0, 'difference ' + all);
    const walletAd = balLike('walletad:%'); const ledgerAd = num(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE kind='adjustment' AND ref LIKE 'adshare:%'").get().n) * U;
    add('Creator wallets hold exactly what was credited from the pool', walletAd === ledgerAd, `ledger ${ledgerAd / U} RWF vs finance ${walletAd / U} RWF`);
    const poolIn = num(db.prepare("SELECT COALESCE(SUM(amount_u),0) n FROM fin_entries WHERE account='pool:creators' AND amount_u>0").get().n);
    add('Creator wallets never exceed the creators\' pool', ledgerAd <= poolIn, `credited ${ledgerAd / U} of ${Math.floor(poolIn / U)} RWF`);
    const lo = num(db.prepare("SELECT COALESCE(SUM(-amount_rwf),0) n FROM wallet_ledger WHERE kind='withdrawal' AND ref LIKE 'p:%'").get().n);
    const lr = num(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE kind='withdrawal_refund' AND ref LIKE 'p:%'").get().n);
    const po = num(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM payouts WHERE kind='creator' AND status<>'failed'").get().n);
    add('Creator withdrawals match their payouts', lo - lr === po, `wallet debits ${lo - lr} vs payouts ${po}`);
    const holds = balLike('hold:payout:%'); const fly = num(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM payouts WHERE kind='owner' AND status IN ('queued','sending','processing','stuck')").get().n) * U;
    add('Owner money in transit matches owner payouts', holds === fly, `held ${holds / U} vs in-flight ${fly / U} RWF`);
    const negW = db.prepare('SELECT COUNT(*) n FROM (SELECT user_id FROM wallet_ledger GROUP BY user_id HAVING SUM(amount_rwf) < 0) t').get().n;
    add('No creator wallet is negative', num(negW) === 0, num(negW) + ' negative');
    const stuck = db.prepare("SELECT COUNT(*) n FROM payouts WHERE status='stuck'").get().n; add('No payout is stuck', num(stuck) === 0, num(stuck) + ' stuck (waiting for the provider to report a final result)');
    return { ok: checks.every((c) => c.ok), checks };
  }

  kit.fin = { refundToWallet: (r) => kit.fin_refundToWallet(r), post, bal, revenue, adPaid, owners, ownerSplit, audit, settle, U };

  // ---------- admin dashboard: creators' pool (platform-wide) + the signed-in owner's own wallet only ----------
  const rwf = (u) => Math.floor(u / U);
  route('GET', '/api/tc/finance', { admin: true }, () => {
    const ins = -bal('ext:in'); const poolIn = num(db.prepare("SELECT COALESCE(SUM(amount_u),0) n FROM fin_entries WHERE account='pool:creators' AND amount_u>0").get().n);
    const credited = balLike('walletad:%'); const accrued = balLike('creator:%'); const pool = bal('pool:creators');
    const wallets = num(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE kind='adjustment' AND ref LIKE 'adshare:%'").get().n);
    const monetized = num(db.prepare("SELECT COUNT(*) n FROM monetization_applications WHERE status='approved'").get().n);
    return {
      creators: { share_percent: Math.min(100, Math.max(0, settingNum('creator_share_percent', 65))), pool_total_rwf: rwf(poolIn), in_pool_now_rwf: rwf(pool), accrued_rwf: rwf(accrued), credited_to_wallets_rwf: rwf(credited), wallets_ad_earnings_rwf: wallets,
        withdrawn_rwf: num(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM payouts WHERE kind='creator' AND status='paid'").get().n), in_flight_rwf: num(db.prepare("SELECT COALESCE(SUM(amount_rwf),0) n FROM payouts WHERE kind='creator' AND status IN ('queued','sending','processing','stuck')").get().n),
        monetized_creators: monetized, within_pool: wallets * U <= poolIn },
      marketplace: (() => { const h = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_rwf),0) t FROM orders WHERE status IN ('paid','shipped')").get(); const fee = num(db.prepare("SELECT COALESCE(SUM(e.amount_u),0) n FROM fin_entries e JOIN fin_txns t ON t.id=e.txn_id WHERE t.kind='marketplace_fee' AND e.account LIKE 'owner:%'").get().n);
        return { commission_percent: settingNum('marketplace_fee_percent', 3), held_orders: num(h.n), held_rwf: num(h.t), commission_to_owner_wallets_rwf: rwf(fee) }; })(),
      received_rwf: rwf(ins), hold_hours: settingNum('fin_hold_hours', 12),
      days: db.prepare('SELECT * FROM fin_days ORDER BY day DESC LIMIT 14').all().map((d) => ({ day: d.day, ad_revenue_rwf: rwf(num(d.revenue_u)), creators_pool_added_rwf: rwf(num(d.creator_pool_u)), views: d.views_total, monetized_views: d.views_monetized })),
      top: db.prepare('SELECT e.user_id, u.username, SUM(e.amount_u) a, SUM(e.views) v FROM creator_earnings e JOIN users u ON u.id=e.user_id GROUP BY e.user_id, u.username ORDER BY a DESC LIMIT 20').all().map((r) => ({ username: r.username, earned_rwf: Math.floor(num(r.a) / U), valid_views: num(r.v) })),
      audit: audit(), payouts: db.prepare("SELECT status, COUNT(*) n FROM payouts GROUP BY status").all() };
  });
  route('POST', '/api/tc/finance/settle', { admin: true }, async () => ({ ...(await settle(false)), audit: audit() }));

  // The owner's wallet. Everything here is keyed to the signed-in administrator; there is no way to name another account.
  route('GET', '/api/tc/owner/wallet', { admin: true }, (c) => {
    const id = c.admin.id; const acc = 'owner:' + id; const b = bal(acc);
    return { balance_rwf: rwf(b), balance_exact: (b / U).toFixed(6), is_owner: owners().includes(id), owners_count: owners().length,
      history: db.prepare(`SELECT t.kind, t.note, t.created_at, e.amount_u FROM fin_entries e JOIN fin_txns t ON t.id=e.txn_id WHERE e.account=? ORDER BY e.id DESC LIMIT 100`).all(acc).map((r) => ({ kind: r.kind, note: r.note, at: r.created_at, rwf: Math.round(num(r.amount_u) / U * 1e6) / 1e6 })),
      payouts: db.prepare("SELECT id, method, label, amount_rwf, currency, ext_amount, status, failure_reason, created_at, completed_at FROM payouts WHERE kind='owner' AND user_id=? ORDER BY id DESC LIMIT 50").all(id),
      methods: kit.payouts ? kit.payouts.catalog() : [], min_rwf: settingNum('min_owner_withdrawal_rwf', 1000) };
  });
  route('POST', '/api/tc/owner/withdraw', { admin: true }, (c) => {
    const id = c.admin.id; if (!owners().includes(id)) throw forbidden('This administrator account is not an owner wallet holder.');
    if (!A.rateLimit('owd:' + id, 10, 86400e3)) throw new HttpError(429, 'Too many withdrawals today.');
    const u = db.prepare('SELECT password_hash, totp_enabled, totp_secret FROM users WHERE id=?').get(id);
    if (!A.verifyPassword(String(c.body.password || ''), u.password_hash)) throw new HttpError(403, 'Your password is incorrect.');
    if (u.totp_enabled && !A.verifyTotp(u.totp_secret, c.body.code)) throw new HttpError(403, 'The authenticator code is incorrect.');
    const amount = Number(c.body.amount_rwf); const min = settingNum('min_owner_withdrawal_rwf', 1000); if (!Number.isInteger(amount) || amount < min) throw bad(`The minimum withdrawal is RWF ${min.toLocaleString('en-US')}.`);
    const q = kit.payouts.prepare(String(c.body.method || ''), c.body.details || {}, amount);
    let pid;
    db.exec('BEGIN'); try {
      if (bal('owner:' + id) < amount * U) throw bad('Your wallet balance is too low.');
      const r = db.prepare("INSERT INTO payouts(kind,user_id,method,amount_rwf,currency,ext_amount,details,label,next_run_at) VALUES ('owner',?,?,?,?,?,?,?,0)").run(id, q.method, amount, q.currency, q.ext_amount, JSON.stringify(q.details), q.label);
      pid = Number(r.lastInsertRowid); post('ow:' + pid, 'owner_withdrawal', [['owner:' + id, -amount * U], ['hold:payout:' + pid, amount * U]], q.label); db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    A.audit(id, 'owner.withdraw', 'payout:' + pid, `RWF ${amount} via ${q.method}`, c.ip); kit.payouts.kick();
    return { ok: true, payout_id: pid, balance_rwf: rwf(bal('owner:' + id)) };
  });
  // called by the payout worker
  kit.fin.ownerPayoutDone = (p) => { const u = p.amount_rwf * U; post('pd:' + p.id + ':paid', 'owner_payout_paid', [['hold:payout:' + p.id, -u], ['ext:out', u]], p.label); };
  kit.fin.ownerPayoutFailed = (p) => { const u = p.amount_rwf * U; post('pd:' + p.id + ':fail', 'owner_payout_returned', [['hold:payout:' + p.id, -u], ['owner:' + p.user_id, u]], 'Payout failed: returned to your wallet'); };
};
