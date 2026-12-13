'use strict';
// Creator monetization (apply -> admin approves), wallet ledger, tips and withdrawal requests.
// Withdrawals are requests that the owner pays out manually from their MoMo/Airtel account and then marks paid with a
// reference. Automatic payouts need MTN/Airtel *disbursement* products, which are separate contracts and are not integrated.
module.exports = (kit) => {
  const { route, db, A, bad, forbidden, notFound, int, HttpError, notifySystem, setting, settingNum } = kit;

  const balanceOf = (uid) => db.prepare('SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE user_id=?').get(uid).n;
  kit.creditWallet = (uid, kind, amount, ref, note) => db.prepare('INSERT OR IGNORE INTO wallet_ledger(user_id,kind,amount_rwf,ref,note) VALUES (?,?,?,?,?)').run(uid, kind, amount, ref, note || null).changes;
  const stats = (uid) => ({
    followers: db.prepare('SELECT COUNT(*) n FROM follows WHERE followee_id=?').get(uid).n,
    // Only likes on copyright-cleared posts count; flagged, pending, disputed and manual-review posts are excluded.
    likes: db.prepare("SELECT COUNT(*) n FROM likes l JOIN posts p ON p.id=l.post_id JOIN content_copyright cc ON cc.post_id=p.id WHERE p.user_id=? AND p.status='published' AND cc.status IN ('approved','cleared')").get(uid).n,
    excluded_likes: db.prepare("SELECT COUNT(*) n FROM likes l JOIN posts p ON p.id=l.post_id JOIN content_copyright cc ON cc.post_id=p.id WHERE p.user_id=? AND p.status='published' AND cc.status NOT IN ('approved','cleared')").get(uid).n });
  const app = (uid) => db.prepare('SELECT * FROM monetization_applications WHERE user_id=?').get(uid) || null;
  const isMonetized = (uid) => { const a = app(uid); return !!a && a.status === 'approved'; };
  const hasShop = (uid) => !!db.prepare("SELECT 1 FROM shops WHERE owner_id=? AND status='active'").get(uid);

  route('GET', '/api/monetization', (c) => {
    const st = stats(c.user.id); const minF = settingNum('monetization_min_followers', 5000); const minL = settingNum('monetization_min_likes', 10000);
    return { enabled: setting('monetization_enabled', '1') === '1', min_followers: minF, min_likes: minL, ...st, eligible: st.followers >= minF && st.likes >= minL, application: app(c.user.id) };
  });
  route('POST', '/api/monetization/apply', (c) => {
    if (setting('monetization_enabled', '1') !== '1') throw new HttpError(503, 'Monetization is paused by the administrator.');
    const st = stats(c.user.id); const minF = settingNum('monetization_min_followers', 5000); const minL = settingNum('monetization_min_likes', 10000);
    if (st.followers < minF || st.likes < minL) throw bad(`You need ${minF.toLocaleString('en-US')} followers and ${minL.toLocaleString('en-US')} likes. You have ${st.followers.toLocaleString('en-US')} followers and ${st.likes.toLocaleString('en-US')} likes.`);
    const a = app(c.user.id);
    if (a && ['pending', 'approved'].includes(a.status)) throw new HttpError(409, a.status === 'pending' ? 'Your application is already waiting for review.' : 'You are already approved.');
    if (a && a.status === 'suspended') throw forbidden('Monetization is suspended for your account.');
    // Automatic review: the requirements were checked above, so an eligible creator is approved at once (no administrator step).
    db.prepare(`INSERT INTO monetization_applications(user_id,status,followers,likes,note,applied_at,reviewed_at) VALUES (?, 'approved', ?, ?, NULL, unixepoch(), unixepoch())
      ON CONFLICT(user_id) DO UPDATE SET status='approved', followers=excluded.followers, likes=excluded.likes, note=NULL, applied_at=unixepoch(), reviewed_at=unixepoch()`).run(c.user.id, st.followers, st.likes);
    notifySystem(c.user.id, 'monetization', 'Monetization is on. You can now receive tips and withdraw earnings.', '/wallet');
    return { application: app(c.user.id) };
  });

  kit.hasRefundCredit = (uid) => !!db.prepare("SELECT 1 FROM wallet_ledger WHERE user_id=? AND kind='adjustment' AND (ref LIKE 'orefund:%' OR ref LIKE 'arefund:%') LIMIT 1").get(uid); // refunds can always be withdrawn
  route('GET', '/api/wallet', (c) => {
    const uid = c.user.id;
    return { balance_rwf: balanceOf(uid), monetized: isMonetized(uid), has_shop: hasShop(uid), can_withdraw: (isMonetized(uid) || hasShop(uid) || kit.hasRefundCredit(uid)),
      min_withdrawal_rwf: settingNum('min_withdrawal_rwf', 5000), tip_fee_percent: settingNum('tip_fee_percent', 0), marketplace_fee_percent: settingNum('marketplace_fee_percent', 3),
      ledger: db.prepare('SELECT id, kind, amount_rwf, ref, note, created_at FROM wallet_ledger WHERE user_id=? ORDER BY id DESC LIMIT 60').all(uid),
      withdrawals: db.prepare('SELECT id, amount_rwf, provider, status, reference, note, created_at, processed_at FROM withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 30').all(uid), ...kit.walletPayoutInfo(uid) };
  });
  route('POST', '/api/wallet/withdraw', (c) => kit.requestCreatorPayout(c)); // own wallet only; paid automatically by modules/payouts.js

  // ---- tips ----
  kit.payables.tip = {
    resolve(user, id) { const t = db.prepare("SELECT * FROM tips WHERE id=? AND from_user=? AND status='pending'").get(id, user.id); if (!t) throw notFound('Tip not found'); return { amount_rwf: t.amount_rwf, description: 'Tokpat tip' }; },
    onSuccess(p) {
      const t = db.prepare('SELECT * FROM tips WHERE id=?').get(p.ref_id); if (!t || t.status === 'paid') return;
      db.prepare("UPDATE tips SET status='paid' WHERE id=?").run(t.id);
      kit.creditWallet(t.to_user, 'tip', t.amount_rwf - t.fee_rwf, 'tip:' + t.id, 'Tip received'); if (t.fee_rwf > 0 && kit.fin) kit.fin.revenue('tipfee:' + t.id, 'tip_fee', t.fee_rwf);
      const from = db.prepare('SELECT full_name, username FROM users WHERE id=?').get(t.from_user);
      notifySystem(t.to_user, 'tip', `${from.full_name} sent you a tip of RWF ${(t.amount_rwf - t.fee_rwf).toLocaleString('en-US')}${t.message ? ': ' + t.message : ''}`, '/wallet');
    },
    onFail(p) { db.prepare("UPDATE tips SET status='failed' WHERE id=? AND status='pending'").run(p.ref_id); },
  };
  route('POST', '/api/tips', (c) => {
    const to = kit.findUser(String(c.body.username || '')); if (to.id === c.user.id) throw bad('You cannot tip yourself.');
    if (kit.isBlockedEitherWay(c.user.id, to.id)) throw forbidden('Unavailable.');
    if (!isMonetized(to.id)) throw bad('This creator is not accepting tips.');
    const amount = Number(c.body.amount); if (!Number.isInteger(amount) || amount < 100 || amount > 1000000) throw bad('Tip amount must be between RWF 100 and 1,000,000.');
    const fee = Math.floor(amount * settingNum('tip_fee_percent', 0) / 100);
    const r = db.prepare('INSERT INTO tips(from_user,to_user,amount_rwf,fee_rwf,message) VALUES (?,?,?,?,?)').run(c.user.id, to.id, amount, fee, String(c.body.message || '').slice(0, 140));
    return { tip: { id: Number(r.lastInsertRowid), amount_rwf: amount, fee_rwf: fee } };
  });

  // ---- admin ----
  route('GET', '/api/tc/monetization', { admin: true }, () => ({
    applications: db.prepare(`SELECT m.user_id, m.status, m.followers, m.likes, m.note, m.applied_at, m.reviewed_at, u.username, u.full_name FROM monetization_applications m JOIN users u ON u.id=m.user_id ORDER BY (m.status='pending') DESC, m.applied_at DESC LIMIT 100`).all()
      .map((a) => ({ ...a, current: stats(a.user_id) })),
    withdrawals: db.prepare(`SELECT w.id, w.user_id, w.amount_rwf, w.provider, w.msisdn, w.status, w.reference, w.note, w.created_at, w.processed_at, u.username FROM withdrawals w JOIN users u ON u.id=w.user_id ORDER BY (w.status='pending') DESC, w.id DESC LIMIT 100`).all(),
    wallet_liability_rwf: db.prepare('SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger').get().n }));
  route('POST', '/api/tc/monetization/:userId', { admin: true }, (c) => {
    const uid = int(c.params.userId, 'user'); const a = app(uid); if (!a) throw notFound('Application not found');
    const action = c.body.action; const map = { approve: 'approved', reject: 'rejected', suspend: 'suspended', restore: 'approved' };
    if (!map[action]) throw bad('Invalid action.');
    const note = String(c.body.note || '').slice(0, 300); if (action === 'reject' && !note) throw bad('Give a reason for rejecting.');
    db.prepare('UPDATE monetization_applications SET status=?, note=?, reviewed_at=unixepoch() WHERE user_id=?').run(map[action], note || null, uid);
    const msg = { approve: 'Your monetization application was approved. You can now receive tips and withdraw earnings.', reject: 'Your monetization application was not approved: ' + note, suspend: 'Monetization was suspended for your account.' + (note ? ' ' + note : ''), restore: 'Monetization was restored for your account.' }[action];
    notifySystem(uid, 'monetization', msg, '/wallet'); A.audit(c.admin.id, 'monetization.' + action, 'user:' + uid, note, c.ip); return { ok: true };
  });
  // Legacy manual withdrawals (before automatic payouts): anything still pending is returned to the wallet once, so the creator can withdraw again automatically.
  setTimeout(() => {
    try {
      for (const w of db.prepare("SELECT * FROM withdrawals WHERE status='pending'").all()) {
        db.exec('BEGIN'); try { db.prepare("UPDATE withdrawals SET status='rejected', note='Replaced by automatic payouts: the amount was returned to your wallet', processed_at=unixepoch() WHERE id=? AND status='pending'").run(w.id);
          if (kit.creditWallet(w.user_id, 'withdrawal_refund', w.amount_rwf, 'w:' + w.id, 'Returned: withdrawals are now automatic')) notifySystem(w.user_id, 'withdrawal', 'Withdrawals are now paid automatically. Your pending request was returned to your wallet, please withdraw again.', '/wallet'); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); }
      }
    } catch (e) { console.error('[tokpat] legacy withdrawal migration failed:', e.message); }
  }, 5000).unref();
};
