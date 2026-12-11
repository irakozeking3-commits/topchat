'use strict';
// Copyright review + creator dashboard + eligible-only monetization metrics.
// Rules (enforced here and in wallet.js): only posts with status approved/cleared count for monetization. Views, likes and revenue from
// pending_review / manual_review / copyright_detected / disputed posts are EXCLUDED. A flagged post may stay published; it just earns nothing.
// Detection is automatic: content is compared with earlier uploads on Tokpat (lib/fingerprint.js, needs ffmpeg for frame comparison); optional ACRCloud adds music identification. No human review.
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
  // ---- automatic detection (no human review anywhere) ----
  // Every photo/video of a new post is fingerprinted (lib/fingerprint.js) and compared with content that was uploaded EARLIER and is still published.
  // A match marks the later post "copyright_detected": it stays visible but earns nothing. The earliest upload is the original. No match -> approved.
  const FP = require('../lib/fingerprint'); const MIN_EXACT = 2048; // tiny files are never judged by exact hash
  kit.copyrightFetch = kit.copyrightFetch || (async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('could not read the file (HTTP ' + r.status + ')'); const b = Buffer.from(await r.arrayBuffer()); if (b.length > 60 * 1024 * 1024) throw new Error('file too large'); return b; });
  const mediaOf = (postId) => { // every photo/video of the post, including carousel slides
    const p = db.prepare('SELECT media_id, post_items FROM posts WHERE id=?').get(postId); if (!p) return []; const ids = new Set(); if (p.media_id) ids.add(p.media_id);
    try { for (const it of JSON.parse(p.post_items || '[]')) if (it && it.type === 'media' && it.media_id) ids.add(Number(it.media_id)); } catch { /* ignore */ }
    return [...ids].map((id) => db.prepare("SELECT id, kind, url, mime, size FROM media WHERE id=? AND status<>'deleted'").get(id)).filter((m) => m && ['image', 'video'].includes(m.kind));
  };
  async function fpFor(postId, userId, m) { // cached per media row
    const ex = db.prepare('SELECT * FROM media_fingerprints WHERE media_id=?').get(m.id);
    if (ex) return { sha: ex.sha, size: ex.size, frames: ex.frames ? ex.frames.split(',') : [], flips: ex.flips ? ex.flips.split(',') : [], partial: !!ex.partial };
    const bytes = await kit.copyrightFetch(m.url); const f = await FP.fingerprint(bytes, m.kind, m.mime);
    db.prepare('INSERT INTO media_fingerprints(media_id,post_id,user_id,kind,sha,size,frames,flips,informative,partial) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(media_id) DO NOTHING').run(m.id, postId, userId, m.kind, f.sha, bytes.length, f.frames.join(','), f.flips.join(','), f.informative, f.partial ? 1 : 0);
    return { sha: f.sha, size: bytes.length, frames: f.frames, flips: f.flips, partial: f.partial };
  }
  // earliest published post (id < postId) with matching content, or null
  function findOriginal(postId, userId, m, fp) {
    const live = "p.status='published' AND p.id < ?";
    if (fp.size >= MIN_EXACT) { const e = db.prepare(`SELECT f.post_id, f.user_id FROM media_fingerprints f JOIN posts p ON p.id=f.post_id WHERE f.sha=? AND f.media_id<>? AND f.size>=${MIN_EXACT} AND ${live} ORDER BY f.post_id LIMIT 1`).get(fp.sha, m.id, postId); if (e && (m.kind === 'video' || e.user_id !== userId)) return { post_id: e.post_id, how: 'identical file' }; }
    if (!fp.frames.length) return null;
    let last = 0; for (;;) {
      const rows = db.prepare(`SELECT f.id, f.post_id, f.user_id, f.frames, f.flips FROM media_fingerprints f JOIN posts p ON p.id=f.post_id WHERE f.kind=? AND f.informative>0 AND f.id>? AND f.media_id<>? AND ${live} ORDER BY f.id LIMIT 2000`).all(m.kind, last, m.id, postId); if (!rows.length) return null;
      let best = null; for (const r of rows) { last = r.id; if (m.kind === 'image' && r.user_id === userId) continue; if (FP.similar({ frames: fp.frames, flips: fp.flips }, { frames: r.frames.split(','), flips: [] }, m.kind) && (!best || r.post_id < best.post_id)) best = r; }
      if (best) return { post_id: best.post_id, how: 'matching ' + (m.kind === 'video' ? 'video frames' : 'picture') };
    }
  }
  const retries = (postId) => db.prepare("SELECT COUNT(*) n FROM copyright_events WHERE post_id=? AND action='scan_retry'").get(postId).n;
  // returns 'approved' | 'copyright_detected' | 'retry'
  async function evaluate(postId, { final = true } = {}) {
    const post = db.prepare("SELECT id, user_id FROM posts WHERE id=? AND status='published'").get(postId); if (!post) return null; const list = mediaOf(postId);
    if (!list.length) return setStatus(postId, 'approved', { kind: 'system', action: 'auto', provider: 'n/a', note: 'Text-only post: nothing to compare' }), 'approved';
    let partialAny = false;
    for (const m of list) {
      let fp; try { fp = await fpFor(postId, post.user_id, m); } catch (e) { if (!final) return 'retry'; const n = retries(postId); if (n < 8) { event(postId, 'system', null, 'scan_retry', null, null, 'Automatic check will be retried: ' + String(e.message).slice(0, 150)); return 'retry'; } partialAny = true; continue; }
      partialAny = partialAny || fp.partial; const o = findOriginal(postId, post.user_id, m, fp);
      if (o) { setStatus(postId, 'copyright_detected', { kind: 'system', action: 'match', provider: 'tokpat-content', match: { title: 'Earlier post #' + o.post_id, artist: o.how, confidence: o.how === 'identical file' ? 100 : 90 }, note: `Automatic check: this ${m.kind} matches content uploaded earlier (${o.how}, post #${o.post_id}). The earlier upload is treated as the original, so this post earns nothing.` }); return 'copyright_detected'; }
    }
    if (providerOn()) { try { const v = list.find((m) => m.kind === 'video'); if (v) { const j = await acrIdentify(await sampleAudio(v.url)); const code = j && j.status && j.status.code; if (code === 0 && j.metadata && j.metadata.music && j.metadata.music[0]) { const m = j.metadata.music[0]; setStatus(postId, 'copyright_detected', { kind: 'provider', action: 'match', provider: 'acrcloud', match: { title: m.title, artist: ((m.artists || [])[0] || {}).name || null, confidence: m.score || null }, note: 'Automated music match (not a legal finding).' }); return 'copyright_detected'; } } } catch { /* the music check is optional */ } }
    setStatus(postId, 'approved', { kind: 'system', action: 'no_match', provider: 'tokpat-content', note: partialAny ? 'No identical earlier upload found. Frames could not be fully analysed, so only the exact-file comparison was possible.' : 'No match with earlier uploads (automatic comparison).' });
    return 'approved';
  }
  // one at a time: downloads and ffmpeg are heavy
  const queue = []; let busy = false;
  const enqueue = (postId) => { if (!queue.includes(postId)) queue.push(postId); drain(); };
  async function drain() { if (busy) return; busy = true; try { while (queue.length) { const id = queue.shift(); try { await evaluate(id); } catch (e) { console.error('copyright check failed for post', id, e.message); } } } finally { busy = false; } }
  kit.copyrightRegister = (postId, userId, media) => {
    if (!media) return setStatus(postId, 'approved', { kind: 'system', action: 'auto', provider: 'n/a', note: 'Text-only post: nothing to compare' });
    setStatus(postId, 'pending_review', { kind: 'system', action: 'queued', note: 'Automatic comparison with existing content in progress' }); enqueue(postId);
  };
  kit.copyrightEvaluate = evaluate;
  // background: retry unfinished checks, and fingerprint + compare content that existed before this feature (oldest first, a few per minute)
  const sweep = async () => {
    try {
      for (const r of db.prepare("SELECT post_id FROM content_copyright WHERE status IN ('pending_review','manual_review') AND provider IS NOT 'n/a' ORDER BY updated_at LIMIT 5").all()) enqueue(r.post_id);
      const old = db.prepare(`SELECT p.id FROM posts p JOIN content_copyright cc ON cc.post_id=p.id WHERE p.status='published' AND (p.media_id IS NOT NULL OR p.post_items LIKE '%"media"%') AND cc.status IN ('approved','cleared') AND cc.decided_by IS NULL
        AND NOT EXISTS (SELECT 1 FROM media_fingerprints f WHERE f.post_id=p.id) AND NOT EXISTS (SELECT 1 FROM copyright_events e WHERE e.post_id=p.id AND e.action='backfill_failed') ORDER BY p.id LIMIT 3`).all();
      for (const r of old) { if (!queue.length && !busy) { try { if (await evaluate(r.id, { final: false }) === 'retry') event(r.id, 'system', null, 'backfill_failed', null, null, 'Existing content could not be read for fingerprinting'); } catch { /* next round */ } } }
    } catch (e) { console.error('copyright sweep failed:', e.message); }
  };
  setInterval(sweep, 30e3).unref(); setTimeout(sweep, 10e3).unref();
  kit.copyrightEligibleSql = ELIG_SQL;

  // ---- views (unique per viewer / post / day; never the author) ----
  // A view is counted once per viewer, post and day, never for the author, the moment the post or reel is on screen (like other platforms).
  route('POST', '/api/posts/:id/view', (c) => {
    const id = int(c.params.id, 'post'); if (!A.rateLimit('pv:' + c.user.id, 4000, 3600e3)) return { ok: true };
    const p = kit.getVisiblePost(id, c.user.id); if (!p) return { ok: true };
    // Like YouTube: every time someone watches (or watches again) it is a view, one person can give many views. Only a 5-second gap per person and post
    // stops accidental double-sends. The author's own views are shown in the number too, but never count toward creator earnings (see post_views below).
    const gk = 'pvg:' + c.user.id + ':' + id; if (!A.rateLimit(gk, 1, 5e3)) return { ok: true, counted: false };
    const now = kit.now(); const isVideo = (p.items || []).some((x) => x.kind === 'video') || (p.media && p.media.kind === 'video');
    // The view is counted at once, when the post / reel is actually on screen for the viewer (still once per viewer, post and day, never the author).
    if (c.body && c.body.phase === 'start') {
      try { db.prepare('INSERT INTO post_view_starts(post_id,viewer_id,started_at) VALUES (?,?,?) ON CONFLICT(post_id,viewer_id) DO UPDATE SET started_at=excluded.started_at').run(id, c.user.id, now); } catch { /* bookkeeping only */ }
    }
    // Earnings / analytics keep one row per viewer, post and day (others only, so nobody can pay themselves by replaying their own posts).
    if (p.author.id !== c.user.id) db.prepare('INSERT OR IGNORE INTO post_views(post_id,viewer_id,day) VALUES (?,?,?)').run(id, c.user.id, new Date().toISOString().slice(0, 10));
    db.prepare('UPDATE posts SET view_count=view_count+1 WHERE id=?').run(id);
    return { ok: true, counted: true };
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
  const LABEL = { pending_review: 'Checking automatically', approved: 'Approved for monetization', copyright_detected: 'Copyright detected', manual_review: 'Re-checking automatically', disputed: 'Re-checking automatically', cleared: 'Cleared automatically' };
  route('GET', '/api/creator/dashboard', (c) => {
    const uid = c.user.id; const off = Math.max(0, parseInt(c.query.get('offset'), 10) || 0); const rpm = settingNum('creator_rpm_rwf', 0);
    const rows = db.prepare(`SELECT p.id, p.body, p.media_kind, p.is_reel, p.image_url, p.created_at, cc.status, cc.note, cc.match_title, cc.match_artist, cc.provider,
        (SELECT COUNT(*) FROM post_views v WHERE v.post_id=p.id) views, (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes,
        (SELECT id FROM copyright_disputes d WHERE d.post_id=p.id AND d.status='open' LIMIT 1) open_dispute
      FROM posts p JOIN content_copyright cc ON cc.post_id=p.id WHERE p.user_id=? AND p.status='published' ORDER BY p.id DESC LIMIT 21 OFFSET ?`).all(uid, off);
    const items = rows.slice(0, 20).map((r) => { const ok = ELIGIBLE.includes(r.status); return { ...r, label: LABEL[r.status], monetized: ok, eligible_views: ok ? r.views : 0, excluded_views: ok ? 0 : r.views, eligible_likes: ok ? r.likes : 0, excluded_likes: ok ? 0 : r.likes, revenue_rwf: ok ? Math.floor(r.views * rpm / 1000) : 0, can_dispute: ['copyright_detected', 'manual_review'].includes(r.status) && !r.open_dispute }; });
    return { summary: summary(uid), items, next_offset: rows.length > 20 ? off + 20 : 0, provider_configured: providerOn(), monetization: kit.monetizationState ? kit.monetizationState(uid) : null,
      note: 'Posts that match earlier content on Tokpat (or are still being checked automatically) stay visible, but their views and likes do not count toward monetization and they earn no revenue.' };
  });
  route('GET', '/api/creator/posts/:id/history', (c) => { const id = int(c.params.id, 'post'); const p = db.prepare('SELECT user_id FROM posts WHERE id=?').get(id); if (!p || p.user_id !== c.user.id) throw notFound('Post not found');
    return { events: db.prepare('SELECT actor_kind, action, from_status, to_status, note, created_at FROM copyright_events WHERE post_id=? ORDER BY id DESC LIMIT 50').all(id), disputes: db.prepare('SELECT id, reason, status, decision_note, created_at, reviewed_at FROM copyright_disputes WHERE post_id=? ORDER BY id DESC').all(id) }; });
  // Disputes are answered automatically: the post is compared again with what is on the platform right now. If the earlier upload it matched has been
  // removed (or no longer matches) the flag is lifted at once; otherwise it stays, because the earliest upload is the original.
  route('POST', '/api/creator/posts/:id/dispute', async (c) => {
    const id = int(c.params.id, 'post'); const p = db.prepare("SELECT user_id FROM posts WHERE id=? AND status='published'").get(id); if (!p || p.user_id !== c.user.id) throw notFound('Post not found');
    const cc = db.prepare('SELECT status FROM content_copyright WHERE post_id=?').get(id); if (!cc || !['copyright_detected', 'manual_review', 'pending_review'].includes(cc.status)) throw bad('Only flagged posts can be re-checked.');
    if (!A.rateLimit('cdispute:' + c.user.id, 10, 86400e3)) throw new HttpError(429, 'Too many re-checks today.');
    const reason = String(c.body.reason || '').trim().slice(0, 2000);
    const r = db.prepare('INSERT INTO copyright_disputes(post_id,user_id,reason,evidence_media_id) VALUES (?,?,?,NULL)').run(id, c.user.id, reason || 'Automatic re-check requested'); const did = Number(r.lastInsertRowid);
    const res = await evaluate(id);
    if (res === 'retry' || !res) { db.prepare('DELETE FROM copyright_disputes WHERE id=?').run(did); throw new HttpError(503, 'The automatic check could not run right now. Please try again in a few minutes.'); }
    const ok = res === 'approved'; const cur = db.prepare('SELECT note FROM content_copyright WHERE post_id=?').get(id);
    db.prepare('UPDATE copyright_disputes SET status=?, decision_note=?, reviewed_at=unixepoch() WHERE id=?').run(ok ? 'accepted' : 'rejected', cur ? cur.note : null, did);
    if (ok) setStatus(id, 'cleared', { kind: 'system', action: 'dispute_accept', note: 'Automatic re-check found no matching earlier content, so the flag was lifted.' });
    notifySystem(c.user.id, 'copyright', ok ? 'Your post was re-checked automatically and is cleared. It counts for monetization again.' : 'Your post was re-checked automatically and still matches earlier content, so it stays flagged.', '/creator/dashboard');
    return { dispute_id: did, outcome: ok ? 'cleared' : 'upheld', note: cur ? cur.note : null };
  });

  // ---- administration ----
  route('GET', '/api/tc/copyright', { admin: true }, (c) => {
    const st = String(c.query.get('status') || ''); const off = Math.max(0, parseInt(c.query.get('offset'), 10) || 0);
    const rows = db.prepare(`SELECT cc.post_id, cc.status, cc.note, cc.provider, cc.match_title, cc.match_artist, cc.confidence, cc.updated_at, p.body, p.media_kind, p.image_url, u.username FROM content_copyright cc JOIN posts p ON p.id=cc.post_id JOIN users u ON u.id=p.user_id
      WHERE p.status='published' AND (?='' OR cc.status=?) AND cc.provider IS DISTINCT FROM 'n/a' ORDER BY cc.updated_at DESC LIMIT 51 OFFSET ?`).all(st, st, off);
    const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM content_copyright WHERE provider IS NOT 'n/a' GROUP BY status").all().map((r) => [r.status, r.n]));
    return { items: rows.slice(0, 50), next_offset: rows.length > 50 ? off + 50 : 0, counts, provider: { configured: providerOn(), name: providerOn() ? 'ACRCloud' : null, setup: 'Set COPYRIGHT_PROVIDER=acrcloud, ACRCLOUD_HOST, ACRCLOUD_ACCESS_KEY, ACRCLOUD_ACCESS_SECRET and install ffmpeg.' }, auto_approve: setting('copyright_auto_approve', '0') === '1' };
  });
  route('POST', '/api/tc/copyright/:postId/decide', { admin: true }, () => { throw new HttpError(410, 'Copyright checks are automatic. There is no manual decision.'); });
  route('POST', '/api/tc/copyright/bulk-approve', { admin: true }, () => { throw new HttpError(410, 'Copyright checks are automatic. There is no manual approval.'); });
  route('GET', '/api/tc/copyright/disputes', { admin: true }, () => ({ disputes: db.prepare(`SELECT d.id, d.post_id, d.reason, d.status, d.decision_note, d.created_at, d.reviewed_at, d.evidence_media_id, m.url evidence_url, u.username, cc.match_title, cc.match_artist FROM copyright_disputes d JOIN users u ON u.id=d.user_id LEFT JOIN media m ON m.id=d.evidence_media_id LEFT JOIN content_copyright cc ON cc.post_id=d.post_id ORDER BY (d.status='open') DESC, d.id DESC LIMIT 100`).all() }));
  route('POST', '/api/tc/copyright/disputes/:id', { admin: true }, () => { throw new HttpError(410, 'Disputes are re-checked automatically. There is no manual decision.'); });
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
