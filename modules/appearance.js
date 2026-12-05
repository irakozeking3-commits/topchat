'use strict';
// Per-user theme + accent colours. Colours are validated as #RRGGBB on the server so they can safely be written into CSS variables.
module.exports = (kit) => {
  const { route, db, bad } = kit;
  const THEMES = ['topchat-dark', 'topchat-light', 'midnight', 'purple', 'ocean', 'lavender', 'graphite', 'emerald', 'rose', 'sunset', 'system'];
  const hex = (v, name) => { if (v === null || v === '' || v === undefined) return null; if (!/^#[0-9a-fA-F]{6}$/.test(String(v))) throw bad(`${name} must be a colour like #7C3AED.`); return String(v).toLowerCase(); };
  const get = (id) => db.prepare('SELECT theme_id, accent, accent2, highlight, button_color, nav_color, bg_intensity, bg_motion, bg_tint, bg_tint2 FROM user_appearance WHERE user_id=?').get(id) || { theme_id: null, accent: null, accent2: null, highlight: null, button_color: null, nav_color: null, bg_intensity: 100, bg_motion: 1, bg_tint: null, bg_tint2: null };
  route('GET', '/api/me/appearance', (c) => ({ appearance: get(c.user.id), themes: THEMES }));
  route('PUT', '/api/me/appearance', (c) => {
    const b = c.body; const cur = get(c.user.id);
    const theme = b.theme_id === undefined ? cur.theme_id : b.theme_id; if (theme !== null && !THEMES.includes(theme)) throw bad('Unknown theme.');
    const next = { theme_id: theme || 'topchat-dark', accent: b.accent !== undefined ? hex(b.accent, 'Primary accent') : cur.accent, accent2: b.accent2 !== undefined ? hex(b.accent2, 'Secondary accent') : cur.accent2,
      highlight: b.highlight !== undefined ? hex(b.highlight, 'Highlight') : cur.highlight, button_color: b.button_color !== undefined ? hex(b.button_color, 'Button colour') : cur.button_color, nav_color: b.nav_color !== undefined ? hex(b.nav_color, 'Navigation colour') : cur.nav_color,
      bg_intensity: b.bg_intensity === undefined ? cur.bg_intensity : Math.round(Number(b.bg_intensity)), bg_motion: b.bg_motion === undefined ? cur.bg_motion : (b.bg_motion ? 1 : 0),
      bg_tint: b.bg_tint !== undefined ? hex(b.bg_tint, 'Background colour') : cur.bg_tint, bg_tint2: b.bg_tint2 !== undefined ? hex(b.bg_tint2, 'Background colour 2') : cur.bg_tint2 };
    if (!Number.isFinite(next.bg_intensity) || next.bg_intensity < 20 || next.bg_intensity > 100) throw bad('Intensity must be between 20 and 100.');
    db.prepare(`INSERT INTO user_appearance(user_id,theme_id,accent,accent2,highlight,button_color,nav_color,bg_intensity,bg_motion,bg_tint,bg_tint2,updated_at) VALUES (@u,@theme_id,@accent,@accent2,@highlight,@button_color,@nav_color,@bg_intensity,@bg_motion,@bg_tint,@bg_tint2,unixepoch())
      ON CONFLICT(user_id) DO UPDATE SET theme_id=@theme_id, accent=@accent, accent2=@accent2, highlight=@highlight, button_color=@button_color, nav_color=@nav_color, bg_intensity=@bg_intensity, bg_motion=@bg_motion, bg_tint=@bg_tint, bg_tint2=@bg_tint2, updated_at=unixepoch()`).run({ u: c.user.id, ...next });
    return { appearance: get(c.user.id) };
  });
  route('DELETE', '/api/me/appearance', (c) => { // reset to default
    db.prepare('DELETE FROM user_appearance WHERE user_id=?').run(c.user.id);
    db.prepare("UPDATE user_preferences SET bg_kind='default', bg_value='' WHERE user_id=?").run(c.user.id);
    return { appearance: get(c.user.id) };
  });
};
