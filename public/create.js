
'use strict';
// Create flow: choose Post / Story / Reel, then Text / Photo / Video. Uploads go browser -> Supabase via signed URL.
(function () {
  const { h, icon, toast } = TC;
  const BGS = ['g1','g2','g3','g4','g5','g6','g7','g8','g9','g10','g11','g12','g13','g14','g15','g16','g17','g18','g19','g20','g21','g22','g23','g24','g25','g26','g27','g28','g29','g30','g31','g32','g33','g34','g35','g36'];
  const COLORS = ['#ffffff', '#111827', '#fde047', '#f472b6', '#38bdf8', '#4ade80', '#fb923c'];

  TC.compose = (start) => {
    if (TC.pauseAllMedia) TC.pauseAllMedia();
    const cfg = {
      type: start || null,
      fmt: null,
      file: null,
      files: [],
      bg: 'g1',
      textColor: '#ffffff',
      fontSize: 28,
      audience: 'everyone',
      music: null
    };

    const body = h('div', {});
    const m = TC.modal('Create', body);
    let previewAudio = null;

    const stopPreview = () => {
      if (previewAudio) {
        previewAudio.pause();
        previewAudio.src = '';
        previewAudio = null;
      }
    };

    const close0 = m.close;
    m.close = () => {
      stopPreview();
      close0();
    };

    const card = (ic, t, sub, fn, dis) =>
      h(
        'button',
        { class: 'ccard', disabled: !!dis, onclick: fn },
        icon(ic),
        h('b', {}, t),
        h('span', { class: 'muted small' }, sub)
      );

    function stepType() {
      body.replaceChildren(
        h('p', { class: 'muted small', style: 'margin-top:0' }, 'What do you want to share?'),
        h(
          'div',
          { class: 'cgrid' },
          card('edit', 'Post', 'Text, photo or video on your profile & feed', () => {
            cfg.type = 'post';
            stepFmt();
          }),
          card('plus', 'Story', 'Disappears after 24 hours', () => {
            if (TC.storyStudio) {
              m.close();
              TC.storyStudio();
              return;
            }
            cfg.type = 'story';
            stepFmt();
          }),
          card('film', 'Reel', 'Short vertical video', () => {
            cfg.type = 'reel';
            cfg.fmt = 'video';
            stepEdit();
          })
        )
      );
    }

    function stepFmt() {
      body.replaceChildren(
        h('button', { class: 'backbtn', onclick: stepType }, icon('back'), 'Back'),
        h('p', { class: 'muted small' }, 'Post format'),
        h(
          'div',
          { class: 'cgrid' },
          card('type', 'Text', 'Write with custom background and text colours', () => {
            cfg.fmt = 'text';
            stepEdit();
          }),
          card('image', 'Photo', 'From your gallery or camera', () => {
            cfg.fmt = 'image';
            stepEdit();
          }),
          card('video', 'Video', 'Up to 50 MB', () => {
            cfg.fmt = 'video';
            stepEdit();
          })
        )
      );
    }

    async function stepEdit() {
      const conf = await TC.config();
      const needMedia = cfg.fmt !== 'text';
      const isStyledText = cfg.type === 'post' && cfg.fmt === 'text';

      // FIX: Declare paintPreview before creating any control that references it.
      // This prevents the "Cannot access 'paintPreview' before initialization" error.
      let paintPreview = () => {};

      const ta = h('textarea', {
        class: 'input',
        maxlength: 2000,
        style: 'min-height:' + (cfg.fmt === 'text' ? 130 : 90) + 'px',
        placeholder: cfg.fmt === 'text' ? "What's on your mind?" : 'Add a caption (optional)',
        'aria-label': 'Text',
        oninput: () => paintPreview()
      });

      const prev = h('div', { class: 'cprev' });
      const itemList = h('div', { class: 'tc-compose-items', 'aria-label': 'Post item order' });
      const textSlidesToggle = h('label', { class: 'ss-check tc-text-slides' }, h('input', { type: 'checkbox' }), ' Include text slides (separate slides with a line containing ---)');
      const textSlidesFirst = h('label', { class: 'ss-check tc-text-slides' }, h('input', { type: 'checkbox', checked: true }), ' Put text slides before media');
      const boostBox = h('label', { class: 'ss-check tc-boost' }, h('input', { type: 'checkbox' }), ' Boost this after posting (promote it to more people, paid like an ad)');
      let boostTarget = null;
      const err = h('div', { class: 'err', role: 'alert' });
      const prog = TC.progress('Uploading…');
      prog.el.hidden = true;

      // Assign the real preview function after the required elements exist.
      paintPreview = () => {
        if (cfg.fmt === 'text' && cfg.type === 'post') {
          prev.className = 'cprev tc-post-text-preview ' + (cfg.bg[0] === '#' ? '' : cfg.bg);
          prev.style.background = cfg.bg[0] === '#' ? cfg.bg : '';
          prev.style.color = cfg.textColor;
          prev.style.fontSize = cfg.fontSize + 'px';
          prev.textContent = ta.value || 'Your text post preview';
          prev.hidden = false;
        }
      };

      const renderSelected = () => {
        itemList.replaceChildren(...cfg.files.map((file, index) => {
          const row = h('div', { class: 'tc-compose-item', draggable: 'true', 'data-index': index },
            h('span', { class: 'tc-compose-grip', 'aria-hidden': 'true' }, '☰'),
            h('span', { class: 'tc-compose-name' }, (file.type.startsWith('video/') ? '▶ ' : '▧ ') + file.name),
            h('span', { class: 'muted small' }, index === 0 ? 'First' : String(index + 1)),
            h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Make first slide', onclick: () => { cfg.files.splice(index, 1); cfg.files.unshift(file); renderSelected(); } }, 'First'),
            h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Remove item', onclick: () => { cfg.files.splice(index, 1); renderSelected(); } }, '×'));
          row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(index)); e.dataTransfer.effectAllowed = 'move'; });
          row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drag-over'); });
          row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
          row.addEventListener('drop', (e) => { e.preventDefault(); row.classList.remove('drag-over'); const from = Number(e.dataTransfer.getData('text/plain')); if (!Number.isInteger(from) || from === index || !cfg.files[from]) return; const moved = cfg.files.splice(from, 1)[0]; cfg.files.splice(index, 0, moved); renderSelected(); });
          return row;
        }));
      };
      const pick = async () => {
        const multi = cfg.type === 'post';
        const picked = await TC.pickFile(multi ? 'image/*,video/*' : (cfg.fmt === 'image' ? 'image/jpeg,image/png,image/webp' : 'video/mp4,video/webm,video/quicktime'), multi);
        const files = multi ? (picked || []) : (picked ? [picked] : []);
        if (!files.length) return;
        if (files.length > 10) { err.textContent = 'Choose up to 10 items in one post.'; return; }
        if (files.some((f) => f.type.startsWith('video/') && f.size > 50 * 1048576)) { err.textContent = 'Each video must be 50 MB or smaller.'; return; }
        if (files.some((f) => !f.type.startsWith('image/') && !f.type.startsWith('video/'))) { err.textContent = 'Only images and videos are supported.'; return; }
        err.textContent = '';
        cfg.files = files;
        cfg.file = files[0];
        renderSelected();
        const first = files[0]; const u = URL.createObjectURL(first);
        prev.className = 'cprev'; prev.style.cssText = '';
        prev.replaceChildren(first.type.startsWith('image/') ? h('img', { src: u, alt: 'First slide preview' }) : h('video', { src: u, controls: true, playsinline: true, muted: true }));
      };

      const bgRow = isStyledText
        ? h(
            'div',
            { class: 'bgrow' },
            BGS.map((b) =>
              h('button', {
                type: 'button',
                class: 'bgdot ' + b + (b === cfg.bg ? ' on' : ''),
                'aria-label': 'Background ' + b,
                onclick: () => {
                  cfg.bg = b;
                  bgRow.querySelectorAll('.bgdot').forEach((x) =>
                    x.classList.toggle('on', x.classList.contains(b))
                  );
                  paintPreview();
                }
              })
            )
          )
        : null;

      const bgColor = isStyledText
        ? h('input', {
            type: 'color',
            class: 'ss-color',
            value: '#6d5dfc',
            'aria-label': 'Custom background colour',
            oninput: (e) => {
              cfg.bg = e.target.value;
              bgRow.querySelectorAll('.bgdot').forEach((x) => x.classList.remove('on'));
              paintPreview();
            }
          })
        : null;

      const textColors = isStyledText
        ? h(
            'div',
            { class: 'bgrow' },
            COLORS.map((c) =>
              h('button', {
                type: 'button',
                class: 'bgdot' + (cfg.textColor === c ? ' on' : ''),
                style: 'background:' + c + ';border:1px solid #888',
                'aria-label': 'Text colour ' + c,
                onclick: () => {
                  cfg.textColor = c;
                  textColors.querySelectorAll('.bgdot').forEach((x) =>
                    x.classList.toggle(
                      'on',
                      x.style.backgroundColor === c ||
                      x.getAttribute('aria-label') === 'Text colour ' + c
                    )
                  );
                  paintPreview();
                }
              })
            )
          )
        : null;

      const customTextColor = isStyledText
        ? h('input', {
            type: 'color',
            class: 'ss-color',
            value: cfg.textColor,
            'aria-label': 'Custom text colour',
            oninput: (e) => {
              cfg.textColor = e.target.value;
              paintPreview();
            }
          })
        : null;

      const fontSize = isStyledText
        ? h('input', {
            type: 'range',
            min: 18,
            max: 48,
            value: cfg.fontSize,
            'aria-label': 'Text size',
            oninput: (e) => {
              cfg.fontSize = Number(e.target.value);
              paintPreview();
            }
          })
        : null;

      const musicBox = h('div', { class: 'ss-music' });

      function paintMusic() {
        musicBox.replaceChildren(
          cfg.music
            ? h(
                'div',
                { class: 'ss-chip' },
                h(
                  'span',
                  { class: 'grow' },
                  '♪ ' + cfg.music.title + (cfg.music.artist ? ' · ' + cfg.music.artist : '')
                ),
                h(
                  'button',
                  {
                    class: 'btn sm',
                    type: 'button',
                    onclick: () => {
                      cfg.music = null;
                      stopPreview();
                      paintMusic();
                    }
                  },
                  'Remove'
                )
              )
            : h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  onclick: openMusic
                },
                '♪ Add music (optional)'
              )
        );
      }

      function openMusic() {
        const q = h('input', {
          class: 'input',
          placeholder: 'Search songs or artists…',
          'aria-label': 'Search music',
          type: 'search'
        });

        const res = h('div', { class: 'ss-results' });
        let tmr;
        let playingId = null;

        const mm = TC.modal('Add music', h('div', {}, q, res));
        const mc = mm.close;

        mm.close = () => {
          stopPreview();
          mc();
        };

        const say = (t) => res.replaceChildren(
          h('p', { class: 'muted small' }, t)
        );

        async function search() {
          say('Searching…');

          try {
            const r = await TC.api.get(
              '/api/music/search?q=' + encodeURIComponent(q.value.trim())
            );

            if (!r.configured) {
              return say(
                'Music search is not configured. The administrator needs to add JAMENDO_CLIENT_ID. You can still publish without music.'
              );
            }

            if (!r.tracks.length) return say('No songs found.');

            res.replaceChildren(
              ...r.tracks.map((t) => {
                const play = h(
                  'button',
                  {
                    class: 'icon-btn ss-play',
                    type: 'button',
                    'aria-label': 'Preview ' + t.title,
                    onclick: () => {
                      if (playingId === t.id) {
                        stopPreview();
                        playingId = null;
                        play.textContent = '▶';
                        return;
                      }

                      stopPreview();

                      res.querySelectorAll('.ss-play').forEach((x) => {
                        x.textContent = '▶';
                      });

                      previewAudio = new Audio(t.url);
                      previewAudio.play().catch(() =>
                        toast('Tap again to play the preview')
                      );

                      previewAudio.onended = () => {
                        play.textContent = '▶';
                        playingId = null;
                      };

                      playingId = t.id;
                      play.textContent = '⏸';
                    }
                  },
                  '▶'
                );

                return h(
                  'div',
                  { class: 'conv' },
                  play,
                  h(
                    'div',
                    { class: 'meta' },
                    h('div', { class: 'nm', 'data-notranslate': '' }, t.title),
                    h(
                      'div',
                      { class: 'pv', 'data-notranslate': '' },
                      t.artist +
                      (t.duration
                        ? ' · ' +
                          Math.floor(t.duration / 60) +
                          ':' +
                          String(t.duration % 60).padStart(2, '0')
                        : '')
                    )
                  ),
                  h(
                    'button',
                    {
                      class: 'btn primary sm',
                      type: 'button',
                      onclick: () => {
                        stopPreview();
                        cfg.music = {
                          url: t.url,
                          title: t.title,
                          artist: t.artist
                        };
                        mm.close();
                        paintMusic();
                      }
                    },
                    'Use'
                  )
                );
              })
            );
          } catch (e) {
            say(e.message || 'Music search failed.');
          }
        }

        const g = setInterval(() => {
          if (!res.isConnected) {
            stopPreview();
            clearInterval(g);
          }
        }, 400);

        q.addEventListener('input', () => {
          clearTimeout(tmr);
          tmr = setTimeout(search, 450);
        });

        search();
        setTimeout(() => q.focus(), 50);
      }

      const go = h(
        'button',
        {
          class: 'btn primary',
          onclick: async () => {
            err.textContent = '';
            go.disabled = true;

            try {
              let media = null;
              let uploadedItems = [];

              if (cfg.music && cfg.files.some((f) => f.type.startsWith('video/'))) throw new Error('Remove the music track before publishing video slides.');

              if (needMedia) {
                if (!cfg.files.length && !cfg.file) throw new Error('Choose at least one photo or video.');
                prog.el.hidden = false;
                const files = cfg.type === 'post' ? cfg.files : [cfg.file];
                for (let n = 0; n < files.length; n++) {
                  const file = files[n];
                  const kind = file.type.startsWith('video/') ? 'video' : 'image';
                  const up = await TC.upload(file, kind, (part) => prog.set((n + part) / files.length));
                  uploadedItems.push({ type: 'media', media_id: up.media_id });
                  if (n === 0) media = up;
                }
              }

              if (cfg.type === 'post') {
                const textSlides = textSlidesToggle.querySelector('input').checked ? ta.value.split(/\n\s*---\s*\n/).map((text) => text.trim()).filter(Boolean).map((text) => ({ type: 'text', text, bg: cfg.bg, text_color: cfg.textColor, font_size: cfg.fontSize })) : [];
                const carouselItems = textSlidesFirst.querySelector('input').checked ? [...textSlides, ...uploadedItems] : [...uploadedItems, ...textSlides];
                const payload = {
                  body: textSlides.length ? '' : ta.value,
                  media_id: media && media.media_id,
                  ...(carouselItems.length > 1 || textSlides.length ? { items: carouselItems } : {})
                };

                if (isStyledText) {
                  Object.assign(payload, {
                    post_bg: cfg.bg,
                    text_color: cfg.textColor,
                    font_size: cfg.fontSize
                  });
                }

                if (cfg.music && cfg.fmt !== 'video') {
                  Object.assign(payload, {
                    music_url: cfg.music.url,
                    music_title: cfg.music.title,
                    music_artist: cfg.music.artist
                  });
                }

                const r = await TC.api.post('/api/posts', payload);
                document.dispatchEvent(
                  new CustomEvent('tc:posted', { detail: r.post })
                );
                toast('Posted'); if (boostBox.querySelector('input').checked && needMedia) boostTarget = { post_id: r.post.id, label: 'post', format: r.post.media ? r.post.media.kind : 'image' };
              } else if (cfg.type === 'reel') {
                const r = await TC.api.post('/api/posts', {
                  body: ta.value,
                  media_id: media.media_id,
                  is_reel: true
                });

                document.dispatchEvent(
                  new CustomEvent('tc:posted', { detail: r.post })
                );
                toast('Reel published'); if (boostBox.querySelector('input').checked) boostTarget = { post_id: r.post.id, label: 'reel', format: 'video' };
              } else {
                await TC.api.post('/api/stories', {
                  caption: ta.value,
                  media_id: media && media.media_id,
                  bg: cfg.bg,
                  audience: cfg.audience
                });

                document.dispatchEvent(new CustomEvent('tc:story'));
                toast('Story shared');
              }

              m.close();
              if (boostTarget && TC.boost) TC.boost(boostTarget);
            } catch (x) {
              err.textContent = x.message;
              go.disabled = false;
              prog.el.hidden = true;
            }
          }
        },
        cfg.type === 'story'
          ? 'Share story'
          : cfg.type === 'reel'
            ? 'Publish reel'
            : 'Post'
      );

      body.replaceChildren(
        h(
          'button',
          {
            class: 'backbtn',
            onclick: () => (cfg.type === 'reel' ? stepType() : stepFmt())
          },
          icon('back'),
          'Back'
        ),

        needMedia && !conf.uploads
          ? h(
              'p',
              { class: 'notice' },
              'Photo and video uploads need file storage. The administrator has not connected Supabase yet, so only text can be shared right now.'
            )
          : null,

        needMedia
          ? h(
              'button',
              { class: 'dropzone', onclick: pick },
              icon(cfg.fmt === 'image' ? 'image' : 'video'),
              cfg.type === 'post' ? 'Choose photos and videos (up to 10)' : 'Choose ' + (cfg.fmt === 'image' ? 'a photo' : 'a video')
            )
          : null,

        itemList,
        (cfg.type === 'reel' || (cfg.type === 'post' && needMedia)) && TC.boost ? boostBox : null,
        cfg.type === 'post' ? h('div', {}, textSlidesToggle, needMedia ? textSlidesFirst : null) : null,
        prev,
        ta,

        isStyledText
          ? h(
              'div',
              { class: 'tc-post-style-tools' },
              h(
                'label',
                { class: 'ss-lab' },
                h('span', {}, 'Background'),
                bgRow,
                bgColor
              ),
              h(
                'label',
                { class: 'ss-lab' },
                h('span', {}, 'Text colour'),
                h('div', { class: 'row' }, textColors, customTextColor)
              ),
              h(
                'label',
                { class: 'ss-lab' },
                h('span', {}, 'Text size'),
                fontSize
              )
            )
          : null,

        cfg.type === 'post' && cfg.fmt !== 'video'
          ? musicBox
          : null,

        h(
          'div',
          { class: 'row', style: 'margin-top:10px' },
          TC.aiButton
            ? TC.aiButton(
                () => ta.value,
                (v) => {
                  ta.value = v;
                  paintPreview();
                },
                'caption'
              )
            : null,
          h('div', { class: 'grow' }),
          go
        ),

        prog.el,
        err
      );

      if (isStyledText) paintPreview();

      if (cfg.type === 'post' && cfg.fmt !== 'video') {
        paintMusic();
      }
    }

    if (cfg.type === 'reel') {
      cfg.fmt = 'video';
      stepEdit();
    } else if (cfg.type) {
      stepFmt();
    } else {
      stepType();
    }
  };
})();
