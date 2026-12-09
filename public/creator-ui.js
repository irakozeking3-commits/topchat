/* Creator dashboard (copyright status, eligible vs excluded views/likes/revenue, disputes) and view tracking for monetization. */
(() => {
  const TC = window.TC; const { h } = TC; const num = (n) => TC.fmt.num(n);
  // count a view once the post has been mostly visible (5 s for video, 1.5 s otherwise) (server de-duplicates per viewer/day and ignores the author)
  const seen = new Set();
  TC.trackView = (post, el) => {
    if (!('IntersectionObserver' in window) || !post || (TC.state.me && post.author && post.author.id === TC.state.me.id) || seen.has(post.id)) return; let t = 0;
    // started when the post is mostly visible; counted after 5 s of staying visible for video posts, 1.5 s for the others
    const isVideo = (post.items || []).some((x) => x.kind === 'video') || (post.media && post.media.kind === 'video'); const need = isVideo ? 5000 : 1500; let started = false;
    const io = new IntersectionObserver((es) => { for (const e of es) { clearTimeout(t);
      if (e.isIntersecting && e.intersectionRatio >= 0.6) {
        if (!started) { started = true; TC.api.post(`/api/posts/${post.id}/view`, { phase: 'start' }).catch(() => { started = false; }); }
        t = setTimeout(() => { if (seen.has(post.id)) return; seen.add(post.id); io.disconnect(); TC.api.post(`/api/posts/${post.id}/view`, { phase: 'count' }).then((r) => { if (r && r.counted) { post.views = (post.views || 0) + 1; const v = el.querySelector('.post-views'); if (v) { v.style.display = ''; v.textContent = TC.fmt.num(post.views) + ' view' + (post.views === 1 ? '' : 's'); } } }).catch(() => {}); }, need + 300);
      } } }, { threshold: [0.6] }); io.observe(el);
  };
  const badge = (it) => h('span', { class: 'cc-badge cc-' + it.status }, it.label);
  const disputeModal = (it, done) => {
    const reason = h('textarea', { class: 'input', rows: 5, placeholder: 'Explain why the flag is wrong: you created it, you hold a licence, or it is a false positive.', maxlength: 2000 }); const err = h('div', { class: 'err' });
    const btn = h('button', { class: 'btn primary', style: 'width:100%;margin-top:10px' }, 'Submit dispute');
    const m = TC.modal('Dispute copyright flag', h('div', {}, h('p', { class: 'muted small' }, it.match_title ? `Automated match: “${it.match_title}”${it.match_artist ? ' by ' + it.match_artist : ''}. A match is an indicator, not a final legal finding.` : 'This post is waiting for manual review.'), reason, err, h('p', { class: 'muted small' }, 'Evidence (optional): upload project files or a licence as a photo/video in a message to yourself, or paste a link in your explanation. An administrator will review and record the decision.'), btn));
    btn.onclick = () => TC.withBusy(btn, async () => { err.textContent = ''; try { await TC.api.post(`/api/creator/posts/${it.id}/dispute`, { reason: reason.value }); m.close(); TC.toast('Dispute submitted'); done(); } catch (e) { err.textContent = e.message; } }, 'Sending…');
  };
  const historyModal = async (it) => { const r = await TC.api.get(`/api/creator/posts/${it.id}/history`); TC.modal('Decision history', h('div', {}, ...(r.events.length ? r.events.map((e) => h('div', { class: 'card', style: 'margin-bottom:8px' }, h('b', {}, e.action.replace(/_/g, ' ')), h('span', { class: 'muted small' }, ' · ' + e.actor_kind + ' · ' + new Date(e.created_at * 1000).toLocaleString()), h('div', { class: 'small' }, (e.from_status ? e.from_status + ' → ' : '') + e.to_status), e.note ? h('div', { class: 'muted small' }, e.note) : null)) : [h('p', { class: 'muted' }, 'No decisions yet.')]))); };
  TC.addPage(/^\/creator\/dashboard$/, { auth: true, title: 'Creator dashboard' }, async (main) => {
    const box = h('div', { class: 'content' }, TC.pageHead('Creator dashboard', { fallback: '/creator' }), TC.skeleton(2)); main.append(box); let offset = 0;
    const list = h('div', {}); const more = h('button', { class: 'btn', style: 'width:100%;margin-top:10px', hidden: true }, 'Load more');
    const stat = (l, v, cls) => h('div', { class: 'stat ' + (cls || '') }, h('b', {}, v), h('span', {}, l));
    const row = (it) => h('div', { class: 'card cc-item' }, h('div', { class: 'row', style: 'flex-wrap:wrap' }, h('div', { class: 'grow', style: 'min-width:0' }, TC.link('/post/' + it.id, {}, h('b', {}, (it.body || (it.is_reel ? 'Reel' : it.media_kind || 'Post')).slice(0, 60))), h('div', { class: 'muted small' }, new Date(it.created_at * 1000).toLocaleDateString() + (it.media_kind ? ' · ' + (it.is_reel ? 'reel' : it.media_kind) : ' · text'))), badge(it)),
      h('div', { class: 'cc-nums small' }, h('span', {}, 'Eligible views ', h('b', {}, num(it.eligible_views))), h('span', {}, 'Excluded views ', h('b', {}, num(it.excluded_views))), h('span', {}, 'Eligible likes ', h('b', {}, num(it.eligible_likes))), h('span', {}, 'Excluded likes ', h('b', {}, num(it.excluded_likes))), h('span', {}, 'Revenue ', h('b', {}, 'RWF ' + num(it.revenue_rwf)))),
      it.note ? h('div', { class: 'muted small' }, it.note) : null, h('div', { class: 'row', style: 'margin-top:6px;gap:8px' }, it.can_dispute ? h('button', { class: 'btn sm', onclick: () => disputeModal(it, () => load(true)) }, 'Dispute') : null, it.open_dispute ? h('span', { class: 'muted small' }, 'Dispute under review') : null, h('button', { class: 'linkbtn small', onclick: () => historyModal(it).catch((e) => TC.toast(e.message)) }, 'History')));
    let head = null;
    async function load(reset) { if (reset) offset = 0; try { const r = await TC.api.get('/api/creator/dashboard?offset=' + offset); const s = r.summary;
        if (reset || !head) { head = h('div', {}, r.provider_configured ? null : h('div', { class: 'notice' }, 'Automated copyright verification is not configured on this server. New photo and video posts are marked “Pending review” until a reviewer checks them, and earn nothing until then.'), h('p', { class: 'muted small' }, r.note),
          h('div', { class: 'statgrid' }, stat('Total uploaded', num(s.total_content)), stat('Copyright-cleared', num(s.cleared)), stat('Copyright-flagged', num(s.flagged)), stat('Pending reviews', num(s.pending)), stat('Disputed', num(s.disputed)), stat('Eligible views', num(s.eligible_views)), stat('Excluded views', num(s.excluded_views)), stat('Eligible likes', num(s.eligible_likes)), stat('Excluded likes', num(s.excluded_likes)), stat('Estimated eligible revenue', 'RWF ' + num(s.estimated_revenue_rwf)), stat('Actual approved revenue', 'RWF ' + num(s.approved_revenue_rwf))),
          h('p', { class: 'muted small' }, s.rpm_rwf ? `Estimate = eligible views × RWF ${num(s.rpm_rwf)} per 1,000. Actual revenue is credited to your wallet when the administrator approves a payout run.` : 'The revenue rate has not been set by the administrator yet, so estimated revenue is RWF 0. Tips are separate from content revenue.'), h('h3', {}, 'Your content')); box.replaceChildren(TC.pageHead('Creator dashboard', { fallback: '/creator' }), head, list, more); }
        if (reset) list.replaceChildren(); r.items.forEach((it) => list.append(row(it))); if (!r.items.length && reset) list.append(TC.empty('No content yet', 'Post a photo, video or reel to see its copyright and monetization status here.')); offset = r.next_offset; more.hidden = !r.next_offset;
      } catch (e) { box.replaceChildren(TC.pageHead('Creator dashboard', { fallback: '/creator' }), TC.empty('Could not load', e.message, h('button', { class: 'btn', onclick: () => load(true) }, 'Try again'))); } }
    more.onclick = () => load(false); load(true);
  });
  // ---- creator analytics ----
  TC.addPage(/^\/creator\/analytics$/, { auth: true, title: 'Analytics' }, async (main) => {
    const box = h('div', { class: 'content' }, TC.pageHead('Analytics', { fallback: '/creator' }), TC.skeleton(2)); main.append(box); let days = 28;
    const spark = (arr, label) => { const max = Math.max(1, ...arr.map((x) => x.n)); return h('div', { class: 'card' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', {}, label), h('span', { class: 'muted small' }, num(arr.reduce((a, x) => a + x.n, 0)))),
      h('div', { style: 'display:flex;align-items:flex-end;gap:2px;height:70px;margin-top:8px' }, arr.map((x) => h('i', { title: x.day + ': ' + x.n, style: `flex:1;min-width:2px;border-radius:2px 2px 0 0;background:var(--accent,#2563eb);height:${Math.max(3, Math.round(x.n / max * 100))}%;opacity:${x.n ? 1 : .25}` })))); };
    const stat = (l, v) => h('div', { class: 'stat' }, h('b', {}, v), h('span', {}, l));
    async function load() {
      try {
        const r = await TC.api.get('/api/creator/analytics?days=' + days); const t = r.totals; const e = r.earnings;
        const tabs = h('div', { class: 'row', style: 'gap:8px;margin:8px 0' }, [7, 28, 90].map((d) => h('button', { class: 'btn sm' + (d === days ? ' primary' : ''), onclick: () => { days = d; load(); } }, 'Last ' + d + ' days')));
        box.replaceChildren(TC.pageHead('Analytics', { fallback: '/creator' }), tabs,
          h('div', { class: 'statgrid' }, stat('Followers', num(t.followers)), stat('New followers', '+' + num(t.new_followers)), stat('Views', num(t.views)), stat('Likes', num(t.likes)), stat('Comments', num(t.comments)), stat('Posts', num(t.posts)), stat('Engagement rate', t.engagement_rate + '%'), stat('Views, all time', num(t.post_views_all_time))),
          spark(r.series.views, 'Views per day'), spark(r.series.likes, 'Likes per day'), spark(r.series.followers, 'New followers per day'),
          h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Ad earnings'), e.monetized ? h('p', {}, `Earned in this period: RWF ${num(e.earned_rwf)}. Wallet: RWF ${num(e.wallet_rwf)}. `, TC.link('/wallet', {}, 'Open wallet')) : h('p', { class: 'muted' }, 'Only monetized accounts share in ad revenue. ', TC.link('/wallet', {}, 'See how to apply')),
            h('p', { class: 'muted small' }, 'Your share is calculated every day from the valid views your copyright-cleared posts received. Video views count after 5 seconds.')),
          h('h3', {}, 'Top content'), ...(r.top.length ? r.top.map((p) => h('div', { class: 'card' }, h('div', { class: 'row', style: 'flex-wrap:wrap;gap:12px' }, h('div', { class: 'grow', style: 'min-width:0' }, TC.link('/post/' + p.id, {}, h('b', {}, (p.body || (p.is_reel ? 'Reel' : p.media_kind || 'Post')).slice(0, 70))), h('div', { class: 'muted small' }, new Date(p.created_at * 1000).toLocaleDateString())),
            h('div', { class: 'cc-nums small' }, h('span', {}, 'Views ', h('b', {}, num(p.views))), h('span', {}, 'Likes ', h('b', {}, num(p.likes))), h('span', {}, 'Comments ', h('b', {}, num(p.comments))), h('span', {}, 'Saves ', h('b', {}, num(p.saves))), h('span', {}, 'Reposts ', h('b', {}, num(p.reposts))))))) : [TC.empty('No posts yet', 'Post something to see how it performs.')]));
      } catch (x) { box.replaceChildren(TC.pageHead('Analytics', { fallback: '/creator' }), TC.empty('Could not load', x.message, h('button', { class: 'btn', onclick: load }, 'Try again'))); }
    } load();
  });
})();
