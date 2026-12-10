'use strict';
// Content fingerprints for automatic duplicate / re-upload detection (no external service).
//  - sha256 of the file: catches exact re-uploads.
//  - perceptual "difference hash" (dHash, 64 bit) of up to 6 frames of a video (or 1 image) taken with ffmpeg: survives re-encoding,
//    resizing, compression, brightness/colour changes and trimming; a mirrored copy is caught through the flipped hashes.
//  It does NOT recognise heavy crops, overlays that cover most of the frame, or music-only reuse (see the optional ACRCloud adapter).
const crypto = require('node:crypto'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { spawn } = require('node:child_process');

const run = (cmd, args, { timeout = 40000, input } = {}) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args); const out = []; let err = ''; const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(cmd + ' timed out')); }, timeout);
  p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => { err += d; if (err.length > 2000) err = err.slice(-2000); });
  p.on('error', (e) => { clearTimeout(t); reject(new Error(e.code === 'ENOENT' ? cmd + ' is not installed on this server' : e.message)); });
  p.on('close', (code) => { clearTimeout(t); code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(cmd + ' failed: ' + err.trim().split('\n').pop())); });
  if (input) p.stdin.end(input); 
});
// 9x8 grayscale -> 64 bit hash (compare each pixel with its right neighbour), plus the hash of the mirrored frame
function dhash(px) {
  let bits = '', flip = ''; let min = 255, max = 0;
  for (let y = 0; y < 8; y++) { for (let x = 0; x < 8; x++) { const a = px[y * 9 + x], b = px[y * 9 + x + 1]; bits += a < b ? '1' : '0'; flip += px[y * 9 + (8 - x)] < px[y * 9 + (7 - x)] ? '1' : '0'; } }
  for (const v of px) { if (v < min) min = v; if (v > max) max = v; }
  const hex = (s) => { let o = ''; for (let i = 0; i < 64; i += 4) o += parseInt(s.slice(i, i + 4), 2).toString(16); return o; };
  return { h: hex(bits), f: hex(flip), informative: max - min >= 14 }; // near-uniform frames (black, solid colour) carry no signal
}
const pop = (n) => { n -= (n >>> 1) & 0x55555555; n = (n & 0x33333333) + ((n >>> 2) & 0x33333333); return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
const dist = (a, b) => { let d = 0; for (let i = 0; i < 16; i += 8) d += pop((parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16)) >>> 0); return d; };

async function frameAt(file, t) {
  const args = ['-v', 'error']; if (t > 0) args.push('-ss', String(t)); args.push('-i', file, '-frames:v', '1', '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1');
  const b = await run('ffmpeg', args); if (b.length < 72) throw new Error('no frame'); return dhash(b);
}
// -> { sha, frames:[hex], flips:[hex], informative:n, partial:boolean }
async function fingerprint(bytes, kind, mime) {
  const sha = crypto.createHash('sha256').update(bytes).digest('hex'); const out = { sha, frames: [], flips: [], informative: 0, partial: false };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tcfp-')); const file = path.join(dir, 'in.' + ({ 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[mime] || (kind === 'video' ? 'mp4' : 'jpg')));
  try {
    fs.writeFileSync(file, bytes);
    let times = [0];
    if (kind === 'video') {
      let d = 0; try { d = parseFloat((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])).toString()); } catch { /* try the start only */ }
      times = d > 1.5 ? [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((x) => +(d * x).toFixed(2)) : [0];
    }
    for (const t of times) { try { const f = await frameAt(file, t); if (f.informative) { out.frames.push(f.h); out.flips.push(f.f); } } catch { out.partial = true; } }
    out.informative = out.frames.length; if (!out.informative) out.partial = true;
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  return out;
}
// Does the query look like the candidate? (both: { frames:[], flips:[] })
function similar(q, c, kind) {
  if (!q.frames.length || !c.frames.length) return false;
  const TH = kind === 'image' ? 5 : 8; let hit = 0;
  for (let i = 0; i < q.frames.length; i++) { let ok = false; for (const f of c.frames) if (dist(q.frames[i], f) <= TH || dist(q.flips[i], f) <= TH) { ok = true; break; } if (ok) hit++; }
  if (kind === 'image') return hit >= 1;
  return q.frames.length >= 3 && hit >= Math.max(3, Math.ceil(q.frames.length * 0.6));
}
module.exports = { fingerprint, similar, dist, dhash };
