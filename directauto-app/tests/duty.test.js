// Run with: npm test
// Checks the duty calculator against published worked examples (CIF Rs 6.5M, rates as of May 2026).
const test = require('node:test');
const assert = require('node:assert');
const D = require('../public/app/dutycalc');

// PiXAMP's published examples leave SSCL out of the VAT base, so they are checked with that switch off.
const cfg = D.clean({ ssclInVatBase: false });
const run = (type, size, age, price = 6500000) => D.calc(cfg, { price, currency: 'LKR', type, size, age });

test('landed cost matches published examples', () => {
  assert.strictEqual(run('electric', 80, 0).total, 14132615);
  assert.strictEqual(run('electric', 80, 1).total, 15299055);
  assert.strictEqual(run('electric', 150, 0).total, 18352525);
  assert.strictEqual(run('electric', 150, 1).total, 22726675);
  assert.strictEqual(run('esmart', 80, 0).total, 15758883);
  assert.strictEqual(run('hybrid', 1496, 0).total, 18528621);
});

test('small petrol engines pay the minimum excise', () => {
  const xid = run('petrol', 658, 1, 1000000).lines.find((l) => l.key === 'xid').amount;
  assert.strictEqual(xid, 1992000);
});

test('no luxury tax under the threshold', () => {
  const lux = run('petrol', 996, 1, 4000000).lines.find((l) => l.key === 'lux').amount;
  assert.strictEqual(lux, 0);
});

test('electric cars over 3 years old have no rate', () => {
  assert.strictEqual(run('electric', 80, 2).ok, false);
});

test('clean() keeps bands sorted with one open-ended band last and survives bad input', () => {
  const c = D.clean({ types: [{ id: 'x', unit: 'cc', bands: [{ to: null, rates: [3, 3, 3] }, { to: 2000, rates: [2, 2, 2] }, { to: 1000, rates: [1, 1, 1] }] }], vatRate: 'abc' });
  assert.deepStrictEqual(c.types[0].bands.map((b) => b.to), [1000, 2000, null]);
  assert.strictEqual(c.vatRate, 18);
});

test('standard rates keep SSCL out of the VAT base; the admin switch adds 18% of the SSCL to VAT', () => {
  assert.strictEqual(D.clean({}).ssclInVatBase, false);
  const on = D.calc(D.clean({ ssclInVatBase: true }), { price: 6500000, currency: 'LKR', type: 'electric', size: 80, age: 0 });
  const off = run('electric', 80, 0);
  const sscl = on.lines.find((l) => l.key === 'sscl').amount;
  // The only difference is 18% of the SSCL, added to VAT.
  assert.strictEqual(on.lines.find((l) => l.key === 'vat').amount - off.lines.find((l) => l.key === 'vat').amount, Math.round(sscl * 0.18));
  assert.strictEqual(on.total - off.total, Math.round(sscl * 0.18));
});

test('assessment example: e-SMART 78 kW, CIF Rs 4,411,310, up to 1 year old (SSCL not in the VAT base)', () => {
  const r = D.calc(D.clean({}), { price: 4411310, currency: 'LKR', type: 'esmart', size: 78, age: 0 });
  const a = Object.fromEntries(r.lines.map((l) => [l.key, l.amount]));
  // VAT and SSCL share one base: (CIF + 10%) + CID + SUR + XID = Rs 10,033,190
  assert.deepStrictEqual(a, { cif: 4411310, cid: 1323393, sur: 661696, xid: 3195660, lux: 0, vat: 1805974, sscl: 250830, fees: 19000 });
  assert.strictEqual(r.gov, 7256553);
  assert.strictEqual(r.total, 11667863);
});

test('with SSCL switched into the VAT base, the same car gives the earlier sheet figures', () => {
  const r = D.calc(D.clean({ ssclInVatBase: true }), { price: 4411310, currency: 'LKR', type: 'esmart', size: 78, age: 0 });
  assert.strictEqual(r.lines.find((l) => l.key === 'vat').amount, 1851124);
  assert.strictEqual(r.total, 11713013);
});

test('the breakdown always adds up to the totals', () => {
  const c = D.clean({});
  for (const [type, size] of [['petrol', 1496], ['diesel', 2755], ['hybrid', 1496], ['dhybrid', 1998], ['esmart', 78], ['electric', 110]]) {
    for (const price of [1234567, 2750000, 9999999]) {
      const r = D.calc(c, { price, currency: 'JPY', rate: 2.0615, type, size, age: 1 });
      const gov = r.lines.filter((l) => l.key !== 'cif').reduce((s, l) => s + l.amount, 0);
      assert.strictEqual(r.gov, gov);
      assert.strictEqual(r.total, r.cif + r.gov);
    }
  }
});

test('every listed currency converts at its rate; unknown currencies fall back to JPY', () => {
  const c = D.clean({});
  for (const k of D.CURRENCIES) {
    const r = D.calc(c, { price: 10000, currency: k.code, rate: 123.45, type: 'petrol', size: 1496, age: 1 });
    assert.strictEqual(r.cif, 1234500, k.code);
    assert.ok(c.fx[k.code] > 0, k.code + ' has a backup rate');
  }
  const odd = D.calc(c, { price: 10000, currency: 'XYZ', type: 'petrol', size: 1496, age: 1 });
  assert.strictEqual(odd.cif, Math.round(10000 * c.fx.JPY));
});
