'use strict';
/* Language selection + whole-app translation.
   - Picker (search by English/native name or code) shown before login/sign-up on first visit; English is the default.
   - Fixed UI strings are translated from a dictionary served by /api/i18n/:lang (stored in the database). User content (posts, messages, names) is never translated or sent anywhere.
   - Logged-in users keep their language in their account (users.language); before login the choice is kept in a small preference cookie (tc_lang). */
(() => {
  const TC = window.TC; const { h } = TC; const COOKIE = 'tc_lang';
  const I = (TC.i18n = { lang: 'en', dict: new Map(), tpl: [], dir: 'ltr', chosen: false, langs: null });
  const getCookie = () => { const m = document.cookie.match(new RegExp('(?:^|; )' + COOKIE + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; };
  const setCookie = (v) => { document.cookie = `${COOKIE}=${encodeURIComponent(v)}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`; };
  const orig = new WeakMap(); const origAttr = new WeakMap(); const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const SKIP = 'script,style,textarea,[data-notranslate],[contenteditable="true"]';
  let observer, applying = false, timer = null;

  function buildIndex(strings) {
    I.dict = new Map(Object.entries(strings)); I.tpl = [];
    for (const [src, out] of I.dict) if (/\{\d+\}/.test(src)) { const parts = src.split(/\{\d+\}/); const re = new RegExp('^' + parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)') + '$', 's'); I.tpl.push({ re, out, lead: parts[0] }); }
  }
  function lookup(text) {
    const t = text.trim(); if (!t) return null; const hit = I.dict.get(t); if (hit) return text.replace(t, hit);
    for (const p of I.tpl) { if (p.lead && !t.startsWith(p.lead)) continue; const m = t.match(p.re); if (m) return text.replace(t, p.out.replace(/\{(\d+)\}/g, (_, n) => m[Number(n) + 1] ?? '')); }
    return null;
  }
  function doText(node) {
    const base = orig.has(node) ? orig.get(node) : node.nodeValue; if (!base || !base.trim()) return;
    if (I.lang === 'en') { if (orig.has(node)) { node.nodeValue = orig.get(node); orig.delete(node); } return; }
    const cur = node.nodeValue; if (orig.has(node) && cur !== orig.get(node) && cur !== lookup(orig.get(node))) orig.delete(node); // the app re-wrote this node: take the new text as the source
    const src = orig.has(node) ? orig.get(node) : node.nodeValue; const tr = lookup(src);
    if (tr !== null) { if (!orig.has(node)) orig.set(node, src); if (node.nodeValue !== tr) node.nodeValue = tr; } else if (orig.has(node)) { node.nodeValue = orig.get(node); orig.delete(node); }
  }
  function doAttrs(el) {
    for (const a of ATTRS) { if (!el.hasAttribute(a)) continue; let m = origAttr.get(el); const cur = el.getAttribute(a); const base = m && a in m && cur === m[a + ':tr'] ? m[a] : cur;
      if (I.lang === 'en') { if (m && a in m) { el.setAttribute(a, m[a]); delete m[a]; } continue; }
      const tr = lookup(base); if (tr !== null && tr !== cur) { if (!m) origAttr.set(el, (m = {})); m[a] = base; m[a + ':tr'] = tr; el.setAttribute(a, tr); } }
  }
  function walk(root) {
    if (root.nodeType === 3) { if (!root.parentElement || !root.parentElement.closest(SKIP)) doText(root); return; }
    if (root.nodeType !== 1 || root.matches(SKIP) || root.closest(SKIP)) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    if (root.nodeType === 1) doAttrs(root); let n; while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  function applyAll() { applying = true; try { walk(document.body); setTitle(); } finally { applying = false; } }
  const setTitle = () => { const t = titleOf(); if (document.title !== t) document.title = t; };
  let baseTitle = null; const titleOf = () => { if (baseTitle === null || (document.title !== baseTitle && !document.title.endsWith('​'))) baseTitle = document.title; const tr = I.lang === 'en' ? baseTitle : (lookup(baseTitle) || baseTitle.split(/ [—·] /).map((p) => lookup(p) || p).join(' — ')); return I.lang === 'en' ? baseTitle : tr + '​'; };
  function start() {
    if (observer) return;
    observer = new MutationObserver((muts) => { if (applying || I.lang === 'en') return; applying = true; try { for (const m of muts) { if (m.type === 'childList') m.addedNodes.forEach((n) => walk(n)); else if (m.type === 'characterData') walk(m.target); else if (m.type === 'attributes') { if (!m.target.closest(SKIP)) doAttrs(m.target); } } setTitle(); } finally { applying = false; } });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  function setDir(dir, lang) { const el = document.documentElement; el.setAttribute('lang', lang); el.setAttribute('dir', dir); }

  async function fetchApply(lang) {
    const d = await TC.api.get('/api/i18n/' + encodeURIComponent(lang));
    if (I.target && I.target !== lang) return null; // another language was picked meanwhile
    I.lang = lang; I.dir = d.dir; buildIndex(d.strings); setDir(d.dir, lang); applyAll(); start(); I.status = d; return d;
  }
  async function load(lang, onProgress, first) {
    if (lang === 'en') { I.lang = 'en'; buildIndex({}); setDir('ltr', 'en'); applyAll(); return; }
    let d = first || null, tries = 0;
    for (;;) {
      if (!d) { try { d = await fetchApply(lang); } catch (e) { if (tries++ > 2) throw e; await new Promise((r) => setTimeout(r, 1500)); continue; } }
      if (!d) return; if (onProgress) onProgress(d); if (!d.pending) return;
      await new Promise((r) => setTimeout(r, 3000)); d = null;
    }
  }
  I.set = async (lang, { save = true, onProgress } = {}) => {
    I.target = lang; setCookie(lang); I.chosen = true;
    if (save && TC.state.me && TC.state.me.language !== lang) { TC.api.put('/api/me/language', { language: lang }).then(() => { TC.state.me.language = lang; }).catch(() => {}); }
    await load(lang, onProgress);
  };
  I.languages = async () => (I.langs ||= await TC.api.get('/api/i18n/languages'));
  const nameOf = (code) => { const l = I.langs && I.langs.languages.find((x) => x.code === code); return l ? l.native : code; };

  // ---- picker ----
  I.openPicker = async ({ first = false } = {}) => {
    const meta = await I.languages(); const cur = I.lang;
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search language', 'aria-label': 'Search language', autocomplete: 'off', 'data-notranslate': '' }); const list = h('div', { class: 'lang-list', role: 'listbox' }); const note = h('div', { class: 'small muted', role: 'status', 'aria-live': 'polite' });
    const ov = h('div', { class: 'lang-ov', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose your language' });
    const close = () => { ov.remove(); document.removeEventListener('keydown', esc); }; const esc = (e) => { if (e.key === 'Escape' && !first) close(); };
    let picked = cur;
    const paint = () => { const q = search.value.trim().toLowerCase(); const rows = meta.languages.filter((l) => !q || l.name.toLowerCase().includes(q) || l.native.toLowerCase().includes(q) || l.code.toLowerCase() === q);
      list.replaceChildren(...rows.map((l) => h('button', { type: 'button', role: 'option', 'aria-selected': String(l.code === picked), class: 'lang-opt' + (l.code === picked ? ' on' : ''), 'data-notranslate': '', onclick: () => { picked = l.code; paint(); if (!first) go(); } }, h('span', { class: 'lang-n' }, l.native), h('span', { class: 'muted small' }, l.name))));
      if (!rows.length) list.replaceChildren(h('div', { class: 'muted', style: 'padding:12px' }, 'No language found')); };
    const cont = h('button', { class: 'btn primary', type: 'button', style: 'width:100%', onclick: () => go() }, 'Continue');
    let busy = false;
    async function go() { if (busy) return; busy = true; cont.disabled = true; note.textContent = ''; try { await I.set(picked, { onProgress: (d) => { note.textContent = d.pending ? `Translating… ${d.translated} / ${d.total}` : d.note || ''; if (!d.pending && !d.note) close(); else if (picked !== 'en' && d.translated > 0 && first) { /* usable already */ } } }); } catch (e) { note.textContent = e.message; }
      busy = false; cont.disabled = false; if (!note.textContent || /^Translating/.test(note.textContent) === false) { if (first || true) close(); } }
    search.oninput = paint; paint();
    ov.append(h('div', { class: 'lang-box' }, h('h2', { style: 'margin:0 0 4px' }, 'Choose your language'), h('p', { class: 'muted small', style: 'margin:0 0 12px' }, meta.machine_translation ? 'The whole app will be shown in your language. You can change it any time.' : 'English is the default. Other languages need automatic translation to be enabled by the administrator.'), search, list, note, first ? cont : h('button', { class: 'btn', type: 'button', style: 'width:100%;margin-top:8px', onclick: close }, 'Cancel')));
    document.body.append(ov); document.addEventListener('keydown', esc); setTimeout(() => { const on = list.querySelector('.on'); if (on) on.scrollIntoView({ block: 'center' }); }, 0);
  };
  I.button = () => h('button', { class: 'btn sm lang-btn', type: 'button', 'aria-label': 'Language', title: 'Language', 'data-notranslate': '', onclick: () => I.openPicker() }, '🌐 ' + nameOf(I.lang));

  const AUTH_PAGES = /^\/(?:$|login|signup|forgot|reset|verify-email)/;
  // called by the app at start-up (before the first render) with the logged-in user, if any
  I.init = async (me) => {
    const ck = getCookie(); let want = 'en';
    if (me && me.language) want = ck && !me ? ck : (ck && ck !== me.language && I.chosen ? ck : me.language); else if (ck) want = ck;
    I.chosen = !!ck || !!(me && me.language && me.language !== 'en');
    try { I.langs = await TC.api.get('/api/i18n/languages'); } catch { return; }
    if (!I.langs.languages.some((l) => l.code === want)) want = 'en';
    if (me && me.language !== want) TC.api.put('/api/me/language', { language: want }).catch(() => {});
    I.target = want; if (me && me.language) setCookie(want); // before login the cookie is written only when the visitor actually chooses
    if (want === 'en') await load('en'); else { let first = null; try { first = await fetchApply(want); } catch { /* stay English */ } if (first) load(want, null, first).catch(() => {}); }
    start();
    if (!me && !ck && AUTH_PAGES.test(location.pathname)) setTimeout(() => I.openPicker({ first: true }), 0);
  };
  // floating language button on sign-in / sign-up screens
  const mount = () => { const need = !TC.state.me && AUTH_PAGES.test(location.pathname); let b = document.getElementById('lang-fab'); if (need && !b) { b = h('div', { id: 'lang-fab', 'data-notranslate': '' }, I.button()); document.body.append(b); } else if (!need && b) b.remove(); else if (b) b.firstChild.replaceWith(I.button()); };
  // right after login/sign-up: the language chosen on the sign-in screen is saved to the account; otherwise the account's saved language is applied
  let seen = null; const afterAuth = () => { const me = TC.state.me; if (!me || seen === me.id) return; seen = me.id; if (I.chosen && me.language !== I.lang) { me.language = I.lang; TC.api.put('/api/me/language', { language: I.lang }).catch(() => {}); } else if (me.language && me.language !== I.lang) I.set(me.language, { save: false }).catch(() => {}); };
  document.addEventListener('tc:navigated', afterAuth);
  window.addEventListener('popstate', () => setTimeout(mount, 50)); document.addEventListener('tc:navigated', mount); setInterval(mount, 1500);
})();
