
'use strict';

// Server-side SEO: per-page metadata injected into the SPA shell,
// robots.txt, sitemap.xml. Everything configurable from env.

const { PAGES, CO_FOUNDERS } = require('./legal');

const esc = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const INDEXABLE = {
  '/': {
    title: 'TopChat — Social, messaging, communities and marketplace',
    description: 'TopChat is a social platform: share posts, stories and reels, chat, join communities and buy or sell in the marketplace.'
  },

  '/signup': {
    title: 'Create your TopChat account',
    description: 'Join TopChat to share, chat, join communities and shop in one app.'
  },

  '/contact': {
    title: 'Contact TopChat',
    description: 'Contact TopChat co-founders and co-CEOs: GISUBIZO Marc and IRAKOZE Peace Oreste.'
  },
};

for (const [slug, p] of Object.entries(PAGES)) {
  INDEXABLE['/' + slug] = {
    title: /TopChat/.test(p.title) ? p.title : p.title + ' — TopChat',
    description: p.description
  };
}

const NOINDEX_PUBLIC = new Set([
  '/login',
  '/forgot',
  '/reset',
  '/tc-control',
  '/404',
  '/offline'
]);

const baseUrl = (req) =>
  (process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/+$/, '');

function articleHtml(slug) {
  const p = PAGES[slug];

  if (!p) return '';

  return `<article><h1>${esc(p.title)}</h1>${p.sections.map((s) =>
    `<h2>${esc(s.h)}</h2>${s.p.map((t) =>
      `<p>${esc(t)}</p>`
    ).join('')}`
  ).join('')}</article>`;
}

function head(pathname, req, status) {
  const base = baseUrl(req);
  const info = INDEXABLE[pathname];
  const canonical = base + (pathname === '/' ? '/' : pathname);
  const img = base + '/icon-512.png';

  if (!info || status !== 200) {
    return {
      robots: 'noindex, nofollow',
      tags: `<meta name="robots" content="noindex, nofollow">`
    };
  }

  // Schema.org: TopChat organization and its two co-founders.
  const ld = [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'TopChat',
      url: base + '/',
      logo: img,

      founder: CO_FOUNDERS.map((person) => ({
        '@type': 'Person',
        name: person.name,
        email: person.email,
        jobTitle: person.role
      })),

      employee: CO_FOUNDERS.map((person) => ({
        '@type': 'Person',
        name: person.name,
        jobTitle: person.role
      })),

      contactPoint: CO_FOUNDERS.map((person) => ({
        '@type': 'ContactPoint',
        email: person.email,
        contactType: 'management'
      }))
    }
  ];

  if (pathname === '/') {
    ld.push({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'TopChat',
      url: base + '/'
    });
  }

  const tags = [
    `<meta name="description" content="${esc(info.description)}">`,

    `<link rel="canonical" href="${esc(canonical)}">`,

    '<meta name="robots" content="index, follow">',

    `<meta property="og:type" content="website"><meta property="og:site_name" content="TopChat"><meta property="og:title" content="${esc(info.title)}"><meta property="og:description" content="${esc(info.description)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:alt" content="TopChat logo">`,

    `<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${esc(info.title)}"><meta name="twitter:description" content="${esc(info.description)}"><meta name="twitter:image" content="${esc(img)}">`,

    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`
  ].join('\n');

  return {
    title: info.title,
    tags
  };
}

function shell(html, pathname, req, status = 200) {
  const h = head(pathname, req, status);

  html = html.replace(/<meta name="description"[^>]*>\n?/, '');

  if (h.title) {
    html = html.replace(
      /<title>[^<]*<\/title>/,
      `<title>${esc(h.title)}</title>`
    );
  }

  let extra = h.tags;

  if (process.env.GOOGLE_SITE_VERIFICATION) {
    extra += `\n<meta name="google-site-verification" content="${esc(process.env.GOOGLE_SITE_VERIFICATION)}">`;
  }

  if (process.env.BING_SITE_VERIFICATION) {
    extra += `\n<meta name="msvalidate.01" content="${esc(process.env.BING_SITE_VERIFICATION)}">`;
  }

  if (
    process.env.GOOGLE_ANALYTICS_ID &&
    /^[A-Za-z0-9-]{4,30}$/.test(process.env.GOOGLE_ANALYTICS_ID)
  ) {
    extra += `\n<script src="https://www.googletagmanager.com/gtag/js?id=${esc(process.env.GOOGLE_ANALYTICS_ID)}" async></script><script src="/analytics.js" async></script>`;
  }

  html = html.replace('</head>', extra + '\n</head>');

  const slug = pathname.slice(1);

  if (status === 200 && PAGES[slug]) {
    html = html.replace(
      '<body>',
      `<body>\n<noscript>${articleHtml(slug)}</noscript>`
    );
  }

  return html;
}

function robots(req) {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /tc-control',
    'Disallow: /messages',
    'Disallow: /login',
    'Disallow: /forgot',
    'Disallow: /reset',
    'Disallow: /c/',
    'Disallow: /u/',
    'Disallow: /settings',
    'Disallow: /orders',
    'Disallow: /cart',
    'Disallow: /pay-return',
    'Disallow: /offline',
    '',
    'Sitemap: ' + baseUrl(req) + '/sitemap.xml',
    ''
  ].join('\n');
}

function sitemap(req) {
  const base = baseUrl(req);
  const day = new Date().toISOString().slice(0, 10);

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Object.keys(INDEXABLE).map((p) =>
    `<url><loc>${esc(base + (p === '/' ? '/' : p))}</loc><lastmod>${day}</lastmod></url>`
  ).join('\n')}\n</urlset>\n`;
}

module.exports = {
  shell,
  robots,
  sitemap,
  INDEXABLE,
  NOINDEX_PUBLIC
};
