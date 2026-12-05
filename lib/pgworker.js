'use strict';
// Worker thread that owns the single PostgreSQL connection. The main thread calls it synchronously (see lib/pgdb.js).
const { workerData, parentPort } = require('node:worker_threads');
const { PgClient } = require('./pgwire');
const { sab, port, url } = workerData; const sig = new Int32Array(sab); let client = null;
const done = (m) => { port.postMessage(m); Atomics.store(sig, 0, 1); Atomics.notify(sig, 0); };
const errOf = (e) => ({ message: String(e && e.message || e), code: e && e.code, detail: e && e.detail, constraint: e && e.constraint, table: e && e.table });
parentPort.on('message', async (req) => {
  try {
    if (req.kind === 'connect') { client = new PgClient(url); await client.connect(); return done({ ok: true }); }
    if (req.kind === 'close') { client && client.close(); return done({ ok: true }); }
    if (req.kind === 'exec') { const r = await client.exec(req.sql); return done({ ok: true, results: r }); }
    if (req.kind === 'query') { const r = await client.query(req.sql, req.params); return done({ ok: true, rows: r.rows, count: r.count }); }
    done({ error: { message: 'unknown request' } });
  } catch (e) { done({ error: errOf(e) }); }
});
