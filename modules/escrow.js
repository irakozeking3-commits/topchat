'use strict';
// Marketplace trust, fully automatic (no administrator approval anywhere):
//  * The buyer's payment is held by the platform (escrow). The seller is credited only when the sale is released.
//  * Release happens (a) when the buyer confirms, (b) when the seller enters the buyer's one-time DELIVERY CODE at handover,
//    or (c) automatically N days after shipping if the buyer neither confirmed nor reported a problem.
//  * If the seller never ships by the deadline, the order is cancelled and the buyer is refunded automatically.
//  * A buyer can report a problem while the order is in transit: auto-release stops, the seller has a response window; a seller who does not respond,
//    or who cannot agree within the decision window, loses the dispute and the buyer is refunded. (Sellers protect themselves with the delivery code.)
//  * Refunds go to the buyer's Tokpat wallet at once and can be withdrawn automatically like any other wallet money.
//  * Abuse limits: buyers with repeated lost disputes cannot open new ones; shops with many refunded disputes are suspended automatically.
const crypto = require('node:crypto');

module.exports = (kit) => {
  const { route, db, A, bad, forbidden, notFound, int, HttpError, notifySystem, settingNum, clip } = kit; const now = () => kit.now();
  const days = (k, d) => settingNum(k, d) * 86400;
  const owner = (o) => (o.owner_id ? o : { ...o, owner_id: db.prepare('SELECT owner_id FROM shops WHERE id=?').get(o.shop_id).owner_id });

  function ensure(o) { // creates the trust record the first time an order is seen as paid (also covers orders paid before this version)
    let t = db.prepare('SELECT * FROM order_trust WHERE order_id=?').get(o.id);
    if (!t) { db.prepare('INSERT OR IGNORE INTO order_trust(order_id,code,ship_by) VALUES (?,?,?)').run(o.id, String(crypto.randomInt(100000, 1000000)), now() + days('order_ship_days', 5)); t = db.prepare('SELECT * FROM order_trust WHERE order_id=?').get(o.id); }
    return t;
  }
  const feeOf = (o) => Math.floor(o.total_rwf * settingNum('marketplace_fee_percent', 0) / 100);

  // ---------- release the escrow to the seller ----------
  function release(o0, how) {
    const o = owner(o0); let ok = false;
    db.exec('BEGIN'); try {
      const r = db.prepare("UPDATE orders SET status='delivered', delivered_at=?, updated_at=unixepoch() WHERE id=? AND status IN ('paid','shipped')").run(now(), o.id);
      if (r.changes) {
        const fee = feeOf(o); kit.creditWallet(o.owner_id, 'sale', o.total_rwf - fee, 'order:' + o.id, `Sale: order #${o.id}`); if (fee > 0 && kit.fin) kit.fin.revenue('mfee:' + o.id, 'marketplace_fee', fee);
        ensure(o); db.prepare('UPDATE order_trust SET released_by=?, released_at=? WHERE order_id=?').run(how, now(), o.id);
        db.prepare("UPDATE order_disputes SET status='withdrawn', resolved_at=? WHERE order_id=? AND status='open'").run(now(), o.id); ok = true;
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (ok) {
      const why = { buyer: 'The buyer confirmed receipt.', code: 'The delivery code was entered at handover.', auto: 'The buyer did not report a problem in time.' }[how] || '';
      notifySystem(o.owner_id, 'order_delivered', `Order #${o.id} is complete. ${why} The earnings are in your wallet.`, '/wallet');
      if (how !== 'buyer') notifySystem(o.buyer_id, 'order_delivered', `Order #${o.id} is complete. ${why}`, '/orders');
    }
    return ok;
  }
  // ---------- refund the buyer (credited to the wallet immediately) ----------
  function refund(o0, reason, status = 'refunded') {
    const o = owner(o0); let ok = false;
    db.exec('BEGIN'); try {
      const was = db.prepare('SELECT status FROM orders WHERE id=?').get(o.id).status;
      const r = db.prepare("UPDATE orders SET status=?, updated_at=unixepoch() WHERE id=? AND status IN ('paid','shipped')").run(status, o.id);
      if (r.changes) {
        if (was === 'paid') db.prepare('UPDATE products SET stock = stock + (SELECT qty FROM order_items oi WHERE oi.order_id=? AND oi.product_id=products.id) WHERE id IN (SELECT product_id FROM order_items WHERE order_id=?)').run(o.id, o.id);
        db.prepare('INSERT OR IGNORE INTO refunds(source,source_id,user_id,amount_rwf,reason) VALUES (?,?,?,?,?)').run('order', o.id, o.buyer_id, o.total_rwf, reason);
        db.prepare("UPDATE order_disputes SET status='refunded', resolved_at=? WHERE order_id=? AND status='open'").run(now(), o.id); ok = true;
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (ok) { processRefunds(); notifySystem(o.owner_id, 'order_refunded', `Order #${o.id} was refunded to the buyer: ${reason}`, '/sell'); guardShop(o.shop_id); }
    return ok;
  }
  // refunds (orders and ads) are paid into the wallet automatically
  function processRefunds() {
    for (const r of db.prepare("SELECT * FROM refunds WHERE status='pending' ORDER BY id LIMIT 50").all()) {
      db.exec('BEGIN'); try {
        if (db.prepare("UPDATE refunds SET status='processed', reference='wallet', processed_at=unixepoch() WHERE id=? AND status='pending'").run(r.id).changes) {
          kit.creditWallet(r.user_id, 'adjustment', r.amount_rwf, (r.source === 'ad' ? 'arefund:' : 'orefund:') + r.id, 'Refund: ' + (r.source === 'ad' ? 'ad campaign' : 'order #' + r.source_id));
          if (r.source === 'ad' && kit.fin && kit.fin.refundToWallet) kit.fin.refundToWallet(r);
          db.exec('COMMIT'); notifySystem(r.user_id, 'refund', `RWF ${Number(r.amount_rwf).toLocaleString('en-US')} was refunded to your wallet. You can withdraw it from the Wallet page.`, '/wallet');
        } else db.exec('ROLLBACK');
      } catch (e) { db.exec('ROLLBACK'); console.error('[tokpat] refund failed; will retry:', e.message); }
    }
  }
  // many refunded disputes in a short time: the shop is suspended automatically (an administrator can reinstate it)
  function guardShop(shopId) {
    const since = now() - 30 * 86400; const lost = db.prepare("SELECT COUNT(*) n FROM order_disputes d JOIN orders o ON o.id=d.order_id WHERE o.shop_id=? AND d.status='refunded' AND d.resolved_at>=?").get(shopId, since).n;
    const total = db.prepare('SELECT COUNT(*) n FROM orders WHERE shop_id=? AND created_at>=? AND status IN (\'paid\',\'shipped\',\'delivered\',\'refunded\')').get(shopId, since).n;
    if (lost >= settingNum('shop_auto_suspend_disputes', 3) && lost * 100 >= settingNum('shop_auto_suspend_percent', 25) * Math.max(1, total)) {
      const s = db.prepare("UPDATE shops SET status='suspended' WHERE id=? AND status='active'").run(shopId); if (s.changes) { const sh = db.prepare('SELECT owner_id FROM shops WHERE id=?').get(shopId); notifySystem(sh.owner_id, 'shop_suspended', 'Your shop was suspended automatically because several buyers were refunded after problems with their orders.', '/sell'); }
    }
  }

  // ---------- hooks used by market.js ----------
  kit.escrow = { ensure, release, refund, processRefunds, info(o, isBuyer) {
    if (!['paid', 'shipped', 'delivered', 'refunded', 'cancelled'].includes(o.status)) return null; const t = o.status === 'paid' || o.status === 'shipped' ? ensure(o) : db.prepare('SELECT * FROM order_trust WHERE order_id=?').get(o.id);
    const d = db.prepare('SELECT * FROM order_disputes WHERE order_id=?').get(o.id); const live = o.status === 'paid' || o.status === 'shipped';
    return { held: live, code: isBuyer && live && t ? t.code : undefined, ship_by: t && o.status === 'paid' ? t.ship_by : null, auto_release_at: t && o.status === 'shipped' && !(d && d.status === 'open') ? t.auto_release_at : null, released_by: t && t.released_by || null,
      dispute: d ? { status: d.status, reason: d.reason, detail: d.detail, seller_reply: d.seller_reply, respond_by: d.respond_by, decide_by: d.decide_by, opened_at: d.opened_at } : null };
  } };

  // ---------- routes ----------
  const orderFor = (c) => { const o = db.prepare('SELECT o.*, s.owner_id FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=?').get(int(c.params.id)); if (!o || (o.buyer_id !== c.user.id && o.owner_id !== c.user.id)) throw notFound('Order not found'); return o; };
  const sellerOf = (c) => { const o = orderFor(c); if (o.owner_id !== c.user.id) throw forbidden('Only the seller can do this.'); return o; };
  const buyerOf = (c) => { const o = orderFor(c); if (o.buyer_id !== c.user.id) throw forbidden('Only the buyer can do this.'); return o; };

  // seller hands the goods over and types the code the buyer reads out: proof of delivery, released at once
  route('POST', '/api/market/orders/:id/complete', (c) => {
    const o = sellerOf(c); if (!['paid', 'shipped'].includes(o.status)) throw bad('This order cannot be completed now.'); const t = ensure(o);
    if (t.code_locked_until > now()) throw new HttpError(429, 'Too many wrong codes. Try again later.');
    const given = String(c.body.code || '').replace(/\D/g, ''); const okc = given.length === 6 && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(t.code));
    if (!okc) { const n = t.code_attempts + 1; db.prepare('UPDATE order_trust SET code_attempts=?, code_locked_until=? WHERE order_id=?').run(n % 5, n >= 5 ? now() + 3600 : 0, o.id); throw bad('That delivery code is not correct.'); }
    release(o, 'code'); return { ok: true };
  });
  route('POST', '/api/market/orders/:id/seller-cancel', (c) => { const o = sellerOf(c); if (o.status !== 'paid') throw bad('Only paid orders that are not shipped yet can be cancelled.'); refund(o, 'The seller cancelled the order', 'cancelled'); notifySystem(o.buyer_id, 'order_cancelled', `Order #${o.id} was cancelled by the seller. You were refunded to your wallet.`, '/orders'); return { ok: true }; });

  route('POST', '/api/market/orders/:id/dispute', (c) => {
    const o = buyerOf(c); if (o.status !== 'shipped') throw bad('You can report a problem while the order is on its way, before you confirm it.');
    if (db.prepare('SELECT 1 FROM order_disputes WHERE order_id=?').get(o.id)) throw bad('A problem was already reported for this order.');
    if (!A.rateLimit('dispute:' + c.user.id, 10, 86400e3)) throw new HttpError(429, 'Too many reports today.');
    const lost = db.prepare("SELECT COUNT(*) n FROM order_disputes d JOIN orders x ON x.id=d.order_id WHERE x.buyer_id=? AND d.status='refunded' AND d.resolved_at>=?").get(c.user.id, now() - 90 * 86400).n;
    if (lost >= settingNum('buyer_dispute_limit', 3)) throw forbidden('You have had several refunded reports recently. Please message the seller to solve this order.');
    const reason = ['not_received', 'not_as_described', 'damaged'].includes(c.body.reason) ? c.body.reason : null; if (!reason) throw bad('Choose what went wrong.');
    const detail = clip(c.body.detail, 400, 'Details'); const t = ensure(o);
    db.prepare('INSERT INTO order_disputes(order_id,reason,detail,respond_by,decide_by) VALUES (?,?,?,?,?)').run(o.id, reason, detail, now() + settingNum('dispute_response_hours', 72) * 3600, now() + days('dispute_decide_days', 7));
    void t; notifySystem(o.owner_id, 'dispute', `The buyer reported a problem with order #${o.id}. Reply within ${settingNum('dispute_response_hours', 72)} hours or the buyer is refunded automatically.`, '/sell'); return { ok: true };
  });
  route('POST', '/api/market/orders/:id/dispute-reply', (c) => {
    const o = sellerOf(c); const d = db.prepare("SELECT * FROM order_disputes WHERE order_id=? AND status='open'").get(o.id); if (!d) throw bad('There is no open report on this order.');
    if (c.body.refund === true) { refund(o, 'The seller agreed to refund', 'refunded'); notifySystem(o.buyer_id, 'refund', `The seller agreed to refund order #${o.id}.`, '/orders'); return { ok: true, refunded: true }; }
    const msg = clip(c.body.message, 400, 'Reply'); if (!msg) throw bad('Write your reply.');
    db.prepare('UPDATE order_disputes SET seller_reply=?, replied_at=? WHERE id=?').run(msg, now(), d.id); notifySystem(o.buyer_id, 'dispute', `The seller replied about order #${o.id}. You can withdraw your report if it is solved, otherwise you are refunded after ${settingNum('dispute_decide_days', 7)} days unless the seller completes the delivery with your code.`, '/orders'); return { ok: true };
  });
  route('POST', '/api/market/orders/:id/dispute-withdraw', (c) => {
    const o = buyerOf(c); const d = db.prepare("SELECT * FROM order_disputes WHERE order_id=? AND status='open'").get(o.id); if (!d) throw bad('There is no open report on this order.');
    db.prepare("UPDATE order_disputes SET status='withdrawn', resolved_at=? WHERE id=?").run(now(), d.id); db.prepare('UPDATE order_trust SET auto_release_at=? WHERE order_id=?').run(Math.max(ensure(o).auto_release_at || 0, now() + 2 * 86400), o.id);
    notifySystem(o.owner_id, 'dispute', `The buyer withdrew the report on order #${o.id}.`, '/sell'); return { ok: true };
  });

  // ---------- jobs ----------
  function sweep() {
    try {
      const t = now();
      for (const o of db.prepare("SELECT o.*, s.owner_id FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.status='paid'").all()) { const tr = ensure(o); if (tr.ship_by < t) { refund(o, 'The seller did not ship in time', 'cancelled'); notifySystem(o.buyer_id, 'order_cancelled', `Order #${o.id} was cancelled because the seller did not ship in time. You were refunded to your wallet.`, '/orders'); } }
      for (const o of db.prepare("SELECT o.*, s.owner_id FROM orders o JOIN shops s ON s.id=o.shop_id JOIN order_trust tr ON tr.order_id=o.id WHERE o.status='shipped' AND tr.auto_release_at > 0 AND tr.auto_release_at < ? AND NOT EXISTS (SELECT 1 FROM order_disputes d WHERE d.order_id=o.id AND d.status='open')").all(t)) release(o, 'auto');
      for (const d of db.prepare("SELECT d.*, o.buyer_id, o.shop_id, o.total_rwf, o.status ostatus, s.owner_id FROM order_disputes d JOIN orders o ON o.id=d.order_id JOIN shops s ON s.id=o.shop_id WHERE d.status='open'").all()) {
        const o = { id: d.order_id, buyer_id: d.buyer_id, shop_id: d.shop_id, total_rwf: d.total_rwf, owner_id: d.owner_id };
        if (!d.seller_reply && d.respond_by < t) refund(o, 'The seller did not respond to the buyer\'s report', 'refunded');
        else if (d.decide_by < t) refund(o, 'The report was not solved in time: buyer protection applies', 'refunded');
      }
      // shipped orders with no auto-release time (shipped before this version) get one now
      db.prepare("UPDATE order_trust SET auto_release_at=? WHERE auto_release_at=0 AND order_id IN (SELECT id FROM orders WHERE status='shipped')").run(t + days('order_confirm_days', 5));
      processRefunds();
    } catch (e) { console.error('[tokpat] escrow sweep failed; will retry:', e && e.message || e); }
  }
  setInterval(sweep, 60e3).unref(); setTimeout(sweep, 15e3).unref();
  kit.escrow.sweep = sweep;
};
