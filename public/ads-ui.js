'use strict';
// Ads manager + ad serving slot, wallet & monetization, tips, and the AI assistant.
(function () {
  const { h, icon, toast, skeleton, empty, state } = TC; const R = TC.fmt.rwf;
  const page = (re, fn, title) => TC.addPage(re, { auth: true, title }, fn);
  const wrap = (...k) => h('div', { class: 'content wide biz' }, ...k);
  const err = (e) => toast(e.message);
  const field = (l, node, help) => h('div', { class: 'field' }, h('label', {}, l), node, help ? h('div', { class: 'muted small' }, help) : null);

  // =====================  AD SLOT (used by feed, reels, explore)  =====================
  TC.adSlot = async (placement) => {
    let r; try { r = await TC.api.get('/api/ads/serve?placement=' + encodeURIComponent(placement)); } catch { return null; } const ad = r.ad; if (!ad) return null;
    let sentView = false, sentImp = false, shown = 0, visible = false, timer = null, playedMs = 0, lastTick = 0;
    const send = (event, ms) => TC.api.post('/api/ads/event', { token: ad.token, event, ms }).catch(() => {});
    let media;
    if (ad.format === 'video') {
      media = h('video', { class: 'biz-adm', src: ad.media_url, playsinline: true, muted: true, controls: true, preload: 'metadata' }); media.muted = true;
      media.addEventListener('play', () => { if (!sentImp && visible) { sentImp = true; send('start', 0); } lastTick = performance.now(); });
      media.addEventListener('ended', () => { if (sentView) send('complete', Math.round(playedMs)); });
      timer = setInterval(() => { if (media.paused || !visible || document.visibilityState !== 'visible') { lastTick = performance.now(); return; } const n = performance.now(); playedMs += n - lastTick; lastTick = n; if (!sentImp) { sentImp = true; send('start', 0); } if (!sentView && playedMs >= 3000) { sentView = true; send('view', Math.round(playedMs)); } }, 250);
    } else media = h('img', { class: 'biz-adm', src: ad.media_url, alt: ad.title, loading: 'lazy' });
    const menu = h('div', { class: 'menu', hidden: true }, h('button', { onclick: () => { menu.hidden = true; TC.modal('Why am I seeing this?', h('p', {}, ad.why)); } }, 'Why am I seeing this?'),
      h('button', { onclick: async () => { menu.hidden = true; try { await TC.api.post(`/api/ads/${ad.id}/hide`); el.remove(); toast('Ad hidden'); } catch (e) { err(e); } } }, 'Hide this ad'),
      h('button', { onclick: () => { menu.hidden = true; const ta = h('textarea', { class: 'input', placeholder: 'What is wrong with this ad?', maxlength: 500 }); const e = h('div', { class: 'err' }); const m = TC.modal('Report ad', h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:8px', onclick: async () => { try { await TC.api.post('/api/reports', { target_type: 'ad', target_id: ad.id, reason: ta.value }); m.close(); toast('Thanks — we will review this ad.'); } catch (x) { e.textContent = x.message; } } }, 'Send'))); } }, 'Report ad'));
    const click = async () => { try { const c = await TC.api.post('/api/ads/click', { token: ad.token }); window.open(c.url, '_blank', 'noopener,noreferrer'); } catch (e) { err(e); } };
    const el = h('article', { class: 'post biz-ad' }, h('div', { class: 'hd' }, TC.avatar({ full_name: ad.sponsor }), h('div', { class: 'grow' }, h('b', {}, ad.sponsor), h('div', { class: 'muted small' }, h('span', { class: 'pill' }, 'Sponsored'))),
      h('div', { class: 'rel' }, h('button', { class: 'icon-btn', 'aria-label': 'Ad options', onclick: () => (menu.hidden = !menu.hidden) }, icon('more')), menu)),
      h('div', { class: 'pmedia', style: 'margin-top:10px' }, media), h('div', { class: 'biz-adtxt' }, h('b', {}, ad.title), ad.body ? h('p', {}, ad.body) : null),
      h('button', { class: 'btn primary sm', onclick: click }, 'Visit ' + (ad.link_host || 'link')));
    let t0 = null;
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      visible = e.isIntersecting && e.intersectionRatio >= 0.5 && document.visibilityState === 'visible';
      if (ad.format === 'image') { clearTimeout(t0); if (visible && !sentImp) t0 = setTimeout(() => { if (visible && document.visibilityState === 'visible' && !sentImp) { sentImp = true; send('impression', 1000); } }, 1000); }
      else if (!visible && media.pause) media.pause();
    }), { threshold: [0, 0.5, 1] });
    setTimeout(() => { io.observe(el); }, 0);
    const mo = new MutationObserver(() => { if (!document.body.contains(el)) { io.disconnect(); clearInterval(timer); clearTimeout(t0); mo.disconnect(); } }); mo.observe(document.body, { childList: true, subtree: true });
    return el;
  };

  // =====================  EXTERNAL PROVIDER ADS + PACING (feed / reels / stories)  =====================
  // External provider ads come from public/ads.js. An ad is only drawn when one is available; nothing is left behind when there is none.
  const A = () => window.TCAds || {};
  const freq = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : d; };
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');
  let extI = 0;
  // Per-placement external ad files: public/ads-posts.js, public/ads-reels.js, public/ads-stories.js (each fills window.TCAdSlots.<posts|reels|stories>).
  const slotOf = (placement) => (window.TCAdSlots && window.TCAdSlots[placement === 'feed' ? 'posts' : placement]) || null;
  const loadSlotScripts = () => { for (const k of ['posts', 'reels', 'stories']) { const sc = window.TCAdSlots && window.TCAdSlots[k]; if (!sc || sc.enabled === false) continue;
    for (const x of sc.scripts || []) { try { const o = typeof x === 'string' ? { src: x } : x; if (!o.src || document.querySelector(`script[src="${o.src}"]`)) continue; const el = document.createElement('script'); el.async = true; el.src = o.src; for (const [n, v] of Object.entries(o.attrs || {})) el.setAttribute(n, v); document.head.appendChild(el); } catch { /* a bad script entry never breaks the app */ } } } };
  if (typeof addEventListener === 'function') { if (document.readyState === 'complete') loadSlotScripts(); else addEventListener('load', loadSlotScripts, { once: true }); }
  TC.externalAd = async (placement) => {
    const base = A(); if (!base || base.enabled === false) return null;
    const sc = slotOf(placement); if (sc && sc.enabled === false) return null;
    // the placement's own file wins; anything it leaves out falls back to public/ads.js
    const cf = { ...base, mount: (sc && sc.mount) || base.mount, creatives: (sc && sc.creatives && sc.creatives.length ? sc.creatives : base.creatives), onImpression: (sc && sc.onImpression) || base.onImpression, onClick: (sc && sc.onClick) || base.onClick };
    const box = h('div', { class: 'pmedia ext-box', style: 'margin-top:10px' });
    let cr = null, ok = false;
    try {
      if (typeof cf.mount === 'function') { document.body.appendChild(box); box.style.position = 'absolute'; box.style.visibility = 'hidden'; ok = !!(await cf.mount(box, placement)); box.remove(); box.style.position = ''; box.style.visibility = ''; }
      if (!ok) {
        const list = (cf.creatives || []).filter((c) => c && safeUrl(c.src) && ['image', 'video'].includes(c.type) && (!c.placements || c.placements.includes(placement)));
        if (!list.length) return null; cr = list[extI++ % list.length];
        const m = cr.type === 'video' ? h('video', { class: 'biz-adm', src: cr.src, poster: safeUrl(cr.poster) || undefined, playsinline: true, muted: true, loop: true, preload: 'metadata', controls: true }) : h('img', { class: 'biz-adm', src: cr.src, alt: cr.title || 'Ad', loading: 'lazy' });
        if (cr.type === 'video') m.muted = true; box.replaceChildren(m);
      }
    } catch { return null; }
    const href = cr && safeUrl(cr.href); const sponsor = (cr && cr.sponsor) || '';
    const el = h('article', { class: 'post v2 biz-ad ext-ad', 'data-ph': placement }, h('div', { class: 'hd' }, sponsor ? TC.avatar({ full_name: sponsor }) : null, h('div', { class: 'grow' }, sponsor ? h('b', {}, sponsor) : null, h('div', { class: 'muted small' }, h('span', { class: 'pill' }, 'Sponsored')))),
      box, cr && (cr.title || cr.body) ? h('div', { class: 'biz-adtxt' }, cr.title ? h('b', {}, cr.title) : null, cr.body ? h('p', {}, cr.body) : null) : null,
      href ? h('a', { class: 'btn primary sm', href, target: '_blank', rel: 'sponsored noopener noreferrer', onclick: () => { try { cf.onClick && cf.onClick(placement, cr); } catch { /* hook errors never break the app */ } } }, cr.cta || 'Learn more') : null);
    let seen = false, t0 = null; const vid = el.querySelector('video');
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      const vis = e.isIntersecting && e.intersectionRatio >= 0.5 && document.visibilityState === 'visible';
      if (vid) { if (vis) vid.play().catch(() => {}); else vid.pause(); }
      clearTimeout(t0); if (vis && !seen) t0 = setTimeout(() => { seen = true; try { cf.onImpression && cf.onImpression(placement, cr); } catch { /* ignore */ } }, 1000);
    }), { threshold: [0, 0.5, 1] });
    setTimeout(() => io.observe(el), 0);
    const mo = new MutationObserver(() => { if (!document.body.contains(el)) { io.disconnect(); mo.disconnect(); clearTimeout(t0); } }); setTimeout(() => mo.observe(document.body, { childList: true, subtree: true }), 500);
    return el;
  };
  // Which ad sources are due after the n-th item of a placement. External: every 4 items. Tokpat campaigns: every 6 items.
  TC.adsDue = (placement, n) => {
    const cf = A(); const own = cf.topchat || {}; const out = [];
    const sl = slotOf(placement); const hasCode = !!(sl && sl.enabled !== false && (typeof sl.mount === 'function' || (sl.creatives && sl.creatives.length))); const ext = freq(sl && sl.every != null ? sl.every : (hasCode ? (Number(cf[placement + 'Every']) > 0 ? cf[placement + 'Every'] : 4) : cf[placement + 'Every']), 4); const tc = freq(own[placement + 'Every'], { feed: 6, reels: 6, stories: 6 }[placement] || 0);
    const anyExt = hasCode || typeof cf.mount === 'function' || !!(cf.creatives && cf.creatives.length); // nothing to show yet -> no pause / no empty slot
    if (ext && anyExt && n % ext === 0) out.push('external'); if (tc && n % tc === 0) out.push('topchat'); return out;
  };
  const fillAd = (placement, kind) => (kind === 'external' ? TC.externalAd(placement) : TC.adSlot(placement)).then((a) => { if (a && a.dataset) a.dataset.ph = placement; return a; });
  // Feed / reels: after the n-th item, put each due ad right there once it is ready (an anchor keeps its place; no ad -> nothing is added).
  TC.adsAfter = (placement, n, insert, wrapAd) => {
    for (const kind of TC.adsDue(placement, n)) {
      const anchor = h('i', { hidden: true }); insert(anchor);
      fillAd(placement, kind).then((a) => { if (a) anchor.replaceWith(wrapAd ? wrapAd(a) : a); else anchor.remove(); }).catch(() => anchor.remove());
    }
  };

  // Boost a post, reel or product: choose how many valid views, then pay like any ad. It is approved automatically and starts when the payment is verified.
  TC.boost = async (t) => {
    let pr; try { pr = await TC.api.get('/api/ads/pricing'); } catch (x) { return TC.toast(x.message); }
    const fmt = t.format === 'video' ? 'video' : 'image'; let views = pr.packages[0].views; const price = h('div', { class: 'biz-quote' }); const e = h('div', { class: 'err', role: 'alert' });
    const R = (n) => TC.fmt.rwf(n); const calc = () => { const p = (pr.packages.find((k) => k.views === views) || { [fmt]: { usd: Math.round(views / 1000 * pr.rates[fmt] * 100) / 100, rwf: Math.ceil(Math.round(views / 1000 * pr.rates[fmt] * 100) / 100 * pr.rates.usd_to_rwf) } })[fmt]; price.replaceChildren('Total: ', h('b', {}, R(p.rwf)), ' (US$ ' + p.usd + ')'); };
    const pk = h('div', { class: 'mk-chips' }); const draw = () => { pk.replaceChildren(...pr.packages.map((p) => h('button', { type: 'button', class: 'mk-chip' + (views === p.views ? ' on' : ''), onclick: () => { views = p.views; draw(); calc(); } }, p.views.toLocaleString() + ' views'))); }; draw(); calc();
    const go = h('button', { class: 'btn primary', style: 'width:100%', onclick: async () => { go.disabled = true; e.textContent = '';
      try { const r = await TC.api.post('/api/ads/boost', { post_id: t.post_id, product_id: t.product_id, target_views: views }); m.close(); const c = r.campaign;
        if (await TC.pay({ purpose: 'ad', ref_id: c.id, amount_rwf: c.price_rwf, title: 'Pay to boost your ' + (t.label || 'item') })) TC.toast('Boost paid. It starts showing as a sponsored item now.'); else TC.toast('Boost saved. Pay from Ads manager > Campaigns to start it.');
      } catch (x) { e.textContent = x.message; go.disabled = false; } } }, 'Boost and pay');
    const m = TC.modal('Boost your ' + (t.label || 'item'), h('div', {}, h('p', { class: 'muted small' }, 'Your ' + (t.label || 'item') + ' will appear as a sponsored item in other people\'s feeds. You pay once; only valid views count (not your own, repeats or bots).'), pk, price, e, go));
  };
  // Stories: the first available ad for the n-th story (external first, then Tokpat campaigns), or null.
  TC.storyAdFor = async (n) => { for (const kind of TC.adsDue('stories', n)) { const a = await fillAd('stories', kind).catch(() => null); if (a) return a; } return null; };

  // =====================  /ads  =====================
  const STATUS = { pending_review: ['In review', ''], approved: ['Ready — pay to start', 'ok'], active: ['Running', 'ok'], paused: ['Paused', ''], completed: ['Completed', ''], rejected: ['Rejected', 'bad'], ended: ['Ended', ''] };
  page(/^\/ads$/, async (main) => {
    let tab = new URLSearchParams(location.search).get('tab') || 'campaigns'; const body = h('div', {});
    const tabs = h('div', { class: 'tabs' }, [['campaigns', 'Campaigns'], ['create', 'Create ad'], ['billing', 'Billing']].map(([k, l]) => h('button', { class: 'tab' + (k === tab ? ' on' : ''), 'data-k': k, onclick: () => { tab = k; tabs.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.k === k)); draw(); } }, l)));
    const draw = () => (tab === 'create' ? createTab(body, () => { tab = 'campaigns'; tabs.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.k === tab)); draw(); }) : tab === 'billing' ? billingTab(body) : campaignsTab(body));
    main.append(wrap(TC.pageHead('Ads manager', { fallback: '/home' }), h('p', { class: 'muted small', style: 'margin-top:-6px' }, 'Reach people on Tokpat. You pay with MTN MoMo or Airtel Money only after your ad is approved, and only valid views count.'), tabs, body)); draw();
  }, 'Ads');
  async function campaignsTab(box) {
    box.replaceChildren(skeleton(1));
    try {
      const r = await TC.api.get('/api/ads/campaigns'); if (!r.campaigns.length) return box.replaceChildren(empty('No ads yet', 'Create your first ad. You pay, we verify the payment, and it starts automatically.', h('button', { class: 'btn primary', onclick: () => box.parentNode.querySelector('[data-k=create]').click() }, 'Create ad')));
      box.replaceChildren(...r.campaigns.map((c) => campaignCard(c, () => campaignsTab(box))));
    } catch (e) { box.replaceChildren(empty('Unavailable', e.message)); }
  }
  function campaignCard(c, reload) {
    const [lbl, cls] = STATUS[c.status] || [c.status, ''];
    const act = (label, fn, k = '') => h('button', { class: 'btn sm ' + k, onclick: async (e) => { e.currentTarget.disabled = true; try { await fn(); } catch (x) { err(x); } reload(); } }, label);
    const s = c.stats; const acts = [];
    if (c.status === 'approved') acts.push(h('button', { class: 'btn primary sm', onclick: async () => { if (await TC.pay({ purpose: 'ad', ref_id: c.id, amount_rwf: c.price_rwf, title: 'Pay for ad: ' + c.title })) reload(); } }, 'Pay ' + R(c.price_rwf)));
    if (c.status === 'active') acts.push(act('Pause', () => TC.api.post(`/api/ads/campaigns/${c.id}/pause`)));
    if (c.status === 'paused' && c.paused_by !== 'admin') acts.push(act('Resume', () => TC.api.post(`/api/ads/campaigns/${c.id}/resume`)));
    if (c.status === 'paused' && c.paused_by === 'admin') acts.push(h('span', { class: 'muted small' }, 'Paused by an administrator'));
    if (['active', 'paused', 'approved', 'pending_review'].includes(c.status)) acts.push(h('button', { class: 'btn sm danger', onclick: async () => { if (await TC.confirm('End this campaign?', c.paid ? 'Undelivered views are refunded to your mobile-money account after review (not instantly).' : 'It will not be shown.', 'End campaign', true)) { try { const r = await TC.api.post(`/api/ads/campaigns/${c.id}/end`); toast(r.refund_pending_rwf ? `Ended. Refund of ${R(r.refund_pending_rwf)} is pending review.` : 'Ended'); reload(); } catch (x) { err(x); } } } }, 'End'));
    if (c.status === 'rejected') acts.push(h('button', { class: 'btn sm', onclick: () => { const ta = h('textarea', { class: 'input', placeholder: 'Explain what you changed or why the ad is fine', maxlength: 500 }); const e = h('div', { class: 'err' }); const m = TC.modal('Appeal', h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:8px', onclick: async () => { try { await TC.api.post(`/api/ads/campaigns/${c.id}/appeal`, { text: ta.value }); m.close(); reload(); } catch (x) { e.textContent = x.message; } } }, 'Send appeal'))); } }, 'Appeal'));
    const stat = (l, v) => h('div', { class: 'kpi' }, h('b', {}, v), l);
    const detail = h('div', { hidden: true });
    return h('div', { class: 'card biz-camp' }, h('div', { class: 'row', style: 'flex-wrap:wrap' }, c.format === 'video' ? h('video', { class: 'biz-thumb', src: c.media_url, muted: true, preload: 'metadata' }) : h('img', { class: 'biz-thumb', src: c.media_url, alt: '' }), h('div', { class: 'grow', style: 'min-width:150px' }, h('b', {}, c.title), h('div', { class: 'muted small' }, `${c.format} · ${c.placements.join(', ')} · ${TC.fmt.num(c.target_views)} valid views · ${R(c.price_rwf)}`)), h('span', { class: 'pill ' + cls }, lbl)),
      c.reject_reason ? h('div', { class: 'notice' }, 'Reason: ' + c.reject_reason) : null,
      h('div', { class: 'biz-prog', title: s.delivery_percent + '% delivered' }, h('i', { style: 'width:' + s.delivery_percent + '%' })),
      h('div', { class: 'kpis' }, stat('Valid views', TC.fmt.num(s.valid_views) + ' / ' + TC.fmt.compact(c.target_views)), stat('Impressions', TC.fmt.num(s.impressions)), stat('Clicks · CTR', s.clicks + ' · ' + s.ctr + '%'), c.format === 'video' ? stat('Completion', s.completion_rate == null ? '–' : s.completion_rate + '%') : null, stat('Spent', R(s.spent_rwf)), stat('Remaining', R(s.remaining_rwf))),
      h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:10px' }, acts, h('button', { class: 'btn sm', onclick: async (e) => { if (!detail.hidden) return (detail.hidden = true); try { const d = await TC.api.get('/api/ads/campaigns/' + c.id); detail.replaceChildren(d.campaign.daily.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, ['Day', 'Impressions', 'Valid views', 'Starts', 'Completes'].map((x) => h('th', {}, x)))), h('tbody', {}, d.campaign.daily.map((x) => h('tr', {}, [x.day, x.impressions, x.valid_views, x.starts, x.completes].map((v) => h('td', {}, String(v ?? 0)))))))) : h('p', { class: 'muted small' }, 'No daily data yet.'), h('p', { class: 'muted small' }, `Invalid or excluded events: ${d.campaign.stats.invalid_events} (not billed).`)); detail.hidden = false; } catch (x) { err(x); } } }, 'Daily analytics')), detail);
  }
  async function createTab(box, done) {
    box.replaceChildren(skeleton(1));
    let pr, conf, prods = [];
    try { [pr, conf] = await Promise.all([TC.api.get('/api/ads/pricing'), TC.config()]); const sell = await TC.api.get('/api/market/seller').catch(() => ({})); prods = (sell.products || []).filter((p) => p.status === 'active'); } catch (e) { return box.replaceChildren(empty('Unavailable', e.message)); }
    const st = { format: 'image', media: null, views: 1000, placements: new Set(['feed']), dest: 'link' };
    const title = h('input', { class: 'input', maxlength: 80, placeholder: 'Headline' }), text = h('textarea', { class: 'input', maxlength: 300, placeholder: 'Short text (optional)', style: 'min-height:70px' }), link = h('input', { class: 'input', type: 'url', placeholder: 'https://your-site.com' });
    const prodSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Choose a product'), prods.map((p) => h('option', { value: p.id }, p.title))); const prev = h('div', { class: 'cprev' }); const e = h('div', { class: 'err', role: 'alert' }); const price = h('div', { class: 'biz-price' });
    const custom = h('input', { class: 'input', type: 'number', min: 1000, step: 1000, placeholder: 'Custom (multiple of 1,000)', oninput: () => { const v = Number(custom.value); if (v >= 1000 && v % 1000 === 0) { st.views = v; drawPkg(); calc(); } } });
    const pkgs = h('div', { class: 'mk-chips' }); const drawPkg = () => pkgs.replaceChildren(...pr.packages.map((p) => h('button', { class: 'mk-chip' + (st.views === p.views ? ' on' : ''), onclick: () => { st.views = p.views; custom.value = ''; drawPkg(); calc(); } }, TC.fmt.num(p.views))));
    function calc() { const rate = pr.rates[st.format]; const usd = Math.round(st.views / 1000 * rate * 100) / 100; const rwf = Math.ceil(usd * pr.rates.usd_to_rwf); price.replaceChildren(h('b', {}, R(rwf)), h('span', { class: 'muted small' }, ` ≈ $${usd.toFixed(2)} at $${rate.toFixed(2)} per 1,000 valid views`)); }
    const fmtBtns = h('div', { class: 'provs' }, ['image', 'video'].map((f) => h('button', { type: 'button', class: 'prov' + (st.format === f ? ' on' : ''), 'data-f': f, onclick: () => { st.format = f; st.media = null; prev.replaceChildren(); fmtBtns.querySelectorAll('.prov').forEach((b) => b.classList.toggle('on', b.dataset.f === f)); calc(); } }, f === 'image' ? 'Image ad' : 'Video ad')));
    const pickM = h('button', { class: 'dropzone', onclick: async () => { if (!conf.uploads) return toast('Ad media upload needs Supabase storage, which is not connected yet.'); const f = await TC.pickFile(st.format === 'image' ? 'image/jpeg,image/png,image/webp' : 'video/mp4,video/webm'); if (!f) return; const pg = TC.progress('Uploading…'); prev.replaceChildren(pg.el); try { const u = await TC.upload(f, st.format, pg.set); st.media = u; prev.replaceChildren(st.format === 'image' ? h('img', { src: u.url, alt: '' }) : h('video', { src: u.url, controls: true, muted: true })); } catch (x) { prev.replaceChildren(); err(x); } } }, icon('image'), 'Choose ad media');
    const plc = h('div', { class: 'row', style: 'flex-wrap:wrap' }, pr.placements.map((p) => h('label', { class: 'check', style: 'color:var(--text)' }, h('input', { type: 'checkbox', checked: st.placements.has(p), onchange: (ev) => (ev.target.checked ? st.placements.add(p) : st.placements.delete(p)) }), p)));
    const destSel = h('div', { class: 'tabs' }, [['link', 'Website link'], ['product', 'My product']].map(([k, l]) => h('button', { class: 'tab' + (k === st.dest ? ' on' : ''), 'data-k': k, onclick: () => { st.dest = k; destSel.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.k === k)); link.parentNode.hidden = k !== 'link'; prodSel.parentNode.hidden = k !== 'product'; } }, l)));
    const how = h('details', { class: 'card' }, h('summary', {}, 'How views are counted & what you pay'), h('ul', {}, pr.notes.map((n) => h('li', {}, n))), h('p', {}, h('b', {}, 'Image: '), pr.measurement.image), h('p', {}, h('b', {}, 'Video: '), pr.measurement.video), h('p', {}, h('b', {}, 'Not billed: '), pr.measurement.excluded));
    const go = h('button', { class: 'btn primary', style: 'width:100%', onclick: async () => { go.disabled = true; e.textContent = '';
      try { if (!st.media) throw new Error('Add your ad ' + st.format + ' first.'); if (!st.placements.size) throw new Error('Choose at least one placement.');
        await TC.api.post('/api/ads/campaigns', { format: st.format, media_id: st.media.media_id, title: title.value, body: text.value, target_views: st.views, placements: [...st.placements], ...(st.dest === 'product' ? { product_id: Number(prodSel.value) } : { link_url: link.value }) });
        toast('Sent for review. You will be asked to pay after it is approved.'); done(); } catch (x) { e.textContent = x.message; go.disabled = false; } } }, 'Submit for review');
    drawPkg(); calc();
    box.replaceChildren(!conf.uploads ? h('p', { class: 'notice' }, 'Ad media upload needs Supabase storage. The administrator has not connected it yet, so ads cannot be created right now.') : null,
      h('div', { class: 'card' }, field('Format', fmtBtns), pickM, prev, field('Headline', title), field('Text', text), field('Destination', destSel), field('Link', link), field('Product', prodSel), field('Where should it appear?', plc),
        field('Valid views', h('div', {}, pkgs, custom)), h('div', { class: 'biz-quote' }, 'Total to pay after approval: ', price), e, go), how);
    prodSel.parentNode.hidden = true;
  }
  async function billingTab(box) {
    box.replaceChildren(skeleton(1));
    try { const r = await TC.api.get('/api/ads/billing');
      box.replaceChildren(h('h3', {}, 'Payments'), r.payments.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, ['Date', 'Campaign', 'Provider', 'Amount', 'Status', 'Receipt'].map((x) => h('th', {}, x)))), h('tbody', {}, r.payments.map((p) => h('tr', {}, h('td', {}, TC.fmt.dt(p.created_at)), h('td', {}, p.title || '#' + p.campaign_id), h('td', {}, p.provider.toUpperCase() + ' ••' + p.msisdn_last4), h('td', {}, R(p.amount_rwf)), h('td', {}, p.status), h('td', {}, p.receipt_no || '–')))))) : h('p', { class: 'muted' }, 'No payments yet.'),
        h('h3', {}, 'Refunds'), r.refunds.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, ['Date', 'Campaign', 'Amount', 'Status', 'Reference'].map((x) => h('th', {}, x)))), h('tbody', {}, r.refunds.map((p) => h('tr', {}, h('td', {}, TC.fmt.dt(p.created_at)), h('td', {}, '#' + p.campaign_id), h('td', {}, R(p.amount_rwf)), h('td', {}, p.status), h('td', {}, p.reference || '–')))))) : h('p', { class: 'muted' }, 'No refunds.'),
        h('p', { class: 'muted small' }, 'Refunds for undelivered views are reviewed and sent manually to your mobile-money number; this can take a few days.'));
    } catch (e) { box.replaceChildren(empty('Unavailable', e.message)); }
  }

  // =====================  /wallet  =====================
  const APP = { pending: 'Waiting for admin review', approved: 'Approved', rejected: 'Not approved', suspended: 'Stopped by an administrator' };

  // Shared by the creator wallet and the owner wallet: pick a payout method, fill its fields, returns { node, get() }.
  TC.payoutForm = (methods) => {
    const usable = (methods || []).filter((m) => m.configured); const state = { id: usable[0] && usable[0].id }; const vals = {}; const box = h('div', {});
    const draw = () => {
      const m = usable.find((x) => x.id === state.id); if (!m) { box.replaceChildren(h('p', { class: 'notice' }, 'No payout method is set up on this server yet. The owner needs to add provider keys (see the Integrations page).')); return; }
      box.replaceChildren(h('div', { class: 'provs' }, usable.map((x) => h('button', { type: 'button', class: 'prov' + (x.id === state.id ? ' on' : ''), onclick: () => { state.id = x.id; draw(); } }, x.label))),
        m.experimental ? h('p', { class: 'muted small' }, 'This method is new: test it with a small amount first.') : null,
        ...m.fields.map((f) => { const inp = f.type === 'select' ? h('select', { class: 'input', onchange: (e) => { vals[f.name] = e.target.value; } }, (f.options || []).map((o) => h('option', { value: o }, o))) : h('input', { class: 'input', type: f.type || 'text', placeholder: f.placeholder || '', value: vals[f.name] || '', oninput: (e) => { vals[f.name] = e.target.value; } });
          if (f.type === 'select' && f.options && f.options.length && vals[f.name] === undefined) vals[f.name] = f.options[0]; return field(f.label, inp); }));
    };
    draw(); return { node: box, get: () => ({ method: state.id, details: { ...vals } }), usable: usable.length };
  };
  page(/^\/wallet$/, async (main) => {
    const box = wrap(TC.pageHead('Wallet & monetization', { fallback: '/home' }), skeleton(1)); main.append(box);
    async function load() {
      try {
        const [m, w] = await Promise.all([TC.api.get('/api/monetization'), TC.api.get('/api/wallet')]); const a = m.application; const pct = (v, t) => Math.min(100, Math.round(v / t * 100));
        const bar = (l, v, t) => h('div', { class: 'biz-meter' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('span', {}, l), h('b', {}, `${TC.fmt.num(v)} / ${TC.fmt.num(t)}`)), h('div', { class: 'biz-prog' }, h('i', { style: 'width:' + pct(v, t) + '%' })));
        const e = h('div', { class: 'err' });
        const mon = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Creator monetization'), !m.enabled ? h('p', { class: 'notice' }, 'Monetization is paused by the administrator.') : null,
          a ? h('p', {}, h('span', { class: 'pill ' + (a.status === 'approved' ? 'ok' : a.status === 'pending' ? '' : 'bad') }, APP[a.status] || a.status), a.note ? h('span', { class: 'muted small' }, '  ' + a.note) : null) : null,
          h('p', { class: 'muted small' }, `To apply you need ${TC.fmt.num(m.min_followers)} followers and ${TC.fmt.num(m.min_likes)} total likes on your posts. An administrator reviews every application.`), bar('Followers', m.followers, m.min_followers), bar('Likes', m.likes, m.min_likes), e,
          (!a || a.status === 'rejected') ? h('button', { class: 'btn primary', disabled: !m.eligible || !m.enabled, onclick: async () => { try { await TC.api.post('/api/monetization/apply'); toast('Application sent'); load(); } catch (x) { e.textContent = x.message; } } }, m.eligible ? 'Apply for monetization' : 'Not eligible yet') : null);
        const amt = h('input', { class: 'input', type: 'number', step: 'any', min: 0, placeholder: 'Amount (' + TC.cur.code() + ')' }); const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', placeholder: 'Your password' }); const we = h('div', { class: 'err' }); const pf = TC.payoutForm(w.methods);
        const wd = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Wallet'), h('div', { class: 'biz-bal' }, R(w.balance_rwf)), h('p', { class: 'muted small' }, 'Your earnings: your share of ad revenue, tips and shop sales. Only you can withdraw this money, and it is paid automatically from the Tokpat account to the method you choose. No one has to approve it.'),
          w.can_withdraw && pf.usable ? h('div', {}, pf.node, field('Amount', amt, 'Minimum ' + R(w.min_withdrawal_rwf)), field('Confirm with your password', pw), we,
            h('button', { class: 'btn primary', onclick: async (ev) => { we.textContent = ''; ev.target.disabled = true; try { await TC.api.post('/api/wallet/withdraw', { amount: TC.cur.parse(amt.value, w.balance_rwf), password: pw.value, ...pf.get() }); toast('Withdrawal started'); load(); } catch (x) { we.textContent = x.message; ev.target.disabled = false; } } }, 'Withdraw'))
            : w.can_withdraw ? pf.node : h('p', { class: 'notice' }, 'Withdrawals unlock when you are a monetized creator or have a shop.'));
        const sec = (t, node) => h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, t), node);
        box.replaceChildren(TC.pageHead('Wallet & monetization', { fallback: '/home' }), mon, wd,
          sec('Withdrawals', w.payouts.length || w.withdrawals.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, ['Date', 'Amount', 'To', 'Status'].map((x) => h('th', {}, x)))), h('tbody', {}, [...w.payouts.map((x) => h('tr', {}, h('td', {}, TC.fmt.dt(x.created_at)), h('td', {}, R(x.amount_rwf) + (x.currency !== 'RWF' ? ` (${x.ext_amount} ${x.currency})` : '')), h('td', {}, x.label), h('td', {}, ({ queued: 'Sending soon', sending: 'Sending', processing: 'Processing', paid: 'Paid', failed: 'Failed, returned to wallet', stuck: 'Delayed, still checking' })[x.status] + (x.failure_reason && x.status === 'failed' ? ' — ' + x.failure_reason : '')))),
            ...w.withdrawals.map((x) => h('tr', {}, h('td', {}, TC.fmt.dt(x.created_at)), h('td', {}, R(x.amount_rwf)), h('td', {}, x.provider.toUpperCase()), h('td', {}, x.status + (x.note ? ' — ' + x.note : ''))))]))) : h('p', { class: 'muted' }, 'No withdrawals yet.')),
          sec('Activity', w.ledger.length ? w.ledger.map((x) => h('div', { class: 'conv' }, h('div', { class: 'meta' }, h('div', { class: 'nm' }, x.note || x.kind), h('div', { class: 'pv' }, TC.fmt.dt(x.created_at))), h('b', { style: 'color:' + (x.amount_rwf < 0 ? 'var(--danger)' : 'var(--ok)') }, (x.amount_rwf > 0 ? '+' : '') + R(x.amount_rwf)))) : h('p', { class: 'muted' }, 'No activity yet.')));
      } catch (e) { box.replaceChildren(TC.pageHead('Wallet', { fallback: '/home' }), empty('Unavailable', e.message)); }
    } load();
  }, 'Wallet');
  TC.tipModal = (user) => {
    const amt = h('input', { class: 'input', type: 'number', step: 'any', min: 0, value: TC.cur.fromRwf(1000) }); const msg = h('input', { class: 'input', maxlength: 140, placeholder: 'Message (optional)' }); const e = h('div', { class: 'err' });
    const m = TC.modal('Tip @' + user.username, h('div', {}, h('p', { class: 'muted small', style: 'margin-top:0' }, 'Send a tip with MTN MoMo or Airtel Money. The creator is credited only after the payment is confirmed.'), h('div', { class: 'mk-chips' }, [500, 1000, 5000].map((v) => h('button', { class: 'mk-chip', onclick: () => (amt.value = TC.cur.fromRwf(v)) }, R(v)))), field('Amount (' + TC.cur.code() + ')', amt), field('Message', msg), e,
      h('button', { class: 'btn primary', onclick: async () => { try { const r = await TC.api.post('/api/tips', { username: user.username, amount: TC.cur.parse(amt.value), message: msg.value }); m.close(); if (await TC.pay({ purpose: 'tip', ref_id: r.tip.id, amount_rwf: r.tip.amount_rwf, title: 'Tip to @' + user.username })) toast('Tip sent. Thank you!'); } catch (x) { e.textContent = x.message; } } }, 'Continue to payment')));
  };

  // =====================  AI  =====================
  const TASKS = { caption: ['Write captions', 'Describe your post idea', true], hashtags: ['Hashtags', 'Paste your post text', true], improve: ['Improve my writing', 'Paste the text to improve', true], translate: ['Translate', 'Text to translate', true], ideas: ['Content ideas', 'Your topic or niche', true], explain: ['Explain something', 'What should I explain?', true], search_help: ['Help me search', 'What are you looking for?', true], shopping: ['Shopping helper', 'What do you want to buy? (searches real listings only)', true] };
  const PRIVACY = 'Text you send is processed by the Groq API (a third-party AI provider). Do not paste private or sensitive information. AI can make mistakes — review before you use it.';
  page(/^\/ai$/, async (main) => {
    let task = 'caption'; let lang = 'en';
    const input = h('textarea', { class: 'input', style: 'min-height:110px', maxlength: 4000 }); const out = h('div', {}); const lbl = h('label', {}); const status = h('p', { class: 'muted small' });
    const taskSel = h('select', { class: 'input', onchange: (e) => { task = e.target.value; lbl.textContent = TASKS[task][1]; } }, Object.entries(TASKS).map(([k, v]) => h('option', { value: k }, v[0]))); lbl.textContent = TASKS.caption[1];
    const langSel = h('select', { class: 'input', onchange: (e) => (lang = e.target.value) }, [['en', 'English'], ['rw', 'Kinyarwanda'], ['fr', 'Français'], ['sw', 'Kiswahili']].map(([k, l]) => h('option', { value: k }, l)));
    const run = h('button', { class: 'btn primary', onclick: async () => { run.disabled = true; out.replaceChildren(h('div', { class: 'spin' })); try { const r = await TC.api.post('/api/ai/run', { task, text: input.value, lang }); out.replaceChildren(resultCard(r)); } catch (e) { out.replaceChildren(h('p', { class: 'err' }, e.message)); } run.disabled = false; } }, icon('sparkle'), 'Generate');
    function resultCard(r) { return h('div', { class: 'card biz-ai' }, h('span', { class: 'pill' }, 'AI-generated'), h('p', { style: 'white-space:pre-wrap;overflow-wrap:anywhere' }, r.result || r.answer), (r.products || []).map((p) => TC.link('/product/' + p.id, { class: 'conv' }, p.image ? h('img', { src: p.image, alt: '', style: 'width:44px;height:44px;border-radius:8px;object-fit:cover' }) : null, h('div', { class: 'meta' }, h('div', { class: 'nm' }, p.title), h('div', { class: 'pv' }, R(p.price_rwf) + ' · ' + p.shop)))),
      r.result ? h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(r.result).then(() => toast('Copied'), () => {}) }, 'Copy'), h('button', { class: 'btn sm', onclick: () => { TC.compose(); } }, 'Use in a post')) : null, r.remaining != null ? h('div', { class: 'muted small' }, r.remaining + ' AI requests left today') : null); }
    // ---- chat: ask anything, in any language ----
    const hist = []; const log = h('div', { class: 'ai-log', style: 'display:grid;gap:8px;min-height:180px;max-height:55vh;overflow:auto;padding:4px' }); const q = h('input', { class: 'input', placeholder: 'Ask a question…', maxlength: 1500, 'aria-label': 'Your question', style: 'flex:1' }); const cerr = h('div', { class: 'err' });
    const bub = (who, text) => h('div', { style: `justify-self:${who === 'user' ? 'end' : 'start'};max-width:88%;padding:8px 12px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;background:${who === 'user' ? 'var(--accent,#2563eb)' : 'var(--card2,rgba(127,127,127,.15))'};color:${who === 'user' ? '#fff' : 'inherit'}` }, text);
    log.append(bub('bot', 'Hi! I am Tokpat Assistant. Ask me a question in any language: how Tokpat works, or anything you are curious about.'));
    const send = async () => { const t = q.value.trim(); if (!t) return; q.value = ''; cerr.textContent = ''; log.append(bub('user', t)); const wait = h('div', { class: 'spin' }); log.append(wait); log.scrollTop = log.scrollHeight; sendBtn.disabled = true;
      try { const r = await TC.api.post('/api/ai/chat', { message: t, history: hist.slice(-10), lang: (TC.i18n && TC.i18n.lang) || 'en' }); wait.remove(); log.append(bub('bot', r.reply)); hist.push({ role: 'user', content: t }, { role: 'assistant', content: r.reply }); } catch (e) { wait.remove(); cerr.textContent = e.message; } sendBtn.disabled = false; log.scrollTop = log.scrollHeight; q.focus(); };
    const sendBtn = h('button', { class: 'btn primary', type: 'button', onclick: send }, 'Ask'); q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
    const chat = h('div', { class: 'card' }, log, cerr, h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, q, sendBtn));
    const tools = h('div', { hidden: true }, h('div', { class: 'card' }, field('What do you need?', taskSel), field('Language of the answer', langSel), h('div', { class: 'field' }, lbl, input), run), out);
    const tab = (l, on) => h('button', { class: 'btn sm' + (on ? ' primary' : ''), type: 'button' }, l); const tc = tab('Ask a question', true), tt = tab('Writing tools', false); tc.onclick = () => { chat.hidden = false; tools.hidden = true; tc.classList.add('primary'); tt.classList.remove('primary'); }; tt.onclick = () => { chat.hidden = true; tools.hidden = false; tt.classList.add('primary'); tc.classList.remove('primary'); };
    main.append(wrap(TC.pageHead('Tokpat Assistant', { fallback: '/home' }), h('p', { class: 'notice' }, PRIVACY), status, h('div', { class: 'row', style: 'gap:8px;margin-bottom:8px' }, tc, tt), chat, tools));
    TC.api.get('/api/ai/status').then((s) => { if (!s.configured) status.replaceWith(h('p', { class: 'notice' }, 'Tokpat AI is not configured yet. The administrator must add a Groq API key on the server.')); }).catch(() => {});
  }, 'AI');
  TC.aiButton = (getText, setText, task) => {
    const b = h('button', { class: 'btn sm', type: 'button', title: 'Ask AI', onclick: async () => { const t = getText().trim(); if (!t) return toast('Write a few words first.');
      b.disabled = true; try { const r = await TC.api.post('/api/ai/run', { task: task === 'caption' ? 'improve' : task, text: t }); const m = TC.modal('AI suggestion', h('div', {}, h('span', { class: 'pill' }, 'AI-generated — review before posting'), h('p', { style: 'white-space:pre-wrap' }, r.result), h('p', { class: 'muted small' }, PRIVACY), h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { setText(r.result); m.close(); } }, 'Use this'), h('button', { class: 'btn', onclick: () => m.close() }, 'Discard')))); } catch (e) { toast(e.message); } b.disabled = false; } }, icon('sparkle'), 'AI');
    return b;
  };
})();
