'use strict';
// Runs the whole test-suite against a real PostgreSQL (each test file in its own fresh schema).
//   TEST_DATABASE_URL=postgresql://user:pass@host:5432/db node scripts/test-pg.js [file ...]
// Use a THROWAWAY database (never production). The database needs: extension citext, roles anon/authenticated, table storage.buckets
// (a Supabase project has all of these already).
const { spawnSync } = require('node:child_process'); const path = require('node:path'); const fs = require('node:fs');
const url = process.env.TEST_DATABASE_URL; if (!url) { console.error('Set TEST_DATABASE_URL to a throw-away Postgres database.'); process.exit(2); }
const files = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(path.join(__dirname, '..', 'test')).filter((f) => f.endsWith('.test.js')).map((f) => 'test/' + f);
let failed = 0;
for (const f of files) {
  const schema = 't_' + path.basename(f, '.test.js').replace(/\W/g, '_') + '_' + process.pid;
  const env = { ...process.env, DATABASE_URL: url, DATABASE_SCHEMA: schema, DATABASE_SSL: process.env.DATABASE_SSL || 'disable' };
  console.log('\n=== ' + f + ' (schema ' + schema + ')');
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', f], { cwd: path.join(__dirname, '..'), env, stdio: 'inherit' }); if (r.status) failed++;
}
process.exit(failed ? 1 : 0);
