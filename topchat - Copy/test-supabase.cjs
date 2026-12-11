const fs = require('fs');

for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m) {
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) value = value.slice(1, -1);
    process.env[m[1]] = value;
  }
}

const e = require('./lib/supabase-env').env();

if (!e.dbUrl || !e.dbKey) {
  console.log('ERROR: Supabase URL or secret key missing');
  process.exit(1);
}

fetch(e.dbUrl + '/rest/v1/rpc/tc_ping', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    apikey: e.dbKey,
    ...(e.dbKey.startsWith('eyJ')
      ? { Authorization: 'Bearer ' + e.dbKey }
      : {})
  },
  body: '{}',
  signal: AbortSignal.timeout(20000)
})
.then(async r => {
  console.log('HTTP STATUS:', r.status);
  console.log('RESPONSE:', (await r.text()).slice(0, 500));
})
.catch(err => {
  console.log('ERROR:', err.cause?.code || err.name, err.message);
});
