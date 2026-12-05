'use strict';
// Prints where TopChat's data is stored right now, so nobody has to guess.
const path = require('node:path'); const fs = require('node:fs'); const SB = require('../lib/supabase-env'); const e = SB.env();
if (process.env.DATABASE_URL) console.log('Database        : PostgreSQL (direct connection) — nothing on this server\'s disk');
else if (SB.restEnabled()) console.log('Database        : Supabase project', e.dbUrl, '(REST API, secret key) — nothing on this server\'s disk');
else { const file = path.resolve(process.env.DATABASE_FILE || path.join(__dirname, '..', 'data', 'topchat.db'));
  console.log('Database        : SQLite file (LOCAL DISK, development only) —', file, fs.existsSync(file) ? `(${(fs.statSync(file).size / 1024).toFixed(0)} KB)` : '(not created yet)');
  console.log('                  Set SUPABASE_URL + SUPABASE_SECRET_KEY to store everything in Supabase.'); }
console.log('Media storage   :', e.url && e.secretKey ? 'Supabase Storage (bucket ' + (process.env.SUPABASE_BUCKET || 'topchat-media') + ')' : 'LOCAL DISK (set SUPABASE_URL / SUPABASE_SECRET_KEY)');
console.log('Publishable key :', e.publishableKey ? 'set (used for the start-up security self-check)' : 'not set (optional)');

// Round-trip speed: every query is a request to Supabase, and the server waits for each one.
if (SB.restEnabled() || process.env.DATABASE_URL) {
  try {
    const db = require('../lib/db'); const times = [];
    for (let i = 0; i < 8; i++) { const t = process.hrtime.bigint(); db.prepare('SELECT 1 AS x').get(); times.push(Number(process.hrtime.bigint() - t) / 1e6); }
    times.shift(); const avg = times.reduce((a, b) => a + b, 0) / times.length;
    console.log(`Query latency   : ${avg.toFixed(0)} ms average per query (${Math.min(...times).toFixed(0)}–${Math.max(...times).toFixed(0)} ms)`);
    console.log(avg < 80 ? '                  Good.' : avg < 250 ? '                  Acceptable for testing; production should run in the same region as Supabase.' : '                  TOO SLOW: a login runs about 6-10 queries, so pages will feel stuck or time out. Use a closer Supabase region, or run TopChat in the same region as the project.');
    process.exit(0);
  } catch (e) { console.log('Query latency   : FAILED —', e.message); process.exit(1); }
}
