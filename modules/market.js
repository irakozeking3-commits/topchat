'use strict';
// Marketplace: discovery/search, listings, seller shops, wishlist, cart, purchase requests (seller accepts/rejects),
// MoMo/Airtel payment after acceptance, order tracking, returns, reviews (verified purchases only), seller dashboard.
module.exports = (kit) => {
  const { route, db, A, bad, forbidden, notFound, int, HttpError, notifySystem, setting, settingNum, clip } = kit;
  const LOCATIONS = ['Kigali', 'Gasabo', 'Kicukiro', 'Nyarugenge', 'Huye', 'Musanze', 'Rubavu', 'Rusizi', 'Nyagatare', 'Muhanga', 'Rwamagana', 'Kayonza', 'Karongi', 'Gicumbi', 'Bugesera', 'Ngoma', 'Kirehe', 'Nyanza', 'Ruhango', 'Kamonyi', 'Gatsibo', 'Nyamasheke', 'Rutsiro', 'Burera', 'Gakenke'];
  const on = () => { if (setting('marketplace_enabled', '1') !== '1') throw new HttpError(503, 'The marketplace is paused by the administrator.'); };
  const like = (s) => '%' + String(s).replace(/[%_\\]/g, '\\$&') + '%';
  const shopOf = (uid) => db.prepare('SELECT * FROM shops WHERE owner_id=?').get(uid);
  const mustShop = (uid) => { const s = shopOf(uid); if (!s) throw forbidden('Create your shop first.'); if (s.status !== 'active') throw forbidden('Your shop is suspended.'); return s; };
  const prohibited = (text) => { const t = ' ' + String(text).toLowerCase() + ' '; return setting('prohibited_terms', '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).find((w) => t.includes(w)); };

  const SEL = `SELECT p.*, s.name shop_name, s.slug shop_slug, s.verified shop_verified, s.owner_id, s.status shop_status, c.slug category_slug, c.name category_name,
    (SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY position LIMIT 1) image,
    (SELECT ROUND(AVG(rating),1) FROM reviews r WHERE r.product_id=p.id) rating, (SELECT COUNT(*) FROM reviews r WHERE r.product_id=p.id) review_count,
    EXISTS(SELECT 1 FROM wishlist w WHERE w.product_id=p.id AND w.user_id=@me) wished
    FROM products p JOIN shops s ON s.id=p.shop_id LEFT JOIN categories c ON c.id=p.category_id`;
  const shape = (r) => ({ id: r.id, title: r.title, description: r.description, price_rwf: r.price_rwf, compare_at_rwf: r.compare_at_rwf || null,
    discount_percent: r.compare_at_rwf && r.compare_at_rwf > r.price_rwf ? Math.round((1 - r.price_rwf / r.compare_at_rwf) * 100) : 0,
    stock: r.stock, available: r.stock > 0 && r.status === 'active', condition: r.condition, location: r.location, country: r.country || 'Rwanda', place: r.place || '', brand: r.brand || '', featured: !!r.featured, delivery_info: r.delivery_info, status: r.status, image: r.image || null,
    rating: r.rating || null, review_count: r.review_count, wished: !!r.wished, views: r.views, created_at: r.created_at,
    shop: { id: r.shop_id, name: r.shop_name, slug: r.shop_slug, verified: !!r.shop_verified, owner_id: r.owner_id }, category: r.category_slug ? { slug: r.category_slug, name: r.category_name } : null });
  const LIVE = "p.status='active' AND s.status='active'";
  const getProduct = (id, me, anyStatus) => { const r = db.prepare(`${SEL} WHERE p.id=@id ${anyStatus ? '' : 'AND ' + LIVE}`).get({ id, me }); return r ? shape(r) : null; };
  kit.productCard = (id) => {
    const r = db.prepare(`${SEL} WHERE p.id=@id AND ${LIVE}`).get({ id, me: 0 }); if (!r) throw notFound('Product not found');
    return { kind: 'product', id: r.id, title: r.title, price_rwf: r.price_rwf, image_url: r.image || null, shop_name: r.shop_name, seller_id: r.owner_id };
  };

  // ---------- discovery ----------
  const catRows = () => db.prepare(`SELECT c.id, c.slug, c.name, c.icon, c.parent_id, (SELECT slug FROM categories x WHERE x.id=c.parent_id) parent_slug,
      (SELECT COUNT(*) FROM products p JOIN shops s ON s.id=p.shop_id WHERE p.status='active' AND s.status='active' AND (p.category_id=c.id OR p.category_id IN (SELECT id FROM categories y WHERE y.parent_id=c.id))) count
      FROM categories c WHERE c.active=1 ORDER BY c.sort, c.id`).all();
  // category filter that also matches the children of a main category
  const catIds = (slug) => { const c = db.prepare('SELECT id FROM categories WHERE slug=?').get(String(slug)); if (!c) return []; return [c.id, ...db.prepare('SELECT id FROM categories WHERE parent_id=?').all(c.id).map((r) => r.id)]; };
  route('GET', '/api/market/categories', () => { const all = catRows(); return { categories: all.filter((x) => !x.parent_id).map((x) => ({ ...x, children: all.filter((y) => y.parent_id === x.id) })), locations: LOCATIONS }; });
  route('GET', '/api/market/suggest', (c) => { on(); const q = String(c.query.get('q') || '').trim().slice(0, 40); if (q.length < 2) return { suggestions: [] }; const l = like(q); const out = [];
    for (const r of db.prepare(`SELECT p.title t FROM products p JOIN shops s ON s.id=p.shop_id WHERE ${LIVE} AND p.title LIKE ? ESCAPE '\\' GROUP BY p.title ORDER BY MAX(p.views) DESC LIMIT 5`).all(l)) out.push({ type: 'product', text: r.t });
    for (const r of db.prepare(`SELECT DISTINCT p.brand t FROM products p JOIN shops s ON s.id=p.shop_id WHERE ${LIVE} AND p.brand<>'' AND p.brand LIKE ? ESCAPE '\\' LIMIT 3`).all(l)) out.push({ type: 'brand', text: r.t });
    for (const r of db.prepare("SELECT slug, name FROM categories WHERE active=1 AND name LIKE ? ESCAPE '\\' LIMIT 3").all(l)) out.push({ type: 'category', text: r.name, slug: r.slug });
    for (const r of db.prepare("SELECT slug, name FROM shops WHERE status='active' AND name LIKE ? ESCAPE '\\' LIMIT 3").all(l)) out.push({ type: 'shop', text: r.name, slug: r.slug }); return { suggestions: out.slice(0, 10) }; });
  route('GET', '/api/market/products', (c) => {
    on(); const q = c.query; const where = [LIVE]; const args = { me: c.user.id };
    if (q.get('q')) { where.push("(p.title LIKE @q ESCAPE '\\' OR p.description LIKE @q ESCAPE '\\' OR p.brand LIKE @q ESCAPE '\\' OR p.place LIKE @q ESCAPE '\\' OR s.name LIKE @q ESCAPE '\\' OR c.name LIKE @q ESCAPE '\\')"); args.q = like(String(q.get('q')).trim().slice(0, 60)); args.qstart = String(q.get('q')).trim().slice(0, 60).replace(/[%_\\]/g, '') + '%'; }
    if (q.get('category')) { const ids = catIds(q.get('category')); where.push(ids.length ? `p.category_id IN (${ids.join(',')})` : '0'); }
    if (q.get('brand')) { where.push('p.brand LIKE @brand ESCAPE \'\\\''); args.brand = like(String(q.get('brand')).slice(0, 40)); }
    if (q.get('featured') === '1') where.push('p.featured=1');
    if (Number(q.get('days')) > 0) { where.push('p.created_at > unixepoch() - @days*86400'); args.days = Math.min(365, Math.floor(Number(q.get('days')))); }
    if (['new', 'used', 'refurbished'].includes(q.get('condition'))) { where.push('p.condition=@cond'); args.cond = q.get('condition'); }
    if (q.get('location')) { where.push("p.location LIKE @loc ESCAPE '\\'"); args.loc = like(q.get('location')); }
    if (q.get('country')) { where.push("p.country LIKE @country ESCAPE '\\'"); args.country = like(String(q.get('country')).slice(0, 60)); }
    if (q.get('place')) { where.push("(p.place LIKE @place ESCAPE '\\' OR p.location LIKE @place ESCAPE '\\')"); args.place = like(String(q.get('place')).slice(0, 60)); }
    if (q.get('shop')) { where.push('s.slug=@shop'); args.shop = q.get('shop'); }
    if (Number(q.get('min')) > 0) { where.push('p.price_rwf >= @min'); args.min = Math.floor(Number(q.get('min'))); }
    if (Number(q.get('max')) > 0) { where.push('p.price_rwf <= @max'); args.max = Math.floor(Number(q.get('max'))); }
    if (q.get('in_stock') === '1') where.push('p.stock > 0');
    const sold = '(SELECT COALESCE(SUM(oi.qty),0) FROM order_items oi WHERE oi.product_id=p.id)';
    const rel = args.q ? "(CASE WHEN p.title LIKE @qstart ESCAPE '\\' THEN 3 WHEN p.title LIKE @q ESCAPE '\\' THEN 2 WHEN p.brand LIKE @q ESCAPE '\\' THEN 1 ELSE 0 END) DESC, " : '';
    const order = { price_asc: 'p.price_rwf ASC, p.id DESC', price_desc: 'p.price_rwf DESC, p.id DESC', oldest: 'p.id ASC', newest: 'p.id DESC', popular: `(p.views + ${sold}*10) DESC, p.id DESC`, relevance: rel + 'p.featured DESC, p.id DESC' }[q.get('sort')] || (rel ? rel + 'p.id DESC' : 'p.featured DESC, p.id DESC');
    const offset = Math.max(0, Number(q.get('offset')) || 0); const limit = 24;
    const rows = db.prepare(`${SEL} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`).all(args);
    return { products: rows.map(shape), next_offset: rows.length === limit ? offset + limit : null };
  });
  route('GET', '/api/market/home', (c) => {
    on(); const me = c.user.id;
    const recent = db.prepare(`${SEL} WHERE ${LIVE} ORDER BY p.id DESC LIMIT 12`).all({ me }).map(shape);
    const deals = db.prepare(`${SEL} WHERE ${LIVE} AND p.compare_at_rwf > p.price_rwf ORDER BY (1.0 - p.price_rwf*1.0/p.compare_at_rwf) DESC LIMIT 8`).all({ me }).map(shape);
    const trending = db.prepare(`${SEL} WHERE ${LIVE} AND p.id IN (SELECT oi.product_id FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.status IN ('paid','shipped','delivered') AND o.created_at > unixepoch() - 14*86400 GROUP BY oi.product_id ORDER BY SUM(oi.qty) DESC LIMIT 8)`).all({ me }).map(shape);
    const cats = db.prepare(`SELECT DISTINCT p.category_id id FROM products p WHERE p.id IN (SELECT product_id FROM wishlist WHERE user_id=@me UNION SELECT oi.product_id FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.buyer_id=@me) AND p.category_id IS NOT NULL`).all({ me }).map((r) => r.id);
    const recommended = cats.length ? db.prepare(`${SEL} WHERE ${LIVE} AND p.category_id IN (${cats.join(',')}) AND p.id NOT IN (SELECT product_id FROM wishlist WHERE user_id=@me) AND s.owner_id<>@me ORDER BY p.id DESC LIMIT 8`).all({ me }).map(shape) : [];
    const shops = db.prepare(`SELECT s.id, s.name, s.slug, s.logo_url, s.location, s.verified, (SELECT COUNT(*) FROM products p WHERE p.shop_id=s.id AND p.status='active') products FROM shops s WHERE s.status='active' AND s.verified=1 ORDER BY s.id DESC LIMIT 10`).all();
    const featured = db.prepare(`${SEL} WHERE ${LIVE} AND p.featured=1 ORDER BY p.id DESC LIMIT 8`).all({ me }).map(shape);
    const popular = db.prepare(`${SEL} WHERE ${LIVE} ORDER BY (p.views + (SELECT COALESCE(SUM(oi.qty),0) FROM order_items oi WHERE oi.product_id=p.id)*10) DESC, p.id DESC LIMIT 8`).all({ me }).map(shape);
    const near = String(c.query.get('near') || '').slice(0, 40); const nearby = near && LOCATIONS.includes(near) ? db.prepare(`${SEL} WHERE ${LIVE} AND p.location LIKE @loc ESCAPE '\\' ORDER BY p.id DESC LIMIT 8`).all({ me, loc: like(near) }).map(shape) : [];
    const allShops = db.prepare("SELECT s.id, s.name, s.slug, s.logo_url, s.location, s.verified, (SELECT COUNT(*) FROM products p WHERE p.shop_id=s.id AND p.status='active') products FROM shops s WHERE s.status='active' AND EXISTS (SELECT 1 FROM products p WHERE p.shop_id=s.id AND p.status='active') ORDER BY s.verified DESC, products DESC LIMIT 12").all();
    return { featured, popular, nearby, shops: allShops, recent, deals, trending, recommended, featured_shops: shops, categories: catRows().filter((x) => !x.parent_id) };
  });
  route('POST', '/api/market/products/batch', (c) => { // recently viewed (ids kept in the browser)
    const ids = (Array.isArray(c.body.ids) ? c.body.ids : []).slice(0, 12).map(Number).filter((n) => Number.isInteger(n) && n > 0); if (!ids.length) return { products: [] };
    const rows = db.prepare(`${SEL} WHERE ${LIVE} AND p.id IN (${ids.join(',')})`).all({ me: c.user.id }).map(shape);
    return { products: ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean) };
  });
  route('GET', '/api/market/products/:id', (c) => {
    on(); const id = int(c.params.id); const p = getProduct(id, c.user.id, true);
    if (!p || (p.status !== 'active' && p.shop.owner_id !== c.user.id)) throw notFound('Product not found');
    if (p.shop.owner_id !== c.user.id) db.prepare('UPDATE products SET views=views+1 WHERE id=?').run(id);
    const images = db.prepare('SELECT url FROM product_images WHERE product_id=? ORDER BY position').all(id).map((r) => r.url);
    const reviews = db.prepare('SELECT r.id, r.rating, r.body, r.created_at, u.full_name, u.username FROM reviews r JOIN users u ON u.id=r.buyer_id WHERE r.product_id=? ORDER BY r.id DESC LIMIT 20').all(id);
    const seller = db.prepare('SELECT username, full_name FROM users WHERE id=?').get(p.shop.owner_id);
    const eligible = db.prepare(`SELECT o.id FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE o.buyer_id=? AND oi.product_id=? AND o.status='delivered' AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.order_id=o.id AND r.product_id=oi.product_id) LIMIT 1`).get(c.user.id, id);
    const image_media = db.prepare('SELECT url, media_id FROM product_images WHERE product_id=? ORDER BY position').all(id);
    const related = p.category ? db.prepare(`${SEL} WHERE ${LIVE} AND p.id<>@id AND p.category_id=(SELECT category_id FROM products WHERE id=@id) ORDER BY p.id DESC LIMIT 8`).all({ me: c.user.id, id }).map(shape) : [];
    const seller_products = db.prepare(`${SEL} WHERE ${LIVE} AND p.id<>@id AND p.shop_id=@shop ORDER BY p.id DESC LIMIT 8`).all({ me: c.user.id, id, shop: p.shop.id }).map(shape);
    const my_offer = db.prepare("SELECT id, amount_rwf, status, created_at FROM offers WHERE product_id=? AND buyer_id=? ORDER BY id DESC LIMIT 1").get(id, c.user.id) || null;
    return { product: p, related, seller_products, my_offer, images, image_media, reviews, seller, can_review_order_id: eligible ? eligible.id : null, is_owner: p.shop.owner_id === c.user.id };
  });
  route('POST', '/api/market/wishlist/:id', (c) => { const id = int(c.params.id); if (!getProduct(id, c.user.id)) throw notFound('Product not found'); db.prepare('INSERT OR IGNORE INTO wishlist(user_id,product_id) VALUES (?,?)').run(c.user.id, id); return { wished: true }; });
  route('DELETE', '/api/market/wishlist/:id', (c) => { db.prepare('DELETE FROM wishlist WHERE user_id=? AND product_id=?').run(c.user.id, int(c.params.id)); return { wished: false }; });
  route('GET', '/api/market/wishlist', (c) => ({ products: db.prepare(`${SEL} JOIN wishlist w2 ON w2.product_id=p.id AND w2.user_id=@me WHERE ${LIVE} ORDER BY w2.created_at DESC LIMIT 100`).all({ me: c.user.id }).map(shape) }));

  // chat with seller: one tap, product card attached automatically, quick questions
  const QUICK = { available: 'Hi! Is this still available?', negotiable: 'Hi! Is the price negotiable?', delivery: 'Hi! Do you deliver? How much does delivery cost?', custom: '' };
  route('POST', '/api/market/products/:id/ask', (c) => {
    on(); const id = int(c.params.id); const p = getProduct(id, c.user.id); if (!p) throw notFound('Product not found');
    if (p.shop.owner_id === c.user.id) throw bad('This is your own product.');
    const kind = QUICK[c.body.kind] !== undefined ? c.body.kind : 'custom';
    const text = kind === 'custom' ? String(c.body.body || '').trim().slice(0, 1000) : QUICK[kind];
    if (!text && !c.body.open_only) throw bad('Write a message.');
    const r = kit.sendMessageToUser(c.user, p.shop.owner_id, text, kit.productCard(id));
    notifySystem(p.shop.owner_id, 'inquiry', `${c.user.full_name} asked about "${p.title}"`, '/messages/' + r.conversation_id);
    return { conversation_id: r.conversation_id };
  });

  // ---------- shops ----------
  const slugify = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'shop';
  route('POST', '/api/market/shops', (c) => {
    on(); if (shopOf(c.user.id)) throw new HttpError(409, 'You already have a shop.');
    if (c.user.status === 'restricted') throw forbidden('Your account is restricted.');
    const name = clip(c.body.name, 40, 'Shop name'); if (name.length < 3) throw bad('Shop name is too short.');
    if (prohibited(name)) throw bad('That shop name is not allowed.');
    let slug = slugify(name); if (db.prepare('SELECT 1 FROM shops WHERE slug=?').get(slug) || ['new', 'me'].includes(slug)) slug += '-' + Math.floor(Math.random() * 9000 + 1000);
    const r = db.prepare('INSERT INTO shops(owner_id,slug,name,description,location,contact_phone) VALUES (?,?,?,?,?,?)').run(c.user.id, slug, name, String(c.body.description || '').slice(0, 500), String(c.body.location || '').slice(0, 60), String(c.body.phone || '').slice(0, 20) || null);
    if (c.user.role === 'user') db.prepare("UPDATE users SET role='seller' WHERE id=?").run(c.user.id);
    return { shop: db.prepare('SELECT * FROM shops WHERE id=?').get(Number(r.lastInsertRowid)) };
  });
  route('PATCH', '/api/market/shops/me', (c) => {
    const s = mustShop(c.user.id); const b = c.body;
    const name = b.name !== undefined ? clip(b.name, 40, 'Shop name') : s.name; if (prohibited(name)) throw bad('That shop name is not allowed.');
    const logo = b.logo_media_id !== undefined ? (b.logo_media_id ? kit.readyMedia(int(b.logo_media_id, 'media'), c.user.id, 'image').url : null) : s.logo_url;
    db.prepare('UPDATE shops SET name=?, description=?, policies=?, location=?, contact_phone=?, logo_url=? WHERE id=?').run(name,
      b.description !== undefined ? String(b.description).slice(0, 500) : s.description, b.policies !== undefined ? String(b.policies).slice(0, 1000) : s.policies,
      b.location !== undefined ? String(b.location).slice(0, 60) : s.location, b.phone !== undefined ? (String(b.phone).slice(0, 20) || null) : s.contact_phone, logo, s.id);
    return { shop: shopOf(c.user.id) };
  });
  route('GET', '/api/market/shops/:slug', (c) => {
    on(); const s = db.prepare('SELECT s.*, u.username owner_username, u.full_name owner_name FROM shops s JOIN users u ON u.id=s.owner_id WHERE s.slug=? AND s.status=\'active\'').get(c.params.slug); if (!s) throw notFound('Shop not found');
    const rate = db.prepare('SELECT ROUND(AVG(r.rating),1) avg, COUNT(*) n FROM reviews r JOIN products p ON p.id=r.product_id WHERE p.shop_id=?').get(s.id);
    const products = db.prepare(`${SEL} WHERE ${LIVE} AND p.shop_id=@sid ORDER BY p.id DESC LIMIT 60`).all({ me: c.user.id, sid: s.id }).map(shape);
    const sold = db.prepare("SELECT COUNT(*) n FROM orders WHERE shop_id=? AND status='delivered'").get(s.id).n;
    return { shop: { id: s.id, slug: s.slug, name: s.name, description: s.description, policies: s.policies, location: s.location, logo_url: s.logo_url, verified: !!s.verified, owner: { username: s.owner_username, full_name: s.owner_name }, created_at: s.created_at,
      rating: rate.avg || null, review_count: rate.n, completed_orders: sold, is_owner: s.owner_id === c.user.id }, products,
      note: 'Verified means Tokpat checked the seller\'s identity. It is not a guarantee of product quality.' };
  });

  // ---------- listings ----------
  function readProduct(b, shop, existing) {
    const title = b.title !== undefined || !existing ? clip(b.title, 120, 'Title') : existing.title; if (title.length < 3) throw bad('Title is too short.');
    const description = b.description !== undefined ? String(b.description).slice(0, 2000) : (existing ? existing.description : '');
    const price = b.price_rwf !== undefined || !existing ? Number(b.price_rwf) : existing.price_rwf; if (!Number.isInteger(price) || price < 100 || price > 1e9) throw bad('Price must be a whole number of RWF, at least 100.');
    let cmp = b.compare_at_rwf !== undefined ? (b.compare_at_rwf === '' || b.compare_at_rwf === null ? null : Number(b.compare_at_rwf)) : (existing ? existing.compare_at_rwf : null);
    if (cmp !== null && (!Number.isInteger(cmp) || cmp <= price)) throw bad('The "was" price must be higher than the price.');
    const stock = b.stock !== undefined || !existing ? Number(b.stock) : existing.stock; if (!Number.isInteger(stock) || stock < 0 || stock > 100000) throw bad('Stock must be a whole number from 0 to 100000.');
    const condition = b.condition !== undefined ? b.condition : (existing ? existing.condition : 'new'); if (!['new', 'used', 'refurbished'].includes(condition)) throw bad('Invalid condition.');
    let catId = existing ? existing.category_id : null;
    if (b.category !== undefined) { const c = db.prepare('SELECT id FROM categories WHERE slug=? AND active=1').get(String(b.category)); if (!c) throw bad('Choose a category.'); catId = c.id; } else if (!existing) throw bad('Choose a category.');
    const bad1 = prohibited(title + ' ' + description); if (bad1) throw bad(`Listings with "${bad1}" are not allowed on Tokpat.`);
    return { title, description, price, cmp, stock, condition, catId, location: b.location !== undefined ? String(b.location).slice(0, 60) : (existing ? existing.location : shop.location),
      delivery: b.delivery_info !== undefined ? String(b.delivery_info).slice(0, 300) : (existing ? existing.delivery_info : ''), brand: b.brand !== undefined ? String(b.brand).trim().slice(0, 40) : (existing ? existing.brand : ''),
      country: b.country !== undefined ? (String(b.country).trim().slice(0, 60) || 'Rwanda') : (existing ? existing.country : 'Rwanda'), place: b.place !== undefined ? String(b.place).trim().slice(0, 80) : (existing ? existing.place : '') };
  }
  function setImages(pid, uid, ids) {
    const media = ids.slice(0, 5).map((id) => kit.readyMedia(int(id, 'media'), uid, 'image'));
    db.prepare('DELETE FROM product_images WHERE product_id=?').run(pid);
    media.forEach((m, i) => db.prepare('INSERT INTO product_images(product_id,media_id,url,position) VALUES (?,?,?,?)').run(pid, m.id, m.url, i));
  }
  route('POST', '/api/market/products', (c) => {
    on(); const shop = mustShop(c.user.id);
    if (!A.rateLimit('listing:' + shop.id, 40, 86400e3)) throw new HttpError(429, 'Daily listing limit reached.');
    const d = readProduct(c.body, shop, null);
    if (db.prepare("SELECT 1 FROM products WHERE shop_id=? AND LOWER(title)=LOWER(?) AND status<>'removed'").get(shop.id, d.title)) throw new HttpError(409, 'You already have a listing with this title.');
    const r = db.prepare('INSERT INTO products(shop_id,category_id,title,description,price_rwf,compare_at_rwf,stock,condition,delivery_info,location,brand,country,place) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(shop.id, d.catId, d.title, d.description, d.price, d.cmp, d.stock, d.condition, d.delivery, d.location, d.brand, d.country, d.place);
    const pid = Number(r.lastInsertRowid); if (Array.isArray(c.body.media_ids)) setImages(pid, c.user.id, c.body.media_ids);
    return { product: getProduct(pid, c.user.id, true) };
  });
  route('PATCH', '/api/market/products/:id', (c) => {
    const shop = mustShop(c.user.id); const id = int(c.params.id); const ex = db.prepare("SELECT * FROM products WHERE id=? AND shop_id=? AND status<>'removed'").get(id, shop.id); if (!ex) throw notFound('Product not found');
    const d = readProduct(c.body, shop, ex); const status = c.body.status === 'hidden' ? 'hidden' : c.body.status === 'active' ? 'active' : ex.status;
    db.prepare('UPDATE products SET category_id=?, title=?, description=?, price_rwf=?, compare_at_rwf=?, stock=?, condition=?, delivery_info=?, location=?, brand=?, country=?, place=?, status=? WHERE id=?').run(d.catId, d.title, d.description, d.price, d.cmp, d.stock, d.condition, d.delivery, d.location, d.brand, d.country, d.place, status, id);
    if (Array.isArray(c.body.media_ids)) setImages(id, c.user.id, c.body.media_ids);
    return { product: getProduct(id, c.user.id, true) };
  });
  route('DELETE', '/api/market/products/:id', (c) => {
    const shop = mustShop(c.user.id); const r = db.prepare("UPDATE products SET status='removed' WHERE id=? AND shop_id=? AND status<>'removed'").run(int(c.params.id), shop.id);
    if (!r.changes) throw notFound('Product not found'); db.prepare('DELETE FROM cart_items WHERE product_id=?').run(int(c.params.id)); return { ok: true };
  });

  // ---------- cart ----------
  route('GET', '/api/market/cart', (c) => {
    const rows = db.prepare(`${SEL} JOIN cart_items ci ON ci.product_id=p.id AND ci.user_id=@me`).all({ me: c.user.id });
    const qtys = Object.fromEntries(db.prepare('SELECT product_id, qty FROM cart_items WHERE user_id=?').all(c.user.id).map((r) => [r.product_id, r.qty]));
    const groups = new Map();
    for (const r of rows) {
      const p = shape(r); const qty = qtys[p.id]; const g = groups.get(p.shop.id) || { shop: p.shop, items: [], total_rwf: 0, problems: [] };
      g.items.push({ product: p, qty, line_total_rwf: p.price_rwf * qty }); g.total_rwf += p.price_rwf * qty;
      if (!p.available) g.problems.push(`${p.title} is unavailable`); else if (qty > p.stock) g.problems.push(`Only ${p.stock} of ${p.title} left`);
      groups.set(p.shop.id, g);
    }
    return { groups: [...groups.values()] };
  });
  route('POST', '/api/market/cart', (c) => {
    on(); const id = int(c.body.product_id, 'product'); const qty = Math.min(99, Math.max(1, Math.floor(Number(c.body.qty) || 1)));
    const p = getProduct(id, c.user.id); if (!p) throw notFound('Product not found'); if (p.shop.owner_id === c.user.id) throw bad('You cannot buy your own product.');
    const cur = (db.prepare('SELECT qty FROM cart_items WHERE user_id=? AND product_id=?').get(c.user.id, id) || { qty: 0 }).qty;
    const next = cur + qty; if (next > p.stock) throw bad(p.stock ? `Only ${p.stock} available.` : 'Out of stock.');
    db.prepare('INSERT INTO cart_items(user_id,product_id,qty) VALUES (?,?,?) ON CONFLICT(user_id,product_id) DO UPDATE SET qty=excluded.qty').run(c.user.id, id, next);
    return { ok: true, qty: next };
  });
  route('PATCH', '/api/market/cart/:id', (c) => {
    const id = int(c.params.id); const qty = Math.floor(Number(c.body.qty)); const p = getProduct(id, c.user.id); if (!p) throw notFound('Product not found');
    if (!(qty >= 1 && qty <= Math.min(99, p.stock))) throw bad(`Quantity must be 1–${Math.min(99, p.stock)}.`);
    db.prepare('UPDATE cart_items SET qty=? WHERE user_id=? AND product_id=?').run(qty, c.user.id, id); return { ok: true };
  });
  route('DELETE', '/api/market/cart/:id', (c) => { db.prepare('DELETE FROM cart_items WHERE user_id=? AND product_id=?').run(c.user.id, int(c.params.id)); return { ok: true }; });

  // ---------- orders ----------
  const restock = (orderId) => db.prepare('UPDATE products SET stock = stock + (SELECT qty FROM order_items oi WHERE oi.order_id=? AND oi.product_id=products.id) WHERE id IN (SELECT product_id FROM order_items WHERE order_id=?)').run(orderId, orderId);
  function shapeOrder(o, me) {
    const items = db.prepare('SELECT product_id, title, price_rwf, qty, (SELECT url FROM product_images i WHERE i.product_id=order_items.product_id ORDER BY position LIMIT 1) image FROM order_items WHERE order_id=?').all(o.id);
    const shop = db.prepare('SELECT s.name, s.slug, s.owner_id, u.username owner_username FROM shops s JOIN users u ON u.id=s.owner_id WHERE s.id=?').get(o.shop_id);
    const buyer = db.prepare('SELECT username, full_name FROM users WHERE id=?').get(o.buyer_id);
    const pay = db.prepare("SELECT id, status, provider FROM payments WHERE purpose='order' AND ref_id=? ORDER BY created_at DESC LIMIT 1").get(o.id);
    const isBuyer = o.buyer_id === me; const returnOk = o.status === 'delivered' && o.delivered_at && o.delivered_at > kit.now() - 7 * 86400;
    return { id: o.id, status: o.status, total_rwf: o.total_rwf, items, shop: { name: shop.name, slug: shop.slug, owner_username: shop.owner_username }, buyer, delivery_address: o.delivery_address, contact_phone: o.contact_phone,
      tracking_note: o.tracking_note, seller_note: o.seller_note, created_at: o.created_at, updated_at: o.updated_at, delivered_at: o.delivered_at, payment: pay || null,
      escrow: kit.escrow ? kit.escrow.info(o, isBuyer) : null,
      can: isBuyer ? { pay: o.status === 'accepted', cancel: ['requested', 'accepted', 'paid'].includes(o.status), confirm: ['paid', 'shipped'].includes(o.status), dispute: o.status === 'shipped' && !db.prepare('SELECT 1 FROM order_disputes WHERE order_id=?').get(o.id), withdraw_dispute: !!db.prepare("SELECT 1 FROM order_disputes WHERE order_id=? AND status='open'").get(o.id), return: returnOk, review: o.status === 'delivered' }
        : { accept: o.status === 'requested', reject: o.status === 'requested', ship: o.status === 'paid', complete: ['paid', 'shipped'].includes(o.status), cancel_paid: o.status === 'paid', reply_dispute: !!db.prepare("SELECT 1 FROM order_disputes WHERE order_id=? AND status='open'").get(o.id), decide_return: o.status === 'refund_requested' } };
  }
  const orderFor = (id, me) => { const o = db.prepare('SELECT o.*, s.owner_id FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=?').get(id); if (!o || (o.buyer_id !== me && o.owner_id !== me)) throw notFound('Order not found'); return o; };
  route('POST', '/api/market/checkout', (c) => {
    on(); const shopId = int(c.body.shop_id, 'shop'); const address = clip(c.body.address, 300, 'Delivery address'); const num = kit.msisdn(c.body.phone); if (!num) throw bad('Enter a valid contact phone number.');
    if (!A.rateLimit('checkout:' + c.user.id, 20, 3600e3)) throw new HttpError(429, 'Too many orders. Try again later.');
    db.exec('BEGIN');
    try {
      const items = db.prepare(`SELECT p.id, p.title, p.price_rwf, p.stock, ci.qty, s.owner_id FROM cart_items ci JOIN products p ON p.id=ci.product_id JOIN shops s ON s.id=p.shop_id WHERE ci.user_id=? AND p.shop_id=? AND p.status='active' AND s.status='active'`).all(c.user.id, shopId);
      if (!items.length) throw bad('Your cart has nothing from this shop.');
      for (const it of items) { if (it.owner_id === c.user.id) throw bad('You cannot buy your own product.'); if (it.qty > it.stock) throw new HttpError(409, `Only ${it.stock} of "${it.title}" left in stock.`); }
      const total = items.reduce((a, it) => a + it.price_rwf * it.qty, 0);
      const r = db.prepare('INSERT INTO orders(buyer_id,shop_id,total_rwf,delivery_address,contact_phone) VALUES (?,?,?,?,?)').run(c.user.id, shopId, total, address + (c.body.note ? '\nNote: ' + String(c.body.note).slice(0, 200) : ''), '0' + num.national);
      const oid = Number(r.lastInsertRowid);
      for (const it of items) { db.prepare('INSERT INTO order_items(order_id,product_id,title,price_rwf,qty) VALUES (?,?,?,?,?)').run(oid, it.id, it.title, it.price_rwf, it.qty); db.prepare('UPDATE products SET stock=stock-? WHERE id=?').run(it.qty, it.id); }
      db.prepare('DELETE FROM cart_items WHERE user_id=? AND product_id IN (SELECT id FROM products WHERE shop_id=?)').run(c.user.id, shopId);
      db.exec('COMMIT');
      notifySystem(items[0].owner_id, 'order_request', `New purchase request #${oid} from ${c.user.full_name} (RWF ${total.toLocaleString('en-US')})`, '/sell');
      return { order: shapeOrder(db.prepare('SELECT * FROM orders WHERE id=?').get(oid), c.user.id) };
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  });
  route('GET', '/api/market/orders', (c) => ({ orders: db.prepare('SELECT * FROM orders WHERE buyer_id=? ORDER BY id DESC LIMIT 100').all(c.user.id).map((o) => shapeOrder(o, c.user.id)) }));
  route('GET', '/api/market/seller/orders', (c) => { const s = mustShop(c.user.id); return { orders: db.prepare('SELECT * FROM orders WHERE shop_id=? ORDER BY id DESC LIMIT 200').all(s.id).map((o) => shapeOrder(o, c.user.id)) }; });
  route('GET', '/api/market/orders/:id', (c) => ({ order: shapeOrder(orderFor(int(c.params.id), c.user.id), c.user.id) }));
  const setStatus = (id, status, extra = {}) => db.prepare('UPDATE orders SET status=?, updated_at=unixepoch(), tracking_note=COALESCE(?, tracking_note), seller_note=COALESCE(?, seller_note), delivered_at=COALESCE(?, delivered_at) WHERE id=?').run(status, extra.tracking || null, extra.note || null, extra.delivered || null, id);
  const sellerOrder = (c) => { const o = orderFor(int(c.params.id), c.user.id); if (o.owner_id !== c.user.id) throw forbidden('Only the seller can do this.'); return o; };
  const buyerOrder = (c) => { const o = orderFor(int(c.params.id), c.user.id); if (o.buyer_id !== c.user.id) throw forbidden('Only the buyer can do this.'); return o; };
  const refundNow = (o, reason) => db.prepare('INSERT OR IGNORE INTO refunds(source,source_id,user_id,amount_rwf,reason) VALUES (?,?,?,?,?)').run('order', o.id, o.buyer_id, o.total_rwf, reason);
  route('POST', '/api/market/orders/:id/accept', (c) => { const o = sellerOrder(c); if (o.status !== 'requested') throw bad('This request was already answered.');
    setStatus(o.id, 'accepted', { note: String(c.body.note || '').slice(0, 300) || null }); notifySystem(o.buyer_id, 'order_accepted', `Order #${o.id} was accepted. Pay with MTN MoMo or Airtel Money to confirm it.`, '/orders'); return { ok: true }; });
  route('POST', '/api/market/orders/:id/reject', (c) => { const o = sellerOrder(c); if (o.status !== 'requested') throw bad('This request was already answered.');
    db.exec('BEGIN'); try { restock(o.id); setStatus(o.id, 'rejected', { note: String(c.body.note || '').slice(0, 300) || null }); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    notifySystem(o.buyer_id, 'order_rejected', `Order #${o.id} was declined by the seller.`, '/orders'); return { ok: true }; });
  route('POST', '/api/market/orders/:id/cancel', (c) => { const o = buyerOrder(c); if (!['requested', 'accepted', 'paid'].includes(o.status)) throw bad('This order can no longer be cancelled.');
    db.exec('BEGIN'); try { restock(o.id); setStatus(o.id, 'cancelled'); if (o.status === 'paid') refundNow(o, 'Cancelled by buyer before shipping'); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    notifySystem(o.owner_id, 'order_cancelled', `Order #${o.id} was cancelled by the buyer.`, '/sell');
    return { ok: true, refund_pending: o.status === 'paid' }; });
  route('POST', '/api/market/orders/:id/ship', (c) => { const o = sellerOrder(c); if (o.status !== 'paid') throw bad('Only paid orders can be shipped.');
    setStatus(o.id, 'shipped', { tracking: String(c.body.note || '').slice(0, 300) || 'Shipped' }); db.prepare('UPDATE order_trust SET auto_release_at=? WHERE order_id=?').run(kit.now() + settingNum('order_confirm_days', 5) * 86400, kit.escrow.ensure(o).order_id); notifySystem(o.buyer_id, 'order_shipped', `Order #${o.id} is on its way. Your payment is held safely: give the delivery code only when you have the goods, and confirm or report a problem within ${settingNum('order_confirm_days', 5)} days.`, '/orders'); return { ok: true }; });
  route('POST', '/api/market/orders/:id/confirm', (c) => { const o = buyerOrder(c); if (!['paid', 'shipped'].includes(o.status)) throw bad('Only paid orders can be confirmed.');
    if (!kit.escrow.release(o, 'buyer')) throw bad('This order was already completed.'); return { ok: true }; });
  route('POST', '/api/market/orders/:id/return', (c) => { const o = buyerOrder(c); if (o.status !== 'delivered' || !o.delivered_at || o.delivered_at < kit.now() - 7 * 86400) throw bad('Returns can be requested within 7 days of delivery.');
    setStatus(o.id, 'refund_requested', { note: String(clip(c.body.reason, 300, 'Reason')) }); notifySystem(o.owner_id, 'return_request', `Return requested for order #${o.id}`, '/sell'); return { ok: true }; });
  route('POST', '/api/market/orders/:id/return-decision', (c) => { const o = sellerOrder(c); if (o.status !== 'refund_requested') throw bad('There is no return request.');
    if (c.body.approve === true) {
      db.exec('BEGIN'); try { setStatus(o.id, 'refunded'); refundNow(o, 'Return approved by seller'); const fee = Math.floor(o.total_rwf * settingNum('marketplace_fee_percent', 0) / 100);
        kit.creditWallet(o.owner_id, 'adjustment', -(o.total_rwf - fee), 'refund:' + o.id, `Refund: order #${o.id}`); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      notifySystem(o.buyer_id, 'refund', `Your return for order #${o.id} was approved. The refund will be sent to your mobile-money account.`, '/orders');
    } else { setStatus(o.id, 'delivered', { note: String(c.body.note || '').slice(0, 300) || 'Return declined' }); notifySystem(o.buyer_id, 'refund', `Your return request for order #${o.id} was declined. You can contact support.`, '/orders'); }
    return { ok: true }; });
  route('POST', '/api/market/products/:id/reviews', (c) => {
    const pid = int(c.params.id); const oid = int(c.body.order_id, 'order'); const rating = Number(c.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('Rating must be 1 to 5.');
    const ok = db.prepare("SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE o.id=? AND o.buyer_id=? AND o.status='delivered' AND oi.product_id=?").get(oid, c.user.id, pid);
    if (!ok) throw forbidden('Only buyers with a delivered order can review this product.');
    try { db.prepare('INSERT INTO reviews(product_id,order_id,buyer_id,rating,body) VALUES (?,?,?,?,?)').run(pid, oid, c.user.id, rating, String(c.body.body || '').trim().slice(0, 600)); }
    catch { throw new HttpError(409, 'You already reviewed this purchase.'); }
    return { ok: true };
  });

  // order payment (MTN MoMo / Airtel Money) — amount always comes from the database
  kit.payables.order = {
    resolve(user, id) { const o = db.prepare("SELECT * FROM orders WHERE id=? AND buyer_id=? AND status='accepted'").get(id, user.id); if (!o) throw bad('This order cannot be paid right now.'); return { amount_rwf: o.total_rwf, description: 'Tokpat order ' + id }; },
    onSuccess(p) { const o = db.prepare('SELECT o.*, s.owner_id FROM orders o JOIN shops s ON s.id=o.shop_id WHERE o.id=?').get(p.ref_id); if (!o) return;
      if (o.status === 'accepted') { setStatus(o.id, 'paid'); kit.escrow.ensure(o); notifySystem(o.owner_id, 'order_paid', `Order #${o.id} was paid and the money is held safely until delivery. Please ship it within ${settingNum('order_ship_days', 5)} days.`, '/sell'); notifySystem(o.buyer_id, 'order_paid', `Payment received for order #${o.id}.`, '/orders'); }
      else { refundNow(o, 'Payment arrived after the order was closed'); } },
    onFail() {},
  };
  setInterval(() => { // expire unanswered requests and unpaid acceptances; return reserved stock
    const reqH = settingNum('request_expiry_hours', 72); const payH = settingNum('unpaid_order_hours', 24);
    const stale = db.prepare("SELECT * FROM orders WHERE (status='requested' AND created_at < unixepoch() - ?*3600) OR (status='accepted' AND updated_at < unixepoch() - ?*3600)").all(reqH, payH);
    for (const o of stale) {
      if (db.prepare("SELECT 1 FROM payments WHERE purpose='order' AND ref_id=? AND status='pending'").get(o.id)) continue;
      db.exec('BEGIN'); try { restock(o.id); setStatus(o.id, 'cancelled', { note: 'Expired' }); db.exec('COMMIT'); notifySystem(o.buyer_id, 'order_cancelled', `Order #${o.id} expired and was cancelled.`, '/orders'); } catch { db.exec('ROLLBACK'); }
    }
  }, 60e3).unref();

  // ---------- seller dashboard ----------
  route('GET', '/api/market/seller', (c) => {
    const shop = shopOf(c.user.id); if (!shop) return { shop: null };
    const byStatus = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM orders WHERE shop_id=? GROUP BY status').all(shop.id).map((r) => [r.status, r.n]));
    const revenue = db.prepare("SELECT COALESCE(SUM(total_rwf),0) n FROM orders WHERE shop_id=? AND status IN ('paid','shipped','delivered')").get(shop.id).n;
    const products = db.prepare(`SELECT p.id, p.title, p.price_rwf, p.stock, p.status, p.views, p.location, (SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY position LIMIT 1) image,
      (SELECT COUNT(*) FROM wishlist w WHERE w.product_id=p.id) saves, COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.product_id=p.id AND o.status IN ('paid','shipped','delivered')),0) sold,
      (SELECT ROUND(AVG(rating),1) FROM reviews r WHERE r.product_id=p.id) rating, p.category_id, p.condition
      FROM products p WHERE p.shop_id=? AND p.status<>'removed' ORDER BY p.id DESC LIMIT 200`).all(shop.id);
    const inquiries = db.prepare(`SELECT m.id, m.body, m.created_at, m.conversation_id, u.username, u.full_name, json_extract(m.attachment,'$.id') product_id, json_extract(m.attachment,'$.title') product_title
      FROM messages m JOIN users u ON u.id=m.sender_id WHERE json_extract(m.attachment,'$.kind')='product' AND json_extract(m.attachment,'$.seller_id')=? AND m.sender_id<>? ORDER BY m.id DESC LIMIT 30`).all(c.user.id, c.user.id);
    return { shop, stats: { orders_by_status: byStatus, revenue_rwf: revenue, active_products: products.filter((p) => p.status === 'active').length, low_stock: products.filter((p) => p.status === 'active' && p.stock <= 3).length }, products, inquiries };
  });

  // ---------- admin ----------
  route('GET', '/api/tc/market', { admin: true }, () => ({
    shops: db.prepare(`SELECT s.id, s.name, s.slug, s.verified, s.status, s.created_at, u.username, (SELECT COUNT(*) FROM products p WHERE p.shop_id=s.id AND p.status='active') products, (SELECT COUNT(*) FROM orders o WHERE o.shop_id=s.id) orders FROM shops s JOIN users u ON u.id=s.owner_id ORDER BY s.id DESC LIMIT 100`).all(),
    products: db.prepare('SELECT p.id, p.title, p.price_rwf, p.status, p.featured, s.name shop FROM products p JOIN shops s ON s.id=p.shop_id ORDER BY p.id DESC LIMIT 100').all(),
    orders: db.prepare('SELECT o.id, o.status, o.total_rwf, o.created_at, s.name shop, u.username buyer FROM orders o JOIN shops s ON s.id=o.shop_id JOIN users u ON u.id=o.buyer_id ORDER BY o.id DESC LIMIT 100').all(),
    refunds: db.prepare('SELECT r.id, r.source, r.source_id, r.amount_rwf, r.reason, r.status, r.reference, r.created_at, u.username FROM refunds r JOIN users u ON u.id=r.user_id ORDER BY (r.status=\'pending\') DESC, r.id DESC LIMIT 100').all(),
    categories: db.prepare('SELECT id, slug, name, icon, parent_id, active FROM categories ORDER BY sort').all() }));
  route('POST', '/api/tc/shops/:id/verify', { admin: true }, (c) => { const id = int(c.params.id); const s = db.prepare('SELECT name FROM shops WHERE id=?').get(id); if (!s) throw notFound('Shop not found');
    db.prepare('UPDATE shops SET verified=? WHERE id=?').run(c.body.verified ? 1 : 0, id); A.audit(c.admin.id, 'shop.verify', s.name, String(!!c.body.verified), c.ip); return { ok: true }; });
  route('POST', '/api/tc/shops/:id/status', { admin: true }, (c) => { const id = int(c.params.id); if (!['active', 'suspended'].includes(c.body.status)) throw bad('Invalid status.');
    if (!db.prepare('UPDATE shops SET status=? WHERE id=?').run(c.body.status, id).changes) throw notFound('Shop not found'); A.audit(c.admin.id, 'shop.status', 'shop:' + id, c.body.status, c.ip); return { ok: true }; });
  route('POST', '/api/tc/products/:id/status', { admin: true }, (c) => { const id = int(c.params.id); if (!['active', 'hidden', 'removed'].includes(c.body.status)) throw bad('Invalid status.');
    if (!db.prepare('UPDATE products SET status=? WHERE id=?').run(c.body.status, id).changes) throw notFound('Product not found'); A.audit(c.admin.id, 'product.status', 'product:' + id, c.body.status, c.ip); return { ok: true }; });
  // ---------- offers (buyer proposes a price; the seller accepts or declines; the deal is completed in chat — no price is changed automatically) ----------
  route('POST', '/api/market/products/:id/offers', (c) => {
    on(); const id = int(c.params.id); const p = getProduct(id, c.user.id); if (!p) throw notFound('Product not found'); if (p.shop.owner_id === c.user.id) throw bad('You cannot make an offer on your own product.');
    if (kit.isBlockedEitherWay(c.user.id, p.shop.owner_id)) throw forbidden('Unavailable.'); if (!p.available) throw bad('This product is not available.');
    const amount = Number(c.body.amount_rwf); if (!Number.isInteger(amount) || amount < 100) throw bad('Enter a whole amount in RWF.'); if (amount >= p.price_rwf) throw bad('Your offer must be lower than the listed price — or just buy it now.'); if (amount < p.price_rwf * 0.3) throw bad('That offer is too low (minimum is 30% of the price).');
    if (!A.rateLimit('offer:' + c.user.id, 20, 86400e3)) throw new HttpError(429, 'Offer limit reached for today.');
    if (db.prepare("SELECT 1 FROM offers WHERE product_id=? AND buyer_id=? AND status='pending'").get(id, c.user.id)) throw new HttpError(409, 'You already have a pending offer on this product.');
    const msg = String(c.body.message || '').slice(0, 300); const oid = Number(db.prepare('INSERT INTO offers(product_id,buyer_id,amount_rwf,message) VALUES (?,?,?,?)').run(id, c.user.id, amount, msg).lastInsertRowid);
    notifySystem(p.shop.owner_id, 'offer', `${c.user.full_name} offered RWF ${amount.toLocaleString('en-US')} for ${p.title}`, '/sell'); return { offer: { id: oid, amount_rwf: amount, status: 'pending' } };
  });
  route('DELETE', '/api/market/offers/:id', (c) => { const o = db.prepare("SELECT * FROM offers WHERE id=? AND buyer_id=? AND status='pending'").get(int(c.params.id), c.user.id); if (!o) throw notFound('Offer not found'); db.prepare("UPDATE offers SET status='withdrawn', decided_at=unixepoch() WHERE id=?").run(o.id); return { ok: true }; });
  route('GET', '/api/market/seller/offers', (c) => { const shop = mustShop(c.user.id); return { offers: db.prepare(`SELECT o.id, o.amount_rwf, o.message, o.status, o.created_at, p.id product_id, p.title, p.price_rwf, u.username, u.full_name FROM offers o JOIN products p ON p.id=o.product_id JOIN users u ON u.id=o.buyer_id WHERE p.shop_id=? ORDER BY (o.status='pending') DESC, o.id DESC LIMIT 100`).all(shop.id) }; });
  route('POST', '/api/market/offers/:id/decision', (c) => { const shop = mustShop(c.user.id); const o = db.prepare("SELECT o.*, p.title FROM offers o JOIN products p ON p.id=o.product_id WHERE o.id=? AND p.shop_id=? AND o.status='pending'").get(int(c.params.id), shop.id); if (!o) throw notFound('Offer not found'); const act = c.body.action; if (!['accept', 'decline'].includes(act)) throw bad('Choose accept or decline.');
    db.prepare('UPDATE offers SET status=?, decided_at=unixepoch() WHERE id=?').run(act === 'accept' ? 'accepted' : 'declined', o.id);
    notifySystem(o.buyer_id, 'offer', act === 'accept' ? `Your offer of RWF ${o.amount_rwf.toLocaleString('en-US')} for ${o.title} was accepted. Message the seller to complete the deal.` : `Your offer for ${o.title} was declined.`, '/product/' + o.product_id);
    if (act === 'accept') { try { kit.sendMessageToUser(c.user, o.buyer_id, `✅ I accepted your offer of RWF ${o.amount_rwf.toLocaleString('en-US')} for "${o.title}". Let's arrange the purchase here.`); } catch { /* chat unavailable (blocked etc.) – notification already sent */ } } return { ok: true }; });
  route('POST', '/api/tc/products/:id/featured', { admin: true }, (c) => { const id = int(c.params.id); if (!db.prepare('UPDATE products SET featured=? WHERE id=?').run(c.body.featured ? 1 : 0, id).changes) throw notFound('Product not found'); A.audit(c.admin.id, 'product.featured', 'product:' + id, String(!!c.body.featured), c.ip); return { ok: true }; });
  route('POST', '/api/tc/categories', { admin: true }, (c) => { const name = clip(c.body.name, 40, 'Name'); const slug = slugify(name);
    let parent = null; if (c.body.parent) { parent = db.prepare('SELECT id, parent_id FROM categories WHERE slug=?').get(String(c.body.parent)); if (!parent) throw bad('Main category not found.'); if (parent.parent_id) throw bad('Subcategories can only go one level deep.'); }
    db.prepare('INSERT INTO categories(slug,name,icon,parent_id,sort) VALUES (?,?,?,?,(SELECT COALESCE(MAX(sort),0)+1 FROM categories)) ON CONFLICT(slug) DO UPDATE SET name=excluded.name, icon=CASE WHEN excluded.icon<>\'\' THEN excluded.icon ELSE icon END, active=1').run(slug, name, String(c.body.icon || '').slice(0, 8), parent ? parent.id : null); A.audit(c.admin.id, 'category.upsert', slug, null, c.ip); return { ok: true }; });
  route('POST', '/api/tc/categories/:id/active', { admin: true }, (c) => { db.prepare('UPDATE categories SET active=? WHERE id=?').run(c.body.active ? 1 : 0, int(c.params.id)); A.audit(c.admin.id, 'category.active', 'cat:' + c.params.id, String(!!c.body.active), c.ip); return { ok: true }; });
  route('POST', '/api/tc/refunds/:id/process', { admin: true }, (c) => { const id = int(c.params.id); const r = db.prepare('SELECT * FROM refunds WHERE id=?').get(id); if (!r) throw notFound('Refund not found'); if (r.status !== 'pending') throw bad('Already processed.');
    const ref = String(c.body.reference || '').trim().slice(0, 80); if (!ref) throw bad('Enter the mobile-money reference you refunded with.');
    db.prepare("UPDATE refunds SET status='processed', reference=?, processed_at=unixepoch() WHERE id=?").run(ref, id); if (kit.fin_refundProcessed) kit.fin_refundProcessed(r); notifySystem(r.user_id, 'refund', `A refund of RWF ${r.amount_rwf.toLocaleString('en-US')} was sent (ref ${ref}).`, '/orders'); A.audit(c.admin.id, 'refund.processed', 'refund:' + id, ref, c.ip); return { ok: true }; });
};
