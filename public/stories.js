'use strict';
// Stories tray + full-screen viewer, and the Reels page.
(function () {
  const { h, icon, avatar, toast, state } = TC;
  const REACT = ['❤️', '😂', '😮', '😢', '🔥', '👏'];

  // ---- full-screen story viewer (v2: like, reply/comment, share, pause/resume, viewers, likers, replies, highlights) ----
  const err = (x) => toast(x.message || 'Something went wrong');
  const adState = { seen: new Set(), served: new Set(), pre: null }; // story-ad pacing for one viewing session
  TC.openStories = async (username, onClose) => {
    adState.seen = new Set(); adState.served = new Set(); adState.pre = null; let tray;
    try { tray = (await TC.api.get('/api/stories/tray')).tray || []; } catch (_) { tray = []; }
    const profiles = tray.filter((x) => x.count > 0).map((x) => x.user.username);
    if (!profiles.includes(username)) profiles.push(username);
    let profileIndex = profiles.indexOf(username);
    const openAt = async (index, startAt) => {
      if (index < 0 || index >= profiles.length) { onClose && onClose(); return; }
      let data;
      try { data = await TC.api.get('/api/stories/user/' + encodeURIComponent(profiles[index])); }
      catch (e) { toast(e.message); onClose && onClose(); return; }
      if (!data.stories.length) { openAt(index + 1, 0); return; }
      showStories(data, {
        onClose,
        startAt,
        onNextProfile: () => openAt(index + 1, 0),
        onPrevProfile: () => openAt(index - 1, -1)
      });
    };
    await openAt(profileIndex, null);
  };
  TC.openStoryById = async (id) => { try { showStories(await TC.api.get('/api/stories/' + id), {}); } catch (e) { toast(e.status === 404 ? 'This story has expired or is no longer available.' : e.message); } };
  TC.openHighlight = async (id) => { try { const d = await TC.api.get('/api/highlights/' + id); if (!d.stories.length) return toast('This highlight is empty.'); showStories(d, { title: d.title }); } catch (e) { toast(e.message); } };

  function showStories(data, { onClose, title, startAt, onNextProfile, onPrevProfile } = {}) {
    const list = data.stories; const mine = data.user.id === state.me.id; const hl = !!list[0].highlight;
    let i = startAt === -1 ? list.length - 1 : (Number.isInteger(startAt) && startAt >= 0 ? Math.min(startAt, list.length - 1) : Math.max(0, list.findIndex((s) => !s.seen))); let timer, t0 = 0, total = 0, remaining = 0, paused = false, held = false; let audio = null, musicOff = false;
    const bars = h('div', { class: 'sv-bars', 'aria-label': list.length + ' stories', 'data-story-count': list.length }, ...list.map(() => h('i', {}, h('b', {}))));
    const stage = h('div', { class: 'sv-stage' }); const cap = h('div', { class: 'sv-cap' });
    const reply = h('input', { class: 'input', maxlength: 500, 'aria-label': 'Reply to story', onfocus: () => pause(), onblur: () => resume() });
    const likeBtn = h('button', { class: 'icon-btn sv-like', 'aria-label': 'Like story', 'aria-pressed': 'false' }, icon('heart'));
    const react = h('div', { class: 'sv-react' }, REACT.map((e) => h('button', { 'aria-label': 'React ' + e, onclick: async () => { try { await TC.api.post(`/api/stories/${list[i].id}/react`, { emoji: e }); toast('Reacted ' + e, 1500); } catch (x) { err(x); } } }, e)));
    const shareBtn = h('button', { class: 'icon-btn', 'aria-label': 'Share story', onclick: () => { pause(); const m = TC.shareSheet({ title: 'Share story', onSend: (t, note) => TC.api.post(`/api/stories/${list[i].id}/share`, { ...t, note }) }); const c0 = m.close; m.close = () => { c0(); resume(); }; } }, icon('send'));
    const sendReply = async () => { const body = reply.value.trim(); if (!body) return; try { await TC.api.post(`/api/stories/${list[i].id}/comments`, { body }); reply.value = ''; toast('Reply sent'); } catch (x) { err(x); } };
    const foot = h('form', { class: 'sv-foot', onsubmit: (e) => { e.preventDefault(); sendReply(); } }, reply, h('button', { class: 'btn primary sm', type: 'submit' }, 'Send'), likeBtn, shareBtn);
    const ownerFoot = h('div', { class: 'sv-foot owner' });
    const pauseBtn = h('button', { class: 'icon-btn', 'aria-label': 'Pause', onclick: () => (paused ? resume(true) : pause(true)) }, icon('pause'));
    const musicBtn = h('button', { class: 'sv-music', hidden: true, 'aria-label': 'Story music', onclick: () => { if (!audio) return; if (audio.paused || musicOff) { musicOff = false; audio.play().catch(() => {}); } else { musicOff = true; audio.pause(); } paintMusic(); } });
    const storySoundBtn = h('button', { class: 'icon-btn tc-media-sound-toggle', 'aria-label': TC.mediaSound.get() ? 'Mute video' : 'Turn sound on', onclick: (e) => { e.stopPropagation(); TC.mediaSound.set(!TC.mediaSound.get()); const v = stage.querySelector('video'); if (v) { v.muted = !!list[i].music_url || !TC.mediaSound.get(); if (v.paused) v.play().catch(() => {}); } paintStorySound(); } }, TC.mediaSound.get() ? '🔊' : '🔇');
    function paintStorySound() { storySoundBtn.textContent = TC.mediaSound.get() ? '🔊' : '🔇'; storySoundBtn.setAttribute('aria-label', TC.mediaSound.get() ? 'Mute video' : 'Turn sound on'); }
    const head = h('div', { class: 'sv-head' }, TC.link('/u/' + data.user.username, { onclick: () => close() }, avatar(data.user, 'sm')), h('b', {}, data.user.username, TC.vtick(data.user)), h('span', { class: 'time' }), title ? h('span', { class: 'pill' }, title) : null, h('div', { class: 'grow' }), storySoundBtn, musicBtn, pauseBtn,
      mine && !hl ? h('button', { class: 'icon-btn', 'aria-label': 'Delete story', onclick: async () => { pause(); if (!(await TC.confirm('Delete story?', 'This removes it for everyone.', 'Delete', true))) return resume(); await TC.api.del('/api/stories/' + list[i].id).catch(err); close(); document.dispatchEvent(new CustomEvent('tc:story')); } }, icon('trash')) : null,
      mine && hl ? h('button', { class: 'icon-btn', 'aria-label': 'Delete highlight', onclick: async () => { if (await TC.confirm('Delete highlight?', 'The whole highlight is removed.', 'Delete', true)) { await TC.api.del('/api/highlights/' + data.highlight_id).catch(err); close(); TC.render(); } } }, icon('trash')) : null,
      h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => close() }, icon('x')));
    const storyNav = h('div', { class: 'sv-nav', 'aria-label': 'Story navigation' },
      h('button', { class: 'sv-nav-btn prev', type: 'button', 'aria-label': 'Previous story', onclick: (e) => { e.stopPropagation(); go(-1); } }, '‹'),
      h('button', { class: 'sv-nav-btn next', type: 'button', 'aria-label': 'Next story', onclick: (e) => { e.stopPropagation(); go(1); } }, '›'));
    const root = h('div', { class: 'sv', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Story' }, h('div', { class: 'sv-card' }, bars, head, stage, storyNav, cap, hl ? null : mine ? ownerFoot : h('div', {}, react, foot)));
    function stopMusic() { if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); audio = null; } musicBtn.hidden = true; }
    function paintMusic() { const s = list[i]; if (!s || !s.music_url) return; const on = audio && !audio.paused; musicBtn.textContent = (on ? '♪ ' : '🔇 ') + s.music_title + (s.music_artist ? ' · ' + s.music_artist : '') + (on ? '' : ' (tap to play)'); musicBtn.classList.toggle('off', !on); }
    function startMusic(s) { stopMusic(); if (!s.music_url) return; musicOff = false; audio = new Audio(s.music_url); audio.loop = true; audio.preload = 'auto'; musicBtn.hidden = false; audio.addEventListener('playing', paintMusic); audio.addEventListener('pause', paintMusic); const p = audio.play(); paintMusic(); p && p.catch(() => paintMusic()); }
    function close(notify = true) { stopMusic(); clearTimeout(timer); root.remove(); document.removeEventListener('keydown', key); if (notify && onClose) onClose(); }
    function key(e) { if (e.target.tagName === 'INPUT') return; if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); else if (e.key === ' ') { e.preventDefault(); paused ? resume(true) : pause(true); } }
    let adBusy = false; const adsOn = !mine && !hl;
    // After every N stories (5 by default) an ad is shown between stories, if one is available. No ad -> the next story simply follows.
    function adGate() {
      const n = adState.seen.size; if (!n || adState.served.has(n) || !TC.adsDue || !TC.adsDue('stories', n).length) return false;
      adState.served.add(n); const pre = adState.pre && adState.pre.n === n ? adState.pre.p : TC.storyAdFor(n); adState.pre = null;
      clearTimeout(timer); const vv = stage.querySelector('video'); vv && vv.pause(); audio && audio.pause();
      let gone = false; setTimeout(() => { if (!gone) { gone = true; resumeAfterNoAd(); } }, 1500); // no ad ready in time: carry on
      pre.then((a) => { if (gone) return; gone = true; if (a) showAd(a); else resumeAfterNoAd(); });
      return true;
    }
    function resumeAfterNoAd() { go(1, true); }
    let endAd = null; // while an ad is on screen, the normal next / previous buttons, taps and arrow keys simply end the ad and carry on
    function showAd(a) {
      adBusy = true; const done = () => { if (!root.isConnected) return; clearTimeout(tm); layer.remove(); adBusy = false; endAd = null; go(1, true); }; endAd = done;
      const skip = h('button', { class: 'btn sm sv-ad-skip', type: 'button', onclick: done }, 'Skip ›');
      const layer = h('div', { class: 'sv-ad' }, h('div', { class: 'sv-adcard' }, a), skip); root.querySelector('.sv-card').append(layer);
      const tm = setTimeout(done, 15000); const vd = a.querySelector('video'); if (vd) vd.addEventListener('ended', done);
    }
    function go(d, skipAd) {
      if (adBusy) { if (endAd) endAd(); return; }
      if (d > 0 && !skipAd && adsOn && adGate()) return;
      stopMusic(); clearTimeout(timer); paused = false; i += d;
      if (i < 0) {
        if (onPrevProfile) { const move = onPrevProfile; close(false); move(); }
        else { i = 0; show(); }
        return;
      }
      if (i >= list.length) {
        if (onNextProfile) { const move = onNextProfile; close(false); move(); }
        else close();
        return;
      }
      show();
    }
    function run(ms) { clearTimeout(timer); total = ms; remaining = ms; start(); }
    function start() { const b = bars.children[i].firstChild; t0 = Date.now(); const done = 1 - remaining / total; b.style.transition = 'none'; b.style.width = (done * 100) + '%'; void b.offsetWidth; b.style.transition = `width ${remaining}ms linear`; b.style.width = '100%'; clearTimeout(timer); timer = setTimeout(() => go(1), remaining); }
    function pause(manual) { if (paused) return; paused = true; clearTimeout(timer); remaining = Math.max(0, remaining - (Date.now() - t0)); const b = bars.children[i].firstChild; b.style.transition = 'none'; b.style.width = (100 * (1 - remaining / total)) + '%'; const v = stage.querySelector('video'); v && v.pause(); audio && audio.pause(); if (manual) { pauseBtn.replaceChildren(icon('play')); pauseBtn.setAttribute('aria-label', 'Resume'); } }
    function resume(manual) { if (!paused) return; if (!manual && document.activeElement === reply) return; paused = false; pauseBtn.replaceChildren(icon('pause')); pauseBtn.setAttribute('aria-label', 'Pause'); const v = stage.querySelector('video'); v && v.play().catch(() => {}); audio && !musicOff && audio.play().catch(() => {}); if (total) start(); }
    const paintLike = (s) => { likeBtn.classList.toggle('on', !!s.liked); likeBtn.setAttribute('aria-pressed', String(!!s.liked)); };
    likeBtn.onclick = async () => { const s = list[i]; const was = s.liked; s.liked = !was; paintLike(s); try { await (was ? TC.api.del : TC.api.post)(`/api/stories/${s.id}/like`); } catch (x) { s.liked = was; paintLike(s); err(x); } };
    function show() {
      const s = list[i]; held = false; if (adsOn && TC.adsDue) { adState.seen.add(s.id); const n = adState.seen.size; if (TC.adsDue('stories', n).length && !adState.served.has(n) && TC.storyAdFor) adState.pre = { n, p: TC.storyAdFor(n) }; }
      bars.querySelectorAll('i').forEach((x, k) => { x.firstChild.style.transition = 'none'; x.firstChild.style.width = k < i ? '100%' : '0'; });
      head.querySelector('.time').textContent = TC.ago(s.created_at); cap.textContent = s.media_kind !== 'text' ? s.caption || '' : '';
      const solid = s.bg && s.bg[0] === '#';
      stage.className = 'sv-stage swap' + (s.media_kind === 'text' ? ' txt ' + (solid ? '' : s.bg || 'g1') : ''); stage.style.background = s.media_kind === 'text' && solid ? s.bg : '';
      if (s.media_kind === 'text') { stage.replaceChildren(h('p', { 'data-notranslate': '', style: (s.text_color ? 'color:' + s.text_color + ';' : '') + (s.font_size ? 'font-size:' + s.font_size + 'px;' : '') }, s.caption)); run(6000); }
      else if (s.media_kind === 'video') { const v = h('video', { src: s.media_url, autoplay: true, playsinline: true, controls: false }); v.muted = !!s.music_url || !TC.mediaSound.get(); v.onloadeddata = () => { const pr = v.play(); pr && pr.catch(() => { /* Sound autoplay may require a user gesture; keep the user's preference. */ }); }; v.onloadedmetadata = () => run(Math.min(30000, (v.duration || 10) * 1000)); v.onerror = () => run(4000); stage.replaceChildren(v); paintStorySound(); }
      else { const im = h('img', { src: s.media_url, alt: s.caption || 'Story' }); im.onload = () => run(5000); im.onerror = () => run(3000); stage.replaceChildren(h('div', { class: 'sv-imgwrap' }, im, s.overlay_text ? h('div', { class: 'sv-overlay', 'data-notranslate': '', style: 'top:' + (s.overlay_y == null ? 50 : s.overlay_y) + '%' }, s.overlay_text) : null)); }
      startMusic(s);
      if (hl) return;
      if (!mine) { TC.api.post(`/api/stories/${s.id}/view`).catch(() => {}); paintLike(s); reply.placeholder = s.can_reply ? 'Reply…' : 'Replies are turned off'; reply.disabled = !s.can_reply; shareBtn.hidden = !s.can_share; return; }
      ownerFoot.replaceChildren(
        h('button', { class: 'btn sm', onclick: async () => { pause(); try { const r = await TC.api.get(`/api/stories/${s.id}/viewers`); modal(`Seen by ${r.viewers.length}`, r.viewers.length ? r.viewers.map((v) => h('div', { class: 'conv' }, avatar(v, 'sm'), h('div', { class: 'meta' }, h('div', { class: 'nm' }, v.username)), v.emoji || null)) : h('p', { class: 'muted' }, 'No views yet.')); } catch (x) { err(x); resume(); } } }, '👁 ' + (s.views || 0)),
        h('button', { class: 'btn sm', onclick: async () => { pause(); try { const r = await TC.api.get(`/api/stories/${s.id}/likes`); modal(`${r.likes.length} like${r.likes.length === 1 ? '' : 's'}`, r.likes.length ? r.likes.map((v) => h('div', { class: 'conv' }, avatar(v, 'sm'), h('div', { class: 'meta' }, h('div', { class: 'nm' }, v.username), h('div', { class: 'pv' }, '@' + v.username)))) : h('p', { class: 'muted' }, 'No likes yet.')); } catch (x) { err(x); resume(); } } }, '♥ ' + (s.likes || 0)),
        h('button', { class: 'btn sm', onclick: async () => { pause(); try { const r = await TC.api.get(`/api/stories/${s.id}/comments`); const box = h('div', {}, r.comments.length ? r.comments.map((c) => h('div', { class: 'conv' }, avatar(c.user, 'sm'), h('div', { class: 'meta' }, h('div', { class: 'nm' }, c.user.username), h('div', { class: 'pv', style: 'white-space:normal' }, c.body)), h('button', { class: 'btn sm danger', 'aria-label': 'Delete reply', onclick: async (e) => { try { await TC.api.del(`/api/stories/${s.id}/comments/${c.id}`); e.target.closest('.conv').remove(); s.comments = Math.max(0, (s.comments || 1) - 1); } catch (x) { err(x); } } }, 'Delete'))) : h('p', { class: 'muted' }, 'No replies yet.')); modal(`Replies (${r.comments.length})`, box); } catch (x) { err(x); resume(); } } }, '💬 ' + (s.comments || 0)),
        h('button', { class: 'btn sm', onclick: () => { pause(); addToHighlight(s, resume); } }, '★ Highlight'),
        h('button', { class: 'btn sm', onclick: () => { pause(); const m = TC.shareSheet({ title: 'Share story', onSend: (t, note) => TC.api.post(`/api/stories/${s.id}/share`, { ...t, note }) }); const c0 = m.close; m.close = () => { c0(); resume(); }; } }, 'Share'));
    }
    function modal(t, body) { const m = TC.modal(t, h('div', {}, body)); const c0 = m.close; m.close = () => { c0(); resume(); }; return m; }
    // tap left/right to move, hold to pause (and release to continue), never advances after a hold
    let downAt = 0; stage.addEventListener('pointerdown', () => { downAt = Date.now(); held = false; setTimeout(() => { if (downAt && Date.now() - downAt >= 250) { held = true; pause(); } }, 260); });
    stage.addEventListener('pointerup', (e) => { const wasHold = held; downAt = 0; if (wasHold) { held = false; resume(); return; } const r = stage.getBoundingClientRect(); go(e.clientX - r.left < r.width / 3 ? -1 : 1); });
    stage.addEventListener('pointerleave', () => { if (held) { held = false; downAt = 0; resume(); } });
    document.body.append(root); document.addEventListener('keydown', key); if (data.highlight_id) null; show();
  }
  function addToHighlight(story, done) {
    TC.api.get(`/api/users/${state.me.username}/highlights`).then((r) => {
      const t = h('input', { class: 'input', placeholder: 'New highlight name', maxlength: 30, 'aria-label': 'New highlight name' }); const e = h('div', { class: 'err' });
      const m = TC.modal('Add to highlight', h('div', {}, ...r.highlights.map((x) => h('button', { class: 'conv', onclick: async () => { try { await TC.api.post(`/api/highlights/${x.id}/items`, { story_id: story.id }); m.close(); toast('Added to ' + x.title); } catch (z) { e.textContent = z.message; } } }, h('div', { class: 'meta' }, h('div', { class: 'nm' }, x.title), h('div', { class: 'pv' }, x.count + ' stories')))),
        t, e, h('button', { class: 'btn primary', style: 'margin-top:8px;width:100%', onclick: async () => { try { await TC.api.post('/api/highlights', { title: t.value, story_ids: [story.id] }); m.close(); toast('Highlight created'); } catch (z) { e.textContent = z.message; } } }, 'Create new highlight')));
      const c0 = m.close; m.close = () => { c0(); done && done(); };
    }).catch((x) => { err(x); done && done(); });
  }
  // Highlights row on a profile (public to anyone allowed to see the profile; the owner can create new ones from live stories)
  TC.highlightsRow = (p) => {
    const row = h('div', { class: 'tray hl-row', 'aria-label': 'Highlights' });
    (async () => {
      try {
        const r = await TC.api.get(`/api/users/${p.username}/highlights`);
        const items = r.highlights.map((x) => h('button', { class: 'tr-item', 'aria-label': 'Highlight ' + x.title, onclick: () => TC.openHighlight(x.id) }, h('span', { class: 'tr-ring hl' }, x.cover && x.cover.media_kind === 'image' ? h('img', { src: x.cover.media_url, alt: '', class: 'hl-cover' }) : h('span', { class: 'hl-cover g1' }, icon('star'))), h('span', { class: 'tr-n' }, x.title)));
        if (p.is_me) items.push(h('button', { class: 'tr-item', 'aria-label': 'New highlight', onclick: async () => { try { const mine = await TC.api.get('/api/stories/user/' + p.username); if (!mine.stories.length) return toast('Post a story first — highlights are built from your live stories.'); const sel = new Set(); const t = h('input', { class: 'input', placeholder: 'Highlight name', maxlength: 30, 'aria-label': 'Highlight name' }); const e = h('div', { class: 'err' });
          const m = TC.modal('New highlight', h('div', {}, t, h('div', { class: 'mgrid', style: 'margin:10px 0' }, mine.stories.map((s) => h('button', { type: 'button', class: 'pick', 'aria-pressed': 'false', onclick: (ev) => { sel.has(s.id) ? sel.delete(s.id) : sel.add(s.id); ev.currentTarget.classList.toggle('on', sel.has(s.id)); ev.currentTarget.setAttribute('aria-pressed', String(sel.has(s.id))); } }, s.media_kind === 'image' ? h('img', { src: s.media_url, alt: '' }) : h('span', { class: 'ph ' + (s.bg || 'g1') }, (s.caption || s.media_kind).slice(0, 18))))), e,
            h('button', { class: 'btn primary', style: 'width:100%', onclick: async () => { try { await TC.api.post('/api/highlights', { title: t.value, story_ids: [...sel] }); m.close(); TC.render(); } catch (z) { e.textContent = z.message; } } }, 'Create'))); } catch (x) { err(x); } } }, h('span', { class: 'tr-ring add' }, icon('plus')), h('span', { class: 'tr-n' }, 'New')));
        row.replaceChildren(...items); if (!items.length) row.hidden = true;
      } catch { row.hidden = true; }
    })();
    return row;
  };


  // ================= Story studio (composer): text styling, image text, video mute, optional music =================
  const SBG = [...Array.from({ length: 36 }, (_, i) => 'g' + (i + 1)), '#111827', '#ef4444', '#16a34a', '#2563eb'];
  const SCOL = ['#ffffff', '#000000', '#fde047', '#f472b6', '#38bdf8', '#4ade80', '#fb923c'];
  const bgStyle = (b) => (b && b[0] === '#' ? 'background:' + b : '');
  TC.storyStudio = () => {
    if (TC.pauseAllMedia) TC.pauseAllMedia();
    const cfg = { fmt: null, file: null, files: [], bg: 'g1', color: '#ffffff', size: 28, text: '', ovText: '', ovY: 50, music: null, muted: false, audience: 'everyone' };
    const body = h('div', {}); const m = TC.modal('New story', body); let prevAudio = null, pa = null;
    const stopPrev = () => { if (prevAudio) { prevAudio.pause(); prevAudio = null; } };
    const guard = setInterval(() => { if (!body.isConnected) { stopPrev(); pa && pa.pause(); pa = null; clearInterval(guard); } }, 400); // modal closed by X / Esc / backdrop
    const close0 = m.close; m.close = () => { stopPrev(); close0(); };
    const card = (ic, t, sub, fn) => h('button', { class: 'ccard', onclick: fn }, icon(ic), h('b', {}, t), h('span', { class: 'muted small' }, sub));
    function stepFmt() {
      body.replaceChildren(h('p', { class: 'muted small', style: 'margin-top:0' }, 'Choose a story format'), h('div', { class: 'cgrid' },
        card('type', 'Text', 'Colours, background, size', () => { cfg.fmt = 'text'; edit(); }),
        card('image', 'Photo', 'Add text and music', () => { cfg.fmt = 'image'; edit(); }),
        card('video', 'Video', 'Mute and add music', () => { cfg.fmt = 'video'; edit(); }),
        card('image2', 'Mixed set', 'Photos, videos and a text slide together', () => { cfg.fmt = 'mixed'; edit(); })));
    }
    async function edit() {
      const conf = await TC.config(); const needMedia = cfg.fmt !== 'text';
      const stage = h('div', { class: 'ss-stage' }); const err = h('div', { class: 'err', role: 'alert' });
      const prog = TC.progress('Uploading…'); prog.el.hidden = true; let objUrl = null, vid = null;
      function paint() {
        stage.className = 'ss-stage' + (cfg.fmt === 'text' ? ' ' + (cfg.bg[0] === '#' ? '' : cfg.bg) : ''); stage.style.cssText = cfg.fmt === 'text' ? bgStyle(cfg.bg) : '';
        if (cfg.fmt === 'text') { stage.replaceChildren(h('p', { style: `color:${cfg.color};font-size:${Math.round(cfg.size * 0.62)}px` }, cfg.text || 'Type your story…')); return; }
        if (!objUrl) { stage.replaceChildren(h('div', { class: 'muted small ss-empty' }, (cfg.fmt === 'mixed' ? 'Choose photos and videos' : 'Choose a ' + (cfg.fmt === 'image' ? 'photo' : 'video')))); return; }
        if (cfg.fmt === 'image' || (cfg.fmt === 'mixed' && cfg.file && cfg.file.type.startsWith('image/'))) stage.replaceChildren(h('div', { class: 'sv-imgwrap' }, h('img', { src: objUrl, alt: 'Preview' }), cfg.ovText ? h('div', { class: 'sv-overlay', style: `top:${cfg.ovY}%;color:${cfg.color};font-size:${Math.round(cfg.size * 0.62)}px` }, cfg.ovText) : null));
        else { vid = h('video', { src: objUrl, playsinline: true, loop: true }); vid.muted = cfg.muted || !!cfg.music; stage.replaceChildren(vid); }
      }
      const area = h('textarea', { class: 'input', maxlength: cfg.fmt === 'mixed' ? 1500 : 300, rows: 3, placeholder: 'Type your story…', 'aria-label': 'Story text', oninput: (e) => { cfg.text = e.target.value; paint(); } });
      const ovIn = h('input', { class: 'input', maxlength: 200, placeholder: 'Add text on photo (optional)', 'aria-label': 'Text on photo', oninput: (e) => { cfg.ovText = e.target.value; paint(); } });
      const dots = (list, key, cls) => h('div', { class: 'bgrow' }, list.map((b) => { const d = h('button', { type: 'button', class: cls + ' bgdot' + (cfg[key] === b ? ' on' : ''), style: b[0] === '#' ? 'background:' + b : '', 'aria-label': (key === 'bg' ? 'Background ' : 'Text colour ') + b, onclick: () => { cfg[key] = b; d.parentNode.querySelectorAll('.bgdot').forEach((x) => x.classList.remove('on')); d.classList.add('on'); paint(); } }); if (b[0] !== '#') d.classList.add(b); return d; }));
      const colRow = h('div', { class: 'bgrow' }, SCOL.map((b) => { const d = h('button', { type: 'button', class: 'bgdot' + (cfg.color === b ? ' on' : ''), style: 'background:' + b + ';border:1px solid #888', 'aria-label': 'Text colour ' + b, onclick: () => { cfg.color = b; colRow.querySelectorAll('.bgdot').forEach((x) => x.classList.remove('on')); d.classList.add('on'); colorIn.value = b; paint(); } }); return d; }));
      const colorIn = h('input', { type: 'color', value: cfg.color, 'aria-label': 'Custom text colour', class: 'ss-color', oninput: (e) => { cfg.color = e.target.value; colRow.querySelectorAll('.bgdot').forEach((x) => x.classList.remove('on')); paint(); } });
      const size = h('input', { type: 'range', min: 16, max: 64, value: cfg.size, 'aria-label': 'Font size', oninput: (e) => { cfg.size = +e.target.value; paint(); } });
      const ovY = h('input', { type: 'range', min: 5, max: 95, value: cfg.ovY, 'aria-label': 'Text position', oninput: (e) => { cfg.ovY = +e.target.value; paint(); } });
      const lab = (t, el) => h('label', { class: 'ss-lab' }, h('span', {}, t), el);
      const pickedCount = h('span', { class: 'muted small', 'aria-live': 'polite' });
      const fileOrder = h('div', { class: 'tc-compose-items', 'aria-label': 'Story order' });
      const textFirst = h('label', { class: 'ss-check' }, h('input', { type: 'checkbox' }), ' Publish text slides before selected media');
      function paintFileOrder() { fileOrder.replaceChildren(...cfg.files.map((file, index) => { const row = h('div', { class: 'tc-compose-item', draggable: 'true' }, h('span', {}, '☰'), h('span', { class: 'tc-compose-name' }, (file.type.startsWith('video/') ? '▶ ' : '▧ ') + file.name), h('span', { class: 'muted small' }, index === 0 ? 'First' : String(index + 1))); row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', String(index))); row.addEventListener('dragover', (e) => e.preventDefault()); row.addEventListener('drop', (e) => { e.preventDefault(); const from = Number(e.dataTransfer.getData('text/plain')); if (!Number.isInteger(from) || !cfg.files[from]) return; const moved = cfg.files.splice(from, 1)[0]; cfg.files.splice(index, 0, moved); cfg.file = cfg.files[0]; paintFileOrder(); }); return row; })); }
      const pick = h('button', { class: 'btn', type: 'button', onclick: async () => {
        const accept = cfg.fmt === 'mixed' ? 'image/*,video/*' : (cfg.fmt === 'image' ? 'image/jpeg,image/png,image/webp' : 'video/mp4,video/webm,video/quicktime');
        const files = await TC.pickFile(accept, true); if (!files || !files.length) return;
        const chosen = files.slice(0, 20);
        if (chosen.some((f) => !f.type.startsWith('image/') && !f.type.startsWith('video/'))) { err.textContent = 'Choose only images and videos.'; return; }
        if (chosen.some((f) => f.type.startsWith('video/') && f.size > 50 * 1048576)) { err.textContent = 'Each video must be 50 MB or smaller. Remove the larger video and try again.'; return; }
        err.textContent = ''; cfg.files = chosen; cfg.file = chosen[0]; pickedCount.textContent = chosen.length + ' stories selected — drag to reorder'; paintFileOrder();
        if (objUrl) URL.revokeObjectURL(objUrl); objUrl = URL.createObjectURL(chosen[0]); paint(); } }, cfg.fmt === 'image' ? 'Choose photos' : 'Choose videos');
      const mute = h('label', { class: 'ss-check' }, h('input', { type: 'checkbox', onchange: (e) => { cfg.muted = e.target.checked; vid && (vid.muted = cfg.muted || !!cfg.music); } }), ' Mute original video sound');
      // ---- music ----
      const musicBox = h('div', { class: 'ss-music' });
      function paintMusic() {
        musicBox.replaceChildren(cfg.music
          ? h('div', { class: 'ss-chip' }, h('span', { class: 'grow' }, '♪ ' + cfg.music.title + (cfg.music.artist ? ' · ' + cfg.music.artist : '')),
              h('button', { class: 'btn sm', type: 'button', onclick: () => { cfg.music = null; stopPrev(); if (vid) vid.muted = cfg.muted; paintMusic(); } }, 'Remove'))
          : h('button', { class: 'btn', type: 'button', onclick: openMusic }, '♪ Add music (optional)'));
        if (cfg.fmt === 'video' && cfg.music) { cfg.muted = true; const cb = mute.querySelector('input'); cb.checked = true; vid && (vid.muted = true); }
      }
      function openMusic() {
        const q = h('input', { class: 'input', placeholder: 'Search songs or artists…', 'aria-label': 'Search music', type: 'search' }); const res = h('div', { class: 'ss-results' }); let tmr, playingId = null;
        const mm = TC.modal('Add music', h('div', {}, q, res)); const mc = mm.close; mm.close = () => { stopPrev(); mc(); };
        const say = (t) => res.replaceChildren(h('p', { class: 'muted small' }, t));
        async function search() {
          say('Searching…');
          try {
            const r = await TC.api.get('/api/music/search?q=' + encodeURIComponent(q.value.trim()));
            if (!r.configured) return say('Music search is not set up yet. The administrator needs to add a music provider key (JAMENDO_CLIENT_ID). You can still post your story without music.');
            if (!r.tracks.length) return say('No songs found.');
            res.replaceChildren(...r.tracks.map((t) => {
              const play = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Preview ' + t.title, onclick: () => { if (playingId === t.id) { stopPrev(); playingId = null; play.textContent = '▶'; return; } stopPrev(); res.querySelectorAll('.ss-play').forEach((x) => (x.textContent = '▶')); prevAudio = new Audio(t.url); prevAudio.play().catch(() => toast('Tap again to play the preview')); prevAudio.onended = () => { play.textContent = '▶'; playingId = null; }; playingId = t.id; play.textContent = '⏸'; } }, '▶'); play.classList.add('ss-play');
              return h('div', { class: 'conv' }, play, h('div', { class: 'meta' }, h('div', { class: 'nm', 'data-notranslate': '' }, t.title), h('div', { class: 'pv', 'data-notranslate': '' }, t.artist + (t.duration ? ' · ' + Math.floor(t.duration / 60) + ':' + String(t.duration % 60).padStart(2, '0') : ''))),
                h('button', { class: 'btn primary sm', type: 'button', onclick: () => { cfg.music = { url: t.url, title: t.title, artist: t.artist }; mm.close(); paintMusic(); } }, 'Use'));
            }));
          } catch (e) { say(e.message || 'Music search failed.'); }
        }
        const g2 = setInterval(() => { if (!res.isConnected) { stopPrev(); clearInterval(g2); } }, 400);
        q.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(search, 450); }); search(); setTimeout(() => q.focus(), 50);
      }
      // ---- preview (plays video + chosen music together, as viewers will see it) ----
      const previewBtn = h('button', { class: 'btn', type: 'button', onclick: () => {
        if (pa) { pa.pause(); pa = null; vid && vid.pause(); previewBtn.textContent = '▶ Preview'; return; }
        previewBtn.textContent = '⏸ Stop preview'; vid && (vid.currentTime = 0, vid.play().catch(() => {}));
        if (cfg.music) { pa = new Audio(cfg.music.url); pa.loop = true; pa.play().catch(() => toast('Tap Preview again to hear the music')); } else pa = { pause() {} };
      } }, '▶ Preview');
      const aud = h('select', { class: 'input', 'aria-label': 'Audience', onchange: (e) => (cfg.audience = e.target.value) }, h('option', { value: 'everyone' }, 'Everyone'), h('option', { value: 'followers' }, 'Followers only'));
      const go = h('button', { class: 'btn primary', type: 'button', style: 'width:100%', onclick: async () => {
        err.textContent = ''; go.disabled = true;
        try {
          if (needMedia && !cfg.files.length && !(cfg.fmt === 'mixed' && cfg.text.trim())) throw new Error('Choose media or write a text slide first.');
          if (!needMedia && !cfg.text.trim()) throw new Error('Write some text first.');
          if (cfg.fmt === 'mixed' && !cfg.files.length && !cfg.text.trim()) throw new Error('Choose media or write a text slide.');
          prog.el.hidden = !needMedia;
          const basePayload = { audience: cfg.audience, caption: cfg.fmt === 'text' ? cfg.text : '', bg: cfg.bg, text_color: cfg.color, font_size: cfg.size, muted: cfg.muted, overlay_text: cfg.ovText, overlay_y: cfg.ovY };
          if (cfg.music) Object.assign(basePayload, { music_url: cfg.music.url, music_title: cfg.music.title, music_artist: cfg.music.artist });
          if (needMedia) {
            const textSlides = cfg.fmt === 'mixed' ? cfg.text.split(/\n\s*---\s*\n/).map((x) => x.trim()).filter(Boolean) : [];
            const publishText = async () => { for (const caption of textSlides) await TC.api.post('/api/stories', { ...basePayload, caption: caption.slice(0, 300), bg: cfg.bg, text_color: cfg.color, font_size: cfg.size }); };
            if (textSlides.length && textFirst.querySelector('input').checked) await publishText();
            for (let n = 0; n < cfg.files.length; n++) {
              const file = cfg.files[n];
              const kind = file.type.startsWith('video/') ? 'video' : 'image';
              const media = await TC.upload(file, kind, (part) => prog.set((n + part) / Math.max(1, cfg.files.length)));
              await TC.api.post('/api/stories', { ...basePayload, media_id: media.media_id, caption: cfg.fmt === 'mixed' ? '' : basePayload.caption });
            }
            if (textSlides.length && !textFirst.querySelector('input').checked) await publishText();
          } else await TC.api.post('/api/stories', basePayload);
          document.dispatchEvent(new CustomEvent('tc:story')); toast(cfg.files.length > 1 ? cfg.files.length + ' stories shared' : 'Story shared'); m.close();
        } catch (x) { err.textContent = x.message; go.disabled = false; prog.el.hidden = true; }
      } }, 'Share story');
      body.replaceChildren(h('button', { class: 'backbtn', onclick: () => { stopPrev(); stepFmt(); } }, icon('back'), 'Back'),
        needMedia && !conf.uploads ? h('p', { class: 'notice' }, 'Photo and video uploads need file storage. The administrator has not connected Supabase yet, so only text stories can be shared right now.') : null,
        stage,
        (cfg.fmt === 'text' || cfg.fmt === 'mixed') ? h('div', {}, cfg.fmt === 'mixed' ? h('p', { class: 'muted small' }, 'Optional text slide (published with your selected media)') : null, area, lab('Background', dots(SBG, 'bg', '')), lab('Text colour', h('div', { class: 'row' }, colRow, colorIn)), lab('Font size', size)) : null,
        needMedia ? h('div', {}, pick, pickedCount, fileOrder, cfg.fmt === 'mixed' ? textFirst : null) : null,
        cfg.fmt === 'image' ? h('div', {}, ovIn, lab('Text colour', h('div', { class: 'row' }, colRow, colorIn)), lab('Text size', size), lab('Text position', ovY)) : null,
        cfg.fmt === 'video' ? mute : null,
        musicBox, previewBtn, aud, err, prog.el, go);
      paintMusic(); paint();
    }
    stepFmt(); return m;
  };
  const baseCompose = TC.compose;
  TC.compose = (start) => (start === 'story' ? TC.storyStudio() : baseCompose(start));

  // ---- tray ----
  TC.storyTray = () => {
    const row = h('div', { class: 'tray', 'aria-label': 'Stories' });
    async function load() {
      try {
        const r = await TC.api.get('/api/stories/tray');
        row.replaceChildren(...r.tray.map((t) => h('button', { class: 'tr-item' + (t.unseen ? ' unseen' : ''), onclick: () => (t.is_me && !t.count ? TC.compose('story') : TC.openStories(t.user.username, load)) },
          h('span', { class: 'ring' }, avatar(t.user), t.is_me ? h('span', { class: 'plus', onclick: (e) => { e.stopPropagation(); TC.compose('story'); } }, '+') : null), h('span', { class: 'tn' }, t.is_me ? 'Your story' : t.user.username.split(' ')[0]))));
      } catch { row.replaceChildren(); }
    }
    document.addEventListener('tc:story', load); load(); return row;
  };

  // ---- reels ----
  TC.addPage(/^\/reels$/, { auth: true, title: 'Reels' }, async (main) => {
    const feed = h('div', { class: 'reels' }); let offset = 0, busy = false, done = false; const vids = new Set();
    const sentinel = h('div', { class: 'reel-end' }); let reelCount = 0;
    function reel(p) {
      let liked = p.liked, likes = p.likes;
      const v = h('video', { src: p.media.url, loop: true, playsinline: true, autoplay: true, preload: 'auto' }); v.muted = !TC.mediaSound.get(); vids.add(v); TC.watchVideo(v, 0.5);
      const lk = h('button', { class: 'rl-btn' + (liked ? ' on' : ''), 'aria-label': 'Like' }, icon('heart'), h('span', {}, TC.fmt.compact(likes)));
      lk.onclick = async () => { const was = liked; liked = !was; likes += was ? -1 : 1; lk.classList.toggle('on', liked); lk.lastChild.textContent = TC.fmt.compact(likes); try { const r = await (was ? TC.api.del : TC.api.post)(`/api/posts/${p.id}/like`); likes = r.likes; liked = r.liked; lk.lastChild.textContent = TC.fmt.compact(likes); } catch (e) { liked = was; likes += was ? 1 : -1; lk.classList.toggle('on', liked); lk.lastChild.textContent = TC.fmt.compact(likes); toast(e.message); } };
      const snd = h('button', { class: 'rl-snd tc-media-sound-toggle', type: 'button', 'aria-label': TC.mediaSound.get() ? 'Mute video' : 'Turn sound on', onclick: (e) => { e.stopPropagation(); const enabled = v.muted; TC.mediaSound.set(enabled); vids.forEach((x) => { x.muted = !enabled; }); document.querySelectorAll('.rl-snd').forEach((x) => { x.textContent = TC.mediaSound.get() ? '🔊' : '🔇'; x.setAttribute('aria-label', TC.mediaSound.get() ? 'Mute video' : 'Turn sound on'); }); if (v.paused) v.play().catch(() => {}); } }, TC.mediaSound.get() ? '🔊' : '🔇');
      let last = 0; v.addEventListener('click', () => { const t = Date.now(); if (t - last < 320) { if (!liked) lk.click(); } else { v.paused ? v.play().catch(() => {}) : v.pause(); } last = t; });
      const rep = h('button', { class: 'rl-btn', 'aria-label': 'Repost', onclick: () => (TC.repostSheet ? TC.repostSheet(p, () => {}) : toast('Reposting is not available.')) }, icon('repost'), h('span', {}, TC.fmt.compact(p.reposts || 0)));
      const share = h('button', { class: 'rl-btn', 'aria-label': 'Share', onclick: () => TC.shareSheet({ title: 'Share', link: location.origin + '/post/' + p.id, onSend: (t, note) => TC.api.post(`/api/posts/${p.id}/share`, { ...t, note }) }) }, icon('send'), h('span', {}, 'Share'));
      const fbs = []; const paintF = () => fbs.forEach((b) => { b.textContent = p.author.is_following ? 'Following' : 'Follow'; b.classList.toggle('primary', !p.author.is_following); });
      const info = (cls) => { const fb = p.author.is_me || !TC.followBtn ? null : TC.followBtn(p.author, paintF); if (fb) fbs.push(fb);
        return h('div', { class: cls }, h('div', { class: 'rl-who' }, TC.link('/u/' + p.author.username, { class: 'row' }, avatar(p.author, 'sm'), h('b', {}, p.author.username, TC.vtick(p.author))), fb), p.body && TC.caption ? h('div', { class: 'rl-desc' }, TC.caption(null, p.body, { lines: 2 })) : p.body ? h('p', { class: 'rl-desc' }, p.body) : null, p.views ? h('div', { class: 'rl-views small', style: 'opacity:.85' }, TC.fmt.compact(p.views) + ' views') : null); };
      const box = h('div', { class: 'reel-box' }, v, info('rl-info'), snd);
      // Comments open in the same regular-size panel the home posts use (no page change), next to the reel; it closes by itself when the next reel comes in
      const cmtCount = h('span', {}, TC.fmt.compact(p.comments));
      const cmtBtn = h('button', { class: 'rl-btn', 'aria-label': 'Comments' }, icon('comment'), cmtCount);
      const side = h('div', { class: 'rl-side' });
      const anchor = { get isConnected() { return box.isConnected; }, getBoundingClientRect() { const b = box.getBoundingClientRect(), r = (side.isConnected ? side : box).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height, left: b.left, right: Math.max(b.right, r.right), width: b.width }; } };
      cmtBtn.onclick = () => (TC.openCommentPanel ? TC.openCommentPanel(p, anchor, () => { cmtCount.textContent = TC.fmt.compact(p.comments); }) : TC.nav('/post/' + p.id));
      const el = h('section', { class: 'reel' }, info('rl-left'), box,
        (side.append(lk, cmtBtn, rep, share,
          h('button', { class: 'rl-btn', 'aria-label': 'Save', onclick: async () => { try { await TC.api.post(`/api/posts/${p.id}/save`); toast('Saved'); } catch (e) { toast(e.message); } } }, icon('bookmark'))), side));
      if (TC.trackView) TC.trackView(p, el);
      return el;
    }
    const startId = parseInt(new URLSearchParams(location.search).get('start'), 10) || 0; const seenIds = new Set(); let startDone = !startId;
    async function load() {
      if (busy || done) return; busy = true;
      try {
        if (!startDone) { startDone = true; try { const sp = await TC.api.get('/api/posts/' + startId); const p0 = sp.post || sp; if (p0 && p0.id && p0.media && p0.media.kind === 'video') { seenIds.add(p0.id); feed.insertBefore(reel(p0), sentinel); } } catch { /* the normal reels still load */ } }
        const r = await TC.api.get('/api/reels?offset=' + offset);
        r.reels.filter((p) => !seenIds.has(p.id)).forEach((p) => { seenIds.add(p.id); feed.insertBefore(reel(p), sentinel); TC.adsAfter && TC.adsAfter('reels', ++reelCount, (n) => feed.insertBefore(n, sentinel), (a) => { const s = h('section', { class: 'reel adreel' }); s.append(a); return s; }); });
        if (!r.next_offset) { done = true; if (!feed.querySelector('.reel')) feed.insertBefore(h('div', { class: 'reel empty-reel' }, TC.empty('No reels yet', 'Be the first to share a short video.', h('button', { class: 'btn primary', onclick: () => TC.compose('reel') }, 'Create a reel'))), sentinel); } else offset = r.next_offset;
      } catch (e) { feed.insertBefore(h('div', { class: 'reel' }, TC.empty('Could not load reels', e.message)), sentinel); done = true; }
      busy = false;
    }
    const more = new IntersectionObserver((e) => e[0].isIntersecting && load(), { rootMargin: '600px' }); feed.append(sentinel); more.observe(sentinel);
    const step = (d) => feed.scrollBy({ top: d * feed.clientHeight, behavior: 'smooth' });
    const nav = h('div', { class: 'reels-nav' }, h('button', { class: 'rl-nav', 'aria-label': 'Previous reel', onclick: () => step(-1) }, '↑'), h('button', { class: 'rl-nav', 'aria-label': 'Next reel', onclick: () => step(1) }, '↓'));
    const key = (e) => { if (/input|textarea|select/i.test((e.target.tagName || '')) || e.target.isContentEditable || document.querySelector('.scrim, .modal')) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } };
    document.addEventListener('keydown', key);
    main.append(h('div', { class: 'reels-wrap' }, nav, h('div', { class: 'reels-top' }, TC.back('/home'), h('b', {}, 'Reels'), h('div', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => TC.compose('reel') }, icon('plus'), 'Reel')), feed));
    document.body.classList.add('on-reels'); load();
    return () => { document.removeEventListener('keydown', key); more.disconnect(); TC.stopWatchedVideo && TC.stopWatchedVideo(); vids.forEach((v) => v.pause()); document.body.classList.remove('on-reels'); };
  });
})();
