
'use strict';

// Public company pages (policy text lives in lib/legal.js)
// and the contact form.

const { PAGES, CO_FOUNDERS } = require('../lib/legal');

module.exports = (kit) => {
  const { route, db, A, bad, HttpError } = kit;

  // Both co-founders are the designated TopChat administrators.
  const ADMINS = CO_FOUNDERS.map(person => ({
    ...person,
    is_admin: true
  }));

  // Public policy pages
  route('GET', '/api/public/pages/:slug', { auth: false }, (c) => {
    const p = PAGES[c.params.slug];

    if (!p) throw new HttpError(404, 'Page not found');

    return { page: p };
  });

  // Public leadership and contact information
  route('GET', '/api/public/contact-info', { auth: false }, () => ({
    co_founders: CO_FOUNDERS,
    admins: ADMINS,
    email_delivery: !!kit.mailOn()
  }));

  // Contact form
  route('POST', '/api/public/contact', { auth: false }, async (c) => {

    if (!A.rateLimit('contact:' + c.ip, 5, 3600e3)) {
      throw new HttpError(
        429,
        'Too many messages from this network. Try again later.'
      );
    }

    const b = c.body;

    // Honeypot protection
    if (b.website) {
      return { ok: true, delivered: false };
    }

    const name = String(b.name || '').trim().slice(0, 80);
    const email = String(b.email || '').trim().slice(0, 200);
    const subject = String(b.subject || '').trim().slice(0, 120);
    const message = String(b.message || '').trim();

    if (name.length < 2) {
      throw bad('Enter your name.');
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw bad('Enter a valid email address.');
    }

    if (subject.length < 3) {
      throw bad('Enter a subject.');
    }

    if (message.length < 10 || message.length > 3000) {
      throw bad('Message must be 10–3000 characters.');
    }

    if (b.t && Date.now() - Number(b.t) < 1500) {
      throw bad('Please take a moment to review your message.');
    }

    // Store contact message
    const r = db.prepare(
      'INSERT INTO contact_messages(name,email,subject,message,ip) VALUES (?,?,?,?,?)'
    ).run(name, email, subject, message, c.ip);

    let delivered = false;

    // Send to BOTH co-founders
    if (kit.mailOn()) {
      try {
        const body =
          `From: ${name} <${email}>\n` +
          `Subject: ${subject}\n\n` +
          `${message}`;

        await Promise.all(
          CO_FOUNDERS.map(person =>
            kit.sendMail(
              person.email,
              '[TopChat contact] ' + subject,
              body
            )
          )
        );

        delivered = true;

        db.prepare(
          'UPDATE contact_messages SET delivered=1 WHERE id=?'
        ).run(r.lastInsertRowid);

      } catch (e) {
        console.error(
          '[topchat] contact email failed:',
          e.message
        );
      }
    }

    return {
      ok: true,
      delivered,
      stored: true
    };
  });

  // Admin-only contact message inbox
  route(
    'GET',
    '/api/tc/contact-messages',
    { admin: true },
    () => ({
      messages: db.prepare(
        'SELECT id,name,email,subject,message,delivered,created_at FROM contact_messages ORDER BY id DESC LIMIT 100'
      ).all()
    })
  );
};
