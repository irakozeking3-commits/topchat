
/* Public company pages (About, Guidelines, Copyright, Moderation)
   and the Contact form. */

(() => {
  const { h } = window.TC;
  const TC = window.TC;

  const wrapPage = (title, slug) =>
    TC.addPage(
      new RegExp('^/' + slug + '$'),
      { title },
      async (root) => {
        root.append(await TC.remoteLegal(slug, ['© TopChat']));
      }
    );

  wrapPage('About TopChat', 'about');
  wrapPage('Community Guidelines', 'guidelines');
  wrapPage('Copyright Policy', 'copyright');
  wrapPage('Content Moderation Policy', 'moderation');

  TC.addPage(/^\/contact$/, { title: 'Contact us' }, async (root) => {

    const info = await TC.api
      .get('/api/public/contact-info')
      .catch(() => null);

    const t0 = Date.now();

    const err = h('div', {
      class: 'err',
      role: 'alert'
    });

    const ok = h('div', {
      class: 'notice',
      role: 'status',
      hidden: true
    });

    const f = (label, name, el) =>
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'c_' + name }, label),
        el
      );

    const name = h('input', {
      class: 'input',
      id: 'c_name',
      name: 'name',
      required: true,
      maxlength: 80,
      autocomplete: 'name'
    });

    const email = h('input', {
      class: 'input',
      id: 'c_email',
      type: 'email',
      name: 'email',
      required: true,
      autocomplete: 'email'
    });

    const subject = h('input', {
      class: 'input',
      id: 'c_subject',
      name: 'subject',
      required: true,
      maxlength: 120
    });

    const message = h('textarea', {
      class: 'input',
      id: 'c_message',
      rows: 6,
      required: true,
      maxlength: 3000
    });

    const trap = h('input', {
      name: 'website',
      tabindex: '-1',
      autocomplete: 'off',
      'aria-hidden': 'true',
      style: 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0'
    });

    const btn = h('button', {
      class: 'btn primary',
      type: 'submit'
    }, 'Send message');

    const form = h('form', {
      onsubmit: async (ev) => {
        ev.preventDefault();

        err.textContent = '';
        ok.hidden = true;

        btn.disabled = true;
        btn.textContent = 'Sending…';

        try {
          const r = await TC.api.post(
            '/api/public/contact',
            {
              name: name.value,
              email: email.value,
              subject: subject.value,
              message: message.value,
              website: trap.value,
              t: t0
            }
          );

          ok.hidden = false;

          ok.textContent = r.delivered
            ? 'Thank you. Your message was sent to both TopChat co-founders.'
            : 'Your message was saved for the TopChat team. Email delivery is not configured or could not be completed on this server yet, so please also write to the addresses above if it is urgent.';

          form.reset();

        } catch (e) {
          err.textContent = e.message;

        } finally {
          btn.disabled = false;
          btn.textContent = 'Send message';
        }
      }
    },

      f('Your name', 'name', name),
      f('Your email', 'email', email),
      f('Subject', 'subject', subject),
      f('Message', 'message', message),
      trap,
      err,
      ok,
      btn
    );

    // Display each co-founder using the backend's leadership data.
    const person = (p) =>
      h(
        'p',
        {},
        h('b', {}, p.role + ': ' + p.name),
        h('br'),
        h('a', { href: 'mailto:' + p.email }, p.email)
      );

    const founders = Array.isArray(info?.co_founders)
      ? info.co_founders
      : [];

    root.append(
      h(
        'div',
        { class: 'legal' },

        TC.link(
          TC.state.me ? '/home' : '/',
          {
            class: 'brand',
            style: 'padding:0 0 20px'
          },
          'TopChat'
        ),

        h('h1', {}, 'Contact us'),

        h('h2', {}, 'Co-Founders & Co-CEOs'),

        founders.length
          ? founders.map(person)
          : h(
              'p',
              {},
              'Leadership contact information is temporarily unavailable.'
            ),

        h('h2', {}, 'Send a message'),

        form,

        h('footer', {}, TC.legalLinks())
      )
    );
  });
})();
