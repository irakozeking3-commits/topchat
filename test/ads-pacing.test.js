'use strict';
// Ad pacing: external provider ads every 4 posts / reels / stories, Tokpat campaigns every 6, and nothing at all when no ad exists.
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const P = path.join(__dirname, '..', 'public');
function boot(ads) {
  const h = (tag, attrs, ...kids) => ({ tag, attrs, kids, querySelector() { return null; }, replaceChildren() {}, append() {}, replaceWith(n) { this.replaced = n; }, remove() { this.removed = true; } });
  const TC = { h, icon() {}, toast() {}, skeleton() {}, empty() {}, state: {}, fmt: { rwf() {} }, addPage() {}, avatar() { return {}; }, adSlot: async () => TC._campaign };
  const ctx = { TC, window: { TCAds: ads }, document: { body: {} }, console, IntersectionObserver: class { observe() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} }, setTimeout, clearTimeout, setInterval, clearInterval, location: {}, localStorage: {}, navigator: {} };
  ctx.window.window = ctx.window; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(P, 'ads-ui.js'), 'utf8'), ctx); return { TC, ctx };
}
const CR = [{ type: 'image', src: 'https://cdn.example/a.jpg', href: 'https://adv.example', sponsor: 'Brand', title: 'Hi' }];
test('pacing: provider ads every 4, Tokpat every 6 (feed, reels, stories); no provider slot when there is nothing to show', () => {
  const { TC } = boot({ feedEvery: 4, reelsEvery: 4, storiesEvery: 4, creatives: CR, topchat: { feedEvery: 6, reelsEvery: 6, storiesEvery: 6 } });
  const feed = []; for (let n = 1; n <= 12; n++) { const d = TC.adsDue('feed', n); if (d.length) feed.push([n, d.join('+')]); }
  assert.deepEqual(feed, [[4, 'external'], [6, 'topchat'], [8, 'external'], [12, 'external+topchat']]);
  assert.deepEqual([4, 6, 8].map((n) => TC.adsDue('reels', n).join()), ['external', 'topchat', 'external']);
  assert.deepEqual([4, 6, 12].map((n) => TC.adsDue('stories', n).join()), ['external', 'topchat', 'external,topchat']);
  const none = boot({ feedEvery: 4, reelsEvery: 4, storiesEvery: 4, creatives: [], topchat: { feedEvery: 6, reelsEvery: 6, storiesEvery: 6 } }).TC;
  assert.deepEqual([4, 6].map((n) => none.adsDue('feed', n).join()), ['', 'topchat']);
});
test('no ad available -> nothing is inserted; an available ad is inserted at its place', async () => {
  const { TC } = boot({ feedEvery: 4, creatives: [], topchat: { feedEvery: 6 } }); const inserted = [];
  TC._campaign = null; TC.adsAfter('feed', 6, (n) => inserted.push(n)); await new Promise((r) => setTimeout(r, 20));
  assert.equal(inserted.length, 1); assert.equal(inserted[0].removed, true, 'anchor removed, no placeholder left');
  const b = boot({ feedEvery: 4, creatives: [{ type: 'image', src: 'https://cdn.example/a.jpg', href: 'https://adv.example', sponsor: 'Brand', title: 'Hi' }], topchat: { feedEvery: 0 } }); const ins = [];
  b.TC.adsAfter('feed', 4, (n) => ins.push(n)); await new Promise((r) => setTimeout(r, 30));
  assert.ok(ins[0].replaced && /ext-ad/.test(ins[0].replaced.attrs.class), 'provider ad replaced the anchor');
  const bad = boot({ feedEvery: 4, creatives: [{ type: 'image', src: 'javascript:alert(1)' }], topchat: { feedEvery: 0 } }); assert.equal(await bad.TC.externalAd('feed'), null, 'unsafe creative URLs are ignored');
});
