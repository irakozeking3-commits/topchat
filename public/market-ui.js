'use strict';
// Marketplace screens: discovery, product (with in-page chat), shop, cart, orders, seller dashboard.
(function () {
  const { h, icon, toast, skeleton, empty, state } = TC; const R = TC.fmt.rwf;
  const page = (re, fn, title) => TC.addPage(re, { auth: true, title }, fn);
  const wrap = (...k) => h('div', { class: 'content wide mk' }, ...k);
  const err = (e) => toast(e.message);
  const COND = { new: 'New', used: 'Used', refurbished: 'Refurbished' };
  const STATUS = { requested: 'Waiting for seller', accepted: 'Accepted — pay now', rejected: 'Declined', paid: 'Paid — preparing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', refund_requested: 'Return requested', refunded: 'Refunded' };
  const noImg = () => h('div', { class: 'mk-noimg' }, icon('bag'));

  // ---------- shared pieces ----------
  function card(p) {
    const heart = h('button', { class: 'mk-heart' + (p.wished ? ' on' : ''), 'aria-label': p.wished ? 'Remove from favorites' : 'Save to favorites', 'aria-pressed': String(!!p.wished) }, icon('heart'));
    heart.onclick = async (e) => { e.preventDefault(); e.stopPropagation(); const was = p.wished; p.wished = !was; heart.classList.toggle('on', p.wished); heart.setAttribute('aria-pressed', String(p.wished));
      try { await (was ? TC.api.del : TC.api.post)('/api/market/wishlist/' + p.id); } catch (x) { p.wished = was; heart.classList.toggle('on', was); err(x); } };
    return TC.link('/product/' + p.id, { class: 'mk-card' }, h('div', { class: 'mk-img' }, p.image ? h('img', { src: p.image, alt: '', loading: 'lazy' }) : noImg(), heart, p.discount_percent ? h('span', { class: 'mk-tag' }, '-' + p.discount_percent + '%') : null, !p.available ? h('span', { class: 'mk-tag out' }, 'Sold out') : null),
      h('div', { class: 'mk-info' }, h('div', { class: 'mk-price' }, R(p.price_rwf), p.compare_at_rwf ? h('s', {}, R(p.compare_at_rwf)) : null), h('div', { class: 'mk-title' }, p.title),
        h('div', { class: 'mk-meta' }, COND[p.condition] || '', (p.place || p.location) ? ' · ' + [p.place || p.location, p.country && p.country !== 'Rwanda' ? p.country : ''].filter(Boolean).join(', ') : '', p.rating ? h('span', {}, ' · ★ ' + p.rating) : null), (p.available ? h('button', { class: 'btn primary sm mk-buy', type: 'button', onclick: async (e) => { e.preventDefault(); e.stopPropagation(); try { await TC.api.post('/api/market/cart', { product_id: p.id, qty: 1 }); TC.nav('/cart'); } catch (x) { err(x); } } }, 'Buy') : h('span', { class: 'pill bad' }, 'Sold out')), h('div', { class: 'mk-meta' }, p.shop ? p.shop.name : '', p.shop && p.shop.verified ? ' ✓' : '', p.available ? '' : ' · Sold out'), cmpBtn(p)));
  }
  const cmp = { get: () => { try { return JSON.parse(localStorage.getItem('tc_compare') || '[]'); } catch { return []; } }, set: (a) => { try { localStorage.setItem('tc_compare', JSON.stringify(a)); } catch { /* storage blocked */ } document.dispatchEvent(new CustomEvent('tc:compare')); },
    toggle(id) { const a = cmp.get(); if (a.includes(id)) { cmp.set(a.filter((x) => x !== id)); return false; } if (a.length >= 3) { toast('You can compare up to 3 products.'); return a.includes(id); } cmp.set([...a, id]); return true; } };
  const cmpBtn = (p) => { const b = h('button', { class: 'mk-cmp', type: 'button', 'aria-pressed': String(cmp.get().includes(p.id)) }, cmp.get().includes(p.id) ? '✓ Comparing' : '+ Compare'); b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const on = cmp.toggle(p.id); b.textContent = on ? '✓ Comparing' : '+ Compare'; b.setAttribute('aria-pressed', String(on)); }; return b; };
  const cmpBar = () => { const bar = h('div', { class: 'mk-cmpbar', hidden: true }); const draw = () => { const n = cmp.get().length; bar.hidden = !n; bar.replaceChildren(h('span', {}, `${n} product${n === 1 ? '' : 's'} selected`), TC.link('/marketplace/compare', { class: 'btn primary sm' }, 'Compare'), h('button', { class: 'btn sm', onclick: () => cmp.set([]) }, 'Clear')); }; draw(); document.addEventListener('tc:compare', draw); return bar; };
  const grid = (list) => h('div', { class: 'mk-grid' }, list.map(card));
  const navbar = () => h('div', { class: 'mk-nav' }, TC.link('/marketplace/favorites', { class: 'btn sm' }, icon('heart'), 'Favorites'), TC.link('/cart', { class: 'btn sm' }, icon('cart'), 'Cart'), TC.link('/orders', { class: 'btn sm' }, icon('box'), 'Orders'), TC.link('/sell', { class: 'btn sm' }, icon('tag'), 'Sell'));
  const shopCard = (s) => TC.link('/shop/' + s.slug, { class: 'mk-shopchip' }, s.logo_url ? h('img', { src: s.logo_url, alt: '' }) : h('span', { class: 'mk-logo' }, s.name[0]), h('b', {}, s.name), s.verified ? h('span', { class: 'pill' }, '✓') : null);
  const recent = { get: () => { try { return JSON.parse(localStorage.getItem('tc_recent') || '[]'); } catch { return []; } }, add: (id) => { try { localStorage.setItem('tc_recent', JSON.stringify([id, ...recent.get().filter((x) => x !== id)].slice(0, 12))); } catch { /* ignore */ } } };

  // ---------- /marketplace ----------
  page(/^\/marketplace$/, async (main) => {
    const f = { q: '', category: '', brand: '', condition: '', location: '', country: '', place: '', min: '', max: '', sort: '', days: '', in_stock: '', shop: '' }; let offset = 0; let tree = [], locs = [];
    const sections = h('div', {}); const results = h('div', { hidden: true }); const resGrid = h('div', {}); const more = h('button', { class: 'btn', style: 'width:100%;margin-top:12px', hidden: true }, 'Load more');
    const chips = h('div', { class: 'mk-chips' }); const filtersBox = h('div', { class: 'mk-filters', hidden: true }); const active = h('div', { class: 'mk-chips' });
    const searching = () => true; // the marketplace always lists every available product, filters narrow it
    const qs = () => Object.entries(f).filter(([, v]) => v).map(([k, v]) => k + '=' + encodeURIComponent(k === 'min' || k === 'max' ? TC.cur.toRwf(v) : v)).join('&');
    const catName = (slug) => { for (const c of tree) { if (c.slug === slug) return c.name; const k = (c.children || []).find((x) => x.slug === slug); if (k) return k.name; } return slug; };
    async function run(reset) {
      drawActive(); drawChips();
      sections.hidden = Object.values(f).some(Boolean); results.hidden = false; if (reset) { offset = 0; resGrid.replaceChildren(skeleton(1)); }
      try { const r = await TC.api.get(`/api/market/products?${qs()}&offset=${offset}`); if (reset) resGrid.replaceChildren();
        if (r.products.length) resGrid.append(grid(r.products)); else if (reset) resGrid.append(empty('No products found', 'Try different words or clear the filters.', h('button', { class: 'btn', onclick: clear }, 'Clear filters')));
        offset = r.next_offset || 0; more.hidden = !r.next_offset; } catch (e) { resGrid.replaceChildren(empty('Could not search', e.message)); }
    }
    const NAMES = { q: 'Search', category: 'Category', brand: 'Brand', condition: 'Condition', location: 'Location', country: 'Country', place: 'Place', min: 'Min', max: 'Max', sort: 'Sort', days: 'Added', in_stock: 'Availability', shop: 'Shop' };
    function drawActive() { active.replaceChildren(...Object.entries(f).filter(([, v]) => v).map(([k, v]) => h('button', { class: 'mk-chip on', 'aria-label': 'Remove filter ' + NAMES[k], onclick: () => { f[k] = ''; if (k === 'q') search.value = ''; fill(); run(true); } }, `${NAMES[k]}: ${k === 'category' ? catName(v) : k === 'days' ? 'last ' + v + ' days' : k === 'in_stock' ? 'In stock' : v} ✕`)), searching() ? h('button', { class: 'btn sm', onclick: clear }, 'Reset all') : null); }
    function clear() { Object.keys(f).forEach((k) => (f[k] = '')); search.value = ''; fill(); run(true); }
    // search box with suggestions
    const sug = h('div', { class: 'mk-sug', hidden: true, role: 'listbox' }); let st;
    const go = (t) => { sug.hidden = true; f.q = t.trim(); search.value = f.q; run(true); };
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search products, brands, shops', 'aria-label': 'Search products', autocomplete: 'off',
      onkeydown: (e) => { if (e.key === 'Enter') go(search.value); if (e.key === 'Escape') sug.hidden = true; },
      oninput: () => { clearTimeout(st); const v = search.value.trim(); if (v.length < 2) { sug.hidden = true; return; } st = setTimeout(async () => { try { const r = await TC.api.get('/api/market/suggest?q=' + encodeURIComponent(v)); sug.replaceChildren(...r.suggestions.map((x) => h('button', { type: 'button', role: 'option', class: 'mk-sugi', onclick: () => { if (x.type === 'category') { f.category = x.slug; f.q = ''; search.value = ''; sug.hidden = true; run(true); } else if (x.type === 'shop') TC.nav('/shop/' + x.slug); else go(x.text); } }, h('span', { class: 'muted small' }, x.type), ' ', x.text))); sug.hidden = !r.suggestions.length; } catch { sug.hidden = true; } }, 200); }, onblur: () => setTimeout(() => (sug.hidden = true), 150) });
    const topCats = h('div', { class: 'mk-topcats', role: 'tablist', 'aria-label': 'Shop categories' });
    const drawTop = () => topCats.replaceChildren(h('button', { class: 'mk-chip' + (!f.category ? ' on' : ''), role: 'tab', onclick: () => { f.category = ''; run(true); } }, 'All'), ...tree.map((c) => { const on = f.category === c.slug || (c.children || []).some((k) => k.slug === f.category); return h('button', { class: 'mk-chip' + (on ? ' on' : ''), role: 'tab', onclick: () => { f.category = c.slug; run(true); } }, (c.icon ? c.icon + ' ' : '') + c.name); }));
    const drawChips = () => { drawTop(); drawChips0(); };
    const drawChips0 = () => { const cur = tree.find((c) => c.slug === f.category || (c.children || []).some((k) => k.slug === f.category)); const kids = cur ? cur.children || [] : [];
      chips.replaceChildren(...(cur && kids.length ? [h('button', { class: 'mk-chip' + (f.category === cur.slug ? ' on' : ''), onclick: () => { f.category = cur.slug; run(true); } }, 'All ' + cur.name), ...kids.map((k) => h('button', { class: 'mk-chip' + (f.category === k.slug ? ' on' : ''), onclick: () => { f.category = k.slug; run(true); } }, k.name + ' (' + k.count + ')'))] : [])); };
    const sel = (l, k, opts) => h('div', { class: 'field' }, h('label', {}, l), h('select', { class: 'input', onchange: (e) => { f[k] = e.target.value; run(true); } }, opts.map(([v, t]) => h('option', { value: v, selected: f[k] === v }, t))));
    const num = (l, k) => h('div', { class: 'field' }, h('label', {}, l), h('input', { class: 'input', type: 'number', min: 0, value: f[k], oninput: (e) => (f[k] = e.target.value), onchange: () => run(true) }));
    const txt = (l, k) => h('div', { class: 'field' }, h('label', {}, l), h('input', { class: 'input', value: f[k], maxlength: 40, onchange: (e) => { f[k] = e.target.value.trim(); run(true); } }));
    function fill() { const flat = tree.flatMap((c) => [[c.slug, c.name], ...(c.children || []).map((k) => [k.slug, '— ' + k.name])]);
      filtersBox.replaceChildren(sel('Category', 'category', [['', 'All categories'], ...flat]), sel('Condition', 'condition', [['', 'Any'], ['new', 'New'], ['used', 'Used'], ['refurbished', 'Refurbished']]), sel('Availability', 'in_stock', [['', 'Any'], ['1', 'In stock only']]),
        sel('Location', 'location', [['', 'Anywhere'], ...locs.map((l) => [l, l])]), sel('Date added', 'days', [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]), txt('Country', 'country'), txt('Place / area', 'place'), txt('Brand', 'brand'), num('Min price (' + TC.cur.code() + ')', 'min'), num('Max price (' + TC.cur.code() + ')', 'max'),
        sel('Sort by', 'sort', [['', 'Most relevant'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low'], ['popular', 'Most popular']]),
        h('div', { class: 'row' }, h('button', { class: 'btn primary sm', onclick: () => run(true) }, 'Apply'), h('button', { class: 'btn sm', onclick: clear }, 'Reset'))); }
    more.onclick = () => run(false);
    main.append(wrap(TC.pageHead('Marketplace', { fallback: '/home', right: navbar() }), topCats, h('div', { class: 'row mk-searchrow' }, h('div', { class: 'grow', style: 'position:relative' }, search, sug), h('button', { class: 'btn', 'aria-expanded': 'false', onclick: (e) => { filtersBox.hidden = !filtersBox.hidden; e.currentTarget.setAttribute('aria-expanded', String(!filtersBox.hidden)); } }, 'Filters & sort')), filtersBox, active, chips, results, sections, cmpBar()));
    results.append(resGrid, more); sections.append(skeleton(2)); run(true);
    try {
      const near = (() => { try { return localStorage.getItem('tc_near') || ''; } catch { return ''; } })();
      const [c, hm] = await Promise.all([TC.api.get('/api/market/categories'), TC.api.get('/api/market/home' + (near ? '?near=' + encodeURIComponent(near) : ''))]); tree = c.categories; locs = c.locations; fill(); drawChips();
      const sec = (t, list, extra) => (list && list.length ? h('section', { class: 'mk-sec' }, h('div', { class: 'row' }, h('h3', {}, t), h('div', { class: 'grow' }), extra || null), grid(list)) : null);
      const catGrid = h('section', { class: 'mk-sec' }, h('h3', {}, 'Shop by category'), h('div', { class: 'mk-cats' }, tree.map((x) => h('button', { class: 'mk-cat', type: 'button', 'aria-label': `${x.name}, ${x.count} products`, onclick: () => { f.category = x.slug; fill(); run(true); } }, h('span', { class: 'ic', 'aria-hidden': 'true' }, x.icon || '🛍️'), h('b', {}, x.name), h('span', { class: 'muted small' }, x.count + (x.count === 1 ? ' product' : ' products'))))));
      const nearPick = h('select', { class: 'input', style: 'max-width:200px', 'aria-label': 'Choose your area', onchange: (e) => { try { e.target.value ? localStorage.setItem('tc_near', e.target.value) : localStorage.removeItem('tc_near'); } catch { /* */ } TC.render(); } }, h('option', { value: '' }, 'Show products near me…'), locs.map((l) => h('option', { value: l, selected: l === near }, l)));
      const nearSec = near ? sec('Near ' + near, hm.nearby, h('button', { class: 'btn sm', onclick: () => { try { localStorage.removeItem('tc_near'); } catch { /* */ } TC.render(); } }, 'Turn off')) : h('section', { class: 'mk-sec' }, h('div', { class: 'row' }, h('h3', {}, 'Nearby products'), h('div', { class: 'grow' }), nearPick), document.createDocumentFragment());
      const allShops = (hm.shops || []).length ? h('section', { class: 'mk-sec' }, h('h3', {}, 'Shops and sellers'), h('div', { class: 'mk-chips' }, hm.shops.map(shopCard))) : null;
      sections.replaceChildren(catGrid, sec('Featured products', hm.featured), sec('Recommended for you', hm.recommended), sec('Popular products', hm.popular), sec('Recently added', hm.recent), nearSec, allShops, sec('Deals', hm.deals), sec('Trending', hm.trending),
        h('section', { class: 'mk-sec' }, h('div', { class: 'row' }, h('h3', {}, 'Saved products'), h('div', { class: 'grow' }), TC.link('/marketplace/favorites', { class: 'btn sm' }, 'Open saved'))));
      const ids = recent.get(); if (ids.length) { const rv = await TC.api.post('/api/market/products/batch', { ids }); if (rv.products.length) sections.insertBefore(sec('Recently viewed', rv.products), sections.children[1]); }
    } catch (e) { sections.replaceChildren(empty('Marketplace unavailable', e.message)); }
  }, 'Marketplace');
  // ---------- compare ----------
  page(/^\/marketplace\/compare$/, async (main) => {
    const box = wrap(TC.pageHead('Compare products', { fallback: '/marketplace' }), skeleton(1)); main.append(box);
    const ids = cmp.get(); if (!ids.length) return box.replaceChildren(TC.pageHead('Compare products', { fallback: '/marketplace' }), empty('Nothing to compare', 'Tap "+ Compare" on up to 3 products.', TC.link('/marketplace', { class: 'btn primary' }, 'Browse products')));
    try { const r = await TC.api.post('/api/market/products/batch', { ids }); const ps = r.products; const rows = [['Price', (p) => R(p.price_rwf)], ['Condition', (p) => COND[p.condition]], ['Brand', (p) => p.brand || '—'], ['Category', (p) => (p.category ? p.category.name : '—')], ['Availability', (p) => (p.available ? 'In stock (' + p.stock + ')' : 'Sold out')], ['Rating', (p) => (p.rating ? '★ ' + p.rating + ' (' + p.review_count + ')' : 'No reviews')], ['Seller', (p) => p.shop.name + (p.shop.verified ? ' ✓' : '')], ['Location', (p) => p.location || '—'], ['Delivery', (p) => p.delivery_info || '—']];
      box.replaceChildren(TC.pageHead('Compare products', { fallback: '/marketplace' }), h('div', { class: 'tablewrap' }, h('table', { class: 'table cmp' }, h('thead', {}, h('tr', {}, h('th', {}), ps.map((p) => h('th', {}, TC.link('/product/' + p.id, {}, p.image ? h('img', { src: p.image, alt: '', style: 'width:80px;height:80px;object-fit:cover;border-radius:10px;display:block' }) : null, p.title), h('button', { class: 'btn sm', onclick: () => { cmp.toggle(p.id); TC.render(); } }, 'Remove')))), ), h('tbody', {}, rows.map(([l, fn]) => h('tr', {}, h('th', { scope: 'row' }, l), ps.map((p) => h('td', {}, fn(p)))))))));
    } catch (e) { box.replaceChildren(empty('Could not load', e.message)); }
  }, 'Compare products');
  page(/^\/marketplace\/favorites$/, async (main) => {
    const box = wrap(TC.pageHead('Favorites', { fallback: '/marketplace' }), skeleton(1)); main.append(box);
    try { const r = await TC.api.get('/api/market/wishlist'); box.replaceChildren(TC.pageHead('Favorites', { fallback: '/marketplace' }), r.products.length ? grid(r.products) : empty('No favorites yet', 'Tap the heart on a product to save it.')); } catch (e) { box.append(empty('Unavailable', e.message)); }
  }, 'Favorites');

  // ---------- /product/:id ----------
  page(/^\/product\/(\d+)$/, async (main, [id]) => {
    const box = wrap(TC.back('/marketplace'), skeleton(1)); main.append(box);
    try {
      const r = await TC.api.get('/api/market/products/' + id); const p = r.product; recent.add(p.id); document.title = p.title + ' · Tokpat';
      const imgs = r.images.length ? r.images : p.image ? [p.image] : []; const big = h('div', { class: 'mk-big' }, imgs[0] ? h('img', { src: imgs[0], alt: p.title }) : noImg());
      const thumbs = imgs.length > 1 ? h('div', { class: 'mk-thumbs' }, imgs.map((u) => h('button', { onclick: () => big.replaceChildren(h('img', { src: u, alt: p.title })) }, h('img', { src: u, alt: '' })))) : null;
      let qty = 1; const qv = h('span', { class: 'qv' }, '1'); const stepper = h('div', { class: 'mk-step' }, h('button', { 'aria-label': 'Less', onclick: () => { qty = Math.max(1, qty - 1); qv.textContent = qty; } }, '−'), qv, h('button', { 'aria-label': 'More', onclick: () => { qty = Math.min(p.stock, qty + 1); qv.textContent = qty; } }, '+'));
      const addBtn = h('button', { class: 'btn primary', disabled: !p.available, onclick: async () => { try { await TC.api.post('/api/market/cart', { product_id: p.id, qty }); toast('Added to cart'); } catch (e) { err(e); } } }, icon('cart'), p.available ? 'Add to cart' : 'Sold out');
      const buyBtn = h('button', { class: 'btn', disabled: !p.available, onclick: async () => { try { await TC.api.post('/api/market/cart', { product_id: p.id, qty }); TC.nav('/cart'); } catch (e) { err(e); } } }, 'Send purchase request');
      // chat with the seller without leaving the page: the server sends the product card automatically, then the floating chat opens
      async function ask(kind, text) { try { const x = await TC.api.post(`/api/market/products/${p.id}/ask`, { kind, body: text }); await TC.messenger.loadConvs(); await TC.messenger.openConv(x.conversation_id, { floating: true }); toast('Message sent to the seller'); } catch (e) { err(e); } }
      const custom = h('input', { class: 'input', placeholder: 'Write to the seller…', maxlength: 500, 'aria-label': 'Message to seller', onkeydown: (e) => { if (e.key === 'Enter' && custom.value.trim()) { ask('custom', custom.value.trim()); custom.value = ''; } } });
      const chat = h('div', { class: 'card mk-chat' }, h('h4', {}, icon('message'), 'Chat with the seller'), h('div', { class: 'mk-chips' },
        [['available', 'Is it available?'], ['negotiable', 'Is the price negotiable?'], ['delivery', 'Do you deliver?']].map(([k, l]) => h('button', { class: 'mk-chip', onclick: () => ask(k) }, l))),
        h('div', { class: 'row' }, custom, h('button', { class: 'btn primary sm', onclick: () => { if (custom.value.trim()) { ask('custom', custom.value.trim()); custom.value = ''; } } }, 'Send')), document.createDocumentFragment());
      const owner = r.is_owner; const wish = h('button', { class: 'btn' + (p.wished ? ' primary' : ''), onclick: async () => { const was = p.wished; try { await (was ? TC.api.del : TC.api.post)('/api/market/wishlist/' + p.id); p.wished = !was; wish.classList.toggle('primary', p.wished); wish.lastChild.textContent = p.wished ? 'Saved' : 'Save'; } catch (e) { err(e); } } }, icon('heart'), p.wished ? 'Saved' : 'Save');
      let reviewBox = null;
      if (r.can_review_order_id) reviewBox = reviewForm(p.id, r.can_review_order_id);
      box.replaceChildren(TC.back('/marketplace'), h('div', { class: 'mk-pd' }, h('div', {}, big, thumbs), h('div', { class: 'mk-side' },
        h('h2', { style: 'margin:0 0 6px' }, p.title), h('div', { class: 'mk-price big' }, R(p.price_rwf), p.compare_at_rwf ? h('s', {}, R(p.compare_at_rwf)) : null, p.discount_percent ? h('span', { class: 'pill' }, '-' + p.discount_percent + '%') : null),
        h('div', { class: 'row', style: 'flex-wrap:wrap;margin:8px 0' }, h('span', { class: 'pill' }, COND[p.condition]), h('span', { class: p.available ? 'pill ok' : 'pill bad' }, p.available ? (p.stock <= 5 ? `Only ${p.stock} left` : 'In stock') : 'Sold out'), p.brand ? h('span', { class: 'pill' }, p.brand) : null, p.category ? TC.link('/marketplace', { class: 'pill', onclick: () => { try { sessionStorage.setItem('tc_cat', p.category.slug); } catch { /* */ } } }, p.category.name) : null, p.location ? h('span', { class: 'muted small' }, '📍 ' + p.location) : null, p.rating ? h('span', {}, TC.stars(p.rating), h('span', { class: 'muted small' }, ` ${p.rating} (${p.review_count})`)) : null),
        owner ? h('div', { class: 'row', style: 'flex-wrap:wrap' }, TC.link('/sell/edit/' + p.id, { class: 'btn primary' }, icon('edit'), 'Edit listing'), p.status === 'active' && p.image && TC.boost ? h('button', { class: 'btn', onclick: () => TC.boost({ product_id: p.id, label: 'product', format: 'image' }) }, 'Boost') : null, TC.link('/sell', { class: 'btn' }, 'Seller dashboard'), p.status !== 'active' ? h('span', { class: 'pill' }, 'Hidden') : null)
          : [p.available ? h('div', { class: 'row', style: 'flex-wrap:wrap' }, stepper, addBtn, buyBtn) : addBtn, h('div', { class: 'row', style: 'margin-top:8px' }, wish, h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(location.href).then(() => toast('Link copied'), () => {}) }, icon('send'), 'Share'),
            h('button', { class: 'btn', onclick: () => reportDlg(p.id) }, 'Report'), cmpBtn(p)), p.available ? h('div', { class: 'row', style: 'margin-top:8px' }, r.my_offer && r.my_offer.status === 'pending' ? h('span', { class: 'pill' }, 'Your offer: ' + R(r.my_offer.amount_rwf) + ' (waiting)') : h('button', { class: 'btn', onclick: () => offerDlg(p) }, 'Make an offer'), r.my_offer && r.my_offer.status === 'accepted' ? h('span', { class: 'pill ok' }, 'Offer accepted — message the seller') : null) : null, chat],
        h('div', { class: 'card', style: 'margin-top:12px' }, TC.link('/shop/' + p.shop.slug, { class: 'row' }, h('span', { class: 'mk-logo' }, p.shop.name[0]), h('div', { class: 'grow' }, h('b', {}, p.shop.name, p.shop.verified ? h('span', { class: 'pill', style: 'margin-left:6px' }, '✓ Verified') : null), h('div', { class: 'muted small' }, 'Seller: @' + r.seller.username))), h('div', { class: 'small muted', style: 'margin-top:6px' }, p.delivery_info ? '🚚 ' + p.delivery_info : 'Ask the seller about delivery.'))),
        h('div', { class: 'mk-desc card' }, h('h3', { style: 'margin-top:0' }, 'Description'), h('p', { style: 'white-space:pre-wrap;overflow-wrap:anywhere' }, p.description || 'No description provided.')),
        h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, `Reviews (${p.review_count})`), reviewBox, r.reviews.length ? r.reviews.map((v) => h('div', { class: 'mk-rev' }, TC.stars(v.rating), h('b', {}, ' ' + v.username), h('span', { class: 'muted small' }, ' · verified purchase · ' + TC.ago(v.created_at)), v.body ? h('p', { style: 'margin:4px 0' }, v.body) : null)) : h('p', { class: 'muted' }, 'No reviews yet. Only buyers with a delivered order can review.'))));
      const more = (t, list) => (list && list.length ? h('section', { class: 'mk-sec', style: 'margin-top:18px' }, h('h3', {}, t), grid(list)) : null);
      box.append(more('More from ' + p.shop.name, r.seller_products), more('Related products', r.related), cmpBar());
    } catch (e) { box.replaceChildren(TC.back('/marketplace'), empty('Product unavailable', e.message)); }
  }, 'Product');
  function offerDlg(p) { const amt = h('input', { class: 'input', type: 'number', min: 0, step: 'any', inputmode: 'decimal', 'aria-label': 'Your offer in ' + TC.cur.code(), placeholder: 'e.g. ' + TC.cur.fromRwf(p.price_rwf * 0.9) }); const msg = h('input', { class: 'input', maxlength: 300, placeholder: 'Message to the seller (optional)', 'aria-label': 'Message' }); const e = h('div', { class: 'err', role: 'alert' });
    const m = TC.modal('Make an offer', h('div', {}, h('p', { class: 'muted small', style: 'margin-top:0' }, 'Listed price: ' + R(p.price_rwf) + '. If the seller accepts, they will message you to complete the deal. Your offer does not change the listed price or reserve the item.'), h('div', { class: 'field' }, h('label', {}, 'Your offer (' + TC.cur.code() + ')'), amt), msg, e, h('button', { class: 'btn primary', style: 'margin-top:10px;width:100%', onclick: async () => { try { await TC.api.post(`/api/market/products/${p.id}/offers`, { amount_rwf: TC.cur.parse(amt.value), message: msg.value }); m.close(); toast('Offer sent to the seller'); TC.render(); } catch (x) { e.textContent = x.message; } } }, 'Send offer'))); }
  function reportDlg(id) { const ta = h('textarea', { class: 'input', placeholder: 'What is wrong with this listing?', maxlength: 500 }); const e = h('div', { class: 'err' });
    const m = TC.modal('Report listing', h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { try { await TC.api.post('/api/reports', { target_type: 'product', target_id: id, reason: ta.value }); m.close(); toast('Thanks — a moderator will review it.'); } catch (x) { e.textContent = x.message; } } }, 'Send report'))); }
  function reviewForm(pid, oid) { let rating = 5; const stars = h('div', { class: 'mk-rate' }); const draw = () => stars.replaceChildren(...[1, 2, 3, 4, 5].map((n) => h('button', { class: n <= rating ? 'on' : '', 'aria-label': n + ' stars', onclick: () => { rating = n; draw(); } }, '★'))); draw();
    const ta = h('textarea', { class: 'input', placeholder: 'How was it? (optional)', maxlength: 600 }); const e = h('div', { class: 'err' });
    return h('div', { class: 'card', style: 'background:var(--bg3)' }, h('b', {}, 'Rate your purchase'), stars, ta, e, h('button', { class: 'btn primary sm', style: 'margin-top:8px', onclick: async () => { try { await TC.api.post(`/api/market/products/${pid}/reviews`, { order_id: oid, rating, body: ta.value }); toast('Thanks for your review'); TC.render(); } catch (x) { e.textContent = x.message; } } }, 'Submit review')); }

  // ---------- /shop/:slug ----------
  page(/^\/shop\/([^/]+)$/, async (main, [slug]) => {
    const box = wrap(TC.back('/marketplace'), skeleton(1)); main.append(box);
    try { const r = await TC.api.get('/api/market/shops/' + encodeURIComponent(slug)); const s = r.shop; document.title = s.name + ' · Tokpat';
      box.replaceChildren(TC.back('/marketplace'), h('div', { class: 'card mk-shophd' }, s.logo_url ? h('img', { class: 'mk-logo big', src: s.logo_url, alt: '' }) : h('span', { class: 'mk-logo big' }, s.name[0]),
        h('div', { class: 'grow' }, h('h2', { style: 'margin:0' }, s.name, s.verified ? h('span', { class: 'pill', style: 'margin-left:8px' }, '✓ Verified') : null), h('div', { class: 'muted small' }, (s.location ? '📍 ' + s.location + ' · ' : '') + 'Owner @' + s.owner.username), h('p', { style: 'margin:6px 0' }, s.description),
          h('div', { class: 'row', style: 'flex-wrap:wrap' }, s.rating ? h('span', {}, TC.stars(s.rating), ` ${s.rating} (${s.review_count})`) : h('span', { class: 'muted small' }, 'No reviews yet'), h('span', { class: 'muted small' }, s.completed_orders + ' completed orders'),
            s.is_owner ? TC.link('/sell', { class: 'btn sm' }, 'Manage shop') : h('button', { class: 'btn sm', onclick: () => TC.messenger.openWith(s.owner.username) }, icon('message'), 'Message seller')), s.policies ? h('p', { class: 'muted small' }, 'Policies: ' + s.policies) : null, h('p', { class: 'muted small' }, r.note))),
        h('h3', {}, 'Products'), r.products.length ? grid(r.products) : empty('No products yet', ''));
    } catch (e) { box.replaceChildren(TC.back('/marketplace'), empty('Shop unavailable', e.message)); }
  }, 'Shop');

  // ---------- /cart ----------
  page(/^\/cart$/, async (main) => {
    const box = wrap(TC.pageHead('Your cart', { fallback: '/marketplace' }), skeleton(1)); main.append(box);
    async function load() {
      try {
        const r = await TC.api.get('/api/market/cart'); const head = TC.pageHead('Your cart', { fallback: '/marketplace' });
        if (!r.groups.length) return box.replaceChildren(head, empty('Your cart is empty', 'Find something you like in the marketplace.', TC.link('/marketplace', { class: 'btn primary' }, 'Browse products')));
        box.replaceChildren(head, document.createDocumentFragment(), ...r.groups.map((g) => {
          const addr = h('textarea', { class: 'input', placeholder: 'Delivery address (area, street, landmark)', maxlength: 300 }); const phone = h('input', { class: 'input', type: 'tel', placeholder: 'Contact phone e.g. 0788 123 456', value: '' }); const note = h('input', { class: 'input', placeholder: 'Note to seller (optional)', maxlength: 200 }); const e = h('div', { class: 'err' });
          const go = h('button', { class: 'btn primary', disabled: g.problems.length > 0, onclick: async () => { go.disabled = true; e.textContent = ''; try { await TC.api.post('/api/market/checkout', { shop_id: g.shop.id, address: addr.value, phone: phone.value, note: note.value }); toast('Request sent to the seller'); TC.nav('/orders'); } catch (x) { e.textContent = x.message; go.disabled = false; } } }, 'Send purchase request · ' + R(g.total_rwf));
          return h('div', { class: 'card' }, h('div', { class: 'row' }, TC.link('/shop/' + g.shop.slug, {}, h('b', {}, g.shop.name))),
            ...g.items.map((it) => { const p = it.product; return h('div', { class: 'mk-line' }, p.image ? h('img', { src: p.image, alt: '' }) : noImg(), h('div', { class: 'grow' }, TC.link('/product/' + p.id, {}, h('b', {}, p.title)), h('div', { class: 'muted small' }, R(p.price_rwf) + ' each')),
              h('div', { class: 'mk-step' }, h('button', { 'aria-label': 'Less', onclick: async () => { if (it.qty > 1) { try { await TC.api.patch('/api/market/cart/' + p.id, { qty: it.qty - 1 }); load(); } catch (x) { err(x); } } } }, '−'), h('span', { class: 'qv' }, it.qty), h('button', { 'aria-label': 'More', onclick: async () => { try { await TC.api.patch('/api/market/cart/' + p.id, { qty: it.qty + 1 }); load(); } catch (x) { err(x); } } }, '+')),
              h('b', {}, R(it.line_total_rwf)), h('button', { class: 'icon-btn', 'aria-label': 'Remove', onclick: async () => { await TC.api.del('/api/market/cart/' + p.id).catch(err); load(); } }, icon('trash'))); }),
            g.problems.map((x) => h('div', { class: 'notice' }, x)), h('div', { class: 'field', style: 'margin-top:10px' }, addr), h('div', { class: 'row', style: 'flex-wrap:wrap' }, phone, note), e, go);
        }));
      } catch (e) { box.replaceChildren(empty('Cart unavailable', e.message)); }
    } load();
  }, 'Cart');

  // ---------- /orders ----------
  const timeline = (o) => { const steps = ['requested', 'accepted', 'paid', 'shipped', 'delivered']; const idx = steps.indexOf(o.status); const dead = ['rejected', 'cancelled', 'refund_requested', 'refunded'].includes(o.status);
    return h('div', { class: 'mk-tl' }, steps.map((s, i) => h('span', { class: (i <= idx && !dead ? 'done' : '') }, h('i', {}), { requested: 'Requested', accepted: 'Accepted', paid: 'Paid', shipped: 'Shipped', delivered: 'Delivered' }[s]))); };
  const when = (t) => TC.fmt.dt(t);
  const escrowBox = (o, seller) => { const e = o.escrow; if (!e) return null; const lines = [];
    if (e.held) lines.push(h('div', {}, '🔒 ' + (seller ? 'The buyer’s payment is held safely. You are paid when the buyer confirms, when you enter the delivery code, or automatically after delivery.' : 'Your payment is held safely and is only released to the seller after you receive the goods.')));
    if (!seller && e.code) lines.push(h('div', {}, 'Delivery code: ', h('b', { style: 'font-size:18px;letter-spacing:3px' }, e.code), h('span', { class: 'muted small' }, ' Give it to the seller only when you have the goods in your hands.')));
    if (e.ship_by) lines.push(h('div', { class: 'small muted' }, (seller ? 'Ship before ' : 'The seller must ship before ') + when(e.ship_by) + (seller ? ' or the buyer is refunded automatically.' : ', otherwise you are refunded automatically.')));
    if (e.auto_release_at) lines.push(h('div', { class: 'small muted' }, (seller ? 'Paid automatically on ' : 'Confirm or report a problem before ') + when(e.auto_release_at) + (seller ? ' if the buyer reports nothing.' : '; after that the seller is paid.')));
    const d = e.dispute; if (d) lines.push(h('div', { class: 'notice' }, h('b', {}, 'Problem reported (' + d.reason.replace(/_/g, ' ') + ') — ' + d.status), d.detail ? h('div', { class: 'small' }, d.detail) : null, d.seller_reply ? h('div', { class: 'small' }, 'Seller: ' + d.seller_reply) : null, d.status === 'open' ? h('div', { class: 'small muted' }, (d.seller_reply ? 'Decision by ' + when(d.decide_by) : 'Seller must reply by ' + when(d.respond_by)) + ', otherwise the buyer is refunded to their wallet.') : null));
    return lines.length ? h('div', { class: 'mk-escrow small', style: 'margin-top:8px;display:grid;gap:4px' }, lines) : null; };
  function orderCard(o, seller, reload) {
    const act = (label, fn, cls = '') => h('button', { class: 'btn sm ' + cls, onclick: async (e) => { e.currentTarget.disabled = true; try { await fn(); } catch (x) { err(x); } reload(); } }, label);
    const post = (path, body) => TC.api.post(`/api/market/orders/${o.id}/${path}`, body || {});
    const ask = (title, label, key, fn, req) => new Promise(() => { const ta = h('textarea', { class: 'input', placeholder: label, maxlength: 300 }); const e = h('div', { class: 'err' }); const m = TC.modal(title, h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { try { await fn(ta.value); m.close(); reload(); } catch (x) { e.textContent = x.message; } } }, 'Confirm'))); });
    const acts = [];
    if (!seller) {
      if (o.can.pay) acts.push(h('button', { class: 'btn primary sm', onclick: async () => { if (await TC.pay({ purpose: 'order', ref_id: o.id, amount_rwf: o.total_rwf, title: 'Pay order #' + o.id })) reload(); } }, 'Pay ' + R(o.total_rwf)));
      if (o.can.confirm) acts.push(act('Confirm received', () => post('confirm'), 'primary'));
      if (o.can.dispute) acts.push(h('button', { class: 'btn sm danger', onclick: () => { const sel = h('select', { class: 'input' }, [['not_received', 'I did not receive it'], ['not_as_described', 'Not as described'], ['damaged', 'Damaged or broken']].map(([v, l]) => h('option', { value: v }, l))); const ta = h('textarea', { class: 'input', placeholder: 'What happened?', maxlength: 400 }); const e = h('div', { class: 'err' });
        const m = TC.modal('Report a problem', h('div', {}, document.createDocumentFragment(), sel, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { try { await post('dispute', { reason: sel.value, detail: ta.value }); m.close(); reload(); } catch (x) { e.textContent = x.message; } } }, 'Send report'))); } }, 'Report a problem'));
      if (o.can.withdraw_dispute) acts.push(act('Problem solved: withdraw report', () => post('dispute-withdraw')));
      if (o.can.cancel) acts.push(act('Cancel', async () => { if (await TC.confirm('Cancel order?', o.status === 'paid' ? 'You already paid. You will be refunded to your Tokpat wallet right away.' : 'This cancels your request.', 'Cancel order', true)) await post('cancel'); }));
      if (o.can.return) acts.push(h('button', { class: 'btn sm', onclick: () => ask('Request a return', 'Why do you want to return it?', 'reason', (v) => post('return', { reason: v })) }, 'Request return'));
      if (o.can.review) acts.push(TC.link('/product/' + o.items[0].product_id, { class: 'btn sm' }, 'Review'));
      acts.push(h('button', { class: 'btn sm', onclick: () => TC.messenger.openWith(o.shop.owner_username) }, icon('message'), 'Message seller'));
    } else {
      if (o.can.accept) acts.push(h('button', { class: 'btn primary sm', onclick: () => ask('Accept request', 'Note for the buyer (optional, e.g. delivery time)', 'note', (v) => post('accept', { note: v })) }, 'Accept'), h('button', { class: 'btn sm danger', onclick: () => ask('Decline request', 'Reason (optional)', 'note', (v) => post('reject', { note: v })) }, 'Decline'));
      if (o.can.ship) acts.push(h('button', { class: 'btn primary sm', onclick: () => ask('Mark as shipped', 'Tracking or delivery note', 'note', (v) => post('ship', { note: v })) }, 'Mark shipped'));
      if (o.can.complete) acts.push(h('button', { class: 'btn sm', onclick: () => { const inp = h('input', { class: 'input', inputmode: 'numeric', maxlength: 6, placeholder: '6-digit code from the buyer' }); const e = h('div', { class: 'err' }); const m = TC.modal('Complete delivery', h('div', {}, document.createDocumentFragment(), inp, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { try { await post('complete', { code: inp.value }); m.close(); reload(); } catch (x) { e.textContent = x.message; } } }, 'Complete and get paid'))); } }, 'Enter delivery code'));
      if (o.can.cancel_paid) acts.push(act('Cancel and refund', async () => { if (await TC.confirm('Cancel this order?', 'The buyer is refunded to their wallet.', 'Cancel order', true)) await post('seller-cancel'); }));
      if (o.can.reply_dispute) acts.push(h('button', { class: 'btn sm danger', onclick: () => { const ta = h('textarea', { class: 'input', placeholder: 'Your reply', maxlength: 400 }); const e = h('div', { class: 'err' }); const m = TC.modal('Answer the buyer’s report', h('div', {}, ta, e, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { try { await post('dispute-reply', { message: ta.value }); m.close(); reload(); } catch (x) { e.textContent = x.message; } } }, 'Send reply'), h('button', { class: 'btn', style: 'margin:10px 0 0 8px', onclick: async () => { try { await post('dispute-reply', { refund: true }); m.close(); reload(); } catch (x) { e.textContent = x.message; } } }, 'Refund the buyer'))); } }, 'Answer report'));
      if (o.can.decide_return) acts.push(act('Approve return', () => post('return-decision', { approve: true })), act('Decline return', () => post('return-decision', { approve: false })));
      acts.push(h('button', { class: 'btn sm', onclick: () => TC.messenger.openWith(o.buyer.username) }, icon('message'), 'Message buyer'));
    }
    return h('div', { class: 'card mk-order' }, h('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:wrap' }, h('b', {}, 'Order #' + o.id), h('span', { class: 'pill' }, STATUS[o.status] || o.status)),
      h('div', { class: 'muted small' }, (seller ? 'Buyer: ' + o.buyer.username : 'Shop: ' + o.shop.name) + ' · ' + TC.fmt.dt(o.created_at)), timeline(o),
      o.items.map((i) => h('div', { class: 'mk-line sm' }, i.image ? h('img', { src: i.image, alt: '' }) : noImg(), h('div', { class: 'grow' }, i.title, h('span', { class: 'muted small' }, ' × ' + i.qty)), h('span', {}, R(i.price_rwf * i.qty)))),
      h('div', { class: 'row', style: 'justify-content:space-between' }, h('span', { class: 'muted small' }, o.delivery_address ? '📍 ' + o.delivery_address.split('\n')[0] : ''), h('b', {}, R(o.total_rwf))),
      o.seller_note ? h('div', { class: 'small muted' }, 'Seller note: ' + o.seller_note) : null, o.tracking_note ? h('div', { class: 'small muted' }, '🚚 ' + o.tracking_note) : null, escrowBox(o, seller), h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:8px' }, acts));
  }
  page(/^\/orders$/, async (main) => {
    let tab = new URLSearchParams(location.search).get('tab') === 'sales' ? 'sales' : 'buy'; const list = h('div', {});
    const tabs = h('div', { class: 'tabs' }, [['buy', 'My purchases'], ['sales', 'Sales (seller)']].map(([k, l]) => h('button', { class: 'tab' + (k === tab ? ' on' : ''), 'data-k': k, onclick: () => { tab = k; tabs.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.k === k)); load(); } }, l)));
    async function load() { list.replaceChildren(skeleton(1)); try { const r = await TC.api.get(tab === 'buy' ? '/api/market/orders' : '/api/market/seller/orders'); list.replaceChildren(...(r.orders.length ? r.orders.map((o) => orderCard(o, tab === 'sales', load)) : [empty(tab === 'buy' ? 'No purchases yet' : 'No sales yet', tab === 'buy' ? 'Your purchase requests and history appear here.' : 'Orders from buyers appear here.', tab === 'buy' ? TC.link('/marketplace', { class: 'btn primary' }, 'Browse products') : null)])); } catch (e) { list.replaceChildren(empty(tab === 'sales' ? 'No shop yet' : 'Unavailable', e.message, tab === 'sales' ? TC.link('/sell', { class: 'btn primary' }, 'Open a shop') : null)); } }
    main.append(wrap(TC.pageHead('Orders', { fallback: '/marketplace' }), tabs, list)); load();
  }, 'Orders');

  // ---------- /sell ----------
  page(/^\/sell$/, async (main) => {
    const box = wrap(TC.pageHead('Seller dashboard', { fallback: '/marketplace' }), skeleton(1)); main.append(box);
    async function load() {
      try {
        const r = await TC.api.get('/api/market/seller'); const head = TC.pageHead('Seller dashboard', { fallback: '/marketplace' });
        if (!r.shop) return box.replaceChildren(head, shopForm(load));
        const st = r.stats; const ob = st.orders_by_status; const offersBox = h('div', { class: 'card' }, h('p', { class: 'muted small' }, 'Loading…'));
        TC.api.get('/api/market/seller/offers').then((o) => offersBox.replaceChildren(...(o.offers.length ? o.offers.map((x) => h('div', { class: 'conv' }, h('div', { class: 'meta' }, h('div', { class: 'nm' }, `${x.username} offered ${R(x.amount_rwf)} for ${x.title}`), h('div', { class: 'pv' }, `Listed ${R(x.price_rwf)} · ${x.status}${x.message ? ' · “' + x.message + '”' : ''}`)), x.status === 'pending' ? [h('button', { class: 'btn primary sm', onclick: async () => { try { await TC.api.post(`/api/market/offers/${x.id}/decision`, { action: 'accept' }); toast('Accepted — the buyer was notified'); load(); } catch (e) { err(e); } } }, 'Accept'), h('button', { class: 'btn sm', onclick: async () => { try { await TC.api.post(`/api/market/offers/${x.id}/decision`, { action: 'decline' }); load(); } catch (e) { err(e); } } }, 'Decline')] : null)) : [h('p', { class: 'muted small' }, 'No offers yet.')]))).catch(() => offersBox.replaceChildren(h('p', { class: 'muted small' }, 'Could not load offers.')));
        const kpi = (l, v) => h('div', { class: 'kpi' }, h('b', {}, v), l);
        box.replaceChildren(head, h('div', { class: 'row', style: 'flex-wrap:wrap;margin-bottom:12px' }, TC.link('/shop/' + r.shop.slug, { class: 'btn sm' }, 'View my shop'), h('button', { class: 'btn sm', onclick: () => shopEdit(r.shop, load) }, icon('edit'), 'Edit shop'), TC.link('/sell/new', { class: 'btn primary sm' }, icon('plus'), 'New product'), TC.link('/orders?tab=sales', { class: 'btn sm' }, 'Orders'), TC.link('/ads', { class: 'btn sm' }, icon('megaphone'), 'Promote')),
          h('div', { class: 'kpis' }, kpi('Revenue (paid)', R(st.revenue_rwf)), kpi('Active products', st.active_products), kpi('Need action', (ob.requested || 0) + (ob.paid || 0) + (ob.refund_requested || 0)), kpi('Low stock', st.low_stock)),
          h('h3', {}, 'Products'), r.products.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, ['Product', 'Price (' + TC.cur.code() + ')', 'Stock', 'Views', 'Saves', 'Sold', ''].map((x) => h('th', {}, x)))), h('tbody', {}, r.products.map((p) => prow(p, load))))) : empty('No products yet', 'Add your first product to start selling.', TC.link('/sell/new', { class: 'btn primary' }, 'Add product')),
          h('h3', {}, 'Price offers'), offersBox,
          h('h3', {}, 'Customer inquiries'), r.inquiries.length ? h('div', { class: 'card' }, r.inquiries.map((q) => h('button', { class: 'conv', onclick: () => TC.messenger.openConv(q.conversation_id, { floating: true }) }, h('div', { class: 'meta' }, h('div', { class: 'nm' }, q.username + ' · ' + (q.product_title || 'product')), h('div', { class: 'pv' }, q.body || '📎')), h('span', { class: 'small muted' }, TC.ago(q.created_at))))) : h('p', { class: 'muted' }, 'No inquiries yet. Buyers who tap "Chat with the seller" appear here.'));
      } catch (e) { box.replaceChildren(empty('Unavailable', e.message)); }
    } load();
  }, 'Sell');
  function prow(p, reload) {
    const price = h('input', { class: 'input sm', type: 'number', step: 'any', value: TC.cur.fromRwf(p.price_rwf), min: 0, 'aria-label': 'Price (' + TC.cur.code() + ')' }); const stock = h('input', { class: 'input sm', type: 'number', value: p.stock, min: 0, 'aria-label': 'Stock' });
    const save = h('button', { class: 'btn sm', onclick: async () => { try { await TC.api.patch('/api/market/products/' + p.id, { price_rwf: TC.cur.parse(price.value, p.price_rwf), stock: Number(stock.value) }); toast('Updated'); reload(); } catch (e) { err(e); } } }, 'Save');
    return h('tr', {}, h('td', {}, TC.link('/product/' + p.id, {}, h('b', {}, p.title)), p.status !== 'active' ? h('span', { class: 'pill', style: 'margin-left:6px' }, p.status) : null), h('td', {}, price), h('td', {}, stock), h('td', {}, p.views), h('td', {}, p.saves), h('td', {}, p.sold),
      h('td', { class: 'mk-acts' }, save, TC.link('/sell/edit/' + p.id, { class: 'btn sm' }, 'Edit'), p.status === 'active' && p.image && TC.boost ? h('button', { class: 'btn sm', onclick: () => TC.boost({ product_id: p.id, label: 'product', format: 'image' }) }, 'Boost') : null, h('button', { class: 'btn sm', onclick: async () => { try { await TC.api.patch('/api/market/products/' + p.id, { status: p.status === 'active' ? 'hidden' : 'active' }); reload(); } catch (e) { err(e); } } }, p.status === 'active' ? 'Hide' : 'Show'),
        h('button', { class: 'btn sm danger', onclick: async () => { if (await TC.confirm('Remove listing?', `"${p.title}" will be removed from the marketplace.`, 'Remove', true)) { try { await TC.api.del('/api/market/products/' + p.id); reload(); } catch (e) { err(e); } } } }, 'Remove')));
  }
  function shopForm(done) {
    const n = h('input', { class: 'input', maxlength: 40, placeholder: 'e.g. Kigali Fresh Shop' }), d = h('textarea', { class: 'input', maxlength: 500, placeholder: 'What do you sell?' }), l = h('input', { class: 'input', maxlength: 60, placeholder: 'City / district, e.g. Kigali' }), ph = h('input', { class: 'input', type: 'tel', placeholder: 'Shop phone (optional)' }); const e = h('div', { class: 'err' });
    const f = (t, x) => h('div', { class: 'field' }, h('label', {}, t), x);
    return h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Open your shop'), document.createDocumentFragment(), f('Shop name', n), f('Description', d), f('Location', l), f('Phone', ph), e,
      h('button', { class: 'btn primary', onclick: async () => { try { await TC.api.post('/api/market/shops', { name: n.value, description: d.value, location: l.value, phone: ph.value }); toast('Shop created'); done(); } catch (x) { e.textContent = x.message; } } }, 'Create shop'));
  }
  function shopEdit(s, done) {
    const n = h('input', { class: 'input', value: s.name, maxlength: 40 }), d = h('textarea', { class: 'input', maxlength: 500 }, s.description || ''), l = h('input', { class: 'input', value: s.location || '' }), pol = h('textarea', { class: 'input', maxlength: 1000, placeholder: 'Return & delivery policy' }, s.policies || ''); const e = h('div', { class: 'err' }); let logo;
    const f = (t, x) => h('div', { class: 'field' }, h('label', {}, t), x);
    const m = TC.modal('Edit shop', h('div', {}, f('Name', n), f('Description', d), f('Location', l), f('Policies', pol), h('button', { class: 'btn', onclick: async (ev) => { const conf = await TC.config(); if (!conf.uploads) return toast('Logo upload needs storage to be configured by the administrator.'); const file = await TC.pickFile('image/*'); if (!file) return; try { file._maxDim = 512; logo = await TC.upload(file, 'image'); ev.target.textContent = 'Logo ready ✓'; } catch (x) { err(x); } } }, 'Upload logo'), e,
      h('button', { class: 'btn primary', style: 'margin-left:8px', onclick: async () => { try { await TC.api.patch('/api/market/shops/me', { name: n.value, description: d.value, location: l.value, policies: pol.value, ...(logo ? { logo_media_id: logo.media_id } : {}) }); m.close(); done(); } catch (x) { e.textContent = x.message; } } }, 'Save')));
  }
  async function productForm(main, id) {
    const box = wrap(TC.pageHead(id ? 'Edit product' : 'New product', { fallback: '/sell' }), skeleton(1)); main.append(box);
    try {
      const [c, conf, ex] = await Promise.all([TC.api.get('/api/market/categories'), TC.config(), id ? TC.api.get('/api/market/products/' + id) : null]); const p = ex ? ex.product : {}; let media = (ex ? ex.image_media : []).map((m) => ({ url: m.url, media_id: m.media_id })); let changed = false;
      const t = h('input', { class: 'input', value: p.title || '', maxlength: 120 }), d = h('textarea', { class: 'input', maxlength: 2000, style: 'min-height:120px' }, p.description || '');
      const cat = h('select', { class: 'input' }, h('option', { value: '' }, 'Choose category'), c.categories.flatMap((x) => [h('option', { value: x.slug, selected: p.category && p.category.slug === x.slug }, (x.icon ? x.icon + ' ' : '') + x.name), ...(x.children || []).map((k) => h('option', { value: k.slug, selected: p.category && p.category.slug === k.slug }, '— ' + k.name))]));
      const brand = h('input', { class: 'input', value: p.brand || '', maxlength: 40, placeholder: 'e.g. Samsung (optional)', 'aria-label': 'Brand' });
      const cond = h('select', { class: 'input' }, Object.entries(COND).map(([k, v]) => h('option', { value: k, selected: (p.condition || 'new') === k }, v)));
      const price = h('input', { class: 'input', type: 'number', step: 'any', min: 0, value: p.price_rwf ? TC.cur.fromRwf(p.price_rwf) : '' }), cmp = h('input', { class: 'input', type: 'number', step: 'any', min: 0, value: p.compare_at_rwf ? TC.cur.fromRwf(p.compare_at_rwf) : '', placeholder: 'Optional "was" price' }), stock = h('input', { class: 'input', type: 'number', min: 0, value: p.stock ?? 1 });
      const loc = h('select', { class: 'input' }, h('option', { value: '' }, 'Location'), c.locations.map((x) => h('option', { value: x, selected: p.location === x }, x))), place = h('input', { class: 'input', maxlength: 80, value: p.place || '', placeholder: 'Area, e.g. Nyamirambo' }), country = h('input', { class: 'input', maxlength: 60, value: p.country || 'Rwanda' }), del = h('input', { class: 'input', maxlength: 300, value: p.delivery_info || '', placeholder: 'Delivery info, e.g. Kigali same day, 2,000 RWF' });
      const gal = h('div', { class: 'mk-gal' }); const e = h('div', { class: 'err', role: 'alert' });
      const drawG = () => gal.replaceChildren(...media.map((m, i) => h('div', { class: 'mk-gi' }, h('img', { src: m.url, alt: '' }), i === 0 ? h('span', { class: 'pill' }, 'Cover') : h('button', { class: 'mk-mk', onclick: () => { media.unshift(...media.splice(i, 1)); changed = true; drawG(); } }, 'Make cover'), h('button', { class: 'mk-rm', 'aria-label': 'Remove photo', onclick: () => { media.splice(i, 1); changed = true; drawG(); } }, '✕'))),
        media.length < 5 ? h('button', { class: 'dropzone', style: 'min-height:90px;margin:0', onclick: add }, icon('camera'), 'Add photo') : null);
      async function add() { if (!conf.uploads) return toast('Photo upload needs Supabase storage. The administrator must connect it first.'); const files = await TC.pickFile('image/jpeg,image/png,image/webp', true); for (const f of files.slice(0, 5 - media.length)) { const pr = TC.progress(f.name); gal.append(pr.el); try { const u = await TC.upload(f, 'image', pr.set); media.push({ url: u.url, media_id: u.media_id }); changed = true; } catch (x) { err(x); } pr.el.remove(); drawG(); } }
      drawG(); const F = (l, x) => h('div', { class: 'field' }, h('label', {}, l), x);
      const submit = h('button', { class: 'btn primary', onclick: async () => { submit.disabled = true; e.textContent = '';
        try { const body = { title: t.value, description: d.value, category: cat.value, brand: brand.value, condition: cond.value, price_rwf: TC.cur.parse(price.value, p.price_rwf), compare_at_rwf: cmp.value ? TC.cur.parse(cmp.value, p.compare_at_rwf) : '', stock: Number(stock.value), location: loc.value, country: country.value, place: place.value, delivery_info: del.value };
          if (changed || !id) body.media_ids = media.map((m) => m.media_id).filter(Boolean);
          const r = await (id ? TC.api.patch('/api/market/products/' + id, body) : TC.api.post('/api/market/products', body)); toast(id ? 'Saved' : 'Product published'); TC.nav('/product/' + r.product.id);
        } catch (x) { e.textContent = x.message; submit.disabled = false; } } }, id ? 'Save changes' : 'Publish product');
      box.replaceChildren(TC.pageHead(id ? 'Edit product' : 'New product', { fallback: '/sell' }), h('div', { class: 'card' }, !conf.uploads ? h('p', { class: 'notice' }, 'Photo upload is not available until the administrator connects Supabase storage. You can still publish without photos.') : null,
        h('h4', { style: 'margin-top:0' }, 'Photos (up to 5)'), gal, F('Title', t), F('Brand', brand), F('Description', d), h('div', { class: 'mk-two' }, F('Category', cat), F('Condition', cond)), h('div', { class: 'mk-two' }, F('Price (' + TC.cur.code() + ')', price), F('Old price (' + TC.cur.code() + ')', cmp)), h('div', { class: 'mk-two' }, F('Stock', stock), F('Location', loc)), h('div', { class: 'mk-two' }, F('Country', country), F('Place / area', place)), F('Delivery info', del), e, submit));
    } catch (x) { box.replaceChildren(TC.pageHead('Product', { fallback: '/sell' }), empty('Unavailable', x.message)); }
  }
  page(/^\/sell\/new$/, (main) => productForm(main, null), 'New product');
  page(/^\/sell\/edit\/(\d+)$/, (main, [id]) => productForm(main, id), 'Edit product');
})();
