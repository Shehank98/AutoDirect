// IndexNow: tells Bing (which powers ChatGPT search and Copilot), Yandex and others straight away when a car page is
// added or changed, instead of waiting for their crawler. Works only when SITE_URL is the public address.
//   key  INDEXNOW_KEY, or a fixed value made from SITE_URL (the key is public by design: it is served at /<key>.txt)
const crypto = require('crypto');

const site = () => (process.env.SITE_URL || '').trim().replace(/\/+$/, '');
const key = () => (process.env.INDEXNOW_KEY || '').trim() ||
  (site() ? crypto.createHash('sha256').update('indexnow:' + site()).digest('hex').slice(0, 32) : '');

// Never blocks or fails the caller.
async function ping(paths) {
  const base = site(), k = key();
  if (!/^https:\/\//.test(base) || !k) return { ok: false, skipped: 'SITE_URL is not set' };
  const urlList = [...new Set(paths.map((p) => (/^https?:/.test(p) ? p : base + p)))].slice(0, 100);
  try {
    const r = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ host: new URL(base).host, key: k, keyLocation: `${base}/${k}.txt`, urlList }),
    });
    if (r.status >= 300) console.warn('[indexnow] answered %s', r.status);
    return { ok: r.status < 300, status: r.status };
  } catch (e) { console.warn('[indexnow] %s', e.message); return { ok: false }; }
}

// GET /<key>.txt proves to the search engines that the key belongs to this site.
function keyRoute(req, res, next) {
  const k = key();
  if (!k || req.params.k !== k) return next();
  res.type('text/plain').send(k);
}

module.exports = { ping, keyRoute, key };
