'use strict';
// Appearance: 10 built-in themes, custom accent colours with live preview, backgrounds (default / solid / gradient / image),
// reset, system-theme support. Also: Creator Studio, Privacy Center and Help & Support pages.
(function () {
  const { h, icon, toast, avatar, state } = TC;
  const page = TC.addPage; const err = (e) => toast(e.message);
  const THEMES = [
    ['topchat-dark', 'Tokpat Dark', '#08090D', '#8B5CF6', '#38BDF8'], ['topchat-light', 'Tokpat Light', '#F6F5FB', '#7C3AED', '#0284C7'], ['midnight', 'Midnight', '#050816', '#6366F1', '#22D3EE'],
    ['purple', 'Purple', '#120A1F', '#A855F7', '#E879F9'], ['ocean', 'Ocean Blue', '#06121F', '#0EA5E9', '#38BDF8'], ['lavender', 'Lavender', '#F3EFFE', '#8B5CF6', '#A78BFA'],
    ['graphite', 'Graphite', '#121212', '#9CA3AF', '#E5E7EB'], ['emerald', 'Emerald', '#06140F', '#10B981', '#34D399'], ['rose', 'Rose', '#1A0A12', '#F43F5E', '#FB7185'], ['sunset', 'Sunset', '#1A0E0A', '#F97316', '#FBBF24'],
  ];
  const LIGHT = new Set(['topchat-light', 'lavender']);
  const BG_GRADS = [['#8B5CF6', '#38BDF8'], ['#F43F5E', '#F97316'], ['#10B981', '#0EA5E9'], ['#6366F1', '#EC4899'], ['#0F172A', '#4C1D95'], ['#FBBF24', '#F43F5E']];
  const SOLIDS = ['#08090D', '#0F172A', '#1E1B4B', '#022C22', '#3B0764', '#F6F5FB', '#FFFFFF', '#FEF3C7'];
  const hexOK = (v) => /^#[0-9a-fA-F]{6}$/.test(v || '');
  const mix = (hex, pct, to) => { const n = parseInt(hex.slice(1), 16); const r = [n >> 16, (n >> 8) & 255, n & 255]; const t = to === 'white' ? 255 : 0; return '#' + r.map((c) => Math.round(c + (t - c) * pct).toString(16).padStart(2, '0')).join(''); };
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); };
  const onColor = (bg) => (lum(bg) > 0.45 ? '#111827' : '#FFFFFF'); // readable text on custom colours

  // Pointer-reactive backgrounds: update CSS variables (throttled, off when reduced-motion / lite mode / not selected)
  let ptr = null, raf = 0;
  TC.bgPointer = (cat) => {
    const root = document.documentElement;
    if (!cat || matchMedia('(prefers-reduced-motion: reduce)').matches || root.classList.contains('lite')) { if (ptr) { removeEventListener('pointermove', ptr); ptr = null; } ['--mx', '--my', '--px', '--py'].forEach((k) => root.style.removeProperty(k)); return; }
    if (ptr) return;
    ptr = (e) => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const x = e.clientX / innerWidth, y = e.clientY / innerHeight; root.style.setProperty('--mx', (x * 100).toFixed(1) + '%'); root.style.setProperty('--my', (y * 100).toFixed(1) + '%'); root.style.setProperty('--px', ((0.5 - x) * 30).toFixed(1) + 'px'); root.style.setProperty('--py', ((0.5 - y) * 30).toFixed(1) + 'px'); }); };
    addEventListener('pointermove', ptr, { passive: true });
  };

  // Applies appearance to the whole document (every authenticated page shares this one stylesheet, so pages can never disagree).
  TC.applyAppearance = (a, prefs) => {
    const root = document.documentElement; a = a || {}; prefs = prefs || {};
    let id = a.theme_id || null; const sys = prefs.theme === 'system' || id === 'system';
    if (sys) id = window.matchMedia('(prefers-color-scheme: light)').matches ? 'topchat-light' : 'topchat-dark';
    if (!id) id = (prefs.theme === 'light' ? 'topchat-light' : 'topchat-dark');
    root.dataset.themeId = id; root.dataset.theme = LIGHT.has(id) ? 'light' : 'dark';
    const set = (k, v) => (v ? root.style.setProperty(k, v) : root.style.removeProperty(k));
    set('--accent', hexOK(a.accent) ? a.accent : null); set('--accent2', hexOK(a.accent2) ? a.accent2 : null); set('--blue', hexOK(a.highlight) ? a.highlight : null);
    set('--btn', hexOK(a.button_color) ? a.button_color : null); set('--btn-text', hexOK(a.button_color) ? onColor(a.button_color) : null);
    set('--nav-active', hexOK(a.nav_color) ? a.nav_color : null);
    if (hexOK(a.accent)) { set('--lav', LIGHT.has(id) ? mix(a.accent, 0.35, 'black') : mix(a.accent, 0.45, 'white')); }
    const bk = prefs.bg_kind || 'default'; const bv = prefs.bg_value || '';
    root.dataset.bg = bk === 'preset' ? bv : ['image', 'solid', 'gradient'].includes(bk) ? bk : 'default';
    root.style.removeProperty('--bg-image'); root.style.removeProperty('--bg-solid'); root.style.removeProperty('--bg-grad');
    if (bk === 'image' && /^https:\/\//.test(bv)) root.style.setProperty('--bg-image', 'url("' + encodeURI(bv) + '")');
    if (bk === 'solid' && hexOK(bv)) root.style.setProperty('--bg-solid', bv);
    if (bk === 'gradient') { const [c1, c2, ang] = bv.split(','); if (hexOK(c1) && hexOK(c2)) root.style.setProperty('--bg-grad', `linear-gradient(${Number(ang) || 135}deg, ${c1}, ${c2})`); }
    const setv = (k, v) => (v ? root.style.setProperty(k, v) : root.style.removeProperty(k));
    setv('--tint', hexOK(a.bg_tint) ? a.bg_tint : null); setv('--tint2', hexOK(a.bg_tint2) ? a.bg_tint2 : null);
    const bi = Number(a.bg_intensity); if (bi >= 20 && bi < 100) root.style.setProperty('--bg-int', String(bi / 100)); else root.style.removeProperty('--bg-int');
    if (a.bg_motion === 0 || a.bg_motion === false) root.dataset.motion = 'off'; else delete root.dataset.motion;
    if (bk === 'device') { let d = ''; try { d = localStorage.getItem('tc_bg_device') || ''; } catch { /* */ } if (/^data:image\/(jpeg|png|webp);base64,/.test(d)) { root.dataset.bg = 'image'; root.style.setProperty('--bg-image', 'url("' + d + '")'); } else root.dataset.bg = 'default'; }
    const cat = window.TC_BG && window.TC_BG.get(root.dataset.bg); TC.bgPointer(cat && cat.pointer ? cat : null);
    const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#08090D';
    try { localStorage.setItem('tc_theme', root.dataset.theme); localStorage.setItem('tc_theme_id', id); if (hexOK(a.accent)) localStorage.setItem('tc_accent', a.accent); else localStorage.removeItem('tc_accent'); } catch { /* storage may be blocked */ }
  };
  // Replace the old applyPrefs so everything (theme toggle, background picker, login) flows through one path.
  const oldApply = TC.applyPrefs;
  TC.applyPrefs = (override) => { const me = TC.state.me; if (!me) return oldApply && oldApply(); const pr = override || me.prefs; document.documentElement.classList.toggle('lite', !!(me.prefs && me.prefs.data_saver)); TC.applyAppearance(me.appearance, pr); };
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (TC.state.me) TC.applyPrefs(); });
  // Pre-paint: avoid a flash of the wrong theme before /api/me answers.
  try { const t = localStorage.getItem('tc_theme_id'); if (t) { document.documentElement.dataset.themeId = t; document.documentElement.dataset.theme = LIGHT.has(t) ? 'light' : 'dark'; } const ac = localStorage.getItem('tc_accent'); if (hexOK(ac)) document.documentElement.style.setProperty('--accent', ac); } catch { /* ignore */ }

  const oldSet = TC.setPref;
  TC.setPref = async (patch) => { // the quick dark/light toggle must also move the chosen theme, otherwise theme_id would override it
    if (patch && (patch.theme === 'light' || patch.theme === 'dark') && TC.state.me) { const id = patch.theme === 'light' ? 'topchat-light' : 'topchat-dark'; TC.state.me.appearance = { ...(TC.state.me.appearance || {}), theme_id: id }; TC.api.put('/api/me/appearance', { theme_id: id }).catch(() => {}); }
    return oldSet(patch);
  };

  // ---------- /appearance ----------
  page(/^\/appearance$/, { auth: true, title: 'Appearance' }, (main) => {
    const me = state.me; let ap = { ...(me.appearance || {}) }; let pf = { ...me.prefs };
    const preview = h('div', { class: 'ap-preview' });
    const paintPreview = () => { // live preview uses the same CSS variables, scoped to the preview card
      const id = ap.theme_id || 'topchat-dark'; const th = THEMES.find((t) => t[0] === id) || THEMES[0];
      preview.dataset.themeId = id; preview.style.setProperty('--accent', ap.accent || th[3]); preview.style.setProperty('--accent2', ap.accent2 || ap.accent || th[3]); preview.style.setProperty('--blue', ap.highlight || th[4]);
      preview.style.setProperty('--btn', ap.button_color || ''); preview.style.setProperty('--nav-active', ap.nav_color || ap.accent || th[3]);
      preview.replaceChildren(h('div', { class: 'pv-side' }, ['home', 'message', 'bell'].map((i, k) => h('span', { class: 'pv-i' + (k === 0 ? ' on' : '') }, icon(i)))),
        h('div', { class: 'pv-main' }, h('div', { class: 'pv-card' }, h('div', { class: 'row' }, avatar(me, 'sm'), h('b', {}, me.username)), h('p', { class: 'muted small' }, 'This is how posts, buttons and links will look.'), h('div', { class: 'row' }, h('button', { class: 'btn primary sm', type: 'button' }, 'Button'), h('a', { class: 'pv-link' }, 'A link')))));
    };
    const save = async (patch) => {
      Object.assign(ap, patch); paintPreview(); state.me.appearance = { ...ap }; TC.applyPrefs();
      try { const r = await TC.api.put('/api/me/appearance', patch); state.me.appearance = r.appearance; } catch (e) { err(e); }
    };
    const savePref = async (patch) => { Object.assign(pf, patch); state.me.prefs = { ...state.me.prefs, ...patch }; TC.applyPrefs(); try { const r = await TC.api.patch('/api/me/prefs', patch); state.me = r.user; } catch (e) { err(e); } drawBg(); };

    const grid = h('div', { class: 'themegrid', role: 'radiogroup', 'aria-label': 'Theme' });
    const drawThemes = () => grid.replaceChildren(h('button', { class: 'theme sys' + ((ap.theme_id || '') === 'system' ? ' on' : ''), role: 'radio', 'aria-checked': String(ap.theme_id === 'system'), type: 'button', onclick: () => { save({ theme_id: 'system' }); pf.theme = 'system'; savePref({ theme: 'system' }); drawThemes(); } }, h('span', { class: 'sw', style: 'background:linear-gradient(90deg,#08090D 50%,#F6F5FB 50%)' }), h('span', {}, 'Match device')),
      ...THEMES.map(([id, name, bg, a1, a2]) => h('button', { class: 'theme' + ((ap.theme_id || 'topchat-dark') === id ? ' on' : ''), role: 'radio', 'aria-checked': String((ap.theme_id || 'topchat-dark') === id), type: 'button', onclick: () => { pf.theme = LIGHT.has(id) ? 'light' : 'dark'; savePref({ theme: pf.theme }); save({ theme_id: id }); drawThemes(); } },
        h('span', { class: 'sw', style: `background:linear-gradient(135deg,${bg} 45%,${a1} 45% 72%,${a2} 72%)` }), h('span', {}, name))));
    const color = (key, label, def) => { const inp = h('input', { type: 'color', value: ap[key] || def, 'aria-label': label, oninput: () => { ap[key] = inp.value; paintPreview(); }, onchange: () => save({ [key]: inp.value }) });
      return h('div', { class: 'colorrow' }, h('label', {}, label), h('div', { class: 'row' }, inp, h('button', { class: 'btn sm', type: 'button', onclick: () => { save({ [key]: null }); inp.value = def; } }, 'Default'))); };
    const th0 = () => THEMES.find((t) => t[0] === (ap.theme_id || 'topchat-dark')) || THEMES[0];

    const bgBox = h('div', {}); let bgMsg = h('div', { class: 'err', role: 'alert' });
    const shrink = (file) => new Promise((res, rej) => { const url = URL.createObjectURL(file); const im = new Image(); im.onload = () => { const k = Math.min(1, 1600 / Math.max(im.width, im.height)); const cv = document.createElement('canvas'); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); let q = 0.8, d = cv.toDataURL('image/jpeg', q); while (d.length > 1.4e6 && q > 0.3) { q -= 0.1; d = cv.toDataURL('image/jpeg', q); } res(d); }; im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a readable image.')); }; im.src = url; });
    function drawBg() {
      const BG = window.TC_BG; const cur = { kind: pf.bg_kind || 'default', value: pf.bg_value || '' };
      let sel = { ...cur }; let cat = (cur.kind === 'preset' && BG.get(cur.value) && BG.get(cur.value).cat) || (cur.kind === 'solid' || cur.kind === 'gradient' ? 'Colours' : cur.kind === 'image' || cur.kind === 'device' ? 'Upload' : 'Art');
      const root = document.documentElement; const remember = () => ({ bg: root.dataset.bg, img: root.style.getPropertyValue('--bg-image'), sol: root.style.getPropertyValue('--bg-solid'), grad: root.style.getPropertyValue('--bg-grad') });
      const preview = (kind, value) => { const p = { ...(state.me.prefs || {}), bg_kind: kind, bg_value: value }; TC.applyPrefs(p); };
      const same = () => sel.kind === cur.kind && sel.value === cur.value;
      const tileOf = (x) => { const on = sel.kind === 'preset' && sel.value === x.id;
        return h('button', { class: 'tile' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), 'aria-label': x.name + ' background', title: x.name, onclick: () => { sel = { kind: 'preset', value: x.id }; preview('preset', x.id); render(); } },
          h('i', { style: `background:${x.css};${x.anim ? 'animation:' + x.anim : ''}` }), x.cat === 'Interactive' ? h('em', { class: 'live' }, x.pointer ? 'Reacts to mouse' : 'Animated') : null, h('span', {}, x.name), h('b', { class: 'ck' }, icon('check'))); };
      const solidTile = (c) => { const on = sel.kind === 'solid' && sel.value === c; return h('button', { class: 'tile' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), 'aria-label': 'Colour ' + c, title: c, onclick: () => { sel = { kind: 'solid', value: c }; preview('solid', c); render(); } }, h('i', { style: 'background:' + c }), h('b', { class: 'ck' }, icon('check'))); };
      const gradTile = ([a1, b1]) => { const v = a1 + ',' + b1 + ',135'; const on = sel.kind === 'gradient' && sel.value === v; return h('button', { class: 'tile' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), 'aria-label': 'Gradient ' + a1 + ' to ' + b1, onclick: () => { sel = { kind: 'gradient', value: v }; preview('gradient', v); render(); } }, h('i', { style: `background:linear-gradient(135deg,${a1},${b1})` }), h('b', { class: 'ck' }, icon('check'))); };
      const custom = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(sel.value) && sel.kind === 'solid' ? sel.value : '#6d28d9', 'aria-label': 'Pick any colour', oninput: () => { sel = { kind: 'solid', value: custom.value }; preview('solid', custom.value); }, onchange: render });
      function body() {
        if (cat === 'Colours') return h('div', {}, h('div', { class: 'tiles' }, SOLIDS.map(solidTile)), h('h4', {}, 'Gradients'), h('div', { class: 'tiles' }, BG_GRADS.map(gradTile)), h('h4', {}, 'Custom colour'), h('div', { class: 'row' }, custom, h('span', { class: 'muted small' }, 'Pick any colour, then press Done.')));
        if (cat === 'Upload') return h('div', {}, h('p', { class: 'muted' }, 'Use a photo from your device (JPG, PNG or WebP). It is stored in your own storage and only you can change it.'), h('button', { class: 'btn', type: 'button', onclick: async () => { bgMsg.textContent = ''; const cfg = await TC.config(); if (!cfg.uploads) { bgMsg.textContent = 'Image uploads need Supabase storage, which is not configured on this server yet. The built-in images above work without it.'; return; }
          const f = await TC.pickFile('image/jpeg,image/png,image/webp'); if (!f) return; try { f._maxDim = 1920; const up = await TC.upload(f, 'image'); await savePref({ bg_kind: 'image', bg_media_id: up.media_id }); toast('Background updated'); } catch (e) { bgMsg.textContent = e.message; } } }, icon('image2'), 'Upload from device'), cur.kind === 'image' ? h('p', { class: 'muted small' }, 'You are using an uploaded image.') : null,
          h('h4', {}, 'Or use an image on this device only'), h('p', { class: 'muted small' }, 'Works without any server storage. The picture stays in this browser and is not uploaded, so other devices keep their own background.'),
          h('button', { class: 'btn', type: 'button', onclick: async () => { bgMsg.textContent = ''; const f = await TC.pickFile('image/jpeg,image/png,image/webp'); if (!f) return; try { const d = await shrink(f); localStorage.setItem('tc_bg_device', d); sel = { kind: 'device', value: '' }; await savePref({ bg_kind: 'device', bg_value: '' }); toast('Background updated on this device'); } catch (e) { bgMsg.textContent = e && e.name === 'QuotaExceededError' ? 'This browser has no room to store the picture. Try a smaller one.' : (e.message || 'Could not use that picture.'); } } }, icon('image2'), 'Choose image from this device'));
        return h('div', { class: 'tiles' }, BG.list.filter((x) => x.cat === cat).map(tileOf));
      }
      function render() {
        const cats = [...BG.cats, 'Colours', 'Upload'];
        bgBox.replaceChildren(h('div', { class: 'bgpick' },
          h('p', { class: 'muted small', style: 'margin-top:0' }, 'Pick a background — the whole app previews it instantly. Press Done to keep it or Cancel to go back.'),
          h('div', { class: 'cats', role: 'tablist', 'aria-label': 'Background categories' }, h('button', { type: 'button', class: sel.kind === 'default' ? 'on' : '', onclick: () => { sel = { kind: 'default', value: '' }; preview('default', ''); render(); } }, 'Tokpat default'), cats.map((c) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(c === cat), class: c === cat ? 'on' : '', onclick: () => { cat = c; render(); } }, c))),
          body(), bgMsg,
          h('div', { class: 'bgtune' },
            (() => { const r = h('input', { type: 'range', min: 20, max: 100, step: 5, value: ap.bg_intensity || 100, 'aria-label': 'Background intensity', oninput: () => { ap.bg_intensity = Number(r.value); state.me.appearance = { ...ap }; TC.applyPrefs(); lbl.textContent = r.value + '%'; }, onchange: () => save({ bg_intensity: Number(r.value) }) }); const lbl = h('span', { class: 'muted small' }, (ap.bg_intensity || 100) + '%'); return h('label', { class: 'tune' }, h('span', {}, 'Intensity'), r, lbl); })(),
            (() => { const t = h('input', { type: 'checkbox', checked: ap.bg_motion !== 0, onchange: () => save({ bg_motion: t.checked ? 1 : 0 }) }); return h('label', { class: 'tune' }, h('span', {}, 'Animated effects'), t, h('span', { class: 'muted small' }, 'Turn off for a still background (also saves battery)')); })(),
            (() => { const c1 = h('input', { type: 'color', value: ap.bg_tint || '#8b5cf6', 'aria-label': 'Background colour 1', onchange: () => save({ bg_tint: c1.value }) }), c2 = h('input', { type: 'color', value: ap.bg_tint2 || '#38bdf8', 'aria-label': 'Background colour 2', onchange: () => save({ bg_tint2: c2.value }) }); return h('div', { class: 'tune' }, h('span', {}, 'Art colours'), c1, c2, h('button', { class: 'btn sm', type: 'button', onclick: () => { save({ bg_tint: null, bg_tint2: null }); c1.value = '#8b5cf6'; c2.value = '#38bdf8'; } }, 'Reset colours'), h('span', { class: 'muted small' }, 'Recolours Art backgrounds')); })()),
          h('div', { class: 'bgbar' }, h('span', { class: 'grow muted small' }, same() ? 'Current background' : 'Previewing — not saved yet'),
            h('button', { class: 'btn', type: 'button', disabled: same(), onclick: () => { sel = { ...cur }; preview(cur.kind, cur.value); render(); } }, 'Cancel'),
            h('button', { class: 'btn primary', type: 'button', disabled: same(), onclick: async () => { const patch = { bg_kind: sel.kind, bg_value: sel.value }; await savePref(patch); toast('Background saved'); } }, 'Done'))));
      }
      render();
    }
    const reset = h('button', { class: 'btn danger', type: 'button', onclick: async () => { if (!(await TC.confirm('Reset appearance?', 'Theme, accent colours and background go back to the Tokpat defaults.', 'Reset', true))) return; try { const r = await TC.api.del('/api/me/appearance'); ap = { ...r.appearance }; pf = { ...pf, bg_kind: 'default', bg_value: '', theme: 'dark' }; await TC.api.patch('/api/me/prefs', { theme: 'dark' }); state.me.appearance = ap; state.me.prefs = { ...state.me.prefs, ...pf }; TC.applyPrefs(); drawThemes(); drawBg(); drawColors(); paintPreview(); toast('Reset to defaults'); } catch (e) { err(e); } } }, 'Reset to default');
    const colors = h('div', {}); const drawColors = () => colors.replaceChildren(color('accent', 'Primary accent', th0()[3]), color('accent2', 'Secondary accent', th0()[3]), color('highlight', 'Highlight colour (links, rings)', th0()[4]), color('button_color', 'Button colour', th0()[3]), color('nav_color', 'Selected navigation colour', th0()[3]));
    main.append(h('div', { class: 'content' }, TC.pageHead('Appearance'), h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Live preview'), preview),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Theme'), grid), h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Custom colours'), h('p', { class: 'muted small' }, 'Pick your own accent colours. Text on buttons switches to dark or light automatically so it stays readable.'), colors),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Background'), bgBox), h('div', { style: 'margin-top:14px' }, reset)));
    drawThemes(); drawColors(); drawBg(); paintPreview();
  });

  // ---------- /creator (Creator Studio) ----------
  page(/^\/creator$/, { auth: true, title: 'Creator Studio' }, async (main) => {
    const box = h('div', { class: 'content' }, TC.pageHead('Creator Studio'), TC.skeleton(2)); main.append(box);
    try {
      const [s, m] = await Promise.all([TC.api.get('/api/me/creator-stats'), TC.api.get('/api/monetization')]);
      const stat = (l, v) => h('div', { class: 'stat' }, h('b', {}, TC.fmt.compact(v)), h('span', {}, l));
      const bar = (label, v, max) => h('div', { class: 'meter' }, h('div', { class: 'row' }, h('span', { class: 'grow' }, label), h('b', {}, TC.fmt.num(v) + ' / ' + TC.fmt.num(max))), h('div', { class: 'bar' }, h('i', { style: `width:${Math.min(100, Math.round((v / max) * 100))}%` })));
      const app = m.application;
      box.replaceChildren(TC.pageHead('Creator Studio'), h('div', { class: 'statgrid' }, stat('Posts', s.posts), stat('Followers', s.followers), stat('Likes', s.likes), stat('Comments', s.comments), stat('Reposts', s.reposts), stat('Story views', s.story_views)),
        TC.curCard ? TC.curCard() : null,
        TC.pushCard ? TC.pushCard() : null,
        h('div', { class: 'card row', style: 'margin-top:14px' }, h('div', { class: 'grow' }, h('b', {}, 'Analytics'), h('div', { class: 'muted small' }, 'Followers, views, likes, top content and ad earnings.')), TC.link('/creator/analytics', { class: 'btn primary' }, 'Open')),
        h('div', { class: 'card row', style: 'margin-top:14px' }, h('div', { class: 'grow' }, h('b', {}, 'Copyright & revenue dashboard'), h('div', { class: 'muted small' }, 'See which content is cleared, flagged or pending, and what counts toward monetization.')), TC.link('/creator/dashboard', { class: 'btn primary' }, 'Open')),
        h('div', { class: 'card', id: 'monetization', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Monetization'),
          !m.enabled ? h('p', { class: 'muted' }, 'Monetization is paused platform-wide.') : [bar('Followers', m.followers, m.min_followers), bar('Likes', m.likes, m.min_likes),
            app ? h('p', {}, 'Application status: ', h('b', {}, app.status), app.note ? ' — ' + app.note : '') : m.eligible ? h('p', { class: 'muted' }, 'You meet the requirements. Apply from your wallet; an administrator reviews every application.') : h('p', { class: 'muted' }, `You need ${TC.fmt.num(m.min_followers)} followers and ${TC.fmt.num(m.min_likes)} likes to apply.`),
            h('div', { class: 'row' }, TC.link('/wallet', { class: 'btn primary' }, icon('wallet'), m.eligible && !app ? 'Apply in Wallet' : 'Open Wallet'))]),
        h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Top posts'), s.top.length ? s.top.map((p) => TC.link('/post/' + p.id, { class: 'conv' }, h('div', { class: 'meta' }, h('div', { class: 'nm' }, (p.body || 'Photo / video post').slice(0, 70)), h('div', { class: 'pv' }, `${p.likes} likes · ${p.comments} comments`)))) : h('p', { class: 'muted' }, 'Post something to see your top content here.')),
        h('div', { class: 'row', style: 'margin-top:14px;flex-wrap:wrap' }, TC.link('/ads', { class: 'btn' }, icon('megaphone'), 'Advertising Manager'), TC.link('/sell', { class: 'btn' }, icon('tag'), 'Seller dashboard'), TC.link('/appearance', { class: 'btn' }, icon('palette'), 'Appearance')));
    } catch (e) { box.append(TC.empty('Could not load', e.message)); }
  });

  // ---------- /privacy-center ----------
  page(/^\/privacy-center$/, { auth: true, title: 'Privacy Center' }, async (main) => {
    const box = h('div', { class: 'content' }, TC.pageHead('Privacy Center'), TC.skeleton(2)); main.append(box);
    try {
      let mp = await TC.api.get('/api/me/messaging'); const bl = await TC.api.get('/api/me/blocked'); const hid = await TC.api.get('/api/me/story-hidden');
      const patch = async (p) => { try { mp = await TC.api.patch('/api/me/messaging', p); } catch (e) { err(e); } };
      const sw = (label, sub, key) => { const i = h('input', { type: 'checkbox', checked: !!mp[key], onchange: () => patch({ [key]: i.checked }) }); return h('label', { class: 'switchrow' }, h('div', {}, h('b', {}, label), h('div', { class: 'muted small' }, sub)), i); };
      const sel = (label, sub, key, opts) => { const s = h('select', { class: 'input', style: 'max-width:200px', onchange: () => patch({ [key]: s.value }) }, opts.map(([v, l]) => h('option', { value: v, selected: mp[key] === v }, l))); return h('div', { class: 'switchrow' }, h('div', {}, h('b', {}, label), h('div', { class: 'muted small' }, sub)), s); };
      const priv = h('input', { type: 'checkbox', checked: !!state.me.is_private, onchange: async () => { try { const r = await TC.api.patch('/api/me', { is_private: priv.checked }); state.me = r.user; } catch (e) { err(e); } } });
      const list = (users, label, undo) => h('div', {}, users.length ? users.map((u) => h('div', { class: 'conv' }, avatar(u), h('div', { class: 'meta' }, h('div', { class: 'nm' }, u.username), h('div', { class: 'pv' }, '@' + u.username)), h('button', { class: 'btn sm', onclick: async (e) => { try { await undo(u); e.target.closest('.conv').remove(); } catch (x) { err(x); } } }, label))) : h('p', { class: 'muted small' }, 'Nobody.'));
      box.replaceChildren(TC.pageHead('Privacy Center'),
        h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Account'), h('label', { class: 'switchrow' }, h('div', {}, h('b', {}, 'Private account'), h('div', { class: 'muted small' }, 'Only approved followers see your posts, stories and highlights. Private content cannot be reposted.')), priv)),
        h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Messages'), sel('Who can message you', 'People you do not follow back always land in Message requests first.', 'msg_privacy', [['everyone', 'Everyone'], ['following', 'Only people I follow']]),
          sw('Show when I am active', 'If off, you also cannot see when others are active.', 'show_presence'), sw('Send read receipts', 'If off, you also cannot see when others read your messages.', 'show_read_receipts')),
        h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Stories & reposts'), sel('Who can reply to your stories', '', 'story_replies', [['everyone', 'Everyone who can see it'], ['followers', 'My followers'], ['off', 'Nobody']]),
          sw('Allow story sharing', 'Others can send your public story to their friends in chat.', 'story_share'), sw('Allow reposts of my photos and videos', 'You can also change this per post. Turning it off hides existing reposts.', 'allow_repost')),
        h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Hide my stories from'), list(hid.users, 'Show again', (u) => TC.api.del('/api/me/story-hidden/' + u.username)),
          h('div', { class: 'row', style: 'margin-top:8px' }, (() => { const i = h('input', { class: 'input', placeholder: 'username' }); return [i, h('button', { class: 'btn sm', onclick: async () => { try { await TC.api.post('/api/me/story-hidden', { username: i.value.trim().replace(/^@/, '') }); TC.render(); } catch (e) { err(e); } } }, 'Hide')]; })())),
        h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0' }, 'Blocked accounts'), list(bl.users, 'Unblock', (u) => TC.api.del(`/api/users/${u.username}/block`))));
    } catch (e) { box.append(TC.empty('Could not load', e.message)); }
  });

  // ---------- /help ----------
  page(/^\/help$/, { title: 'Help & Support' }, (main) => {
    const q = (t, a) => h('details', { class: 'faq' }, h('summary', {}, t), h('p', {}, a));
    main.append(h('div', { class: 'content' }, TC.pageHead('Help & Support', { fallback: '/' }), h('div', { class: 'card' },
      q('How do I reset my password?', 'Open Log in → “Forgot password?”. If email is set up you get a link; otherwise your request goes to the administrator who sends you a one-time link.'),
      q('How do I post a photo, video, story or reel?', 'Tap Create (+). Choose Post, Story or Reel, then Text, Photo or Video.'),
      q('Why is a message in “Requests”?', 'Messages from people you do not follow back go to Message requests until you accept. Replying also accepts.'),
      q('How does monetization work?', 'Reach 5,000 followers and 10,000 likes, apply in Wallet, and an administrator approves or declines. Withdrawals are paid manually to MTN MoMo or Airtel Money.'),
      q('How do I report a post, message or person?', 'Use the ⋯ menu on a post, or the profile menu, or the conversation details panel in Messages.'),
      q('What happens when I repost?', 'The original creator is credited and linked. Deleting the original removes the repost’s media.'),
      q('Contact', 'Email the platform owner at the address shown on the Terms page.'))));
  });
})();
