'use strict';
// Zero-dependency Web Push (RFC 8030 + VAPID RFC 8292 + message encryption RFC 8291 aes128gcm) on node:crypto only.
const crypto = require('node:crypto');
const b64u = (b) => Buffer.from(b).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');

function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = privateKey.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), unb64u(j.x), unb64u(j.y)]);
  return { publicKey: b64u(pub), privateKey: j.d };
}
function vapidKeyObject(pub, priv) {
  const p = unb64u(pub); if (p.length !== 65 || p[0] !== 4) throw new Error('VAPID_PUBLIC_KEY must be a base64url uncompressed P-256 key (65 bytes)');
  return crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: priv, x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33, 65)) }, format: 'jwk' });
}
function vapidHeader(endpoint, pub, priv, subject) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + claims), { key: vapidKeyObject(pub, priv), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${pub}`;
}
// RFC 8291: encrypt `payload` (Buffer) for a subscription's p256dh/auth keys.
function encrypt(payload, p256dh, auth, opts = {}) {
  const ua = unb64u(p256dh), authSecret = unb64u(auth);
  if (ua.length !== 65 || authSecret.length < 16) throw new Error('bad subscription keys');
  const ecdh = crypto.createECDH('prime256v1'); if (opts.asPrivate) ecdh.setPrivateKey(unb64u(opts.asPrivate)); else ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(); const secret = ecdh.computeSecret(ua);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]), 32));
  const salt = opts.salt ? unb64u(opts.salt) : crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([payload, Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, ct]);
}
// Inverse of encrypt (used by tests only; a real browser does this).
function decrypt(body, uaPrivate, uaPublic, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.setPrivateKey(unb64u(uaPrivate)); const secret = ecdh.computeSecret(asPub);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, unb64u(auth), Buffer.concat([Buffer.from('WebPush: info\0'), unb64u(uaPublic), asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let i = pt.length - 1; while (i >= 0 && pt[i] === 0) i--; return pt.subarray(0, i); // strip padding + 0x02 delimiter
}
async function send(sub, payload, { pub, priv, subject, ttl = 86400, urgency = 'normal', timeoutMs = 10000 }) {
  const body = encrypt(Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)), sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, { method: 'POST', body, signal: AbortSignal.timeout(timeoutMs), headers: { Authorization: vapidHeader(sub.endpoint, pub, priv, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency } });
  return { status: r.status, gone: r.status === 404 || r.status === 410, ok: r.status >= 200 && r.status < 300 };
}
module.exports = { generateVapidKeys, vapidHeader, encrypt, decrypt, send };
