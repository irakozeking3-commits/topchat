'use strict';
// PostgreSQL (Supabase) backend with the same synchronous interface the application already uses with SQLite:
//   db.prepare(sql).get/all/run(...), db.exec(sql).
// A worker thread owns the one connection; every call blocks the calling thread (Atomics.wait) until the result is back.
// SQLite-flavoured SQL used across the app is translated on the fly (see translate()). Nothing is stored on local disk.
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');
const path = require('node:path'); const fs = require('node:fs');

const SB = require('./supabase-env'); const REST = SB.restEnabled(); // REST = only the Supabase URL + secret key; otherwise a direct Postgres connection string
const URL_ = process.env.DATABASE_URL; const TIMEOUT = Number(process.env.DATABASE_QUERY_TIMEOUT_MS || 30000);
const sab = new SharedArrayBuffer(4); const sig = new Int32Array(sab); const ch = new MessageChannel();
const sbe = SB.env();
const worker = REST
  ? new Worker(path.join(__dirname, 'restworker.js'), { workerData: { sab, port: ch.port2, url: sbe.dbUrl, key: sbe.dbKey, pubKey: sbe.publishableKey, timeout: TIMEOUT }, transferList: [ch.port2] })
  : new Worker(path.join(__dirname, 'pgworker.js'), { workerData: { sab, port: ch.port2, url: URL_ }, transferList: [ch.port2] });
worker.unref();
worker.on('error', (e) => { console.error('[topchat] database worker crashed:', e.message); process.exit(1); });

const SLOW = Number(process.env.DATABASE_SLOW_LOG_MS || 700); let slowCount = 0;
function call(req) {
  const t0 = Date.now(); try { return call1(req); } finally { const ms = Date.now() - t0; if (ms >= SLOW && req.kind !== 'connect' && slowCount++ < 200) console.warn('[topchat] slow database call: ' + ms + ' ms ' + String(req.sql || req.kind).replace(/\s+/g, ' ').slice(0, 90) + (ms > 1500 ? '  (every call blocks the server while it waits: host TopChat in the same region as your Supabase project)' : '')); }
}
function call1(req) {
  Atomics.store(sig, 0, 0); worker.postMessage(req);
  if (Atomics.wait(sig, 0, 0, req.kind === 'connect' ? 30000 : TIMEOUT) === 'timed-out') { const e = new Error('Database timed out'); e.code = 'DB_TIMEOUT'; throw e; }
  const r = receiveMessageOnPort(ch.port1); const m = r && r.message; if (!m) throw new Error('Database bridge returned nothing');
  if (m.error) { const e = new Error(m.error.message); Object.assign(e, { code: m.error.code, detail: m.error.detail, constraint: m.error.constraint, table: m.error.table }); if (m.error.code === '23505') e.message = 'UNIQUE constraint failed: ' + (m.error.detail || m.error.constraint || ''); throw e; }
  return m;
}

