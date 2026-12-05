'use strict';
// Builds i18n/catalog.json: the list of English UI strings that can be translated.
// Only strings from this catalog are ever translated — user content (posts, messages, names) is never sent to a translator.
//   node scripts/extract-i18n.js
const fs = require('node:fs'); const path = require('node:path');
const root = path.join(__dirname, '..'); const set = new Set();
const SKIP_FILES = new Set(['admin.js']); // the owner-only admin console stays in English
const looksLikeText = (s) => {
  if (s.length < 2 || s.length > 220) return false;
  if (!/[A-Za-z]/.test(s)) return false;
  if (/^[\s\d.,:;!?()\-–—+*/%&$@#=<>[\]{}|\\_'"`~^]+$/.test(s)) return false;
  if (/^(https?:|\/|\.|#|data:|\w+\/\w+$)/.test(s)) return false;                  // urls, paths, mime types
  if (/[{}<>=;|\\]/.test(s.replace(/\{\d+\}/g, ''))) return false;                   // code-ish
  if (/^[a-z0-9_.:#[\]-]+( [a-z0-9_.:#[\]-]+)*$/.test(s) && !KNOWN_LOWER.has(s)) return false; // css classes / identifiers
  if (/gradient|rgba?\(|hsla?\(|calc\(|var\(--|\d\s*px|%\)|\((max|min)-|\(prefers|\(display|no-repeat|color-mix|@media|\bpx\b/.test(s)) return false;
  if (/^[a-z]+[A-Z]\w*$/.test(s)) return false;                                      // camelCase identifiers
  return true;
};
const KNOWN_LOWER = new Set(['posts', 'followers', 'following', 'likes', 'comments', 'views', 'reels', 'stories', 'members', 'online', 'search', 'send', 'reply', 'unfollow', 'follow', 'message', 'messages', 'settings', 'home', 'explore', 'notifications', 'profile', 'logout', 'cancel', 'save', 'delete', 'close', 'back', 'next', 'edit', 'share', 'report', 'block', 'photos', 'videos', 'reposts', 'saved', 'orders', 'shops', 'products', 'price', 'status', 'all', 'none', 'yes', 'no', 'or', 'and']);
function strings(src) {
  const out = []; const re = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g; let m;
  while ((m = re.exec(src))) {
    let s = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]; if (s === undefined) continue;
    s = s.replace(/\\n/g, '\n').replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    if (m[3] !== undefined) { let i = 0; s = s.replace(/\$\{[^}]*\}/g, () => `{${i++}}`); }
    out.push(s);
  }
  return out;
}
// most visible screens first, so a partially translated language is already usable
const PRIORITY = ['signup-ui.js', 'identity-ui.js', 'pages.js', 'shell.js', 'follow-ui.js', 'core.js', 'ui.js', 'messenger.js', 'messages-page.js', 'post.js', 'create.js', 'social-ui.js', 'stories.js'];
const jsFiles = fs.readdirSync(path.join(root, 'public')).filter((x) => x.endsWith('.js') && !SKIP_FILES.has(x) && x !== 'sw.js').sort((a, b) => { const ia = PRIORITY.indexOf(a), ib = PRIORITY.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b); });
for (const f of jsFiles) for (const s of strings(fs.readFileSync(path.join(root, 'public', f), 'utf8'))) if (looksLikeText(s.trim()) && /^[A-ZÀ-ɏ]|\s|^(posts|followers|following|likes|comments|views|reels|stories|members|online)$/.test(s.trim())) set.add(s.trim());
for (const f of fs.readdirSync(path.join(root, 'public')).filter((x) => x.endsWith('.html') && x !== 'offline.html')) { const html = fs.readFileSync(path.join(root, 'public', f), 'utf8'); for (const m of html.matchAll(/(?:aria-label|title|placeholder|alt)="([^"]+)"/g)) if (looksLikeText(m[1])) set.add(m[1]); }
// server messages shown to the user (errors / validation) — only inside the helpers that produce them
const srv = [path.join(root, 'server.js'), ...fs.readdirSync(path.join(root, 'modules')).map((x) => path.join(root, 'modules', x)), path.join(root, 'lib', 'auth.js')];
for (const f of srv) { const src = fs.readFileSync(f, 'utf8'); for (const m of src.matchAll(/\b(?:bad|forbidden|notFound|unauthorized|HttpError\(\s*\d+\s*,|HttpError\(\s*\d+\s*,)\s*\(?\s*(['"`])((?:[^'"`\\\n]|\\.)*?)\1/g)) { const s = m[2].replace(/\\'/g, "'"); if (!/\$\{/.test(s) && looksLikeText(s)) set.add(s); } }
const list = [...set];
fs.writeFileSync(path.join(root, 'i18n', 'catalog.json'), JSON.stringify(list, null, 0));
console.log('catalog strings:', list.length);
