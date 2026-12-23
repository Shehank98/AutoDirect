// Search-engine and link-preview support for the single-page app:
//   /robots.txt, /sitemap.xml, and per-page <title>, description, Open Graph / Twitter tags and JSON-LD
//   injected into the app shell on the server (so Google, WhatsApp and Facebook see them without running JavaScript).
const fs = require('fs');
const path = require('path');

const TEMPLATE_PATH = path.join(__dirname, '..', 'public', 'index.html');
let template = null;
const shell = () => (template = template || fs.readFileSync(TEMPLATE_PATH, 'utf8'));

const NAME = 'Direct Auto';
const DEFAULT_DESC_BUILTIN = 'Import cars from Japan to Sri Lanka with Direct Auto. Browse cars in stock or let us bid at Japanese auctions, with the auction sheet translated first.';
// [Google title, Google description, heading shown in the page text, menu name]. Titles carry the words people
// search for in Sri Lanka ("import car from Japan", "duty calculator", "Japanese car auction", "reconditioned cars").
const PAGES = {
  '/': ['Import Cars from Japan to Sri Lanka', DEFAULT_DESC_BUILTIN, 'Import cars from Japan to Sri Lanka', 'Home'],
  '/our-stock': ['Imported Cars for Sale in Sri Lanka | Ex Stock', 'Japanese reconditioned and imported cars for sale in Sri Lanka. Filter by brand, body type, price and year, with the auction sheet for every car.', 'Imported cars for sale in Sri Lanka', 'Ex Stock'],
  '/live-auction': ['Live Japanese Car Auctions for Sri Lanka', 'Browse live Japanese car auctions (USS, TAA, CAA and more) and let Direct Auto bid for you, with the auction sheet translated before every bid.', 'Live Japanese car auctions', 'Live auction'],
  '/request-a-bid': ['Request a Bid at Japanese Car Auctions', 'Tell us the car, year and budget and we shortlist matching lots at this week\'s Japanese auctions, then bid for you and ship to Sri Lanka.', 'Request a bid at Japanese car auctions', 'Request a bid'],
  '/duty-calculator': ['Vehicle Import Duty Calculator Sri Lanka 2026', 'Free Sri Lanka vehicle import tax calculator: customs duty, excise, luxury tax, VAT and SSCL for petrol, hybrid and electric cars, at live exchange rates.', 'Vehicle import duty calculator for Sri Lanka', 'Duty calculator'],
  '/how-to-buy': ['How to Import a Car from Japan to Sri Lanka', 'Step by step: choosing a car, bidding at a Japanese auction, LC, shipping, customs clearance and registration in Sri Lanka, with timelines and documents.', 'How to import a car from Japan to Sri Lanka', 'How to buy'],
  '/how-to-read-auction-sheet': ['How to Read a Japanese Auction Sheet', 'Decode Japanese car auction sheet grades, interior scores and damage codes (A1, U2, W1 and more) before you buy.', 'How to read a Japanese auction sheet', 'Auction sheet guide'],
  '/vocabulary': ['Car Import Terms Explained (FOB, CIF, LC)', 'FOB, CIF, LC, auction grade and other car import terms explained in plain English for buyers in Sri Lanka.', 'Car import terms explained', 'Vocabulary'],
  '/about-us': ['About Us | Car Importers in Sri Lanka', 'Direct Auto imports quality vehicles from Japan, Australia and the UK to Sri Lanka with honest pricing and no hidden fees. Showroom in Malabe, office in Colombo 07.', 'About Direct Auto', 'About us'],
  '/contact-us': ['Contact Us | Car Import Showroom in Malabe', 'Call, WhatsApp or visit the Direct Auto showroom in Malabe and our office in Colombo 07 to import your next car from Japan.', 'Contact Direct Auto', 'Contact'],
  '/faq': ['Car Import FAQ: Japan to Sri Lanka', 'Answers on importing a car from Japan to Sri Lanka: how long it takes, import duty, refundable deposits, auction sheets, LC payment and tracking.', 'Importing a car to Sri Lanka: your questions', 'FAQ'],
  '/compare': ['Compare vehicles', 'Compare up to four imported cars side by side.', 'Compare vehicles', 'Compare'],
};
const NAV = ['/', '/our-stock', '/live-auction', '/duty-calculator', '/how-to-buy', '/request-a-bid', '/how-to-read-auction-sheet', '/vocabulary', '/faq', '/about-us', '/contact-us'];
const CONTENT = require('../public/app/content.js');   // the same guide text the pages show

