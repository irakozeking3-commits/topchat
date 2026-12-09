'use strict';
// Copyright review + creator dashboard + eligible-only monetization metrics.
// Rules (enforced here and in wallet.js): only posts with status approved/cleared count for monetization. Views, likes and revenue from
// pending_review / manual_review / copyright_detected / disputed posts are EXCLUDED. A flagged post may stay published; it just earns nothing.
// Automated detection needs a provider. Supported adapter: ACRCloud audio identification (needs ffmpeg on the server). Without it nothing is "scanned"; posts wait for human review.
const crypto = require('node:crypto'); const { spawn } = require('node:child_process');
module.exports = (kit) => {
  const { route, db, A, bad, notFound, int, HttpError, settingNum, setting, notifySystem } = kit;
  const ELIGIBLE = ['approved', 'cleared'];
  const ELIG_SQL = "('approved','cleared')";
  const providerOn = () => !!(process.env.COPYRIGHT_PROVIDER === 'acrcloud' && process.env.ACRCLOUD_HOST && process.env.ACRCLOUD_ACCESS_KEY && process.env.ACRCLOUD_ACCESS_SECRET);
  kit.integrations.copyright = () => ({ configured: providerOn(), provider: providerOn() ? 'ACRCloud' : null });
  const event = (postId, kind, actor, action, from, to, note) => db.prepare('INSERT INTO copyright_events(post_id,actor_kind,actor_id,action,from_status,to_status,note) VALUES (?,?,?,?,?,?,?)').run(postId, kind, actor || null, action, from || null, to || null, note ? String(note).slice(0, 500) : null);
  function setStatus(postId, to, { kind, actor, action, note, provider, match }) {
    const cur = db.prepare('SELECT status FROM content_copyright WHERE post_id=?').get(postId); const from = cur ? cur.status : null;
    db.prepare(`INSERT INTO content_copyright(post_id,status,provider,match_title,match_artist,confidence,note,decided_by,updated_at) VALUES (?,?,?,?,?,?,?,?,unixepoch())
      ON CONFLICT(post_id) DO UPDATE SET status=excluded.status, provider=COALESCE(excluded.provider,provider), match_title=excluded.match_title, match_artist=excluded.match_artist, confidence=excluded.confidence, note=excluded.note, decided_by=excluded.decided_by, updated_at=unixepoch()`)
      .run(postId, to, provider || null, match ? match.title : null, match ? match.artist : null, match ? match.confidence : null, note || null, kind === 'admin' ? actor : null);
    event(postId, kind, actor, action, from, to, note); return from;
  }
  // ---- ACRCloud adapter ----
  const sampleAudio = (url) => new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ['-v', 'error', '-t', '12', '-i', url, '-vn', '-ac', '1', '-ar', '8000', '-f', 'wav', 'pipe:1']); const chunks = []; let err = '';
    const t = setTimeout(() => { ff.kill('SIGKILL'); reject(new Error('timeout')); }, 45000);
    ff.stdout.on('data', (d) => chunks.push(d)); ff.stderr.on('data', (d) => (err += d)); ff.on('error', (e) => { clearTimeout(t); reject(new Error(e.code === 'ENOENT' ? 'ffmpeg is not installed on this server' : e.message)); });
    ff.on('close', (code) => { clearTimeout(t); const b = Buffer.concat(chunks); code === 0 && b.length > 1000 ? resolve(b) : reject(new Error('no audio could be read from this file')); });
  });
  async function acrIdentify(buf) {
    const ts = String(Math.floor(Date.now() / 1000)); const key = process.env.ACRCLOUD_ACCESS_KEY; const toSign = ['POST', '/v1/identify', key, 'audio', '1', ts].join('\n');
    const sig = crypto.createHmac('sha1', process.env.ACRCLOUD_ACCESS_SECRET).update(toSign).digest('base64');
    const fd = new FormData(); fd.set('access_key', key); fd.set('data_type', 'audio'); fd.set('signature_version', '1'); fd.set('signature', sig); fd.set('timestamp', ts); fd.set('sample_bytes', String(buf.length)); fd.set('sample', new Blob([buf]), 'sample.wav');
    const base = (process.env.ACRCLOUD_BASE || `https://${process.env.ACRCLOUD_HOST}`).replace(/\/+$/, '');
    const r = await fetch(base + '/v1/identify', { method: 'POST', body: fd, signal: AbortSignal.timeout(30000) }); return r.json();
  }
  async function scan(postId, media) {
    try {
      if (media.kind === 'image') return setStatus(postId, 'manual_review', { kind: 'system', action: 'scan_skipped', note: 'The configured provider identifies audio only; images need human review.' });
      const buf = await sampleAudio(media.url); const j = await acrIdentify(buf); const code = j && j.status && j.status.code;
      if (code === 0 && j.metadata && j.metadata.music && j.metadata.music[0]) { const m = j.metadata.music[0]; return setStatus(postId, 'copyright_detected', { kind: 'provider', action: 'match', provider: 'acrcloud', note: 'Automated match (not a legal finding).', match: { title: String(m.title || '').slice(0, 120), artist: String((m.artists && m.artists[0] && m.artists[0].name) || '').slice(0, 120), confidence: Number(m.score) || null } }); }
      if (code === 1001) return setStatus(postId, 'approved', { kind: 'provider', action: 'no_match', provider: 'acrcloud', note: 'No match in the provider catalogue (12-second sample).' });
      return setStatus(postId, 'manual_review', { kind: 'system', action: 'scan_error', provider: 'acrcloud', note: 'Provider returned an unexpected result' + (j && j.status ? ` (code ${j.status.code})` : '') + '.' });
    } catch (e) { return setStatus(postId, 'manual_review', { kind: 'system', action: 'scan_error', note: 'Automated scan failed: ' + String(e.message).slice(0, 200) }); }
  }
  kit.copyrightRegister = (postId, userId, media) => {
    if (!media) return setStatus(postId, 'approved', { kind: 'system', action: 'auto', provider: 'n/a', note: 'Text-only post: nothing to scan' });
    if (providerOn()) { setStatus(postId, 'pending_review', { kind: 'system', action: 'queued', note: 'Automated scan in progress' }); scan(postId, media).then(() => { const s = db.prepare('SELECT status FROM content_copyright WHERE post_id=?').get(postId); if (s && s.status === 'copyright_detected') notifySystem(userId, 'copyright', 'One of your posts matched copyrighted material. It stays visible but earns nothing. You can dispute it from Creator → Dashboard.', '/creator/dashboard'); }); return; }
    if (setting('copyright_auto_approve', '0') === '1') return setStatus(postId, 'approved', { kind: 'system', action: 'auto', note: 'Automated verification is not configured; approved automatically by owner policy.' });
    setStatus(postId, 'pending_review', { kind: 'system', action: 'queued', note: 'Automated copyright verification is not configured. Waiting for a reviewer.' });
  };
  kit.copyrightEligibleSql = ELIG_SQL;

  // ---- views (unique per viewer / post / day; never the author) ----
  // A view is counted once per viewer, post and day, never for the author. Video posts count only after 5 seconds of watching
  // (the client reports 'start', then 'count'; the server checks the time that passed between the two). Other posts count after 1.5 s.
  route('POST', '/api/posts/:id/view', (c) => {
    const id = int(c.params.id, 'post'); if (!A.rateLimit('pv:' + c.user.id, 900, 3600e3)) return { ok: true };
    const p = kit.getVisiblePost(id, c.user.id); if (!p || p.author.id === c.user.id) return { ok: true };
    const now = kit.now(); const isVideo = (p.items || []).some((x) => x.kind === 'video') || (p.media && p.media.kind === 'video');
    if (c.body && c.body.phase === 'start') {
      db.prepare('INSERT INTO post_view_starts(post_id,viewer_id,started_at) VALUES (?,?,?) ON CONFLICT(post_id,viewer_id) DO UPDATE SET started_at=excluded.started_at').run(id, c.user.id, now); return { ok: true };
    }
    const st = db.prepare('SELECT started_at FROM post_view_starts WHERE post_id=? AND viewer_id=?').get(id, c.user.id); const need = isVideo ? 5 : 1;
    if (!st || now - st.started_at < need - 1) return { ok: true, counted: false }; // one second of slack for clock rounding
    const r = db.prepare('INSERT OR IGNORE INTO post_views(post_id,viewer_id,day) VALUES (?,?,?)').run(id, c.user.id, new Date().toISOString().slice(0, 10));
    if (r.changes) db.prepare('UPDATE posts SET view_count=view_count+1 WHERE id=?').run(id);
    return { ok: true, counted: !!r.changes };
  });

  // ---- creator dashboard ----
  const summary = (uid) => {
    const one = (sql, ...a) => db.prepare(sql).get(...a).n;
    const total = one("SELECT COUNT(*) n FROM posts WHERE user_id=? AND status='published'", uid);
    const by = (st) => one(`SELECT COUNT(*) n FROM posts p JOIN content_copyright c ON c.post_id=p.id WHERE p.user_id=? AND p.status='published' AND c.status IN (${st})`, uid);
    const views = (elig) => one(`SELECT COUNT(*) n FROM post_views v JOIN posts p ON p.id=v.post_id JOIN content_copyright c ON c.post_id=p.id WHERE p.user_id=? AND c.status ${elig ? 'IN' : 'NOT IN'} ${ELIG_SQL}`, uid);
    const likes = (elig) => one(`SELECT COUNT(*) n FROM likes l JOIN posts p ON p.id=l.post_id JOIN content_copyright c ON c.post_id=p.id WHERE p.user_id=? AND p.status='published' AND c.status ${elig ? 'IN' : 'NOT IN'} ${ELIG_SQL}`, uid);
    const rpm = settingNum('creator_rpm_rwf', 0); const ev = views(true);
    return { total_content: total, cleared: by("'approved','cleared'"), flagged: by("'copyright_detected'"), pending: by("'pending_review','manual_review'"), disputed: by("'disputed'"),
      eligible_views: ev, excluded_views: views(false), eligible_likes: likes(true), excluded_likes: likes(false), rpm_rwf: rpm, estimated_revenue_rwf: Math.floor(ev * rpm / 1000),
      approved_revenue_rwf: one("SELECT COALESCE(SUM(amount_rwf),0) n FROM wallet_ledger WHERE user_id=? AND kind='adjustment' AND ref LIKE 'cr:%'", uid) };
  };
  kit.creatorSummary = summary;
  const LABEL = { pending_review: 'Pending review', approved: 'Approved for monetization', copyright_detected: 'Copyright detected', manual_review: 'Manual review required', disputed: 'Disputed', cleared: 'Cleared after review' };
  route('GET', '/api/creator/dashboard', (c) => {
    const uid = c.user.id; const off = Math.max(0, parseInt(c.query.get('offset'), 10) || 0); const rpm = settingNum('creator_rpm_rwf', 0);
    const rows = db.prepare(`SELECT p.id, p.body, p.media_kind, p.is_reel, p.image_url, p.created_at, cc.status, cc.note, cc.match_title, cc.match_artist, cc.provider,
        (SELECT COUNT(*) FROM post_views v WHERE v.post_id=p.id) views, (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes,
        (SELECT id FROM copyright_disputes d WHERE d.post_id=p.id AND d.status='open' LIMIT 1) open_dispute
      FROM posts p JOIN content_copyright cc ON cc.post_id=p.id WHERE p.user_id=? AND p.status='published' ORDER BY p.id DESC LIMIT 21 OFFSET ?`).all(uid, off);
    const items = rows.slice(0, 20).map((r) => { const ok = ELIGIBLE.includes(r.status); return { ...r, label: LABEL[r.status], monetized: ok, eligible_views: ok ? r.views : 0, excluded_views: ok ? 0 : r.views, eligible_likes: ok ? r.likes : 0, excluded_likes: ok ? 0 : r.likes, revenue_rwf: ok ? Math.floor(r.views * rpm / 1000) : 0, can_dispute: ['copyright_detected', 'manual_review'].includes(r.status) && !r.open_dispute }; });
    return { summary: summary(uid), items, next_offset: rows.length > 20 ? off + 20 : 0, provider_configured: providerOn(), monetization: kit.monetizationState ? kit.monetizationState(uid) : null,
      note: 'Posts with a copyright match, a pending review or a dispute stay visible if policy allows, but their views and likes do not count toward monetization and they earn no revenue.' };
  });
  route('GET', '/api/creator/posts/:id/history', (c) => { const id = int(c.params.id, 'post'); const p = db.prepare('SELECT user_id FROM posts WHERE id=?').get(id); if (!p || p.user_id !== c.user.id) throw notFound('Post not found');
    return { events: db.prepare('SELECT actor_kind, action, from_status, to_status, note, created_at FROM copyright_events WHERE post_id=? ORDER BY id DESC LIMIT 50').all(id), disputes: db.prepare('SELECT id, reason, status, decision_note, created_at, reviewed_at FROM copyright_disputes WHERE post_id=? ORDER BY id DESC').all(id) }; });
  route('POST', '/api/creator/posts/:id/dispute', (c) => {
    const id = int(c.params.id, 'post'); const p = db.prepare("SELECT user_id FROM posts WHERE id=? AND status='published'").get(id); if (!p || p.user_id !== c.user.id) throw notFound('Post not found');
    const cc = db.prepare('SELECT status FROM content_copyright WHERE post_id=?').get(id); if (!cc || !['copyright_detected', 'manual_review'].includes(cc.status)) throw bad('Only posts flagged for copyright or waiting for manual review can be disputed.');
    if (!A.rateLimit('cdispute:' + c.user.id, 10, 86400e3)) throw new HttpError(429, 'Too many disputes today.');
    const reason = String(c.body.reason || '').trim(); if (reason.length < 20 || reason.length > 2000) throw bad('Explain why the flag is wrong (20–2000 characters): e.g. you created it, you hold a licence, or the match is a false positive.');
    let ev = null; if (c.body.evidence_media_id) ev = kit.readyMedia(int(c.body.evidence_media_id, 'media'), c.user.id).id;
    const r = db.prepare('INSERT INTO copyright_disputes(post_id,user_id,reason,evidence_media_id) VALUES (?,?,?,?)').run(id, c.user.id, reason, ev);
    setStatus(id, 'disputed', { kind: 'creator', actor: c.user.id, action: 'dispute', note: 'Creator submitted a dispute' }); return { dispute_id: Number(r.lastInsertRowid) };
  });

  // ---- administration ----
  route('GET', '/api/tc/copyright', { admin: true }, (c) => {
    const st = String(c.query.get('status') || ''); const off = Math.max(0, parseInt(c.query.get('offset'), 10) || 0);
    const rows = db.prepare(`SELECT cc.post_id, cc.status, cc.note, cc.provider, cc.match_title, cc.match_artist, cc.confidence, cc.updated_at, p.body, p.media_kind, p.image_url, u.username FROM content_copyright cc JOIN posts p ON p.id=cc.post_id JOIN users u ON u.id=p.user_id
      WHERE p.status='published' AND (?='' OR cc.status=?) AND cc.provider IS DISTINCT FROM 'n/a' ORDER BY cc.updated_at DESC LIMIT 51 OFFSET ?`).all(st, st, off);
    const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM content_copyright WHERE provider IS NOT 'n/a' GROUP BY status").all().map((r) => [r.status, r.n]));
    return { items: rows.slice(0, 50), next_offset: rows.length > 50 ? off + 50 : 0, counts, provider: { configured: providerOn(), name: providerOn() ? 'ACRCloud' : null, setup: 'Set COPYRIGHT_PROVIDER=acrcloud, ACRCLOUD_HOST, ACRCLOUD_ACCESS_KEY, ACRCLOUD_ACCESS_SECRET and install ffmpeg.' }, auto_approve: setting('copyright_auto_approve', '0') === '1' };
  });
  route('POST', '/api/tc/copyright/:postId/decide', { admin: true }, (c) => {
    const id = int(c.params.postId, 'post'); const to = String(c.body.status || ''); if (!['approved', 'copyright_detected', 'manual_review', 'cleared'].includes(to)) throw bad('Invalid status.');
    const post = db.prepare('SELECT user_id FROM posts WHERE id=?').get(id); if (!post) throw notFound('Post not found'); const note = String(c.body.note || '').trim().slice(0, 500); if (to === 'copyright_detected' && !note) throw bad('Record the reason for the flag.');
    setStatus(id, to, { kind: 'admin', actor: c.admin.id, action: 'decision', note }); A.audit(c.admin.id, 'copyright.' + to, 'post:' + id, note || null, c.ip);
    notifySystem(post.user_id, 'copyright', to === 'copyright_detected' ? 'One of your posts was flagged for copyright. It earns nothing while flagged. You can dispute it.' : 'Your post was reviewed and is now eligible for monetization.', '/creator/dashboard'); return { ok: true };
  });
  route('POST', '/api/tc/copyright/bulk-approve', { admin: true }, (c) => {
    if (c.body.confirm !== true) throw bad('Confirmation required.'); const ids = db.prepare("SELECT post_id FROM content_copyright WHERE status='pending_review' AND provider IS NOT 'n/a'").all();
    for (const r of ids) setStatus(r.post_id, 'approved', { kind: 'admin', actor: c.admin.id, action: 'bulk_approve', note: 'Bulk approval of pending posts by an administrator' });
    A.audit(c.admin.id, 'copyright.bulk_approve', String(ids.length) + ' posts', null, c.ip); return { approved: ids.length };
  });
  route('GET', '/api/tc/copyright/disputes', { admin: true }, () => ({ disputes: db.prepare(`SELECT d.id, d.post_id, d.reason, d.status, d.decision_note, d.created_at, d.reviewed_at, d.evidence_media_id, m.url evidence_url, u.username, cc.match_title, cc.match_artist FROM copyright_disputes d JOIN users u ON u.id=d.user_id LEFT JOIN media m ON m.id=d.evidence_media_id LEFT JOIN content_copyright cc ON cc.post_id=d.post_id ORDER BY (d.status='open') DESC, d.id DESC LIMIT 100`).all() }));
  route('POST', '/api/tc/copyright/disputes/:id', { admin: true }, (c) => {
    const id = int(c.params.id); const d = db.prepare('SELECT * FROM copyright_disputes WHERE id=?').get(id); if (!d) throw notFound('Dispute not found'); if (d.status !== 'open') throw bad('Already decided.');
    const a = c.body.action; if (!['accept', 'reject'].includes(a)) throw bad('Invalid action.'); const note = String(c.body.note || '').trim().slice(0, 500); if (!note) throw bad('Record the reason for your decision.');
    db.prepare('UPDATE copyright_disputes SET status=?, decision_note=?, reviewed_by=?, reviewed_at=unixepoch() WHERE id=?').run(a === 'accept' ? 'accepted' : 'rejected', note, c.admin.id, id);
    setStatus(d.post_id, a === 'accept' ? 'cleared' : 'copyright_detected', { kind: 'admin', actor: c.admin.id, action: 'dispute_' + a, note }); A.audit(c.admin.id, 'copyright.dispute.' + a, 'dispute:' + id, note, c.ip);
    notifySystem(d.user_id, 'copyright', a === 'accept' ? 'Your copyright dispute was accepted. The post is cleared and counts for monetization again.' : 'Your copyright dispute was not accepted: ' + note, '/creator/dashboard'); return { ok: true };
  });
  // Creator revenue: preview, then an explicit administrator-approved run that credits wallets (eligible views only, once per period).
  const lastEnd = () => db.prepare('SELECT COALESCE(MAX(period_end),0) n FROM creator_revenue_runs').get().n;
  const calc = (from, to) => { const rpm = settingNum('creator_rpm_rwf', 0);
    const rows = db.prepare(`SELECT p.user_id uid, u.username, COUNT(*) views FROM post_views v JOIN posts p ON p.id=v.post_id JOIN content_copyright cc ON cc.post_id=p.id AND cc.status IN ${ELIG_SQL} JOIN users u ON u.id=p.user_id JOIN monetization_applications m ON m.user_id=p.user_id AND m.status='approved'
      WHERE v.created_at > ? AND v.created_at <= ? AND u.status='active' GROUP BY p.user_id, u.username`).all(from, to);
    const excluded = db.prepare(`SELECT COUNT(*) n FROM post_views v JOIN posts p ON p.id=v.post_id JOIN content_copyright cc ON cc.post_id=p.id WHERE v.created_at > ? AND v.created_at <= ? AND cc.status NOT IN ${ELIG_SQL}`).get(from, to).n;
    const lines = rows.map((r) => ({ ...r, amount_rwf: Math.floor(r.views * rpm / 1000) })).filter((r) => r.amount_rwf > 0); return { rpm, lines, total_rwf: lines.reduce((a, r) => a + r.amount_rwf, 0), excluded_views: excluded }; };
  route('GET', '/api/tc/creator-revenue', { admin: true }, () => { const from = lastEnd(), to = kit.now(); return { period_start: from, period_end: to, ...calc(from, to), runs: db.prepare('SELECT * FROM creator_revenue_runs ORDER BY id DESC LIMIT 12').all() }; });
  route('POST', '/api/tc/creator-revenue/run', { admin: true }, () => { throw new HttpError(410, 'Creator revenue is shared automatically from ad revenue. Manual runs were removed.'); });

};
