'use strict';
// Ad pacing: external provider ads every 5 posts, TopChat campaigns every 6 posts / 5 reels / 5 stories, and nothing at all when no ad exists.
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const P = path.join(__dirname, '..', 'public');
function boot(ads) {
  const h = (tag, attrs, ...kids) => ({ tag, attrs, kids, querySelector() { return null; }, replaceChildren() {}, append() {}, replaceWith(n) { this.replaced = n; }, remove() { this.removed = true; } });
  const TC = { h, icon() {}, toast() {}, skeleton() {}, empty() {}, state: {}, fmt: { rwf() {} }, addPage() {}, avatar() { return {}; }, adSlot: async () => TC._campaign };
  const ctx = { TC, window: { TCAds: ads }, document: { body: {} }, console, IntersectionObserver: class { observe() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} }, setTimeout, clearTimeout, setInterval, clearInterval, location: {}, localStorage: {}, navigator: {} };
  ctx.window.window = ctx.window; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(P, 'ads-ui.js'), 'utf8'), ctx); return { TC, ctx };
}
test('pacing: provider every 5 feed posts, TopChat every 6; reels and stories every 5 for TopChat', () => {
  const { TC } = boot({ feedEvery: 5, reelsEvery: 0, storiesEvery: 0, topchat: { feedEvery: 6, reelsEvery: 5, storiesEvery: 5 } });
  const feed = []; for (let n = 1; n <= 30; n++) { const d = TC.adsDue('feed', n); if (d.length) feed.push([n, d.join('+')]); }
  assert.deepEqual(feed, [[5, 'external'], [6, 'topchat'], [10, 'external'], [12, 'topchat'], [15, 'external'], [18, 'topchat'], [20, 'external'], [24, 'topchat'], [25, 'external'], [30, 'external+topchat']]);
  assert.deepEqual([4, 5, 6, 10].map((n) => TC.adsDue('reels', n).join()), ['', 'topchat', '', 'topchat']);
  assert.deepEqual([4, 5, 10].map((n) => TC.adsDue('stories', n).join()), ['', 'topchat', 'topchat']);
});
test('no ad available -> nothing is inserted; an available ad is inserted at its place', async () => {
  const { TC } = boot({ feedEvery: 5, creatives: [], topchat: { feedEvery: 6 } }); const inserted = [];
  TC._campaign = null; TC.adsAfter('feed', 5, (n) => inserted.push(n)); await new Promise((r) => setTimeout(r, 20));
  assert.equal(inserted.length, 1); assert.equal(inserted[0].removed, true, 'anchor removed, no placeholder left');
  const b = boot({ feedEvery: 5, creatives: [{ type: 'image', src: 'https://cdn.example/a.jpg', href: 'https://adv.example', sponsor: 'Brand', title: 'Hi' }], topchat: { feedEvery: 0 } }); const ins = [];
  b.TC.adsAfter('feed', 5, (n) => ins.push(n)); await new Promise((r) => setTimeout(r, 30));
  assert.ok(ins[0].replaced && /ext-ad/.test(ins[0].replaced.attrs.class), 'provider ad replaced the anchor');
  const bad = boot({ feedEvery: 5, creatives: [{ type: 'image', src: 'javascript:alert(1)' }], topchat: { feedEvery: 0 } }); assert.equal(await bad.TC.externalAd('feed'), null, 'unsafe creative URLs are ignored');
});
