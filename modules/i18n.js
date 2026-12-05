'use strict';
// Translation service. Only strings in i18n/catalog.json (fixed UI text) are ever translated — never user content.
// Translations are produced by the configured LLM (Groq), validated, and stored in the database (table i18n_translations) so each string is translated once per language.
const fs = require('node:fs'); const path = require('node:path');
const { LANGUAGES, BY } = require('../lib/languages');
module.exports = (kit) => {
  const { route, db, bad, notFound, A } = kit;
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n', 'catalog.json'), 'utf8')); const inCatalog = new Set(catalog);
  const jobs = new Map(); // lang -> { running, error, retryAt }
  const MAX_JOBS = 2, BATCH = Number(process.env.I18N_BATCH) || 15;
  const phs = (s) => (String(s).match(/\{\d+\}/g) || []).sort().join(',');
  const stored = (lang) => { const m = {}; for (const r of db.prepare('SELECT src, text FROM i18n_translations WHERE lang=?').all(lang)) if (inCatalog.has(r.src)) m[r.src] = r.text; return m; };
  const configured = () => !!(kit.llmConfigured && kit.llmConfigured());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const SYSTEM = (l) => `You are a professional software localizer. Translate user-interface strings from English into ${l.name} (${l.native}, code ${l.code}). Rules: keep placeholders such as {0} {1} exactly as they are; keep emoji, symbols, leading/trailing punctuation and spaces; keep the brand name TopChat unchanged; use natural, concise wording a native speaker would use in an app; do not add explanations. Reply ONLY with JSON: {"translations":["...", "..."]} with exactly one entry per input string, in the same order.`;
  async function translateBatch(l, batch) {
    const raw = await kit.llm({ parts: [{ text: JSON.stringify(batch) }], system: SYSTEM(l), json: true, temperature: 0.1, maxTokens: 2048 });
    let arr; try { arr = JSON.parse(raw).translations; } catch { throw new Error('bad-json'); }
    if (!Array.isArray(arr) || arr.length !== batch.length) throw new Error('bad-length');
    return arr.map((t, i) => (typeof t === 'string' && t.trim() && phs(t) === phs(batch[i]) && t.length < 600 ? t.trim() : null));
  }
  async function run(code) {
    const l = BY.get(code); const job = jobs.get(code); const ins = db.prepare("INSERT INTO i18n_translations(lang, src, text) VALUES (?,?,?) ON CONFLICT(lang, src) DO NOTHING");
    try {
      let have = stored(code); let failures = 0; let size = BATCH;
      for (let i = 0; i < catalog.length;) {
        const batch = []; const idx = []; for (let j = i; j < catalog.length && batch.length < size; j++) if (!have[catalog[j]]) { batch.push(catalog[j]); idx.push(j); }
        if (!batch.length) break; i = idx[idx.length - 1] + 1;
        try { const out = await translateBatch(l, batch); out.forEach((t, k) => { if (t) { ins.run(code, batch[k], t); have[batch[k]] = t; } }); failures = 0; }
        catch (e) { failures++; if (failures >= 4) throw e; if (/^bad-/.test(e.message)) size = Math.max(3, Math.floor(size / 2)); await sleep(e.status === 429 ? 20000 : 1500); i = idx[0]; }
      }
      job.error = null;
    } catch (e) { job.error = e && e.message ? String(e.message).slice(0, 200) : 'failed'; job.retryAt = Date.now() + 60000; console.error('[topchat] translation to', code, 'stopped:', job.error); }
    job.running = false;
  }
  function ensure(code) {
    if (code === 'en' || !configured()) return 'off';
    let job = jobs.get(code); if (!job) { job = { running: false, error: null, retryAt: 0 }; jobs.set(code, job); }
    if (job.running) return 'running'; if (Date.now() < job.retryAt) return 'cooldown';
    if ([...jobs.values()].filter((j) => j.running).length >= MAX_JOBS) return 'queued';
    const have = db.prepare('SELECT COUNT(*) n FROM i18n_translations WHERE lang=?').get(code).n; if (have >= catalog.length) return 'done';
    job.running = true; run(code); return 'running';
  }
  kit.i18n = { catalog, ensure };
  route('GET', '/api/i18n/languages', { auth: false }, () => ({ languages: LANGUAGES, default: 'en', machine_translation: configured(), strings: catalog.length }));
  route('GET', '/api/i18n/:lang', { auth: false }, (c) => {
    const code = String(c.params.lang); const l = BY.get(code); if (!l) throw notFound('Unknown language');
    if (code === 'en') return { lang: 'en', dir: 'ltr', total: catalog.length, translated: catalog.length, pending: false, strings: {} };
    const state = ensure(code); const strings = stored(code); const translated = Object.keys(strings).length; const job = jobs.get(code) || {};
    return { lang: code, dir: l.rtl ? 'rtl' : 'ltr', total: catalog.length, translated, pending: translated < catalog.length && (state === 'running' || state === 'queued'), machine_translation: configured(),
      note: !configured() && translated < catalog.length ? 'Automatic translation is not configured on this server yet, so this language is only partly available. The administrator needs to set GROQ_API_KEY and GROQ_MODEL.' : (job.error && translated < catalog.length ? 'Translation paused: ' + job.error : ''), strings };
  });
  route('PUT', '/api/me/language', (c) => {
    const code = String(c.body.language || ''); if (!BY.has(code)) throw bad('Unknown language.');
    db.prepare('UPDATE users SET language=? WHERE id=?').run(code, c.user.id); return { ok: true, language: code };
  });
  // admin: status, manual override, clear cache
  route('GET', '/api/tc/i18n', { admin: true }, () => ({ catalog: catalog.length, machine_translation: configured(), languages: db.prepare('SELECT lang, COUNT(*) n, MAX(created_at) updated FROM i18n_translations GROUP BY lang ORDER BY n DESC').all().map((r) => ({ ...r, name: (BY.get(r.lang) || {}).name || r.lang, running: !!(jobs.get(r.lang) || {}).running })) }));
  route('PUT', '/api/tc/i18n/:lang', { admin: true }, (c) => {
    const code = String(c.params.lang); if (!BY.has(code) || code === 'en') throw bad('Unknown language.'); const src = String(c.body.src || ''); const text = String(c.body.text || '').trim().slice(0, 600);
    if (!inCatalog.has(src)) throw bad('That string is not in the translation catalog.'); if (!text || phs(text) !== phs(src)) throw bad('Translation must keep the same {0} placeholders.');
    db.prepare("INSERT INTO i18n_translations(lang, src, text, origin) VALUES (?,?,?, 'manual') ON CONFLICT(lang, src) DO UPDATE SET text=excluded.text, origin='manual', created_at=unixepoch()").run(code, src, text);
    A.audit(c.admin.id, 'i18n.override', code, src.slice(0, 80), c.ip); return { ok: true };
  });
  route('DELETE', '/api/tc/i18n/:lang', { admin: true }, (c) => { const code = String(c.params.lang); if (!BY.has(code)) throw bad('Unknown language.'); db.prepare("DELETE FROM i18n_translations WHERE lang=? AND origin='machine'").run(code); jobs.delete(code); A.audit(c.admin.id, 'i18n.clear', code, '', c.ip); return { ok: true }; });
};
