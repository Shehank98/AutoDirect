// Search-engine output: titles, readable page text, structured data and private pages kept out of Google.
const test = require('node:test');
const assert = require('node:assert');
const seo = require('../src/seo');

const req = (p) => ({ path: p, protocol: 'https', get: () => 'example.lk' });
const car = { seo: 'toyota-yaris-2025-abc', make: 'Toyota', model: 'Yaris', grade: 'X', year: 2025, price: 6500000, mileage: 12000, fuel: 'Petrol', trans: 'Automatic', status: 'Available', images: ['/samples/a.jpg'], img: '/samples/a.jpg', description: 'One owner.' };
const catalog = { vehicles: [car], brands: [{ name: 'Toyota', count: 1 }], overrides: { googleVerify: 'abcDEF123_-xyz' } };
const lds = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const appText = (html) => /<div id="app">([\s\S]*?)<\/div>\s*<noscript/.exec(html)[1];

test('car page: keyword title, readable facts, Car + breadcrumb + dealer data', () => {
  const { html, status } = seo.render(req('/our-stock/toyota-yaris-2025-abc'), catalog);
  assert.equal(status, 200);
  assert.match(html, /<title>2025 Toyota Yaris X for Sale in Sri Lanka \| Direct Auto<\/title>/);
  const text = appText(html);
  assert.match(text, /<h1>2025 Toyota Yaris X<\/h1>/);
  assert.match(text, /LKR 6,500,000/);
  assert.match(text, /One owner\./);
  assert.deepEqual(lds(html).map((x) => x['@type']).sort(), ['AutoDealer', 'BreadcrumbList', 'Car']);
  assert.match(html, /<meta name="google-site-verification" content="abcDEF123_-xyz">/);
});

test('stock page lists every car as a link', () => {
  const text = appText(seo.render(req('/our-stock'), catalog).html);
  assert.match(text, /href="\/our-stock\/toyota-yaris-2025-abc"/);
});

test('sign-in and missing pages stay out of Google and show only the loader', () => {
  for (const p of ['/login', '/my-account', '/nope']) {
    const { html } = seo.render(req(p), catalog);
    assert.match(html, /noindex/);
    assert.doesNotMatch(appText(html), /<h1>/);
  }
});

test('a bad verification code is not printed', () => {
  const { html } = seo.render(req('/'), { ...catalog, overrides: { googleVerify: '"><script>x' } });
  assert.doesNotMatch(html, /google-site-verification/);
});
