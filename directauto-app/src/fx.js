// Live exchange rates for the duty calculator: rupees for 1 unit of each currency a CIF price can be entered in.
// Source: open.er-api.com (free, no key, updated once a day). Fetched at most once an hour and shared by
// every visitor. A currency whose live rate is missing or implausible uses the rate set in Admin > Duty calculator.
const duty = require('./duty');
const { CURRENCIES } = require('../public/app/dutycalc');

let cache = null;   // { at, value }
async function rates() {
  if (cache && Date.now() - cache.at < 60 * 60 * 1000) return cache.value;
  const c = await duty.get();
  const value = { live: false, source: 'Direct Auto', updated: c.asOf, liveCodes: [] };
  for (const k of CURRENCIES) value[k.code] = c.fx[k.code];
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/LKR', { signal: AbortSignal.timeout(6000) });
    const d = await r.json();
    if (d.result !== 'success' || !d.rates) throw new Error('bad answer');
    for (const k of CURRENCIES) {
      const per = d.rates[k.code];
      if (!(per > 0)) continue;
      const lkr = 1 / per, v = lkr < 10 ? Math.round(lkr * 10000) / 10000 : Math.round(lkr * 100) / 100;
      // Sanity check: a broken feed must not price a car at 100 times its cost.
      if (v < k.lo || v > k.hi) continue;
      value[k.code] = v; value.liveCodes.push(k.code);
    }
    if (!value.liveCodes.length) throw new Error('no usable rates');
    value.live = true; value.source = 'open.er-api.com'; value.updated = d.time_last_update_utc || '';
    cache = { at: Date.now(), value };
  } catch (_e) {
    cache = { at: Date.now() - 50 * 60 * 1000, value };   // try the live source again in about 10 minutes
  }
  return cache.value;
}
module.exports = { rates };