const BOOT = '<div class="ad-boot"><span class="ad-spinner" aria-hidden="true"></span>Loading Direct Auto…</div>';
// Loading screen laid over the page text, so visitors see the usual spinner (not unstyled text) until the app
// replaces both. Search engines still read the text underneath.
const COVER = '<div class="ad-boot ad-boot--cover"><span class="ad-spinner" aria-hidden="true"></span>Loading Direct Auto…</div>';
let siteDefaults = () => ({});
try { siteDefaults = require('./routes/catalog').siteDefaults; } catch (_e) { /* no database layer: tests */ }
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const baseUrl = (req) => (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
const money = (n) => (n > 0 ? `LKR ${Math.round(n).toLocaleString('en-US')}` : 'Price on request');
const carTitle = (v) => [v.year, v.make, v.model].filter(Boolean).join(' ');

// Returns { html, status } for a request to a single-page-app route.
function render(req, catalog) {
  const o = (catalog && catalog.overrides) || {};      // text staff changed in Admin > Site details
  const DEFAULT_DESC = o.seoDescription || DEFAULT_DESC_BUILTIN;
  const base = baseUrl(req);
  const pathname = req.path.replace(/\/+$/, '') || '/';
  let title, desc, image = `${base}/samples/toyota-corolla-axio.jpg`, type = 'website', status = 200, ld = null, car = null, heading = '';

  const m = /^\/our-stock\/([^/]+)$/.exec(pathname);
  if (m) {
    let seo; try { seo = decodeURIComponent(m[1]); } catch (_e) { seo = ''; }
    const v = catalog && catalog.vehicles.find((x) => x.seo === seo);
    if (v) {
      title = `${carTitle(v)} ${v.grade || ''}`.trim();
      car = v;
      const specs = [v.mileage ? `${v.mileage.toLocaleString('en-US')} km` : '', v.fuel, v.trans, v.auctionGrade ? `auction grade ${v.auctionGrade}` : ''].filter(Boolean).join(', ');
      desc = `${title}. ${money(v.price)}.${specs ? ` ${specs}.` : ''} Imported from Japan to Sri Lanka by ${NAME}.`;
      if (v.img) image = /^https?:/.test(v.img) ? v.img : base + v.img;
      type = 'product';
      ld = { '@context': 'https://schema.org', '@type': 'Car', name: title, brand: { '@type': 'Brand', name: v.make }, model: v.model, vehicleModelDate: v.year ? String(v.year) : undefined,
        mileageFromOdometer: v.mileage ? { '@type': 'QuantitativeValue', value: v.mileage, unitCode: 'KMT' } : undefined, fuelType: v.fuel || undefined, vehicleTransmission: v.trans || undefined,
        color: v.color || undefined, vehicleIdentificationNumber: v.chassis || undefined, itemCondition: 'https://schema.org/UsedCondition',
        image: (v.images && v.images.length ? v.images.slice(0, 10).map((u) => (/^https?:/.test(u) ? u : base + u)) : [image]),
        description: v.description ? String(v.description).slice(0, 500) : desc,
        numberOfDoors: v.doors || undefined, seatingCapacity: v.seats || undefined, bodyType: v.type || undefined,
        vehicleEngine: v.engine ? { '@type': 'EngineSpecification', engineDisplacement: { '@type': 'QuantitativeValue', value: v.engine, unitCode: 'CMQ' } } : undefined,
        offers: v.price > 0 ? { '@type': 'Offer', price: v.price, priceCurrency: 'LKR', availability: v.status === 'Sold' ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock', url: `${base}${pathname}` } : undefined };
    } else if (catalog) {
      status = 404; title = 'Vehicle not found'; desc = DEFAULT_DESC;
    }
  }
  if (!title) {
    const p = PAGES[pathname];
    if (p) { [title, desc, heading] = p; if (pathname === '/') { title = o.seoTitle || title; desc = DEFAULT_DESC; } } else if (pathname === '/login' || pathname === '/register' || pathname === '/auth-action' || pathname.startsWith('/my-account') || pathname.startsWith('/admin')) { title = pathname.startsWith('/admin') ? 'Admin' : 'My account'; desc = DEFAULT_DESC; }
    else { status = 404; title = 'Page not found'; desc = DEFAULT_DESC; }
  }
  const fullTitle = pathname === '/' ? `${NAME} | ${title}` : car ? `${title} for Sale in Sri Lanka | ${NAME}` : `${title} | ${NAME}`;
  const url = `${base}${pathname === '/' ? '/' : pathname}`;
  const noindex = /^\/(admin|login|register|my-account|auth-action)/.test(pathname) || status === 404;
  const info = { ...siteDefaults(), ...o };
  const verify = /^[A-Za-z0-9_-]{10,100}$/.test(String(o.googleVerify || '').trim()) ? String(o.googleVerify).trim() : '';

  const tags = [
    `<link rel="canonical" href="${esc(url)}">`,
    noindex ? '<meta name="robots" content="noindex,nofollow">' : '',
    `<meta property="og:site_name" content="${NAME}">`, `<meta property="og:type" content="${type}">`,
    `<meta property="og:title" content="${esc(fullTitle)}">`, `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${esc(url)}">`, `<meta property="og:image" content="${esc(image)}">`,
    '<meta name="twitter:card" content="summary_large_image">', `<meta name="twitter:title" content="${esc(fullTitle)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`, `<meta name="twitter:image" content="${esc(image)}">`,
    verify ? `<meta name="google-site-verification" content="${esc(verify)}">` : '',
    // Car page: start downloading the main photo straight away, the same resized copy the page shows.
    car && car.img && /^https:\/\/(firebasestorage|storage)\.googleapis\.com\//.test(car.img)
      ? `<link rel="preload" as="image" fetchpriority="high" href="${esc(`/api/img?w=1200&u=${encodeURIComponent(car.img)}`)}">` : '',
    ...[dealerLd(base, info), pathname === '/' ? { '@context': 'https://schema.org', '@type': 'WebSite', name: NAME, url: `${base}/` } : null,
      ld, guideLd(base, pathname, o), car ? crumbs(base, [['Home', '/'], ['Ex Stock', '/our-stock'], [title, pathname]]) : (pathname !== '/' && PAGES[pathname] ? crumbs(base, [['Home', '/'], [PAGES[pathname][3], pathname]]) : null)]
      .filter(Boolean).map((x) => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, '\\u003c')}</script>`),
  ].filter(Boolean).join('\n  ');

  let html = shell()
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(fullTitle)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace('</head>', `  ${tags}\n</head>`)
    // Readable page text for search engines and link previews, before the app starts. The app replaces it
    // with the full page as soon as it loads (the same content, so this is not hidden or different text).
    .replace(/<div id="app">[\s\S]*?<\/div><\/div>/, `<div id="app">${noindex ? BOOT : COVER + pageText({ base, pathname, heading: car ? title : heading || title, desc, car, catalog, info })}</div>`);
  return { html, status };
}

// Direct Auto as a car dealer, on every page: name, phone, email, address and social profile for Google.
function dealerLd(base, info) {
  return { '@context': 'https://schema.org', '@type': 'AutoDealer', '@id': `${base}/#dealer`, name: NAME, url: `${base}/`,
    logo: `${base}/assets/brand/logo.png`, image: `${base}/assets/brand/logo.png`,
    telephone: info.phone || undefined, email: info.email || undefined,
    address: { '@type': 'PostalAddress', streetAddress: info.address || undefined, addressLocality: 'Malabe', addressRegion: 'Western Province', addressCountry: 'LK' },
    areaServed: { '@type': 'Country', name: 'Sri Lanka' }, openingHours: 'Mo-Sa 09:00-18:00',
    sameAs: [info.instagram].filter((u) => /^https?:\/\//.test(u || '')) };
}
function crumbs(base, items) {
  return { '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${base}${p === '/' ? '/' : p}` })) };
}

// FAQ markup on /faq (and the top questions on the home page); HowTo on /how-to-buy; glossary on /vocabulary.
function list(o, key, fallback) { return Array.isArray(o[key]) && o[key].length ? o[key] : fallback; }
function guideLd(base, pathname, o) {
  if (pathname === '/faq') return { '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: CONTENT.FAQ.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) };
  if (pathname === '/how-to-buy') return { '@context': 'https://schema.org', '@type': 'HowTo', name: 'How to import a car from Japan to Sri Lanka',
    totalTime: 'P45D', step: list(o, 'buySteps', CONTENT.STEPS).map((s, i) => ({ '@type': 'HowToStep', position: i + 1, name: s.t, text: s.body || s.t, url: `${base}/how-to-buy` })) };
  if (pathname === '/vocabulary') return { '@context': 'https://schema.org', '@type': 'DefinedTermSet', name: 'Car import terms', url: `${base}/vocabulary`,
    hasDefinedTerm: list(o, 'glossaryItems', CONTENT.GLOSSARY).map((t) => ({ '@type': 'DefinedTerm', name: t.term, description: t.def })) };
  return null;
}

// Plain HTML version of a page: menu links, heading, summary and the main facts (cars, prices, contact details).
function pageText({ pathname, heading, desc, car, catalog, info }) {
  const link = (p, t) => `<a href="${esc(p)}">${esc(t)}</a>`;
  const carLink = (v) => `<li>${link(`/our-stock/${encodeURIComponent(v.seo)}`, `${carTitle(v)} ${v.grade || ''}`.trim())} - ${esc(money(v.price))}${v.mileage ? `, ${esc(v.mileage.toLocaleString('en-US'))} km` : ''}${v.fuel ? `, ${esc(v.fuel)}` : ''}</li>`;
  const cars = ((catalog && catalog.vehicles) || []).filter((v) => v.seo && v.status !== 'Sold');
  let main = '';
  if (car) {
    const facts = [['Price', money(car.price)], ['Year', car.year], ['Mileage', car.mileage ? `${car.mileage.toLocaleString('en-US')} km` : ''], ['Fuel', car.fuel], ['Transmission', car.trans],
      ['Engine', car.engine ? `${car.engine} cc` : ''], ['Body type', car.type], ['Colour', car.color], ['Auction grade', car.auctionGrade], ['Chassis', car.chassis], ['Location', car.location], ['Status', car.status]]
      .filter(([, x]) => x).map(([k, x]) => `<li>${esc(k)}: ${esc(x)}</li>`).join('');
    main = `<ul>${facts}</ul>${car.description ? `<p>${esc(String(car.description).slice(0, 2000))}</p>` : ''}${car.features && car.features.length ? `<p>Features: ${esc(car.features.join(', '))}</p>` : ''}<p>${link('/our-stock', 'See all imported cars for sale')}</p>`;
  } else if (pathname === '/' || pathname === '/our-stock') {
    const list = pathname === '/' ? cars.slice(0, 12) : cars;
    main = list.length ? `<h2>${pathname === '/' ? 'Latest cars in stock' : `${cars.length} cars in stock`}</h2><ul>${list.map(carLink).join('')}</ul>` : '';
    if (pathname === '/' ) main += `<h2>How importing works</h2><ol>${CONTENT.STEPS.map((s) => `<li><b>${esc(s.t)}</b> (${esc(s.d)}): ${esc(s.body)}</li>`).join('')}</ol>` +
      `<h2>Common questions</h2>${CONTENT.FAQ.slice(0, 4).map((x) => `<h3>${esc(x.q)}</h3><p>${esc(x.a)}</p>`).join('')}<p>${link('/faq', 'All questions')}</p>`;
    if (pathname === '/our-stock' && catalog && catalog.brands) main += `<h2>Brands</h2><p>${esc(catalog.brands.filter((b) => b.count).map((b) => `${b.name} (${b.count})`).join(', '))}</p>`;
  }
  const o = (catalog && catalog.overrides) || {};
  if (pathname === '/faq') main = CONTENT.FAQ.map((x) => `<h2>${esc(x.q)}</h2><p>${esc(x.a)}</p>`).join('');
  if (pathname === '/how-to-buy') main = `<ol>${list(o, 'buySteps', CONTENT.STEPS).map((s) => `<li><h2>${esc(s.t)}</h2>${s.d ? `<p>${esc(s.d)}</p>` : ''}<p>${esc(s.body || '')}</p></li>`).join('')}</ol>`;
  if (pathname === '/vocabulary') main = `<dl>${list(o, 'glossaryItems', CONTENT.GLOSSARY).map((t) => `<dt>${esc(t.term)}</dt><dd>${esc(t.def)}${t.example ? ` ${esc(t.example)}` : ''}</dd>`).join('')}</dl>`;
  if (pathname === '/duty-calculator') main = '<h2>Which taxes apply to an imported car in Sri Lanka</h2><ul>' +
    ['Customs Import Duty (CID): a percentage of the CIF value', 'Customs Duty Surcharge (SUR): a percentage of the customs duty', 'Excise Duty (XID): by engine capacity (cc) or motor power (kW), fuel type and age',
      'Luxury Tax (LXT): on the part of the CIF value above a threshold for the fuel type', 'VAT and SSCL: on the CIF value plus 10%, customs duty, surcharge and excise', 'Entitlement levy and customs fees']
      .map((x) => `<li>${esc(x)}</li>`).join('') + `</ul><p>Enter the fuel type, CIF value and engine size to see the full breakdown, with live JPY, USD, AUD, GBP, EUR and CNY exchange rates. ${link('/faq', 'Questions about import duty')}</p>`;
  return `<div class="ad-seo"><nav>${NAV.map((p) => link(p, PAGES[p][3])).join(' · ')}</nav>
<main><h1>${esc(heading)}</h1><p>${esc(desc)}</p>${main}</main>
<footer><p>${esc(NAME)} · ${esc(info.address || '')} · ${link(`tel:${String(info.phone || '').replace(/[^+0-9]/g, '')}`, info.phone || '')} · ${esc(info.email || '')} · ${esc(info.hours || '')}</p></footer></div>`;
}

// AI assistants (ChatGPT, Claude, Perplexity, Gemini) are welcome to read and cite the public pages.
const AI_BOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'Bingbot'];
function robots(req) {
  return [...AI_BOTS.flatMap((b) => [`User-agent: ${b}`, 'Allow: /', 'Disallow: /admin', 'Disallow: /api/', 'Disallow: /my-account', 'Disallow: /live-proxy/', '']), 'User-agent: *', 'Disallow: /admin', 'Disallow: /api/', 'Disallow: /my-account', 'Disallow: /live-proxy/', '', `Sitemap: ${baseUrl(req)}/sitemap.xml`, ''].join('\n');
}

function sitemap(req, catalog) {
  const base = baseUrl(req);
  const urls = [];
  for (const p of Object.keys(PAGES)) if (p !== '/compare') urls.push({ loc: `${base}${p === '/' ? '/' : p}`, freq: p === '/our-stock' ? 'daily' : 'monthly', pri: p === '/' ? '1.0' : p === '/our-stock' ? '0.9' : '0.6' });
  for (const v of (catalog && catalog.vehicles) || []) {
    urls.push({ loc: `${base}/our-stock/${encodeURIComponent(v.seo)}`, freq: 'weekly', pri: '0.8', mod: v.added ? new Date(v.added).toISOString().slice(0, 10) : '' });
  }
  const body = urls.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.mod ? `<lastmod>${u.mod}</lastmod>` : ''}<changefreq>${u.freq}</changefreq><priority>${u.pri}</priority></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

// /llms.txt: a plain summary of the business and its key pages for AI assistants (llmstxt.org format).
function llms(req, catalog) {
  const base = baseUrl(req);
  const info = { ...siteDefaults(), ...((catalog && catalog.overrides) || {}) };
  const cars = ((catalog && catalog.vehicles) || []).filter((v) => v.seo && v.status !== 'Sold').slice(0, 40);
  return [`# ${NAME}`, '',
    `> ${NAME} imports cars to Sri Lanka from Japanese auctions (and from Australia and the UK). We bid for the exact car a customer wants, translate the auction sheet before every bid, ship to Colombo, clear customs and register the car. We also sell imported cars already in Sri Lanka (Ex Stock).`, '',
    `Contact: ${info.phone || ''} (call or WhatsApp), ${info.email || ''}. ${info.address || ''}. Hours: ${info.hours || ''}.`, '',
    '## Key pages', ...NAV.filter((p) => p !== '/').map((p) => `- [${PAGES[p][3]}](${base}${p}): ${PAGES[p][1]}`), '',
    '## Frequently asked questions', ...CONTENT.FAQ.flatMap((x) => [`### ${x.q}`, x.a, '']),
    cars.length ? '## Cars in stock now' : '', ...cars.map((v) => `- [${carTitle(v)} ${v.grade || ''}`.trim() + `](${base}/our-stock/${encodeURIComponent(v.seo)}): ${money(v.price)}${v.mileage ? `, ${v.mileage.toLocaleString('en-US')} km` : ''}${v.fuel ? `, ${v.fuel}` : ''}`), '',
  ].join('\n');
}

module.exports = { render, robots, sitemap, llms };
