'use strict';
// Static check: finds every string literal passed to db.prepare()/db.exec() in the source and asks Postgres to PREPARE it
// (parse + analyse, no execution). Catches SQLite-only syntax, missing columns, GROUP BY / type problems without running the app.
//   DATABASE_URL=... DATABASE_SCHEMA=lint node scripts/pg-lint.js
const fs = require('node:fs'); const path = require('node:path'); const db = require('../lib/db'); if (db.engine !== 'postgres') { console.error('Set DATABASE_URL'); process.exit(2); }
const root = path.join(__dirname, '..'); const files = ['server.js', ...fs.readdirSync(path.join(root, 'modules')).map((f) => 'modules/' + f), ...fs.readdirSync(path.join(root, 'lib')).filter((f) => !/^(db-sqlite|pg)/.test(f)).map((f) => 'lib/' + f)].filter((f) => f.endsWith('.js'));
let ok = 0, skipped = 0, bad = 0;
for (const f of files) {
  const src = fs.readFileSync(path.join(root, f), 'utf8'); const re = /\.(?:prepare|exec)\(\s*(`(?:[^`\\]|\\[^])*`|'(?:[^'\\]|\\[^])*'|"(?:[^"\\]|\\[^])*")/g; let m;
  while ((m = re.exec(src))) {
    let sql; if (m[1][0] === '`' && m[1].includes('${')) { skipped++; continue; } try { sql = new Function('return ' + m[1])(); } catch { skipped++; continue; }
    if (!/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(sql)) { skipped++; continue; }
    const fin = db.finalSql(sql); if (!fin) continue; const line = src.slice(0, m.index).split('\n').length;
    try { db.raw({ kind: 'exec', sql: `PREPARE lint AS ${fin}; DEALLOCATE lint` }); ok++; }
    catch (e) { try { db.raw({ kind: 'exec', sql: 'DEALLOCATE ALL' }); } catch { /* none */ } if (/could not determine data type of parameter/.test(e.message)) { ok++; continue; } bad++; console.log(`${f}:${line}  ${e.message}\n    ${sql.replace(/\s+/g, ' ').slice(0, 220)}`); }
  }
}
console.log(`\nchecked OK: ${ok}, not checkable (dynamic SQL): ${skipped}, problems: ${bad}`); process.exit(bad ? 1 : 0);
