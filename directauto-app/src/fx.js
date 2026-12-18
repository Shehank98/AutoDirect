// Live exchange rates for the duty calculator: rupees for 1 JPY and 1 USD.
// Source: open.er-api.com (free, no key, updated once a day). Fetched at most once an hour and shared by
// every visitor; if the service cannot be reached, the rates set in Admin > Duty calculator are used.
const duty = require('./duty');

let cache = null;   // { at, value }
async function rates() {
  if (cache && Date.now() - cache.at < 60 * 60 * 1000) return cache.value;
  const fallback = async () => { const c = await duty.get(); return { JPY: c.fx.JPY, USD: c.fx.USD, live: false, source: 'Direct Auto', updated: c.asOf }; };
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/LKR', { signal: AbortSignal.timeout(6000) });
    const d = await r.json();
    const jpy = d && d.rates && d.rates.JPY, usd = d && d.rates && d.rates.USD;
    if (d.result !== 'success' || !(jpy > 0) || !(usd > 0)) throw new Error('bad answer');
    const value = { JPY: Math.round(10000 / jpy) / 10000, USD: Math.round(100 / usd) / 100, live: true, source: 'open.er-api.com', updated: d.time_last_update_utc || '' };
    // Sanity check against silly values (a broken feed must not price a car at 100 times its cost).
    if (value.JPY < 0.5 || value.JPY > 20 || value.USD < 50 || value.USD > 2000) throw new Error('out of range');
    cache = { at: Date.now(), value };
    return value;
  } catch (_e) {
    const value = await fallback();
    cache = { at: Date.now() - 50 * 60 * 1000, value };   // try the live source again in about 10 minutes
    return value;
  }
}
module.exports = { rates };
