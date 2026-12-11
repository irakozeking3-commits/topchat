
'use strict';
// Post card v2 (Instagram-style): like · comment · repost · share · save, "more / less" captions, a comments panel that opens
// BESIDE the photo/video (never resizing or restarting it), repost + share sheets.
// Overrides TC.postCard from pages.js.
(function () {
  const { h, icon, avatar, ago, state, toast, skeleton } = TC;

  Object.assign(TC.icons, {
    repost: '<path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
    reply: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v3"/>',
    fwd: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0-6 6v3"/>',
    pin: '<path d="M12 17v5M9 3h6l-1 7 3 3v2H7v-2l3-3z"/>',
    bellOff: '<path d="M13.7 21a2 2 0 0 1-3.4 0M18 8a6 6 0 0 0-9.3-5M6 6c0 7-3 9-3 9h13M1 1l22 22"/>',
    users2: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4"/>',
    expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    chevron: '<path d="M9 18l6-6-6-6"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    checks: '<path d="M18 6L7 17l-5-5M22 10l-7.5 7.5"/>',
    heartFill: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" fill="currentColor"/>',
    image2: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
    palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2a10 10 0 1 0 0 20 2 2 0 0 0 2-2c0-.6-.2-1-.5-1.4-.3-.4-.5-.8-.5-1.4a2 2 0 0 1 2-2h2.4A4.7 4.7 0 0 0 22 10.5C22 5.8 17.5 2 12 2z"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    star: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  });

  const short = (n) => TC.fmt.compact(n || 0);
  const err = (e) => toast(e.message || 'Something went wrong');
  const convName = (c) => (c.is_group ? c.title || 'Group' : c.user ? c.user.username : 'Chat');

  // ---------- scroll-aware post music controller ----------
  const postMusicItems = new Map();
  let postMusicObserver = null;
  let activePostMusic = null;
  let postMusicCleanupObserver = null;

  function updatePostMusicButton(item) {
    if (!item || !item.button) return;

    const playing = !item.audio.paused;

    item.button.textContent =
      (playing ? '⏸ ' : '♪ ') + item.title;

    item.button.classList.toggle('playing', playing);

    item.button.setAttribute(
      'aria-label',
      playing ? 'Pause post music' : 'Play post music'
    );
  }

  function stopPostMusic(item, reset = true) {
    if (!item) return;

    if (!item.audio.paused) {
      item.audio.pause();
    }

    item.active = false;

    if (reset) {
      item.userPaused = false;
      item.attempted = false;
    }

    if (activePostMusic === item) {
      activePostMusic = null;
    }

    updatePostMusicButton(item);
  }

  function processPostMusicVisibility() {
    let selected = null;

    postMusicItems.forEach((item, element) => {
      if (!element.isConnected) {
        stopPostMusic(item);
        if (postMusicObserver) postMusicObserver.unobserve(element);
        postMusicItems.delete(element);
        return;
      }

      if (
        item.ratio >= 0.35 &&
        (!selected || item.ratio > selected.ratio)
      ) {
        selected = item;
      }
    });

    postMusicItems.forEach((item) => {
      if (item !== selected) {
        if (item.active || !item.audio.paused) {
          stopPostMusic(item);
        }
      }
    });

    if (!selected) {
      activePostMusic = null;
      return;
    }

    if (activePostMusic !== selected) {
      if (activePostMusic) {
        stopPostMusic(activePostMusic);
      }

      selected.active = true;
      selected.userPaused = false;
      selected.attempted = false;
      activePostMusic = selected;
    }

    // Do not repeatedly retry autoplay after the browser rejects it.
    if (!selected.userPaused && !selected.attempted) {
      selected.attempted = true;

      selected.audio.play()
        .then(() => updatePostMusicButton(selected))
        .catch(() => {
          // Browser autoplay restrictions may require a user tap.
          updatePostMusicButton(selected);
        });
    }
  }

  function initializePostMusicObserver() {
    if (postMusicObserver || !('IntersectionObserver' in window)) return;

    postMusicObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const item = postMusicItems.get(entry.target);

        if (item) {
          item.ratio = entry.isIntersecting
            ? entry.intersectionRatio
            : 0;
        }
      });

      processPostMusicVisibility();
    }, {
      threshold: [0, 0.15, 0.35, 0.6, 0.85, 1]
    });

    // Remove audio belonging to cards deleted from the document.
    if ('MutationObserver' in window && document.documentElement) {
      postMusicCleanupObserver = new MutationObserver(() => {
        let removed = false;

        postMusicItems.forEach((item, element) => {
          if (!element.isConnected) {
            stopPostMusic(item);

            if (postMusicObserver) {
              postMusicObserver.unobserve(element);
            }

            postMusicItems.delete(element);
            removed = true;
          }
        });

        if (removed) processPostMusicVisibility();
      });

      postMusicCleanupObserver.observe(document.documentElement, {
        childList: true,
        subtree: true
      });
    }
  }

  function registerPostMusic(element, item) {
    if (!element || !item || !item.audio) return;

    initializePostMusicObserver();

    postMusicItems.set(element, item);

    if (postMusicObserver) {
      postMusicObserver.observe(element);
    }
  }

  // ---------- caption with "more / less" ----------
  TC.caption = (author, text, { lines = 2, link = true } = {}) => {
    const t = h('div', { class: 'cap-t', style: `--lines:${lines}` }, author ? [TC.link('/u/' + author.username, { class: 'cap-a' }, h('b', {}, author.username)), ' '] : null, text);
    const btn = h('button', { class: 'cap-more', type: 'button', hidden: true, 'aria-expanded': 'false' }, 'Show more');
    let open = false;

    btn.onclick = () => {
      open = !open;
      t.classList.toggle('open', open);
      btn.textContent = open ? 'Show less' : 'Show more';
      btn.setAttribute('aria-expanded', String(open));
    };

    const wrap = h('div', { class: 'cap' }, t, btn);
    const check = () => {
      if (open) return;
      btn.hidden = !(t.scrollHeight > t.clientHeight + 1);
    };

    new ResizeObserver(check).observe(t);
    setTimeout(check, 0);

    wrap.setText = (nt) => {
      t.lastChild.nodeType === 3 ? (t.lastChild.textContent = nt) : null;
      check();
    };

    return wrap;
  };

  // ---------- share sheet (people + groups, optional note, copy link) ----------
  TC.shareSheet = ({ title = 'Share', link, onSend }) => {
    const picked = new Map();
    const out = h('div', { class: 'sharelist' });
    const note = h('input', {
      class: 'input',
      placeholder: 'Write a message… (optional)',
      maxlength: 300,
      'aria-label': 'Message'
    });

    const send = h('button', {
      class: 'btn primary',
      style: 'width:100%;margin-top:10px',
      disabled: true
    }, 'Send');

    const q = h('input', {
      class: 'input',
      placeholder: 'Search people',
      'aria-label': 'Search people',
      oninput: () => search()
    });

    let timer;
    const key = (x) => (x.conv ? 'c' + x.conv : 'u' + x.username);

    const row = (x) => {
      const on = picked.has(key(x));

      return h('button', {
        class: 'conv' + (on ? ' sel' : ''),
        type: 'button',
        'aria-pressed': String(on),
        onclick: () => {
          if (on) picked.delete(key(x));
          else {
            if (picked.size >= 5) return toast('You can send to up to 5 chats at once.');
            picked.set(key(x), x);
          }
          paint();
        }
      },
        x.av,
        h('div', { class: 'meta' },
          h('div', { class: 'nm' }, x.name),
          h('div', { class: 'pv' }, x.sub || '')
        ),
        h('span', { class: 'tick' + (on ? ' on' : '') }, on ? icon('check') : null)
      );
    };

    let items = [];

    const recents = () => (TC.messenger.convs || [])
      .filter((c) => c.accepted !== 0)
      .slice(0, 12)
      .map((c) => ({
        conv: c.id,
        name: convName(c),
        sub: c.is_group ? 'Group' : '@' + c.user.username,
        av: c.is_group ? h('span', { class: 'av' }, icon('users2')) : avatar(c.user)
      }));

    const paint = () => {
      out.replaceChildren(
        ...items.map(row),
        items.length ? null : h('p', { class: 'muted small', style: 'padding:8px' }, 'No one found.')
      );

      send.disabled = !picked.size;
      send.textContent = picked.size ? `Send to ${picked.size}` : 'Send';
    };

    items = recents();
    paint();

    const search = () => {
      clearTimeout(timer);
      const s = q.value.trim();

      if (s.length < 2) {
        items = recents();
        return paint();
      }

      timer = setTimeout(async () => {
        try {
          const r = await TC.api.get('/api/search?q=' + encodeURIComponent(s));
          if (s !== q.value.trim()) return;

          items = r.users
            .filter((u) => u.id !== state.me.id)
            .map((u) => ({
              username: u.username,
              name: u.username,
              sub: u.username,
              tick: u.verified,
              av: avatar(u)
            }));

          paint();
        } catch {
          /* ignore */
        }
      }, 250);
    };

    send.onclick = async () => {
      send.disabled = true;

      const t = { usernames: [], conversation_ids: [] };

      picked.forEach((x) => (
        x.conv
          ? t.conversation_ids.push(x.conv)
          : t.usernames.push(x.username)
      ));

      try {
        await onSend(t, note.value.trim());
        m.close();
        toast('Sent ✓');
        TC.messenger.loadConvs && TC.messenger.loadConvs();
      } catch (e) {
        err(e);
        send.disabled = false;
      }
    };

    const copy = link
      ? h('button', {
          class: 'btn',
          type: 'button',
          onclick: () => navigator.clipboard.writeText(link)
            .then(() => toast('Link copied'), () => toast('Could not copy the link'))
        }, icon('copy'), 'Copy link')
      : null;

    const native = link && navigator.share
      ? h('button', {
          class: 'btn',
          type: 'button',
          onclick: () => navigator.share({ url: link }).catch(() => {})
        }, 'More apps…')
      : null;

    const m = TC.modal(title,
      h('div', {}, q, out, note, send,
        h('div', { class: 'row', style: 'margin-top:10px;flex-wrap:wrap' }, copy, native)
      )
    );

    return m;
  };

  // ---------- repost sheet ----------
  function repostSheet(p, after) {
    if (p.author.id === state.me.id) return toast('You cannot repost your own post.');
    if (!p.reposted && !p.can_repost) return toast('The creator has not allowed reposts of this content.');

    const cap = h('textarea', {
      class: 'input',
      placeholder: 'Add a caption (optional)',
      maxlength: 500,
      rows: 3,
      'aria-label': 'Repost caption'
    });

    const e = h('div', { class: 'err', role: 'alert' });

    const prev = h('div', { class: 'rp-prev' },
      p.media ? TC.mediaNode(p.media, { controls: false, muted: true, alt: '' }) : null,
      h('div', { class: 'rp-meta' },
        h('b', {}, p.author.username),
        h('span', { class: 'muted small' }, ' @' + p.author.username)
      )
    );

    let m;

    const body = p.reposted
      ? h('div', {},
          prev,
          h('p', { class: 'muted' }, 'You reposted this to your profile.'),
          h('button', {
            class: 'btn danger',
            style: 'width:100%',
            onclick: async () => {
              try {
                const r = await TC.api.del(`/api/posts/${p.id}/repost`);
                p.reposted = false;
                p.reposts = r.reposts;
                m.close();
                after();
                toast('Repost removed');
              } catch (x) {
                err(x);
              }
            }
          }, 'Remove repost')
        )
      : h('div', {},
          prev,
          cap,
          h('p', { class: 'muted small' }, 'Your repost shows on your profile and in your followers’ feeds. It always credits @' + p.author.username + ' and links back to the original.'),
          e,
          h('button', {
            class: 'btn primary',
            style: 'width:100%',
            onclick: async (ev) => {
              ev.target.disabled = true;
              try {
                const r = await TC.api.post(`/api/posts/${p.id}/repost`, { caption: cap.value });
                p.reposted = true;
                p.reposts = r.reposts;
                m.close();
                after();
                toast('Reposted ✓');
              } catch (x) {
                e.textContent = x.message;
                ev.target.disabled = false;
              }
            }
          }, 'Repost')
        );

    m = TC.modal(p.reposted ? 'Your repost' : 'Repost', body);
  }

  TC.repostSheet = repostSheet;

  // ---------- comments (shared by side panel and inline box) ----------
  function commentsView(p, onCount) {
    const list = h('div', { class: 'cmt-list' });

    const input = h('input', {
      class: 'input',
      placeholder: 'Add a comment…',
      maxlength: 1000,
      'aria-label': 'Add a comment',
      onkeydown: (e) => {
        if (e.key === 'Enter') send();
      }
    });

    // comment likes (with the number of likes) appear on home-feed posts only
    const withLikes = !!p.liked_by;
    const likeBtnFor = (c) => {
      let liked = !!c.liked, n = Number(c.likes) || 0, busy = false;
      const num = h('span', { class: 'cl-n' });
      const btn = h('button', { class: 'cmt-like', type: 'button', 'aria-label': 'Like comment' }, icon('heart'), num);
      const paint = () => { btn.classList.toggle('on', liked); btn.setAttribute('aria-pressed', String(liked)); num.textContent = n ? short(n) : ''; };
      btn.onclick = async () => {
        if (busy) return; busy = true;
        const was = liked; liked = !was; n += was ? -1 : 1; paint();
        try { const r = await (was ? TC.api.del : TC.api.post)(`/api/comments/${c.id}/like`); liked = r.liked; n = r.likes; }
        catch (e) { liked = was; n += was ? 1 : -1; err(e); }
        busy = false; paint();
      };
      paint(); return btn;
    };

    const node = (c) => h('div', { class: 'cmt' },
      avatar({ full_name: c.username, avatar_url: c.avatar_url }, 'sm'),
      h('div', { class: 'bub' },
        TC.link('/u/' + c.username, {}, h('b', {}, c.username, TC.vtick(c))),
        ' ',
        c.body,
        h('div', { class: 'muted small' }, ago(c.created_at))
      ),
      withLikes ? likeBtnFor(c) : null
    );

    async function send() {
      const body = input.value.trim();
      if (!body) return;

      try {
        const r = await TC.api.post(`/api/posts/${p.id}/comments`, { body });
        input.value = '';
        list.querySelector('.muted.empty')?.remove();
        list.append(node(r.comment));
        p.comments++;
        onCount();
        list.scrollTop = list.scrollHeight;
      } catch (e) {
        err(e);
      }
    }

    TC.api.get(`/api/posts/${p.id}/comments`)
      .then((r) => {
        list.replaceChildren(...r.comments.map(node));

        if (!r.comments.length) {
          list.append(h('p', { class: 'muted small empty' }, 'No comments yet. Be the first.'));
        }
      })
      .catch((e) => list.replaceChildren(h('p', { class: 'err' }, e.message)));

    return {
      list,
      bar: h('div', { class: 'cmt-input' },
        input,
        h('button', { class: 'btn primary sm', onclick: send }, 'Post')
      ),
      focus: () => input.focus()
    };
  }

  let panel = null;

  function closePanel() {
    if (!panel) return;
    panel.cleanup();
    panel.el.remove();
    panel = null;
    document.body.classList.remove('cmt-open');
  }

  TC.closeCommentPanel = closePanel;
  TC.openCommentPanel = (p, anchor, onCount) => openPanel(p, anchor, onCount || (() => {}));

  function openPanel(p, anchor, onCount) {
    if (panel && panel.pid === p.id) return closePanel();
    closePanel();

    const room = window.innerWidth - anchor.getBoundingClientRect().right - 20;
    const side = window.matchMedia('(min-width: 900px)').matches && room >= 280;
    const v = commentsView(p, onCount);

    const head = h('div', { class: 'cp-head' },
      TC.link('/u/' + p.author.username, {}, avatar(p.author, 'sm')),
      h('div', { class: 'grow' }, h('b', {}, p.author.username)),
      h('button', {
        class: 'icon-btn',
        'aria-label': 'Close comments',
        onclick: closePanel
      }, icon('x'))
    );

    const el = h('aside', {
      class: 'cpanel ' + (side ? 'side' : 'sheet'),
      role: 'complementary',
      'aria-label': 'Comments'
    },
      head,
      p.body ? h('div', { class: 'cp-cap' }, TC.caption(p.author, p.body, { lines: 2 })) : null,
      v.list,
      v.bar
    );

    document.body.append(el);
    document.body.classList.add('cmt-open');

    const place = () => {
      if (!side) return;

      const r = anchor.getBoundingClientRect();
      const W = window.innerWidth;
      const H = window.innerHeight;
      let left = r.right + 12;
      const pw = Math.max(280, Math.min(380, W - 8 - left));

      if (left + pw > W - 8) left = W - pw - 8;

      const top = Math.max(8, Math.min(r.top, H - 260));
      const ht = Math.min(Math.max(r.height, 440), H - top - 8);

      Object.assign(el.style, {
        left: left + 'px',
        top: top + 'px',
        width: pw + 'px',
        height: ht + 'px'
      });
    };

    place();

    const onMove = () => {
      if (!anchor.isConnected) return closePanel();
      // the post / reel this panel belongs to has scrolled away (user went to the next one): hide the panel automatically
      const ar = anchor.getBoundingClientRect();
      if (ar.height > 0) {
        const seen = Math.min(ar.bottom, window.innerHeight) - Math.max(ar.top, 0);
        if (seen < ar.height * 0.5) return closePanel();
      }
      place();
    };

    window.addEventListener('scroll', onMove, { passive: true, capture: true });
    window.addEventListener('resize', onMove);

    const iv = setInterval(onMove, 700);
    const esc = (e) => e.key === 'Escape' && closePanel();

    document.addEventListener('keydown', esc);

    panel = {
      pid: p.id,
      el,
      cleanup: () => {
        window.removeEventListener('scroll', onMove, true);
        window.removeEventListener('resize', onMove);
        clearInterval(iv);
        document.removeEventListener('keydown', esc);
      }
    };

    v.focus();
  }

  // ---------- "Liked by" (home feed): the most-followed people who liked the post, then "and N others" ----------
  function likersModal(p) {
    const box = h('div', { class: 'lb-list' }, h('p', { class: 'muted small' }, 'Loading…'));
    const m = TC.modal('Likes', box);
    TC.api.get(`/api/posts/${p.id}/likes`).then((r) => {
      box.replaceChildren(...(r.users.length ? r.users.map((u) => h('div', { class: 'lb-row' },
        TC.link('/u/' + u.username, { class: 'row', onclick: () => m.close() }, avatar(u, 'sm'), h('div', {}, h('b', {}, u.username, TC.vtick(u)), h('div', { class: 'muted small' }, u.full_name || ''))))) : [h('p', { class: 'muted small' }, 'No likes yet.')]));
    }).catch((e) => box.replaceChildren(h('p', { class: 'err' }, e.message)));
  }

  function likedByRow(p) {
    const lb = p.liked_by; if (!lb || !lb.users || !lb.users.length) return null;
    const names = [];
    lb.users.forEach((u, i) => { if (i) names.push(i === lb.users.length - 1 && !lb.others ? ' and ' : ', '); names.push(TC.link('/u/' + u.username, {}, h('b', {}, u.username))); });
    return h('div', { class: 'likedby' },
      h('div', { class: 'lb-stack' }, ...lb.users.map((u) => h('span', { class: 'lb-av' }, avatar(u, 'sm')))),
      h('div', { class: 'lb-txt' }, 'Liked by ', ...names,
        lb.others ? [' and ', h('button', { class: 'lb-more', type: 'button', onclick: () => likersModal(p) }, h('b', {}, short(lb.others) + (lb.others === 1 ? ' other' : ' others')))] : null));
  }

  // ---------- the card ----------
  function postCard(p, opts = {}) {
    const mine = p.author.id === state.me.id;
    const rp = opts.repost || null;
    const mineRepost = rp && rp.user.id === state.me.id;

    const count = (n, extra) => h('span', { class: 'n' }, n ? short(n) : '', extra || null);

    const likeN = count(p.likes);
    const cmtN = count(p.comments);
    const repN = count(p.reposts);

    const likeBtn = h('button', {
      class: 'act like' + (p.liked ? ' on' : ''),
      'aria-pressed': String(p.liked),
      'aria-label': 'Like'
    }, icon('heart'), likeN);

    const paintLike = () => {
      likeBtn.classList.toggle('on', p.liked);
      likeBtn.setAttribute('aria-pressed', String(p.liked));
      likeN.textContent = p.likes ? short(p.likes) : '';
    };

    likeBtn.onclick = async () => {
      const was = p.liked;
      p.liked = !was;
      p.likes += was ? -1 : 1;
      paintLike();

      try {
        const r = await (was ? TC.api.del : TC.api.post)(`/api/posts/${p.id}/like`);
        p.likes = r.likes;
        p.liked = r.liked;
        paintLike();
      } catch (e) {
        p.liked = was;
        p.likes += was ? 1 : -1;
        paintLike();
        err(e);
      }
    };

    const saveBtn = h('button', {
      class: 'act save' + (p.saved ? ' on' : ''),
      'aria-label': 'Save',
      'aria-pressed': String(p.saved)
    }, icon('bookmark'));

    saveBtn.onclick = async () => {
      const was = p.saved;
      p.saved = !was;
      saveBtn.classList.toggle('on', p.saved);
      saveBtn.setAttribute('aria-pressed', String(p.saved));

      try {
        await (was ? TC.api.del : TC.api.post)(`/api/posts/${p.id}/save`);
        toast(was ? 'Removed from saved' : 'Saved');
      } catch (e) {
        p.saved = was;
        saveBtn.classList.toggle('on', was);
        err(e);
      }
    };

    const repBtn = h('button', {
      class: 'act rep' + (p.reposted ? ' on' : ''),
      'aria-label': 'Repost'
    }, icon('repost'), repN);

    const paintRep = () => {
      repBtn.classList.toggle('on', !!p.reposted);
      repN.textContent = p.reposts ? short(p.reposts) : '';
    };

    repBtn.onclick = () => repostSheet(p, paintRep);

    if (!mine && !p.can_repost && !p.reposted) {
      repBtn.classList.add('dim');
    }

    const shareBtn = h('button', {
      class: 'act',
      'aria-label': 'Share'
    }, icon('send'));

    shareBtn.onclick = () => TC.shareSheet({
      title: 'Share',
      link: location.origin + '/post/' + p.id,
      onSend: (t, note) => TC.api.post(`/api/posts/${p.id}/share`, { ...t, note })
    });

    const cmtBtn = h('button', {
      class: 'act',
      'aria-label': 'Comments'
    }, icon('comment'), cmtN);

    const upd = () => {
      cmtN.textContent = p.comments ? short(p.comments) : '';
      viewAll.textContent = p.comments
        ? `View all ${short(p.comments)} comment${p.comments === 1 ? '' : 's'}`
        : 'Add a comment…';
    };

    const viewAll = h('button', { class: 'viewall', type: 'button' }, '');

    const postItems = Array.isArray(p.items) && p.items.length ? p.items : (p.media ? [{ type: 'media', url: p.media.url, kind: p.media.kind }] : (p.body ? [{ type: 'text', text: p.body, bg: p.post_bg, text_color: p.text_color, font_size: p.font_size }] : []));
    let slideIndex = 0;
    const reelInline = !!(p.media && p.media.kind === 'video' && p.is_reel);
    const slideStage = h('div', { class: 'pmedia-stage' });
    const slideCount = postItems.length > 1 ? h('span', { class: 'pmedia-count', 'aria-live': 'polite' }, '1/' + postItems.length) : null;
    const slidePrev = postItems.length > 1 ? h('button', { class: 'pmedia-nav prev', type: 'button', 'aria-label': 'Previous slide', onclick: () => showSlide(slideIndex - 1) }, '‹') : null;
    const slideNext = postItems.length > 1 ? h('button', { class: 'pmedia-nav next', type: 'button', 'aria-label': 'Next slide', onclick: () => showSlide(slideIndex + 1) }, '›') : null;
    function showSlide(next) {
      slideIndex = (next + postItems.length) % postItems.length;
      const item = postItems[slideIndex];
      let node;
      if (item.type === 'text') {
        const bg = item.bg || 'g1';
        node = h('div', { class: 'body-wrap post-text-story ' + (bg.startsWith('#') ? '' : bg), style: `color:${item.text_color || '#ffffff'};font-size:${Math.max(16, Math.min(64, Number(item.font_size) || 28))}px;${bg.startsWith('#') ? 'background:' + bg + ';' : ''}` }, h('div', { class: 'cap-t open' }, item.text || ''));
      } else {
        const media = { url: item.url, kind: item.kind };
        node = TC.mediaNode(media, { alt: p.body || 'Post media', controls: item.kind === 'video', loop: item.kind === 'video', muted: item.kind === 'video' ? !TC.mediaSound.get() : undefined });
        if (item.kind === 'video') {
          const video = node.matches && node.matches('video') ? node : node.querySelector('video');
          if (video) { video.loop = true; video.muted = !TC.mediaSound.get(); video.setAttribute('controlsList', 'nofullscreen'); TC.watchVideo(video, 0.5); }
        }
      }
      slideStage.replaceChildren(node);
      if (slideCount) slideCount.textContent = (slideIndex + 1) + '/' + postItems.length;
      if (slidePrev) slidePrev.disabled = postItems.length < 2;
      if (slideNext) slideNext.disabled = postItems.length < 2;
    }
    if (postItems.length) showSlide(0);
    // A single text post should render directly, not inside a media container.
// Images, videos and multi-item carousels retain their existing wrapper.
const singleTextPost =
  postItems.length === 1 &&
  postItems[0].type === 'text';

const mediaBox = postItems.length
  ? singleTextPost
    ? slideStage.firstElementChild
    : h('div', {
        class: 'pmedia' +
          (reelInline ? ' reel-inline' : '') +
          (postItems.length > 1 ? ' pmedia-carousel' : '')
      },
      slideStage,
      slidePrev,
      slideNext,
      slideCount
    )
  : null;

    // swipe left/right to move through a carousel
    if (mediaBox && postItems.length > 1 && mediaBox.addEventListener) {
      let sx = 0, sy = 0, moved = false;
      mediaBox.addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; moved = false; }, { passive: true });
      mediaBox.addEventListener('touchend', (e) => { const t = e.changedTouches[0]; const dx = t.clientX - sx, dy = t.clientY - sy; if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) { moved = true; showSlide(slideIndex + (dx < 0 ? 1 : -1)); } }, { passive: true });
    }
    // double-click / double-tap on a video opens it in Reels (images keep their own double-tap behaviour)
    if (mediaBox && mediaBox.addEventListener) {
      let lastTap = 0; const toReels = (e) => { const v = e.target && e.target.closest ? e.target.closest('video') : null; if (!v) return false; e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); /* never let the browser's own double-click-to-fullscreen run */ try { const fs = document.fullscreenElement || document.webkitFullscreenElement; if (fs) (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch { /* ignore */ } if (TC.stopWatchedVideo) TC.stopWatchedVideo(); TC.nav('/reels?start=' + p.id); return true; };
      mediaBox.addEventListener('dblclick', toReels, true); // capture phase: runs before the video's built-in handler
      // safety net: if a browser still starts its own fullscreen on a feed video, leave it at once and open Reels instead
      const leaveFs = (e) => { const fs = document.fullscreenElement || document.webkitFullscreenElement; const v = (fs && mediaBox.contains(fs)) ? (fs.matches && fs.matches('video') ? fs : fs.querySelector && fs.querySelector('video')) : (e && e.target && e.target.matches && e.target.matches('video') ? e.target : null); if (!v) return; try { if (fs) (document.exitFullscreen || document.webkitExitFullscreen).call(document); else if (v.webkitExitFullscreen) v.webkitExitFullscreen(); } catch { /* ignore */ } if (TC.stopWatchedVideo) TC.stopWatchedVideo(); TC.nav('/reels?start=' + p.id); };
      ['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => mediaBox.addEventListener(ev, () => { if (document.fullscreenElement || document.webkitFullscreenElement) leaveFs(); }));
      mediaBox.addEventListener('webkitbeginfullscreen', leaveFs, true);
      mediaBox.addEventListener('touchend', (e) => { const t = Date.now(); if (t - lastTap < 320) { lastTap = 0; toReels(e); } else lastTap = t; }, { passive: false });
    }
    // Instagram-style frame: the container takes the shape of the first photo/video (kept between 4:5 portrait and 1.91:1 landscape)
    // and the media fills it completely, so there is never empty space around a post.
    if (mediaBox && !singleTextPost && mediaBox.classList && mediaBox.classList.contains('pmedia')) {
      mediaBox.classList.add('fit');
      const setAr = (w, hh) => { if (!w || !hh) return; mediaBox.style.setProperty('--ar', String(Math.min(1.91, Math.max(0.8, w / hh)))); };
      const m0 = slideStage.querySelector('img,video');
      if (m0 && m0.tagName === 'IMG') { if (m0.complete && m0.naturalWidth) setAr(m0.naturalWidth, m0.naturalHeight); else m0.addEventListener('load', () => setAr(m0.naturalWidth, m0.naturalHeight), { once: true }); }
      else if (m0) { if (m0.videoWidth) setAr(m0.videoWidth, m0.videoHeight); else m0.addEventListener('loadedmetadata', () => setAr(m0.videoWidth, m0.videoHeight), { once: true }); }
    }

    const inline = h('div', { class: 'cmts', hidden: true });
    let inlineLoaded = false;

    const toggleComments = () => {
      if (mediaBox) return openPanel(p, mediaBox, upd);

      inline.hidden = !inline.hidden;
      if (inline.hidden || inlineLoaded) return;

      inlineLoaded = true;
      const v = commentsView(p, upd);
      inline.append(v.list, v.bar);
      v.focus();
    };

    cmtBtn.onclick = toggleComments;
    viewAll.onclick = toggleComments;
    upd();

    if (mediaBox && postItems[0] && postItems[0].type === 'media' && postItems[0].kind === 'image') {
      let last = 0;

      mediaBox.addEventListener('click', () => {
        const t = Date.now();
        if (t - last < 320 && !p.liked) likeBtn.click();
        last = t;
      });
    }

    const textStyle = !mediaBox
      ? `color:${p.text_color || '#ffffff'};font-size:${Math.max(16, Math.min(64, Number(p.font_size) || 28))}px;${p.post_bg && /^#[0-9a-f]{6}$/i.test(p.post_bg) ? 'background:' + p.post_bg + ';' : ''}`
      : '';

    // Text-only posts are already displayed inside the story-style media card.
    // Only posts containing actual media should also have a separate caption.
    const hasMediaItem = postItems.some((item) => item.type === 'media');

    const capEl = p.body && hasMediaItem
      ? TC.caption(p.author, p.body, { lines: 2 })
      : null;

    // ---------- post music ----------
    let postAudio = null;
    let postMusicState = null;

    const hasPostMusic = !!(
      p.music &&
      !p.is_reel &&
      p.music.url
    );

    if (hasPostMusic) {
      postAudio = new Audio(p.music.url);
      postAudio.loop = true;
      postAudio.preload = 'none';
    }

    const musicBtn = hasPostMusic
      ? h('button', {
          class: 'post-music-btn',
          type: 'button',
          'aria-label': 'Play post music',
          onclick: () => {
            if (!postAudio || !postMusicState) return;

            // If another post is playing, stop it first.
            if (activePostMusic && activePostMusic !== postMusicState) {
              stopPostMusic(activePostMusic);
            }

            if (postAudio.paused) {
              postMusicState.active = true;
              postMusicState.userPaused = false;
              postMusicState.attempted = true;
              activePostMusic = postMusicState;

              postAudio.play()
                .then(() => updatePostMusicButton(postMusicState))
                .catch(() => {
                  updatePostMusicButton(postMusicState);
                  toast('Your browser blocked automatic playback. Tap the music button to play.');
                });
            } else {
              postMusicState.userPaused = true;
              postMusicState.attempted = true;
              postAudio.pause();
              updatePostMusicButton(postMusicState);
            }
          }
        }, '♪ ' + p.music.title)
      : null;

    if (postAudio) {
      postMusicState = {
        audio: postAudio,
        button: musicBtn,
        title: p.music.title || 'Music',
        ratio: 0,
        active: false,
        userPaused: false,
        attempted: false
      };

      postAudio.addEventListener('play', () => updatePostMusicButton(postMusicState));
      postAudio.addEventListener('pause', () => updatePostMusicButton(postMusicState));
      postAudio.addEventListener('ended', () => updatePostMusicButton(postMusicState));
      postAudio.addEventListener('error', () => updatePostMusicButton(postMusicState));
    }

    const menuWrap = h('div', { class: 'rel' });
    const menuBtn = h('button', {
      class: 'icon-btn',
      'aria-label': 'More options',
      'aria-haspopup': 'menu'
    }, icon('more'));

    menuWrap.append(menuBtn);

    menuBtn.onclick = () => {
      const old = menuWrap.querySelector('.menu');
      if (old) return old.remove();

      const close = () => {
        menu.remove();
        document.removeEventListener('click', away, true);
      };

      const away = (e) => {
        if (!menuWrap.contains(e.target)) close();
      };

      const it = (label, fn, cls) => h('button', {
        class: cls || '',
        onclick: () => {
          close();
          fn();
        }
      }, label);

      const menu = h('div', { class: 'menu', role: 'menu' },
        it('Copy link', () => navigator.clipboard.writeText(location.origin + '/post/' + p.id).then(() => toast('Link copied'), () => toast('Could not copy link'))),
        it('Share to chat', () => shareBtn.click()),
        mineRepost ? it('Remove my repost', async () => {
          try {
            await TC.api.del(`/api/posts/${p.id}/repost`);
            el.remove();
            toast('Repost removed');
          } catch (e) {
            err(e);
          }
        }) : null,
        mine ? it('Edit caption', editModal) : null,
        mine && TC.boost && ((p.media && p.media.url) || (p.items || []).some((x) => x.type === 'media')) ? it('Boost this ' + (p.is_reel ? 'reel' : 'post'), () => TC.boost({ post_id: p.id, label: p.is_reel ? 'reel' : 'post', format: p.media ? p.media.kind : 'image' })) : null,
        mine && p.media ? it(p.allow_repost ? 'Turn off reposts' : 'Allow reposts', async () => {
          try {
            await TC.api.post(`/api/posts/${p.id}/repost-setting`, { allow: !p.allow_repost });
            p.allow_repost = !p.allow_repost;
            p.can_repost = p.allow_repost;
            if (!p.allow_repost) {
              p.reposts = 0;
              paintRep();
            }
            toast(p.allow_repost ? 'Reposts allowed' : 'Reposts turned off');
          } catch (e) {
            err(e);
          }
        }) : null,
        mine ? it('Delete', async () => {
          if (!confirm('Delete this post permanently?')) return;

          try {
            await TC.api.del('/api/posts/' + p.id);
            el.remove();
            opts.onDelete && opts.onDelete(p);
            toast('Post deleted');
          } catch (e) {
            err(e);
          }
        }, 'danger') : null,
        !mine ? it('Report', () => reportModal('post', p.id)) : null,
        !mine ? it('Hide post', () => {
          el.remove();
          toast('Post hidden for this session');
        }) : null
      );

      menuWrap.append(menu);
      setTimeout(() => document.addEventListener('click', away, true));
    };

    function reportModal(type, id) {
      const ta = h('textarea', {
        class: 'input',
        placeholder: 'What is wrong? (required)',
        maxlength: 500
      });

      const e = h('div', { class: 'err' });

      const m = TC.modal('Report',
        h('div', {}, ta, e,
          h('button', {
            class: 'btn primary',
            style: 'margin-top:10px',
            onclick: async () => {
              try {
                await TC.api.post('/api/reports', {
                  target_type: type,
                  target_id: id,
                  reason: ta.value
                });

                m.close();
                toast('Thanks — our moderators will review this.');
              } catch (x) {
                e.textContent = x.message;
              }
            }
          }, 'Send report')
        )
      );
    }

    function editModal() {
      const ta = h('textarea', { class: 'input', maxlength: 2000 });
      ta.value = p.body;

      const e = h('div', { class: 'err' });

      const m = TC.modal('Edit caption',
        h('div', {}, ta, e,
          h('button', {
            class: 'btn primary',
            style: 'margin-top:10px',
            onclick: async () => {
              try {
                const r = await TC.api.patch('/api/posts/' + p.id, { body: ta.value });
                p.body = r.post.body;
                m.close();
                const n = postCard(p, opts);
                el.replaceWith(n);
              } catch (x) {
                e.textContent = x.message;
              }
            }
          }, 'Save')
        )
      );
    }

    const el = h('article', {
      class: 'post v2' + (rp ? ' isrepost' : '')
    },
      rp
        ? h('div', { class: 'rp-banner' },
            icon('repost'),
            TC.link('/u/' + rp.user.username, {}, h('b', {}, mineRepost ? 'You' : rp.user.username)),
            ' reposted · ' + ago(rp.created_at)
          )
        : null,

      rp && rp.caption
        ? h('div', { class: 'rp-cap' }, TC.caption(rp.user, rp.caption, { lines: 2 }))
        : null,

      h('div', { class: 'hd' },
        TC.link('/u/' + p.author.username, {}, avatar(p.author)),
        h('div', { class: 'grow' },
          TC.link('/u/' + p.author.username, {}, h('b', {}, p.author.username, TC.vtick(p.author))),
          h('div', { class: 'muted small' },
            (rp ? 'Original by ' : '') +
            p.author.username +
            ' · ' + ago(p.created_at) +
            (p.edited_at ? ' · edited' : '')
          )
        ),
        p.author.is_me || !TC.followBtn ? null : TC.followBtn(p.author),
        menuWrap
      ),

      mediaBox ? null : capEl,
      mediaBox,
      musicBtn,

      h('div', { class: 'acts' },
        likeBtn,
        cmtBtn,
        repBtn,
        shareBtn,
        h('div', { class: 'grow' }),
        saveBtn
      ),

      likedByRow(p),

      p.views ? h('div', { class: 'post-views muted small', style: 'padding:0 12px 4px' }, TC.fmt.num(p.views) + ' view' + (p.views === 1 ? '' : 's')) : h('div', { class: 'post-views muted small', style: 'padding:0 12px;display:none' }),
      mediaBox ? capEl : null,
      viewAll,
      rp ? TC.link('/post/' + p.id, { class: 'orig' }, 'View original →') : null,
      inline
    );

    // Register this post for automatic music playback while scrolling.
    if (postMusicState && musicBtn) {
      registerPostMusic(el, postMusicState);
    }

    if (opts.expand) setTimeout(toggleComments, 0);
    if (TC.trackView) TC.trackView(p, el);

    return el;
  }

  TC.postCard = postCard;
})();

