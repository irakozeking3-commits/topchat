'use strict';
// Minimal PostgreSQL wire-protocol client (protocol v3) with no dependencies: TLS, SCRAM-SHA-256 / MD5 / cleartext auth,
// simple + extended (unnamed statement) queries. It is used by lib/pgdb.js inside a worker thread.
// Works with Supabase direct connections and the Supavisor pooler (unnamed statements only, so transaction mode is fine).
const net = require('node:net'); const tls = require('node:tls'); const crypto = require('node:crypto'); const fs = require('node:fs');

const i32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const i16 = (n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const cstr = (s) => Buffer.concat([Buffer.from(String(s), 'utf8'), Buffer.from([0])]);
const msg = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from(type), i32(body.length + 4), body]); };

function parseUrl(url) {
  const u = new URL(url); if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error('DATABASE_URL must start with postgresql://');
  return { host: u.hostname, port: Number(u.port) || 5432, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: decodeURIComponent(u.pathname.slice(1) || 'postgres'), sslmode: u.searchParams.get('sslmode') || '' };
}
const isLocal = (h) => h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.startsWith('/');

// type OIDs decoded to JS numbers / buffers; booleans become 1/0 so rows look like the SQLite rows the app was written for
function decode(oid, text) {
  if (text === null) return null;
  switch (oid) {
    case 16: return text === 't' ? 1 : 0;
    case 20: case 21: case 23: case 26: return Number(text);
    case 700: case 701: case 1700: return Number(text);
    case 17: return Buffer.from(text.slice(2), 'hex');
    default: return text;
  }
}

class PgClient {
  constructor(url, opts = {}) { this.cfg = parseUrl(url); this.opts = opts; this.buf = Buffer.alloc(0); this.queue = []; this.cur = null; this.ready = false; this.params = {}; }

