/* ===========================================================================================================
   Tokpat — EXTERNAL ADS FOR **REELS**      file: public/ads-reels.js
   Paste the code from your ads network for REELS here. Nothing else in the app needs to change.
   The ad appears in a REEL-SIZED container (tall 9:16 media area + headline + call-to-action button),
   labelled "Sponsored", after every `every` reels. No ad available -> nothing is drawn (never an empty box).

   Also allow your network's web addresses on the server (.env and Vercel):
      ADS_PROVIDER_ORIGINS=https://pagead2.googlesyndication.com https://*.doubleclick.net https://cdn.mynetwork.com
   =========================================================================================================== */
window.TCAdSlots = window.TCAdSlots || {};
window.TCAdSlots.reels = {
  enabled: true,
  every: null,             // show one after every N reels (0 = off). Leave null = every 4 as soon as you add code below

  // Network <script src> files to load once. e.g. ['https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-XXXX']
  scripts: [],

  // OPTION A — network tag that draws its own ad (AdSense, an ad-network tag, a VAST player …).
  // Put it in `box` and return true. Return false when there is no ad.
  //   mount(box) { box.innerHTML = '<ins class="adsbygoogle" style="display:block" data-ad-client="ca-pub-XXXX" data-ad-slot="XXXX" data-ad-format="auto"></ins>';
  //                (window.adsbygoogle = window.adsbygoogle || []).push({}); return true; },
  mount: null,

  // OPTION B — plain image / video ads from your network, each with a call-to-action button. They rotate in order.
  //   { type: 'image' | 'video', src: 'https://…', href: 'https://advertiser.example', sponsor: 'Brand', title: 'Headline', body: 'Text', cta: 'Shop now', poster: 'https://…' }
  creatives: [],

  onImpression(placement, creative) {},
  onClick(placement, creative) {},
};
