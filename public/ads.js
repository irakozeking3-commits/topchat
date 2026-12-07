/* ===========================================================================================================
   TopChat — EXTERNAL ADS PROVIDER FILE  (public/ads.js)
   Put your ads provider's verification and placement code here. Nothing else in the app needs to change.

   WHERE ADS APPEAR (an ad is only drawn when one is available; there is never an empty placeholder)
     External provider ads (this file) .... every `feedEvery` posts in the home feed           (default 5)
                                             every `reelsEvery` reels / `storiesEvery` stories (default 0 = off)
     TopChat campaigns (created in TopChat)  every 6 posts, every 5 reels, every 5 stories      (see `topchat` below)

   HOW TO USE
   1. Verification: put meta tags in `meta` (e.g. 'google-adsense-account': 'ca-pub-123…') and/or provider scripts in `scripts`.
      For ads.txt, edit public/ads.txt.
   2. Allow your provider's web addresses on the server: set ADS_PROVIDER_ORIGINS in .env (and in Vercel), e.g.
      ADS_PROVIDER_ORIGINS=https://pagead2.googlesyndication.com https://*.doubleclick.net https://cdn.myprovider.com
   3. Placement, either:
        a) `creatives` — plain image / video ads you received from a provider (works as it is), or
        b) `mount(box, placement)` — for provider code that draws its own ad (AdSense, an ad-network tag, a VAST player …).
           Fill `box` and return true, or return false when there is no ad (the slot then disappears).
   =========================================================================================================== */
window.TCAds = {
  enabled: true,

  // External provider ads: show one after every N items. 0 = off.
  feedEvery: 5,
  reelsEvery: 0,
  storiesEvery: 0,

  // TopChat's own campaigns (made by advertisers inside TopChat). 0 = off.
  topchat: { feedEvery: 6, reelsEvery: 5, storiesEvery: 5 },

  // Verification meta tags added to <head>, e.g. { 'google-adsense-account': 'ca-pub-0000000000000000' }
  meta: {},

  // Provider scripts loaded once (async). Strings or { src, attrs: { crossorigin: 'anonymous' } }.
  // Example: ['https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-0000000000000000']
  scripts: [],

  // Direct image / video ads from your provider. They rotate in order. Leave empty if you use `mount` instead.
  // { type: 'image' | 'video', src: 'https://…', href: 'https://advertiser.example', sponsor: 'Brand', title: 'Headline', body: 'Optional text',
  //   cta: 'Learn more', poster: 'https://…(video poster)', placements: ['feed'] }   (placements optional; default all external placements)
  creatives: [],

  // Provider-drawn ads. Return true when `box` was filled, false when there is no ad. Example for AdSense:
  //   mount(box) { box.innerHTML = '<ins class="adsbygoogle" style="display:block" data-ad-client="ca-pub-…" data-ad-slot="…" data-ad-format="auto"></ins>';
  //                (window.adsbygoogle = window.adsbygoogle || []).push({}); return true; }
  mount: null,

  // Optional tracking hooks.
  onImpression(placement, creative) {},
  onClick(placement, creative) {},
};

(() => {
  const A = window.TCAds; if (!A.enabled) return;
  try { for (const [name, content] of Object.entries(A.meta || {})) { if (!name || document.head.querySelector(`meta[name="${CSS.escape(name)}"]`)) continue; const m = document.createElement('meta'); m.name = name; m.content = content; document.head.appendChild(m); } } catch { /* ignore */ }
  const load = () => { for (const s of A.scripts || []) { try { const o = typeof s === 'string' ? { src: s } : s; if (!o.src || document.querySelector(`script[src="${o.src}"]`)) continue; const el = document.createElement('script'); el.async = true; el.src = o.src; for (const [k, v] of Object.entries(o.attrs || {})) el.setAttribute(k, v); document.head.appendChild(el); } catch { /* ignore */ } } };
  if (document.readyState === 'complete') load(); else addEventListener('load', load, { once: true });
})();