  async connect() {
    const { host, port, sslmode } = this.cfg; const mode = (process.env.DATABASE_SSL || sslmode || (isLocal(host) ? 'disable' : 'require')).toLowerCase();
    let sock = await new Promise((res, rej) => { const s = net.connect({ host, port }); s.once('connect', () => res(s)); s.once('error', rej); });
    if (mode !== 'disable') {
      sock.write(Buffer.concat([i32(8), i32(80877103)]));
      const ans = await new Promise((res, rej) => { sock.once('data', res); sock.once('error', rej); });
      if (ans[0] === 0x53) {
        const ca = process.env.DATABASE_SSL_CA ? (fs.existsSync(process.env.DATABASE_SSL_CA) ? fs.readFileSync(process.env.DATABASE_SSL_CA) : process.env.DATABASE_SSL_CA) : undefined;
        const insecure = process.env.DATABASE_SSL_INSECURE === '1' || mode === 'prefer-insecure';
        sock = tls.connect({ socket: sock, servername: net.isIP(host) ? undefined : host, ca, rejectUnauthorized: !insecure });
        await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
      } else if (mode !== 'prefer') throw new Error('The database server does not support TLS (set DATABASE_SSL=disable only for a local database).');
    }
    this.sock = sock; sock.on('data', (d) => this.onData(d)); sock.on('error', (e) => this.fail(e)); sock.on('close', () => this.fail(new Error('Database connection closed')));
    const startup = Buffer.concat([i32(196608), cstr('user'), cstr(this.cfg.user), cstr('database'), cstr(this.cfg.database), cstr('application_name'), cstr('topchat'), cstr('client_encoding'), cstr('UTF8'), Buffer.from([0])]);
    await new Promise((res, rej) => { this.startup = { res, rej }; sock.write(Buffer.concat([i32(startup.length + 4), startup])); });
  }
  fail(e) { this.dead = e; if (this.startup) { this.startup.rej(e); this.startup = null; } if (this.cur) { this.cur.rej(e); this.cur = null; } for (const q of this.queue.splice(0)) q.rej(e); }
  close() { try { this.sock.write(msg('X')); this.sock.end(); } catch { /* closed */ } }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 5) { const len = this.buf.readInt32BE(1); if (this.buf.length < len + 1) break; const type = String.fromCharCode(this.buf[0]); const body = this.buf.subarray(5, len + 1); this.buf = this.buf.subarray(len + 1); try { this.handle(type, body); } catch (e) { this.fail(e); } }
  }
  handle(t, b) {
    if (this.startup && !this.ready) return this.handleAuth(t, b);
    const q = this.cur;
    switch (t) {
      case 'T': { let o = 2; q.cols = []; const n = b.readInt16BE(0); for (let i = 0; i < n; i++) { const e = b.indexOf(0, o); const name = b.toString('utf8', o, e); o = e + 1; const oid = b.readInt32BE(o + 6); o += 18; q.cols.push({ name, oid }); } break; }
      case 'D': { let o = 2; const row = {}; for (const c of q.cols) { const l = b.readInt32BE(o); o += 4; if (l < 0) row[c.name] = null; else { row[c.name] = decode(c.oid, b.toString('utf8', o, o + l)); o += l; } } q.rows.push(row); break; }
      case 'C': { const tag = b.toString('utf8', 0, b.length - 1); const m = /(\d+)$/.exec(tag); q.count = m ? Number(m[1]) : 0; q.tag = tag; if (q.multi) { q.results.push({ rows: q.rows, count: q.count }); q.rows = []; q.cols = []; } break; }
      case 'E': { const f = {}; let o = 0; while (b[o]) { const k = String.fromCharCode(b[o]); const e = b.indexOf(0, o + 1); f[k] = b.toString('utf8', o + 1, e); o = e + 1; } q.err = Object.assign(new Error(f.M || 'Database error'), { code: f.C, detail: f.D, constraint: f.n, table: f.t, hint: f.H, severity: f.S }); break; }
      case 'Z': { this.cur = null; if (q.err) q.rej(q.err); else q.res(q.multi ? q.results : { rows: q.rows, count: q.count }); this.next(); break; }
      default: break; // ParseComplete, BindComplete, NoData, ParameterStatus, NoticeResponse, EmptyQueryResponse...
    }
  }
  handleAuth(t, b) {
    if (t === 'E') { const m = /M([^\0]*)/.exec(b.toString('utf8')); const e = new Error(m ? m[1] : 'Authentication failed'); this.startup.rej(e); this.startup = null; return; }
    if (t === 'R') {
      const code = b.readInt32BE(0);
      if (code === 0) return;
      if (code === 3) return void this.sock.write(msg('p', cstr(this.cfg.password)));
      if (code === 5) { const md5 = (x) => crypto.createHash('md5').update(x).digest('hex'); return void this.sock.write(msg('p', cstr('md5' + md5(Buffer.concat([Buffer.from(md5(this.cfg.password + this.cfg.user)), b.subarray(4, 8)]))))); }
      if (code === 10) { this.scram = new Scram(this.cfg.password); return void this.sock.write(msg('p', cstr('SCRAM-SHA-256'), i32(Buffer.byteLength(this.scram.first())), Buffer.from(this.scram.first()))); }
      if (code === 11) return void this.sock.write(msg('p', Buffer.from(this.scram.final(b.subarray(4).toString()))));
      if (code === 12) { this.scram.verify(b.subarray(4).toString()); return; }
      throw new Error('Unsupported database authentication method (' + code + ')');
    }
    if (t === 'S') { const e = b.indexOf(0); this.params[b.toString('utf8', 0, e)] = b.toString('utf8', e + 1, b.length - 1); }
    if (t === 'Z') { this.ready = true; const s = this.startup; this.startup = null; s.res(); }
  }

  next() { if (this.cur || !this.queue.length) return; this.cur = this.queue.shift(); this.cur.send(); }
  enqueue(make) { return new Promise((res, rej) => { if (this.dead) return rej(this.dead); const q = { res, rej, rows: [], cols: [], count: 0 }; q.send = () => this.sock.write(make(q)); this.queue.push(q); this.next(); }); }
  // simple protocol: any number of statements, no parameters; resolves to one result per statement
  exec(sql) { return this.enqueue((q) => { q.multi = true; q.results = []; return msg('Q', cstr(sql)); }); }
  // extended protocol with an unnamed statement; params are sent as text so the server infers their types
  query(sql, params = []) {
    return this.enqueue(() => Buffer.concat([
      msg('P', cstr(''), cstr(sql), i16(0)),
      msg('B', cstr(''), cstr(''), i16(0), i16(params.length), ...params.map((p) => (p === null ? i32(-1) : (() => { const v = Buffer.isBuffer(p) ? Buffer.from('\\x' + p.toString('hex')) : Buffer.from(String(p), 'utf8'); return Buffer.concat([i32(v.length), v]); })())), i16(0)),
      msg('D', Buffer.from('P'), cstr('')), msg('E', cstr(''), i32(0)), msg('S')]));
  }
}

class Scram {
  constructor(password) { this.pw = password; this.nonce = crypto.randomBytes(18).toString('base64'); this.bare = 'n=*,r=' + this.nonce; }
  first() { return 'n,,' + this.bare; }
  final(serverFirst) {
    const p = Object.fromEntries(serverFirst.split(',').map((x) => [x[0], x.slice(2)])); if (!p.r.startsWith(this.nonce)) throw new Error('SCRAM nonce mismatch');
    const salt = Buffer.from(p.s, 'base64'); const salted = crypto.pbkdf2Sync(this.pw.normalize('NFKC'), salt, Number(p.i), 32, 'sha256');
    const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest(); const clientKey = hmac(salted, 'Client Key'); const stored = crypto.createHash('sha256').update(clientKey).digest();
    const noProof = 'c=biws,r=' + p.r; const auth = this.bare + ',' + serverFirst + ',' + noProof; const sig = hmac(stored, auth);
    const proof = Buffer.from(clientKey.map((v, i) => v ^ sig[i])).toString('base64'); this.serverSig = hmac(hmac(salted, 'Server Key'), auth).toString('base64');
    return noProof + ',p=' + proof;
  }
  verify(serverFinal) { if (serverFinal.slice(2) !== this.serverSig) throw new Error('SCRAM server signature mismatch'); }
}

module.exports = { PgClient, parseUrl, isLocal };
