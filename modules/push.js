'use strict';
// Web Push to every device where a user has installed/allowed Tokpat. Needs VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT (npm run vapid).
// Delivery depends on the browser's push service (FCM/APNs/Mozilla); a device receives it when it is online or when it next connects (TTL 24 h).
const wp = require('../lib/webpush');
module.exports = (kit) => {
  const { route, db, bad, HttpError } = kit; const env = process.env;
  const cfg = () => (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? { pub: env.VAPID_PUBLIC_KEY, priv: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'mailto:admin@localhost' } : null);
  kit.integrations.push_notifications = () => ({ configured: !!cfg(), implemented: true });
  route('GET', '/api/push/key', { auth: false }, () => ({ enabled: !!cfg(), key: cfg() ? cfg().pub : null }));
  route('POST', '/api/push/subscribe', (c) => {
    if (!cfg()) throw new HttpError(503, 'Push notifications are not configured on this server.');
    const s = c.body.subscription || c.body; const ep = String(s.endpoint || ''), k = s.keys || {};
    if (!/^https:\/\//.test(ep) || ep.length > 2000 || !k.p256dh || !k.auth) throw bad('Invalid push subscription.');
    try { if (Buffer.from(String(k.p256dh), 'base64url').length !== 65) throw 0; } catch { throw bad('Invalid push key.'); }
    const n = db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=? AND endpoint<>?').get(c.user.id, ep).n; if (n >= 20) db.prepare('DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY id LIMIT ?)').run(c.user.id, n - 19);
    const ua = String(c.req.headers['user-agent'] || '').slice(0, 200);
    const ex = db.prepare('SELECT id FROM push_subscriptions WHERE endpoint=?').get(ep);
    if (ex) db.prepare('UPDATE push_subscriptions SET user_id=?, p256dh=?, auth=?, ua=?, fails=0 WHERE id=?').run(c.user.id, String(k.p256dh), String(k.auth), ua, ex.id);
    else db.prepare('INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth,ua) VALUES (?,?,?,?,?)').run(c.user.id, ep, String(k.p256dh), String(k.auth), ua);
    return { ok: true };
  });
  route('POST', '/api/push/unsubscribe', (c) => { const ep = String(c.body.endpoint || ''); db.prepare('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?').run(c.user.id, ep); return { ok: true }; });
  // fire-and-forget; never throws into the caller
  kit.webpush = {
    send: wp.send,
    notify(userId, { title, body, url, tag, urgent }) {
      const v = cfg(); if (!v) return;
      let subs; try { subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id=?').all(userId); } catch { return; }
      if (!subs.length) return;
      const payload = JSON.stringify({ title: String(title || 'Tokpat').slice(0, 80), body: String(body || '').slice(0, 160), url: String(url || '/home').slice(0, 300), tag: tag || undefined });
      for (const s of subs) wp.send(s, payload, { ...v, urgency: urgent ? 'high' : 'normal' }).then((r) => {
        if (r.gone) db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(s.id);
        else if (r.ok) db.prepare('UPDATE push_subscriptions SET fails=0, last_ok_at=unixepoch() WHERE id=?').run(s.id);
        else if (db.prepare('UPDATE push_subscriptions SET fails=fails+1 WHERE id=?').run(s.id) && db.prepare('SELECT fails FROM push_subscriptions WHERE id=?').get(s.id)?.fails >= 10) db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(s.id);
      }).catch(() => {});
    },
  };
};
