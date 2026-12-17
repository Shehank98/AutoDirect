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

test('standard rates put SSCL into the VAT base (as taxcal.lk)', () => {
  const std = D.clean({});
  assert.strictEqual(std.ssclInVatBase, true);
  const on = D.calc(std, { price: 6500000, currency: 'LKR', type: 'electric', size: 80, age: 0 });
  const off = run('electric', 80, 0);
  const sscl = on.lines.find((l) => l.key === 'sscl').amount;
  // The only difference is 18% of the SSCL, added to VAT.
  assert.strictEqual(on.lines.find((l) => l.key === 'vat').amount - off.lines.find((l) => l.key === 'vat').amount, Math.round(sscl * 0.18));
  assert.strictEqual(on.total - off.total, Math.round(sscl * 0.18));
});
