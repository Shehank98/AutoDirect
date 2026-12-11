// Duty calculator rates: the admin's edited copy (settings key "dutyConfig"), or the standard rates.
const db = require('../db/pool');
const DutyCalc = require('../public/app/dutycalc');

let cache = null;
async function get() {
  if (cache && Date.now() - cache.at < 60000) return cache.v;
  let v = DutyCalc.clean({});
  try {
    const r = await db.query("SELECT value FROM settings WHERE key = 'dutyConfig'");
    if (r.rows[0]) v = DutyCalc.clean(r.rows[0].value);
  } catch (_e) { /* table missing: standard rates */ }
  cache = { at: Date.now(), v };
  return v;
}
async function save(input) {
  const v = DutyCalc.clean(input);
  await db.query(`INSERT INTO settings (key, value) VALUES ('dutyConfig', $1::jsonb)
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(v)]);
  cache = null;
  return v;
}
async function reset() { await db.query("DELETE FROM settings WHERE key = 'dutyConfig'"); cache = null; return get(); }

module.exports = { get, save, reset, defaults: () => DutyCalc.clean({}) };
