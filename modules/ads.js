'use strict';
// Advertising: campaigns -> admin review -> payment (MoMo/Airtel, server verified) -> serving with documented
// valid-view measurement -> analytics. See docs/ADS_MEASUREMENT.md for the exact rules.
const crypto = require('node:crypto');

module.exports = (kit) => {
  const { route, db, A, bad, forbidden, notFound, int, HttpError, notifySystem, setting, settingNum, clip } = kit;
  const on = () => { if (setting('ads_enabled', '1') !== '1') throw new HttpError(503, 'Advertising is paused by the administrator.'); };
  const PLACEMENTS = ['feed', 'explore', 'reels', 'stories', 'marketplace'];
  const PACKAGES = [1000, 2000, 3000, 4000, 5000, 10000];
  const RULES = { image_min_visible_ms: 1000, video_meaningful_ms: 3000, token_max_age_s: 600, repeat_window_s: 86400, min_account_age_s: 300 };

  function secret() {
    let r = db.prepare("SELECT value FROM platform_settings WHERE key='ad_token_secret'").get();
    if (!r) { const v = crypto.randomBytes(32).toString('hex'); db.prepare("INSERT OR IGNORE INTO platform_settings(key,value) VALUES ('ad_token_secret', ?)").run(v); r = { value: v }; }
    return r.value;
  }
  const sign = (s) => crypto.createHmac('sha256', secret()).update(s).digest('base64url');
  function mkToken(cid, uid) { const body = Buffer.from(JSON.stringify({ c: cid, u: uid, n: crypto.randomBytes(9).toString('base64url'), t: Date.now() })).toString('base64url'); return body + '.' + sign(body); }
  function readToken(tok) {
    const [body, sig] = String(tok || '').split('.'); if (!body || !sig) return null;
    const exp = Buffer.from(sign(body)); const got = Buffer.from(sig); if (exp.length !== got.length || !crypto.timingSafeEqual(exp, got)) return null;
    try { return JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  }

  // ---- pricing (rates and exchange rate are admin-editable; prices computed on the server) ----
  function rates() { return { image: Number(setting('ad_rate_image_per_1000_usd', '1.00')), video: Number(setting('ad_rate_video_per_1000_usd', '1.50')), usd_to_rwf: Number(setting('usd_to_rwf', '1450')) }; }
  function price(format, views) {
    const r = rates(); const usd = Math.round((views / 1000) * r[format] * 100) / 100; // cents-exact
    return { usd, rwf: Math.ceil(usd * r.usd_to_rwf), rate_usd_per_1000: r[format], usd_to_rwf: r.usd_to_rwf };
  }
  route('GET', '/api/ads/pricing', () => {
    const r = rates();
    return { rates: r, packages: PACKAGES.map((v) => ({ views: v, image: price('image', v), video: price('video', v) })), placements: PLACEMENTS,
      notes: ['Prices are shown in US dollars and charged in Rwandan francs at the exchange rate above.', 'Mobile-money providers may charge their own transaction fees to you; Tokpat adds no extra fee at checkout.',
        'Your ad is approved automatically. You pay, we verify the payment with the provider, and it starts right away. You are billed for valid views only (see how views are counted below); the whole package is paid up front.', 'If you end a campaign early, the price of the views not delivered is returned to your mobile-money account after review.',
        'Targeting is limited to placement for now. Tokpat does not collect user locations, so location targeting is not offered.'],
      measurement: { image: 'A valid image view = the ad was at least 50% visible for 1 second, counted once per person per 24 hours.', video: 'A valid video view = at least 3 seconds played while at least 50% visible, counted once per person per 24 hours. Starts and completions are reported separately.',
        excluded: 'Your own views, repeat views within 24 hours, views from accounts younger than 5 minutes, automated traffic, and anything rate-limited are not billed.' } };
  });

  // ---- campaigns ----
  const shape = (c, full) => {
    const spent = Math.round(c.price_rwf * Math.min(c.valid_views, c.target_views) / c.target_views);
    const o = { id: c.id, format: c.format, title: c.title, body: c.body, link_url: c.link_url, media_url: c.media_url, placements: c.placements.split(','), target_views: c.target_views, price_rwf: c.price_rwf, price_usd: c.price_usd,
      status: c.status, paused_by: c.paused_by, reject_reason: c.reject_reason, appeal_text: c.appeal_text, paid: !!c.paid, created_at: c.created_at, started_at: c.started_at, ended_at: c.ended_at,
      stats: { impressions: c.impressions, valid_views: c.valid_views, video_starts: c.video_starts, video_completes: c.video_completes, clicks: c.clicks, invalid_events: c.invalid_events,
        ctr: c.impressions ? Math.round(c.clicks / c.impressions * 10000) / 100 : 0, completion_rate: c.video_starts ? Math.round(c.video_completes / c.video_starts * 10000) / 100 : null,
        spent_rwf: spent, remaining_rwf: c.paid ? c.price_rwf - spent : c.price_rwf, delivery_percent: Math.min(100, Math.round(c.valid_views / c.target_views * 100)) } };
    if (full) o.daily = db.prepare("SELECT date(created_at,'unixepoch') AS day, SUM(CASE WHEN event='impression' THEN 1 ELSE 0 END) impressions, SUM(billable) valid_views, SUM(CASE WHEN event='start' THEN 1 ELSE 0 END) starts, SUM(CASE WHEN event='complete' THEN 1 ELSE 0 END) completes FROM ad_events WHERE campaign_id=? GROUP BY day ORDER BY day DESC LIMIT 30").all(c.id);
    return o;
  };
  const mine = (id, uid) => { const c = db.prepare('SELECT * FROM ad_campaigns WHERE id=? AND user_id=?').get(id, uid); if (!c) throw notFound('Campaign not found'); return c; };
  const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(x.hostname)) ? x.toString() : null; } catch { return null; } };

  route('POST', '/api/ads/campaigns', (c) => {
    on(); if (c.user.status === 'restricted') throw forbidden('Your account is restricted.');
    if (!A.rateLimit('adcreate:' + c.user.id, 20, 86400e3)) throw new HttpError(429, 'Too many campaigns today.');
    const b = c.body; const format = b.format === 'video' ? 'video' : b.format === 'image' ? 'image' : null; if (!format) throw bad('Choose image or video.');
    const title = clip(b.title, 80, 'Title'); const body = String(b.body || '').trim().slice(0, 300);
    let link = null;
    if (b.product_id) { const p = db.prepare("SELECT p.id FROM products p JOIN shops s ON s.id=p.shop_id WHERE p.id=? AND s.owner_id=? AND p.status='active'").get(int(b.product_id, 'product'), c.user.id); if (!p) throw bad('You can only promote your own active product.'); link = (process.env.PUBLIC_URL || 'http://localhost:' + (process.env.PORT || 3000)).replace(/\/+$/, '') + '/product/' + p.id; }
    else { link = safeUrl(String(b.link_url || '').trim()); if (!link) throw bad('Enter a destination link starting with https://'); }
    const m = kit.readyMedia(int(b.media_id, 'media'), c.user.id, format);
    const views = Number(b.target_views); if (!Number.isInteger(views) || views < 1000 || views % 1000 !== 0 || views > 1000000) throw bad('Choose between 1,000 and 1,000,000 valid views, in steps of 1,000.');
    const pl = [...new Set((Array.isArray(b.placements) ? b.placements : ['feed']).filter((x) => PLACEMENTS.includes(x)))]; if (!pl.length) throw bad('Choose at least one placement.');
    const t = (title + ' ' + body).toLowerCase(); const banned = setting('prohibited_terms', '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).find((w) => t.includes(w)); if (banned) throw bad(`Ads mentioning "${banned}" are not allowed.`);
    const pr = price(format, views);
    const r = db.prepare('INSERT INTO ad_campaigns(user_id,format,title,body,link_url,product_id,media_id,media_url,placements,target_views,price_rwf,price_usd,rate_usd_per_1000,usd_to_rwf) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(c.user.id, format, title, body, link, b.product_id ? int(b.product_id) : null, m.id, m.url, pl.join(','), views, pr.rwf, String(pr.usd), String(pr.rate_usd_per_1000), String(pr.usd_to_rwf));
    if (c.user.role === 'user') db.prepare("UPDATE users SET role='advertiser' WHERE id=?").run(c.user.id);
    // No manual review: the automatic checks above passed, so the campaign is approved at once. It goes live when the server verifies the payment.
    db.prepare("UPDATE ad_campaigns SET status='approved', reviewed_at=unixepoch() WHERE id=? AND status='pending_review'").run(Number(r.lastInsertRowid));
    return { campaign: shape(db.prepare('SELECT * FROM ad_campaigns WHERE id=?').get(Number(r.lastInsertRowid))) };
  });
  // Boost: promote your own post, reel or product as a sponsored item in feeds/reels. Same price, payment and automatic approval as any ad.
  route('POST', '/api/ads/boost', (c) => {
    on(); if (c.user.status === 'restricted') throw forbidden('Your account is restricted.');
    if (!A.rateLimit('adcreate:' + c.user.id, 20, 86400e3)) throw new HttpError(429, 'Too many campaigns today.');
    const b = c.body; const views = Number(b.target_views); if (!Number.isInteger(views) || views < 1000 || views % 1000 !== 0 || views > 1000000) throw bad('Choose between 1,000 and 1,000,000 valid views, in steps of 1,000.');
    const base = (process.env.PUBLIC_URL || 'http://localhost:' + (process.env.PORT || 3000)).replace(/\/+$/, '');
    let format, title, body, link, mediaId, mediaUrl, productId = null, pl = ['feed'];
    if (b.post_id) {
      const p = db.prepare("SELECT id, body, image_url, media_kind, media_id, is_reel FROM posts WHERE id=? AND user_id=? AND status='published'").get(int(b.post_id, 'post'), c.user.id);
      if (!p) throw bad('You can only boost your own published post.');
      if (!p.image_url || !['image', 'video'].includes(p.media_kind)) throw bad('Only posts with a photo or video can be boosted.');
      format = p.media_kind; title = (String(p.body || '').trim().split(/\n/)[0] || (p.is_reel ? 'Watch this reel' : 'Check out this post')).slice(0, 80); body = String(p.body || '').trim().slice(0, 300);
      link = base + '/post/' + p.id; mediaId = p.media_id; mediaUrl = p.image_url; if (p.is_reel) pl = ['feed', 'reels'];
    } else if (b.product_id) {
      const p = db.prepare("SELECT p.id, p.title, p.description, (SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY position LIMIT 1) image, (SELECT media_id FROM product_images i WHERE i.product_id=p.id ORDER BY position LIMIT 1) mid FROM products p JOIN shops s ON s.id=p.shop_id WHERE p.id=? AND s.owner_id=? AND p.status='active'").get(int(b.product_id, 'product'), c.user.id);
      if (!p) throw bad('You can only boost your own active product.'); if (!p.image) throw bad('Add a photo to this product before boosting it.');
      format = 'image'; title = p.title.slice(0, 80); body = String(p.description || '').slice(0, 300); link = base + '/product/' + p.id; mediaId = p.mid; mediaUrl = p.image; productId = p.id;
    } else throw bad('Choose a post, reel or product to boost.');
    const t = (title + ' ' + body).toLowerCase(); const banned = setting('prohibited_terms', '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).find((w) => t.includes(w)); if (banned) throw bad(`Ads mentioning "${banned}" are not allowed.`);
    const pr = price(format, views);
    const r = db.prepare("INSERT INTO ad_campaigns(user_id,format,title,body,link_url,product_id,media_id,media_url,placements,target_views,price_rwf,price_usd,rate_usd_per_1000,usd_to_rwf,status,reviewed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'approved',unixepoch())")
      .run(c.user.id, format, title, body, link, productId, mediaId || null, mediaUrl, pl.join(','), views, pr.rwf, String(pr.usd), String(pr.rate_usd_per_1000), String(pr.usd_to_rwf));
    if (c.user.role === 'user') db.prepare("UPDATE users SET role='advertiser' WHERE id=?").run(c.user.id);
    return { campaign: shape(db.prepare('SELECT * FROM ad_campaigns WHERE id=?').get(Number(r.lastInsertRowid))) };
  });
  route('GET', '/api/ads/campaigns', (c) => ({ campaigns: db.prepare('SELECT * FROM ad_campaigns WHERE user_id=? ORDER BY id DESC LIMIT 100').all(c.user.id).map((x) => shape(x)) }));
  route('GET', '/api/ads/campaigns/:id', (c) => ({ campaign: shape(mine(int(c.params.id), c.user.id), true) }));
  route('POST', '/api/ads/campaigns/:id/pause', (c) => { const a = mine(int(c.params.id), c.user.id); if (a.status !== 'active') throw bad('Only running campaigns can be paused.'); db.prepare("UPDATE ad_campaigns SET status='paused', paused_by='owner' WHERE id=?").run(a.id); return { ok: true }; });
  route('POST', '/api/ads/campaigns/:id/resume', (c) => { const a = mine(int(c.params.id), c.user.id); if (a.status !== 'paused') throw bad('This campaign is not paused.'); if (a.paused_by === 'admin') throw forbidden('An administrator paused this campaign. Contact support.');
    db.prepare("UPDATE ad_campaigns SET status='active', paused_by=NULL WHERE id=?").run(a.id); return { ok: true }; });
  route('POST', '/api/ads/campaigns/:id/end', (c) => {
    const a = mine(int(c.params.id), c.user.id); if (!['active', 'paused', 'approved', 'pending_review'].includes(a.status)) throw bad('This campaign cannot be ended.');
    let refund = 0;
    db.exec('BEGIN'); try {
      db.prepare("UPDATE ad_campaigns SET status='ended', ended_at=unixepoch() WHERE id=?").run(a.id);
      if (a.paid) { refund = a.price_rwf - Math.round(a.price_rwf * Math.min(a.valid_views, a.target_views) / a.target_views);
        if (refund > 0) db.prepare("INSERT OR IGNORE INTO refunds(source,source_id,user_id,amount_rwf,reason) VALUES ('ad',?,?,?,?)").run(a.id, a.user_id, refund, 'Undelivered views on a campaign ended early'); }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { ok: true, refund_pending_rwf: refund > 0 ? refund : 0 };
  });
  route('POST', '/api/ads/campaigns/:id/appeal', (c) => { const a = mine(int(c.params.id), c.user.id); if (a.status !== 'rejected') throw bad('Only rejected campaigns can be appealed.');
    db.prepare("UPDATE ad_campaigns SET status='pending_review', appeal_text=?, reject_reason=NULL WHERE id=?").run(clip(c.body.text, 500, 'Appeal'), a.id); return { ok: true }; });
  route('GET', '/api/ads/billing', (c) => ({
    payments: db.prepare("SELECT p.id, p.ref_id campaign_id, p.provider, p.msisdn_last4, p.amount_rwf, p.currency, p.status, p.created_at, p.completed_at, a.title FROM payments p LEFT JOIN ad_campaigns a ON a.id=p.ref_id WHERE p.purpose='ad' AND p.user_id=? ORDER BY p.created_at DESC LIMIT 100").all(c.user.id)
      .map((p) => ({ ...p, receipt_no: p.status === 'success' ? 'TC-AD-' + String(p.campaign_id).padStart(6, '0') : null })),
    refunds: db.prepare("SELECT id, source_id campaign_id, amount_rwf, reason, status, reference, created_at, processed_at FROM refunds WHERE source='ad' AND user_id=? ORDER BY id DESC").all(c.user.id) }));

  kit.payables.ad = {
    resolve(user, id) { const a = db.prepare("SELECT * FROM ad_campaigns WHERE id=? AND user_id=? AND status='approved' AND paid=0").get(id, user.id); if (!a) throw bad('This campaign is not waiting for payment.'); return { amount_rwf: a.price_rwf, description: 'Tokpat ad ' + id }; },
    onSuccess(p) { const a = db.prepare('SELECT * FROM ad_campaigns WHERE id=?').get(p.ref_id); if (!a) return;
      if (a.status === 'approved' && !a.paid) { db.prepare("UPDATE ad_campaigns SET paid=1, status='active', started_at=unixepoch() WHERE id=?").run(a.id); kit.fin.adPaid({ ...a, status: 'active' }, p); notifySystem(a.user_id, 'ad_paid', `Payment received. Your ad "${a.title}" is now live.`, '/ads'); }
      else { db.prepare("INSERT OR IGNORE INTO refunds(source,source_id,user_id,amount_rwf,reason) VALUES ('ad',?,?,?,?)").run(a.id, a.user_id, p.amount_rwf, 'Payment arrived when the campaign was not payable'); kit.fin.adPaid({ ...a, status: 'not_payable' }, p); } },
    onFail() {},
  };

  // ---- serving + measurement ----
  const BOT = /bot|crawl|spider|headless|python-requests|curl\/|wget|scrapy|httpclient/i;
  route('GET', '/api/ads/serve', (c) => {
    if (setting('ads_enabled', '1') !== '1') return { ad: null };
    const placement = PLACEMENTS.includes(c.query.get('placement')) ? c.query.get('placement') : 'feed'; const me = c.user.id;
    const rows = db.prepare(`SELECT a.*, u.full_name, u.username FROM ad_campaigns a JOIN users u ON u.id=a.user_id
      WHERE a.status='active' AND a.paid=1 AND a.valid_views < a.target_views AND (',' || a.placements || ',') LIKE ? AND a.user_id<>?
      AND NOT EXISTS (SELECT 1 FROM ad_hides h WHERE h.user_id=? AND h.campaign_id=a.id)
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id=a.user_id AND b.blocked_id=?)
      AND NOT EXISTS (SELECT 1 FROM ad_events e WHERE e.campaign_id=a.id AND e.user_id=? AND e.billable=1 AND e.created_at > unixepoch() - ?)
      ORDER BY a.id LIMIT 30`).all('%,' + placement + ',%', me, me, me, me, RULES.repeat_window_s);
    if (!rows.length) return { ad: null };
    const weights = rows.map((r) => (r.target_views - r.valid_views) / r.target_views + 0.05); let pick = Math.random() * weights.reduce((a, b) => a + b, 0); let a = rows[0];
    for (let i = 0; i < rows.length; i++) { pick -= weights[i]; if (pick <= 0) { a = rows[i]; break; } }
    let host = ''; try { host = new URL(a.link_url).host; } catch { /* ignore */ }
    return { ad: { id: a.id, format: a.format, title: a.title, body: a.body, media_url: a.media_url, link_host: host, sponsor: a.full_name, token: mkToken(a.id, me),
      why: 'You are seeing this because the advertiser chose the ' + placement + ' placement. Tokpat does not use your private messages or your location to choose ads.' } };
  });
  route('POST', '/api/ads/event', (c) => {
    const t = readToken(c.body.token); const ev = String(c.body.event || ''); const ms = Math.max(0, Math.min(600000, Number(c.body.ms) || 0));
    if (!t || t.u !== c.user.id || !['impression', 'start', 'view', 'complete'].includes(ev)) throw bad('Invalid ad event.');
    const a = db.prepare('SELECT * FROM ad_campaigns WHERE id=?').get(t.c); if (!a) throw notFound('Campaign not found');
    const age = Date.now() - t.t; const iph = crypto.createHash('sha256').update(kit.ipOf(c.req) + '|' + secret()).digest('hex').slice(0, 24);
    let reason = null; let billable = 0;
    if (age > RULES.token_max_age_s * 1000) reason = 'expired_token';
    else if (a.user_id === c.user.id) reason = 'own_ad';
    else if (a.status !== 'active' || !a.paid) reason = 'not_running';
    else if (BOT.test(String(c.req.headers['user-agent'] || '')) || !c.req.headers['user-agent']) reason = 'bot';
    else if (c.user.created_at > kit.now() - RULES.min_account_age_s) reason = 'new_account';
    else if (!A.rateLimit('adev:' + c.user.id, 200, 60e3)) reason = 'rate_limited';
    else if (ev === 'impression' && (age < RULES.image_min_visible_ms || ms < RULES.image_min_visible_ms)) reason = 'too_fast';
    else if ((ev === 'view' || ev === 'complete') && (age < RULES.video_meaningful_ms - 300 || ms < RULES.video_meaningful_ms)) reason = 'too_fast';
    else if (a.format === 'image' && ev !== 'impression') reason = 'wrong_event'; else if (a.format === 'video' && ev === 'impression') reason = 'wrong_event';
    if (reason === 'too_fast') return { counted: false, billable: false, reason }; // reported too early: ignore without burning the single-use token
    const countsBilling = (a.format === 'image' && ev === 'impression') || (a.format === 'video' && ev === 'view');
    db.exec('BEGIN');
    try {
      const ins = db.prepare('INSERT OR IGNORE INTO ad_events(campaign_id,user_id,nonce,event,ip_hash,billable,reason) VALUES (?,?,?,?,?,0,?)').run(a.id, c.user.id, t.n, ev, iph, reason);
      if (!ins.changes) { db.exec('ROLLBACK'); return { counted: false, reason: 'duplicate' }; }
      const eid = Number(ins.lastInsertRowid);
      if (reason) { db.prepare('UPDATE ad_campaigns SET invalid_events=invalid_events+1 WHERE id=?').run(a.id); }
      else {
        if (ev === 'impression') db.prepare('UPDATE ad_campaigns SET impressions=impressions+1 WHERE id=?').run(a.id);
        if (ev === 'start') db.prepare('UPDATE ad_campaigns SET video_starts=video_starts+1, impressions=impressions+1 WHERE id=?').run(a.id);
        if (ev === 'complete') db.prepare('UPDATE ad_campaigns SET video_completes=video_completes+1 WHERE id=?').run(a.id);
        if (countsBilling) {
          const repeat = db.prepare('SELECT 1 FROM ad_events WHERE campaign_id=? AND user_id=? AND billable=1 AND created_at > unixepoch() - ?').get(a.id, c.user.id, RULES.repeat_window_s);
          const ipCount = db.prepare('SELECT COUNT(*) n FROM ad_events WHERE campaign_id=? AND ip_hash=? AND billable=1 AND created_at > unixepoch() - 86400').get(a.id, iph).n;
          if (repeat) { reason = 'repeat_within_24h'; } else if (ipCount >= settingNum('ad_ip_daily_cap', 100)) { reason = 'ip_cap'; db.prepare('UPDATE ad_campaigns SET invalid_events=invalid_events+1 WHERE id=?').run(a.id); }
          else {
            billable = 1; db.prepare('UPDATE ad_events SET billable=1 WHERE id=?').run(eid);
            db.prepare('UPDATE ad_campaigns SET valid_views=valid_views+1' + (a.format === 'image' ? ', impressions=impressions+1' : '') + ' WHERE id=?').run(a.id);
            const cur = db.prepare('SELECT valid_views, target_views FROM ad_campaigns WHERE id=?').get(a.id);
            if (cur.valid_views >= cur.target_views) { db.prepare("UPDATE ad_campaigns SET status='completed', ended_at=unixepoch() WHERE id=? AND status='active'").run(a.id); notifySystem(a.user_id, 'ad_completed', `Your ad "${a.title}" delivered all ${a.target_views.toLocaleString('en-US')} views.`, '/ads'); }
          }
          if (reason) db.prepare('UPDATE ad_events SET reason=? WHERE id=?').run(reason, eid);
        }
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { counted: !reason, billable: !!billable, reason };
  });
  route('POST', '/api/ads/click', (c) => {
    const t = readToken(c.body.token); if (!t || t.u !== c.user.id) throw bad('Invalid ad token.');
    const a = db.prepare('SELECT * FROM ad_campaigns WHERE id=?').get(t.c); if (!a) throw notFound('Campaign not found');
    const real = a.user_id !== c.user.id && a.status === 'active' && !BOT.test(String(c.req.headers['user-agent'] || '')) && A.rateLimit('adclick:' + c.user.id, 30, 60e3)
      && !db.prepare('SELECT 1 FROM ad_clicks WHERE campaign_id=? AND user_id=? AND created_at > unixepoch() - 3600').get(a.id, c.user.id);
    if (real) { db.prepare('INSERT INTO ad_clicks(campaign_id,user_id) VALUES (?,?)').run(a.id, c.user.id); db.prepare('UPDATE ad_campaigns SET clicks=clicks+1 WHERE id=?').run(a.id); }
    return { url: a.link_url };
  });
  route('POST', '/api/ads/:id/hide', (c) => { const id = int(c.params.id); if (!db.prepare('SELECT 1 FROM ad_campaigns WHERE id=?').get(id)) throw notFound('Ad not found'); db.prepare('INSERT OR IGNORE INTO ad_hides(user_id,campaign_id) VALUES (?,?)').run(c.user.id, id); return { ok: true }; });

  // ---- admin ----
  route('GET', '/api/tc/ads', { admin: true }, (c) => {
    const st = c.query.get('status'); const rows = db.prepare(`SELECT a.*, u.username, u.full_name FROM ad_campaigns a JOIN users u ON u.id=a.user_id ${st ? 'WHERE a.status=?' : ''} ORDER BY (a.status='pending_review') DESC, a.id DESC LIMIT 100`).all(...(st ? [st] : []));
    return { campaigns: rows.map((a) => ({ ...shape(a), advertiser: a.username, advertiser_name: a.full_name })),
      reports: db.prepare("SELECT COUNT(*) n FROM reports WHERE target_type='ad' AND status='open'").get().n, rates: rates() };
  });
  route('POST', '/api/tc/ads/:id/review', { admin: true }, (c) => {
    const id = int(c.params.id); const a = db.prepare('SELECT * FROM ad_campaigns WHERE id=?').get(id); if (!a) throw notFound('Campaign not found'); const action = c.body.action;
    if (action === 'approve') {
      if (a.status !== 'pending_review') throw bad('Only campaigns waiting for review can be approved.');
      db.prepare("UPDATE ad_campaigns SET status='approved', reviewed_at=unixepoch(), reject_reason=NULL WHERE id=?").run(id);
      notifySystem(a.user_id, 'ad_approved', `Your ad "${a.title}" was approved. Pay RWF ${a.price_rwf.toLocaleString('en-US')} to start it.`, '/ads');
    } else if (action === 'reject') {
      if (!['pending_review', 'approved', 'active', 'paused'].includes(a.status)) throw bad('This campaign cannot be removed.'); const reason = clip(c.body.reason, 300, 'Reason');
      db.prepare("UPDATE ad_campaigns SET status='rejected', reviewed_at=unixepoch(), reject_reason=? WHERE id=?").run(reason, id);
      notifySystem(a.user_id, 'ad_rejected', `Your ad "${a.title}" was not approved: ${reason}. You can appeal from the Ads page.`, '/ads');
    } else if (action === 'pause') { if (a.status !== 'active') throw bad('Only running campaigns can be paused.'); db.prepare("UPDATE ad_campaigns SET status='paused', paused_by='admin' WHERE id=?").run(id); notifySystem(a.user_id, 'ad_paused', `An administrator paused your ad "${a.title}".`, '/ads'); }
    else if (action === 'resume') { if (a.status !== 'paused') throw bad('This campaign is not paused.'); db.prepare("UPDATE ad_campaigns SET status='active', paused_by=NULL WHERE id=?").run(id); }
    else throw bad('Invalid action.');
    A.audit(c.admin.id, 'ad.' + action, 'campaign:' + id, c.body.reason || null, c.ip); return { ok: true };
  });
};
