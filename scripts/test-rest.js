'use strict';
// Runs the test-suite through the Supabase REST transport (secret key only) against a local PostgreSQL via scripts/mock-postgrest.js.
//   TEST_ADMIN_URL=postgresql://postgres:pw@127.0.0.1:5432/postgres TEST_TEMPLATE_DB=tpl node scripts/test-rest.js [file ...]
// The template database needs: extension citext, roles anon/authenticated/service_role, table storage.buckets.
const { spawn, spawnSync } = require('node:child_process'); const path = require('node:path'); const fs = require('node:fs'); const { PgClient } = require('../lib/pgwire');
const admin = process.env.TEST_ADMIN_URL, tpl = process.env.TEST_TEMPLATE_DB || 'tpl'; if (!admin) { console.error('Set TEST_ADMIN_URL'); process.exit(2); }
const root = path.join(__dirname, '..'); const files = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.js')).map((f) => 'test/' + f);
(async () => {
  const a = new PgClient(admin); await a.connect(); let failed = 0;
  for (const f of files) {
    const dbn = 'tr_' + path.basename(f, '.test.js').replace(/\W/g, '_') + '_' + process.pid; await a.exec(`DROP DATABASE IF EXISTS ${dbn}`); await a.exec(`CREATE DATABASE ${dbn} TEMPLATE ${tpl}`);
    const u = new URL(admin); u.pathname = '/' + dbn; const dburl = u.toString();
    const c = new PgClient(dburl); await c.connect(); await c.exec(fs.readFileSync(path.join(root, 'supabase', 'SETUP_ALL.sql'), 'utf8')); c.close(); // what the owner does once in the SQL editor
    const secret = 'sb_secret_test_' + process.pid, pub = 'sb_publishable_test_' + process.pid;
    const mock = spawn(process.execPath, ['scripts/mock-postgrest.js'], { cwd: root, env: { ...process.env, MOCK_DATABASE_URL: dburl, MOCK_SECRET_KEY: secret, MOCK_PUBLISHABLE_KEY: pub } });
    const port = await new Promise((res) => mock.stdout.on('data', (d) => { const m = /MOCK_PORT=(\d+)/.exec(String(d)); if (m) res(m[1]); }));
    console.log('\n=== ' + f + ' (database ' + dbn + ', REST via secret key)');
    const env = { ...process.env, SUPABASE_URL: 'http://127.0.0.1:' + port, SUPABASE_SECRET_KEY: secret, SUPABASE_PUBLISHABLE_KEY: pub }; delete env.DATABASE_URL; delete env.DATABASE_SCHEMA;
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', f], { cwd: root, env, stdio: 'inherit' }); if (r.status) failed++; mock.kill();
    await a.exec(`DROP DATABASE IF EXISTS ${dbn} WITH (FORCE)`).catch(() => {});
  }
  a.close(); process.exit(failed ? 1 : 0);
})();
