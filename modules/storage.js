'use strict';
// Supabase Storage (REST). Browsers upload directly to Supabase through short-lived signed URLs; the server never
// exposes the service-role key. Media rows are only usable after the server has confirmed the object exists.
const crypto = require('node:crypto');

module.exports = (kit) => {
  const { route, db, bad, notFound, int, HttpError, A, setting } = kit;
  kit.features = {}; kit.integrations = {};

  const SBENV = require('../lib/supabase-env');
  const cfg = () => { const e = SBENV.env(); return { url: e.url, key: e.secretKey, bucket: process.env.SUPABASE_BUCKET || 'topchat-media' }; };
  const configured = () => { const c = cfg(); return !!(c.url && c.key); };
  const LIMITS = { image: 8 * 1024 * 1024, video: 50 * 1024 * 1024, audio: 10 * 1024 * 1024, file: 20 * 1024 * 1024 };
  const MIMES = {
    image: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' },
    video: { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' },
    audio: { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3' },
    file: { 'application/pdf': 'pdf', 'text/plain': 'txt', 'application/zip': 'zip', 'application/msword': 'doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.ms-excel': 'xls',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.ms-powerpoint': 'ppt',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx' },
  };

  async function sb(path, opts = {}) {
    const c = cfg(); const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15000);
    try {
      return await fetch(c.url + '/storage/v1' + path, { ...opts, signal: ac.signal, headers: SBENV.headers(c.key, opts.headers || {}) });
    } catch { throw new HttpError(502, 'Could not reach the file storage service.'); } finally { clearTimeout(t); }
  }
  let bucketReady = null;
  function ensureBucket() {
    if (!bucketReady) bucketReady = (async () => {
      const c = cfg();
      const r = await sb('/bucket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.bucket, name: c.bucket, public: true, file_size_limit: LIMITS.video }) });
      if (r.ok) return true;
      const t = await r.text().catch(() => '');
      if (r.status === 409 || /already exists|Duplicate/i.test(t)) return true; // bucket already there
      if (r.status === 401 || r.status === 403) throw new HttpError(502, 'Supabase rejected the service key (check SUPABASE_SECRET_KEY).');
      throw new HttpError(502, 'Could not prepare the storage bucket.');
    })().catch((e) => { bucketReady = null; throw e; });
    return bucketReady;
  }

  route('POST', '/api/uploads/sign', async (c) => {
    if (setting('uploads_enabled', '1') !== '1') throw new HttpError(503, 'Uploads are turned off by the administrator.');
    if (!configured()) throw new HttpError(503, 'File storage is not configured on this server yet (Supabase keys missing).');
    if (!A.rateLimit('upload:' + c.user.id, 60, 3600e3)) throw new HttpError(429, 'Too many uploads. Try again later.');
    const kind = String(c.body.kind || ''); const mime = String(c.body.mime || '').split(';')[0].trim().toLowerCase(); const size = Number(c.body.size);
    if (!MIMES[kind]) throw bad('Unknown upload type.');
    const ext = MIMES[kind][mime]; if (!ext) throw bad('That file type is not allowed.');
    if (!Number.isInteger(size) || size < 1) throw bad('Invalid file size.');
    if (size > LIMITS[kind]) throw bad(`That file is too large (max ${Math.round(LIMITS[kind] / 1048576)} MB for ${kind}s).`);
    await ensureBucket();
    const d = new Date(); const path = `${c.user.id}/${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomBytes(12).toString('hex')}.${ext}`;
    const r = await sb(`/object/upload/sign/${cfg().bucket}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!r.ok) throw new HttpError(502, 'Storage refused to create an upload link.');
    const j = await r.json().catch(() => ({}));
    const token = j.token || (String(j.url || '').match(/[?&]token=([^&]+)/) || [])[1];
    if (!token) throw new HttpError(502, 'Storage returned an unexpected response.');
    const c0 = cfg();
    const uploadUrl = `${c0.url}/storage/v1/object/upload/sign/${c0.bucket}/${path}?token=${encodeURIComponent(token)}`;
    const publicUrl = `${c0.url}/storage/v1/object/public/${c0.bucket}/${path}`;
    const ins = db.prepare('INSERT INTO media(user_id,kind,path,url,mime,size) VALUES (?,?,?,?,?,?)').run(c.user.id, kind, path, publicUrl, mime, size);
    return { media_id: Number(ins.lastInsertRowid), upload_url: uploadUrl, headers: { 'Content-Type': mime, 'x-upsert': 'false', 'cache-control': 'max-age=31536000' }, public_url: publicUrl };
  });

  route('POST', '/api/uploads/:id/confirm', async (c) => {
    const id = int(c.params.id);
    const m = db.prepare("SELECT * FROM media WHERE id=? AND user_id=? AND status IN ('pending','ready')").get(id, c.user.id); if (!m) throw notFound('Upload not found');
    if (m.status === 'ready') return { media: pub(m) };
    let r; try { r = await fetch(m.url, { method: 'HEAD' }); } catch { throw new HttpError(502, 'Could not verify the upload.'); }
    if (!r.ok) throw bad('The upload did not finish. Please try again.');
    const len = Number(r.headers.get('content-length') || 0);
    if (len && len > LIMITS[m.kind]) { deleteMedia(m.id); throw bad('That file is too large.'); }
    db.prepare("UPDATE media SET status='ready', size=? WHERE id=?").run(len || m.size, id);
    return { media: pub(db.prepare('SELECT * FROM media WHERE id=?').get(id)) };
  });
  const pub = (m) => ({ id: m.id, kind: m.kind, url: m.url, mime: m.mime, size: m.size });

  kit.readyMedia = (id, userId, kind) => {
    const m = db.prepare("SELECT * FROM media WHERE id=? AND user_id=? AND status='ready'").get(id, userId);
    if (!m) throw bad('That upload was not found or did not finish.');
    if (kind && m.kind !== kind) throw bad(`This needs a ${kind}.`);
    return m;
  };
  function deleteMedia(id) {
    const m = db.prepare('SELECT * FROM media WHERE id=?').get(id); if (!m || m.status === 'deleted') return;
    db.prepare("UPDATE media SET status='deleted' WHERE id=?").run(id);
    if (configured()) sb(`/object/${cfg().bucket}/${m.path}`, { method: 'DELETE' }).catch(() => {});
  }
  kit.deleteMedia = deleteMedia;
  setInterval(() => { // abandoned (never confirmed) uploads
    for (const m of db.prepare("SELECT id FROM media WHERE status='pending' AND created_at < unixepoch() - 7200").all()) deleteMedia(m.id);
  }, 600e3).unref();

  kit.features.uploads = () => configured() && setting('uploads_enabled', '1') === '1';
  kit.integrations.storage = () => ({ configured: configured(), bucket: cfg().bucket, host: configured() ? new URL(cfg().url).host : null });
  route('GET', '/api/config', { auth: false }, () => ({
    uploads: kit.features.uploads(), ai: kit.features.ai ? kit.features.ai() : false, payments: kit.features.payments ? kit.features.payments() : { mtn: false, airtel: false },
    email: kit.features.email ? kit.features.email() : false, marketplace: setting('marketplace_enabled', '1') === '1', ads: setting('ads_enabled', '1') === '1',
    monetization: { enabled: setting('monetization_enabled', '1') === '1', min_followers: kit.settingNum('monetization_min_followers', 5000), min_likes: kit.settingNum('monetization_min_likes', 10000) },
    limits: { image_mb: 8, video_mb: 50, audio_mb: 10, file_mb: 20 } }));
  route('GET', '/api/tc/integrations', { admin: true }, () => ({ integrations: Object.fromEntries(Object.entries(kit.integrations).map(([k, f]) => [k, f()])) }));
  route('POST', '/api/tc/integrations/storage/test', { admin: true }, async (c) => {
    if (!configured()) throw bad('Set SUPABASE_URL and SUPABASE_SECRET_KEY first.');
    await ensureBucket(); A.audit(c.admin.id, 'integration.test', 'storage', null, c.ip); return { ok: true };
  });
};
