'use strict';
// TEST HELPER ONLY. Imitates the part of Supabase's REST API that TopChat uses (POST /rest/v1/rpc/<function>) on top of a local PostgreSQL,
// so the REST transport can be tested without a Supabase project. It checks the apikey like the real gateway would:
//   MOCK_SECRET_KEY = service role (allowed), anything else = 401. MOCK_PUBLISHABLE_KEY is treated as "anon": the functions are revoked from it -> 404.
const http = require('node:http'); const { PgClient } = require('../lib/pgwire');
const SECRET = process.env.MOCK_SECRET_KEY; const PUB = process.env.MOCK_PUBLISHABLE_KEY; const ARGS = { tc_ping: [], tc_query: ['p_sql:text', 'p_params:jsonb', 'p_kind:text'], tc_tx: ['p_stmts:jsonb', 'p_commit:boolean'], tc_exec: ['p_sql:text'] };
(async () => {
  const pg = new PgClient(process.env.MOCK_DATABASE_URL); await pg.connect(); const delay = Number(process.env.MOCK_LATENCY_MS || 0);
  http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)); req.on('end', async () => {
      const send = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(typeof j === 'string' ? j : JSON.stringify(j)); };
      const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(req.url); const key = req.headers.apikey;
      if (!m || req.method !== 'POST') return send(404, { message: 'not found' });
      if (key === PUB) return send(404, { code: 'PGRST202', message: 'Could not find the function (permission denied for anon)' });
      if (key !== SECRET) return send(401, { message: 'Invalid API key' });
      const spec = ARGS[m[1]]; if (!spec) return send(404, { code: 'PGRST202', message: 'Could not find the function' });
      try { const b = body ? JSON.parse(body) : {}; const vals = spec.map((a) => { const [n, t] = a.split(':'); const v = b[n]; return t === 'jsonb' ? JSON.stringify(v === undefined ? null : v) : t === 'boolean' ? String(!!v) : v; });
        if (delay) await new Promise((r) => setTimeout(r, delay));
        const q = `SELECT ${m[1]}(${spec.map((a, i) => `$${i + 1}::${a.split(':')[1]}`).join(', ')}) AS r`; const r = await pg.query(q, vals); send(200, r.rows[0].r);
      } catch (e) { send(400, { code: e.code, message: e.message }); }
    });
  }).listen(Number(process.env.MOCK_PORT || 0), '127.0.0.1', function () { console.log('MOCK_PORT=' + this.address().port); });
})();