// ---------- SQL translation (SQLite dialect -> PostgreSQL) ----------
const cache = new Map();
function splitLiterals(sql) { const parts = []; let i = 0, last = 0; while (i < sql.length) { const c = sql[i]; if (c === "'") { parts.push({ t: sql.slice(last, i), lit: false }); let j = i + 1; while (j < sql.length) { if (sql[j] === "'") { if (sql[j + 1] === "'") { j += 2; continue; } break; } j++; } parts.push({ t: sql.slice(i, j + 1), lit: true }); i = j + 1; last = i; } else i++; } parts.push({ t: sql.slice(last), lit: false }); return parts; }
// replace f(a, b, ...) calls whose name matches, honouring nested parentheses
function mapCalls(s, name, fn) {
  const re = new RegExp('\\b' + name + '\\s*\\(', 'ig'); let out = ''; let pos = 0; let m;
  while ((m = re.exec(s))) {
    let depth = 1, i = re.lastIndex, args = [], start = i; for (; i < s.length && depth; i++) { const ch = s[i]; if (ch === '(') depth++; else if (ch === ')') { depth--; if (!depth) break; } else if (ch === ',' && depth === 1) { args.push(s.slice(start, i)); start = i + 1; } }
    args.push(s.slice(start, i)); out += s.slice(pos, m.index) + fn(args.map((a) => a.trim())); pos = i + 1; re.lastIndex = pos;
  }
  return out + s.slice(pos);
}
function translate(sql) {
  let hit = cache.get(sql); if (hit) return hit;
  let s = sql.trim().replace(/;+\s*$/, ''); const names = []; let n = 0; let orIgnore = false;
  if (/^(PRAGMA)\b/i.test(s)) { hit = { skip: true }; cache.set(sql, hit); return hit; }
  s = s.replace(/^BEGIN\s+(IMMEDIATE|DEFERRED|EXCLUSIVE)/i, 'BEGIN');
  if (/^INSERT\s+OR\s+IGNORE\s+INTO/i.test(s)) { orIgnore = true; s = s.replace(/^INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO'); }
  s = splitLiterals(s).map((p) => {
    if (p.lit) return p.t; let t = p.t;
    t = t.replace(/\bIS\s+NOT\s+(?!NULL\b|DISTINCT\b)/gi, 'IS DISTINCT FROM ').replace(/\bunixepoch\s*\(\s*\)/gi, '(floor(extract(epoch from now()))::bigint)').replace(/\bIFNULL\s*\(/gi, 'COALESCE(').replace(/\bLIKE\b/gi, 'ILIKE').replace(/\bRANDOM\s*\(\s*\)/gi, 'random()');
    t = t.replace(/([\w.]+)\s*=\s*(\?|[@:][A-Za-z_]\w*)\s+COLLATE\s+NOCASE/gi, 'lower($1) = lower($2)').replace(/\s+COLLATE\s+NOCASE/gi, '');
    t = mapCalls(t, 'MAX', (a) => (a.length > 1 ? 'GREATEST(' + a.join(', ') + ')' : 'MAX(' + a[0] + ')'));
    t = mapCalls(t, 'MIN', (a) => (a.length > 1 ? 'LEAST(' + a.join(', ') + ')' : 'MIN(' + a[0] + ')'));
    return t;
  }).join('');
  s = s.replace(/\bdate\(\s*([\w.]+)\s*,\s*'unixepoch'\s*\)/gi, "to_char(to_timestamp($1),'YYYY-MM-DD')");
  // json_extract(col,'$.key') -> (col::json->>'key')   (the key literal is still intact here)
  s = s.replace(/json_extract\(\s*([\w.]+)\s*,\s*'\$\.(\w+)'\s*\)/gi, "($1::json->>'$2')");
  // placeholders
  s = splitLiterals(s).map((p) => { if (p.lit) return p.t; return p.t.replace(/\?|(?<![:\w])[@:]([A-Za-z_]\w*)/g, (m, name) => { if (m === '?') return '$' + (++n); let i = names.indexOf(name); if (i < 0) { names.push(name); i = names.length - 1; } return '$' + (1000 + i); }); }).join('');
  // renumber named placeholders after the positional ones
  const pos = n; s = s.replace(/\$(1\d{3})\b/g, (m, k) => '$' + (pos + (Number(k) - 1000) + 1));
  if (orIgnore && !/ON\s+CONFLICT/i.test(s)) s += ' ON CONFLICT DO NOTHING';
  const ins = /^INSERT\s+INTO\s+"?(\w+)"?/i.exec(s);
  hit = { sql: s, names, npos: pos, table: ins ? ins[1].toLowerCase() : null, returning: /\bRETURNING\b/i.test(s) };
  if (cache.size > 3000) cache.clear(); cache.set(sql, hit); return hit;
}
const val = (v) => (v === undefined || v === null ? null : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'bigint' ? String(v) : typeof v === 'string' ? v.replace(/\u0000/g, '') : (v instanceof Uint8Array && !Buffer.isBuffer(v)) ? Buffer.from(v) : v);
function bind(t, args) {
  if (!t.names.length) return args.map(val);
  const obj = args.find((a) => a && typeof a === 'object' && !Buffer.isBuffer(a) && !Array.isArray(a)); const positional = args.filter((a) => a !== obj);
  return [...positional.slice(0, t.npos).map(val), ...t.names.map((k) => val(obj && (k in obj ? obj[k] : obj['@' + k] ?? obj[':' + k])))];
}

let idTables = new Set(); let colsOf = new Map();
// Postgres: inside ON CONFLICT ... DO UPDATE, bare column names are ambiguous (target vs excluded) -> qualify them with the table name
function qualifyUpsert(t) {
  if (!t.table || !colsOf.has(t.table) || t.q) return t.sql; t.q = true;
  const m = /(ON\s+CONFLICT[^]*?DO\s+UPDATE\s+SET)([^]*)$/i.exec(t.sql); if (!m) return t.sql; const cols = colsOf.get(t.table); let rest = m[2];
  const mark = []; rest = splitLiterals(rest).map((p) => (p.lit ? (mark.push(p.t), '\u0001' + (mark.length - 1) + '\u0002') : p.t)).join('');
  rest = rest.replace(/(?<![\w.$])([A-Za-z_]\w*)\b(?!\s*\()/g, (x, id, off, str) => { if (!cols.has(id.toLowerCase())) return x; const before = ('SET' + str.slice(0, off)).trimEnd(); const after = str.slice(off + x.length).trimStart(); if (/(SET|,)$/i.test(before) && after.startsWith('=') && !after.startsWith('==')) { /* assignment target: only when at top level of the SET list */ if (!/\([^)]*$/.test(before)) return x; } return t.table + '.' + x; });
  rest = rest.replace(/\u0001(\d+)\u0002/g, (_x, i) => mark[Number(i)]); t.sql = t.sql.slice(0, m.index) + m[1] + rest; return t.sql;
}
function run(t, args, mode) {
  if (t.skip) return { rows: [], count: 0 };
  let sql = qualifyUpsert(t); let wantId = false;
  if (mode === 'run' && t.table && !t.returning && idTables.has(t.table)) { sql += ' RETURNING id'; wantId = true; }
  let r; try { r = REST ? restRun(sql, bind(t, args), wantId) : call({ kind: 'query', sql, params: bind(t, args) }); } catch (e) { if (process.env.DATABASE_DEBUG) console.error('[sql]', e.message, '\n  ', sql); throw e; }
  return { rows: r.rows, count: r.count, wantId };
}

// ---------- REST transport: statements, and BEGIN/COMMIT emulation over stateless HTTP ----------
// Every REST call is its own transaction, so BEGIN..COMMIT cannot span calls. Inside a transaction block the writes are buffered; each
// further statement is sent together with the buffered writes to tc_tx(commit=false), which runs them atomically and ROLLS BACK, returning
// every result (so the app reads its own uncommitted writes). COMMIT sends the buffered writes once with commit=true. Ids handed out during the
// dry run are re-used (OVERRIDING SYSTEM VALUE) so foreign keys the app built from lastInsertRowid stay valid. Nothing is visible to others
// until COMMIT, and a failed COMMIT applies nothing.
let txn = null;
const kindOf = (sql) => (/^\s*(SELECT|WITH)\b/i.test(sql) ? 'rows' : /\bRETURNING\b/i.test(sql) ? 'returning' : 'count');
function forceId(sql, id) {
  if (id == null) return sql; const m = /^(INSERT\s+INTO\s+"?\w+"?\s*)\(([^)]*)\)(\s*)VALUES(\s*)\(/i.exec(sql); if (!m || /\bid\b/i.test(m[2]) || /\)\s*,\s*\(/.test(sql.slice(m[0].length - 1).split(/\bON\s+CONFLICT\b|\bRETURNING\b/i)[0])) return sql;
  return sql.replace(m[0], `${m[1]}(id, ${m[2]})${m[3]}OVERRIDING SYSTEM VALUE VALUES${m[4]}(${Number(id)}, `);
}
const unb = (rows) => (rows || []).map((r) => { for (const k in r) if (typeof r[k] === 'boolean') r[k] = r[k] ? 1 : 0; return r; });
function restRun(sql, params, wantId) {
  const kind = kindOf(sql);
  if (!txn) { const r = call({ kind: 'query', sql, mode: kind, params }); return { rows: unb(r.rows), count: r.count }; }
  const w = { sql, params, kind, id: null };
  const stmts = txn.writes.map((x) => ({ sql: forceId(x.sql, x.id), params: x.params, kind: x.kind })).concat([{ sql, params, kind }]);
  if (kind === 'rows' && !txn.writes.length) { const r = call({ kind: 'query', sql, mode: kind, params }); return { rows: unb(r.rows), count: r.count }; }
  const res = call({ kind: 'tx', stmts, commit: false }).results; const last = res[res.length - 1];
  if (kind !== 'rows') { if (wantId && last.rows.length) w.id = Number(last.rows[last.rows.length - 1].id); txn.writes.push(w); }
  return { rows: unb(last.rows), count: last.count };
}
function restTx(word) {
  if (word === 'BEGIN') { if (txn) throw new Error('A transaction is already open'); txn = { writes: [] }; return; }
  if (word === 'ROLLBACK') { txn = null; return; }
  if (word === 'COMMIT') { const t = txn; txn = null; if (t && t.writes.length) call({ kind: 'tx', stmts: t.writes.map((x) => ({ sql: forceId(x.sql, x.id), params: x.params, kind: x.kind })), commit: true }); }
}
class Stmt {
  constructor(sql) { this.t = translate(sql); }
  get(...a) { return run(this.t, a, 'get').rows[0]; }
  all(...a) { return run(this.t, a, 'all').rows; }
  run(...a) { const r = run(this.t, a, 'run'); const last = r.wantId && r.rows.length ? Number(r.rows[r.rows.length - 1].id) : 0; return { changes: r.count, lastInsertRowid: last }; }
}
const db = {
  engine: 'postgres', transport: REST ? 'supabase-rest' : 'postgres-wire',
  prepare: (sql) => new Stmt(sql),
  exec(sql) {
    // split on top-level semicolons is unnecessary: the simple protocol runs multi-statement strings; translate each statement separately
    if (REST) { const w = sql.trim().replace(/;+\s*$/, '').toUpperCase().split(/\s+/)[0]; if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(w) && sql.trim().split(/\s+/).length <= 2) return restTx(w); }
    const stmts = splitStatements(sql).map(translate).filter((t) => !t.skip).map((t) => t.sql); if (!stmts.length) return;
    call({ kind: 'exec', sql: stmts.join(';\n') });
  },
  close() { try { call({ kind: 'close' }); } catch { /* closing */ } },
};
function splitStatements(sql) { const out = []; let cur = ''; for (const p of splitLiterals(sql)) { if (p.lit) { cur += p.t; continue; } const segs = p.t.split(';'); segs.forEach((sg, i) => { cur += sg; if (i < segs.length - 1) { if (cur.trim()) out.push(cur); cur = ''; } }); } if (cur.trim()) out.push(cur); return out; }

// ---------- start-up: connect, select schema, apply supabase/migrations once, learn which tables have an id column ----------
call({ kind: 'connect' });
const schema = REST ? '' : process.env.DATABASE_SCHEMA;
if (schema) { if (!/^[a-z_][a-z0-9_]*$/i.test(schema)) throw new Error('DATABASE_SCHEMA must be a plain identifier'); db.exec(`CREATE SCHEMA IF NOT EXISTS ${schema}; SET search_path TO ${schema}, public`); }
function migrate() {
  const dir = path.join(__dirname, '..', 'supabase', 'migrations'); if (!fs.existsSync(dir)) return;
  db.exec('CREATE TABLE IF NOT EXISTS tc_sql_migrations (name TEXT PRIMARY KEY, applied_at BIGINT NOT NULL DEFAULT (floor(extract(epoch from now()))::bigint)); ALTER TABLE tc_sql_migrations ENABLE ROW LEVEL SECURITY');
  const applied = new Set(db.prepare('SELECT name FROM tc_sql_migrations').all().map((r) => r.name));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(); let any = false;
  for (const f of files) {
    if (applied.has(f)) continue;
    if (process.env.AUTO_MIGRATE === '0') throw new Error(`Database is missing migration ${f}. Run it in the Supabase SQL editor (or set AUTO_MIGRATE=1).`);
    console.log('[topchat] applying database migration', f);
    call({ kind: 'exec', sql: (REST ? '' : 'BEGIN;\n') + fs.readFileSync(path.join(dir, f), 'utf8') + (REST ? '' : '\n;COMMIT') }); db.prepare('INSERT INTO tc_sql_migrations(name) VALUES (?)').run(f); any = true;
  }
  const seed = path.join(__dirname, '..', 'supabase', 'seed.sql'); if (any && fs.existsSync(seed)) call({ kind: 'exec', sql: fs.readFileSync(seed, 'utf8') });
}
try { migrate(); } catch (e) { if (!REST) { try { call({ kind: 'exec', sql: 'ROLLBACK' }); } catch { /* none open */ } } throw e; }
idTables = new Set(db.prepare("SELECT table_name t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id' AND is_identity = 'YES'").all().map((r) => r.t.toLowerCase()));
colsOf = new Map(); for (const r of db.prepare("SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = current_schema()").all()) { const k = r.t.toLowerCase(); if (!colsOf.has(k)) colsOf.set(k, new Set()); colsOf.get(k).add(r.c.toLowerCase()); }
db.finalSql = (sql) => { const t = translate(sql); return t.skip ? null : qualifyUpsert(t); }; // used by scripts/pg-lint.js
db.raw = call;
module.exports = db;
