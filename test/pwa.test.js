'use strict';
// The app is only installable if the service worker parses, the linked manifest is complete and every icon it names exists.
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const P = path.join(__dirname, '..', 'public');
test('service worker parses and does not fail install on a missing precache file', () => {
  const sw = fs.readFileSync(path.join(P, 'sw.js'), 'utf8'); assert.doesNotThrow(() => new vm.Script(sw));
  assert.ok(!/addAll\(/.test(sw), 'precache must tolerate a missing file');
  for (const f of /const PRECACHE = (\[.*?\]);/.exec(sw) ? JSON.parse(/const PRECACHE = (\[.*?\]);/.exec(sw)[1].replace(/'/g, '"')) : []) if (f !== '/offline') assert.ok(fs.existsSync(path.join(P, f)), f + ' exists');
});
test('index links a complete manifest whose icons exist', () => {
  const html = fs.readFileSync(path.join(P, 'index.html'), 'utf8'); const href = /<link rel="manifest" href="([^"]+)"/.exec(html)[1];
  const m = JSON.parse(fs.readFileSync(path.join(P, href), 'utf8'));
  assert.ok(m.name && m.short_name && m.start_url && m.display === 'standalone');
  assert.ok(m.icons.some((i) => i.sizes === '192x192') && m.icons.some((i) => i.sizes === '512x512'));
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(P, i.src)), i.src + ' exists');
  for (const f of ['manifest.webmanifest', 'site.webmanifest']) assert.ok(JSON.parse(fs.readFileSync(path.join(P, f), 'utf8')).name, f + ' has a name');
});
