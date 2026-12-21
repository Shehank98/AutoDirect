/* Sri Lanka vehicle import duty calculator: the standard rates and the calculation.
 * Shared by the website (window.DutyCalc) and the server (require), so both always agree.
 * Rates are editable in Admin > Website > Duty calculator; these are only the starting values.
 *
 * Sources used for the starting values (check the latest gazettes before relying on them):
 *  - Customs Import Duty 30% of CIF, plus a 50% surcharge on that duty (Gazettes 2488/56 and 2501/88, to 31 Dec 2026).
 *  - Excise duty per cc / per kW by engine or motor size and age (Gazettes 2418/43, 2421/42, 2434/04).
 *  - Luxury tax on the part of CIF above a threshold (Gazette 2421/41).
 *  - VAT 18% and SSCL 2.5%, both on (CIF x 1.10) + customs duty + excise duty.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DutyCalc = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Age groups used by the excise tables: index 0, 1 and 2 in every "rates" list.
  var AGES = [
    { id: "new", label: "Up to 1 year old" },
    { id: "used", label: "Over 1, up to 3 years old" },
    { id: "old", label: "Over 3 years old" }
  ];

  function same(r) { return [r, r, r]; }

  // Currencies a CIF price can be entered in (besides rupees). "lo"/"hi" are sanity limits for a live rate in rupees.
  var CURRENCIES = [
    { code: "JPY", label: "JPY (Japanese yen)", example: "2,750,000", lo: 0.5, hi: 20 },
    { code: "USD", label: "USD (US dollar)", example: "18,500", lo: 50, hi: 2000 },
    { code: "AUD", label: "AUD (Australian dollar)", example: "28,000", lo: 30, hi: 1500 },
    { code: "GBP", label: "GBP (British pound)", example: "14,500", lo: 60, hi: 2500 },
    { code: "EUR", label: "EUR (euro)", example: "17,000", lo: 50, hi: 2200 },
    { code: "CNY", label: "CNY (Chinese yuan)", example: "125,000", lo: 5, hi: 300 }
  ];

  var DEFAULTS = {
    asOf: "2026-05-20",
    note: "This calculator gives an estimate only, based on our reading of the current Sri Lanka Customs rates and gazettes. Duties, levies and exchange rates change often, so the amount you pay may differ. Please confirm the final cost with us or Sri Lanka Customs before you open an LC. Direct Auto is not liable for decisions made on this estimate.",
    otherCharges: "Bank and LC charges, clearing agent, port handling and vehicle registration. Ask us for a full quote.",
    cidRate: 30,          // Customs Import Duty, % of CIF
    surchargeRate: 50,    // surcharge, % of the customs duty
    surchargeOn: true,
    vatRate: 18,          // % of the VAT base
    ssclRate: 2.5,        // % of the VAT base
    vatUplift: 10,        // VAT base starts from CIF plus this %
    ssclInVatBase: false, // VAT and SSCL are both charged on (CIF + 10%) + CID + SUR + XID; SSCL is not part of the VAT base
    vel: 15000,           // Vehicle Entitlement Levy (LKR)
    customsFees: 4000,    // COM / EXM / SEL fixed charges (LKR)
    fx: { JPY: 2.06, USD: 333, AUD: 215.29, GBP: 426.08, EUR: 356.13, CNY: 49.67 },   // LKR for 1 unit (backup when the live rate is unavailable)
    freightJPY: 250000,   // freight and insurance added when a visitor enters an FOB price
    bankPct: 1,           // LC and bank charges, % of CIF (optional extra)
    clearing: 75000,      // clearing agent (optional extra, LKR)
    serviceFee: 0,        // our own fee (optional extra, LKR)
    showExtras: false,    // add bank, clearing and service fee lines to the visitor's total
    types: [
      { id: "petrol", label: "Petrol", unit: "cc", luxThreshold: 5000000, luxRate: 100, bands: [
        { to: 1000, rates: same(2450), min: 1992000 }, { to: 1299, rates: same(3850) }, { to: 1499, rates: same(4450) },
        { to: 1599, rates: same(5150) }, { to: 1799, rates: same(6400) }, { to: 1999, rates: same(7700) },
        { to: 2499, rates: same(8450) }, { to: 2749, rates: same(9650) }, { to: 2999, rates: same(10850) },
        { to: 3999, rates: same(12050) }, { to: null, rates: same(13300) }] },
      { id: "diesel", label: "Diesel", unit: "cc", luxThreshold: 5000000, luxRate: 120, bands: [
        { to: 1499, rates: same(5550) }, { to: 1599, rates: same(6950) }, { to: 1799, rates: same(8300) },
        { to: 2499, rates: same(9650) }, { to: 2749, rates: same(10850) }, { to: 2999, rates: same(12050) },
        { to: 3999, rates: same(13300) }, { to: null, rates: same(14500) }] },
      { id: "hybrid", label: "Petrol hybrid", unit: "cc", luxThreshold: 5500000, luxRate: 80, bands: [
        { to: 999, rates: same(0), min: 1992000 }, { to: 1299, rates: same(2750) }, { to: 1499, rates: same(3450) },
        { to: 1599, rates: same(4800) }, { to: 1799, rates: same(6300) }, { to: 1999, rates: same(6900) },
        { to: 2499, rates: same(7250) }, { to: 2749, rates: same(8450) }, { to: 2999, rates: same(9650) },
        { to: 3999, rates: same(10850) }, { to: null, rates: same(12050) }] },
      { id: "dhybrid", label: "Diesel hybrid", unit: "cc", luxThreshold: 5500000, luxRate: 90, bands: [
        { to: 1499, rates: same(4150) }, { to: 1599, rates: same(5550) }, { to: 1799, rates: same(6900) },
        { to: 1999, rates: same(8350) }, { to: 2499, rates: same(8450) }, { to: 2749, rates: same(9650) },
        { to: 2999, rates: same(10850) }, { to: 3999, rates: same(12050) }, { to: null, rates: same(13300) }] },
      { id: "esmart", label: "e-SMART / e-POWER hybrid", unit: "kW", luxThreshold: 6000000, luxRate: 60, bands: [
        { to: 50, rates: [30770, 43440, 57960] }, { to: 100, rates: [40970, 43440, 86880] },
        { to: 200, rates: [41630, 63420, 130440] }, { to: null, rates: [111090, 139440, 173880] }] },
      { id: "electric", label: "Electric", unit: "kW", luxThreshold: 6000000, luxRate: 60, bands: [
        { to: 50, rates: [18100, 36200, null] }, { to: 100, rates: [24100, 36200, null] },
        { to: 200, rates: [36200, 60400, null] }, { to: null, rates: [96600, 132800, null] }] }
    ]
  };

  function num(v, d) { var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/,/g, "")); return isFinite(n) ? n : d; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // Cleans an edited configuration: right types, sensible limits, bands sorted with one open-ended band last.
  function clean(input) {
    var d = DEFAULTS, c = input && typeof input === "object" ? input : {};
    function pct(v, def) { var n = num(v, def); return Math.min(Math.max(n, 0), 1000); }
    function money(v, def) { var n = num(v, def); return Math.min(Math.max(Math.round(n), 0), 1e12); }
    var out = {
      asOf: /^\d{4}-\d{2}-\d{2}$/.test(String(c.asOf || "")) ? c.asOf : d.asOf,
      note: String(c.note == null || String(c.note).trim() === "" ? d.note : c.note).slice(0, 800),
      otherCharges: String(c.otherCharges == null || String(c.otherCharges).trim() === "" ? d.otherCharges : c.otherCharges).slice(0, 300),
      cidRate: pct(c.cidRate, d.cidRate), surchargeRate: pct(c.surchargeRate, d.surchargeRate),
      surchargeOn: c.surchargeOn == null ? d.surchargeOn : c.surchargeOn === true || c.surchargeOn === "true",
      ssclInVatBase: c.ssclInVatBase == null ? d.ssclInVatBase : c.ssclInVatBase === true || c.ssclInVatBase === "true",
      vatRate: pct(c.vatRate, d.vatRate), ssclRate: pct(c.ssclRate, d.ssclRate), vatUplift: pct(c.vatUplift, d.vatUplift),
      vel: money(c.vel, d.vel), customsFees: money(c.customsFees, d.customsFees),
      fx: CURRENCIES.reduce(function (o, k) { o[k.code] = Math.max(num(c.fx && c.fx[k.code], d.fx[k.code]), 0); return o; }, {}),
      freightJPY: money(c.freightJPY, d.freightJPY), bankPct: pct(c.bankPct, d.bankPct),
      clearing: money(c.clearing, d.clearing), serviceFee: money(c.serviceFee, d.serviceFee),
      showExtras: c.showExtras === true || c.showExtras === "true",
      types: []
    };
    var types = Array.isArray(c.types) && c.types.length ? c.types : d.types;
    types.slice(0, 20).forEach(function (t) {
      if (!t || typeof t !== "object") return;
      var id = String(t.id || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 30);
      if (!id || out.types.some(function (x) { return x.id === id; })) return;
      var bands = (Array.isArray(t.bands) ? t.bands : []).slice(0, 30).map(function (b) {
        var to = b && b.to != null && String(b.to).trim() !== "" ? Math.round(num(b.to, NaN)) : null;
        var rates = [0, 1, 2].map(function (i) { var r = b && Array.isArray(b.rates) ? b.rates[i] : null; return r == null || String(r).trim() === "" ? null : Math.max(Math.round(num(r, 0)), 0); });
        var band = { to: isFinite(to) && to > 0 ? to : null, rates: rates };
        var min = b && b.min != null && String(b.min).trim() !== "" ? Math.max(Math.round(num(b.min, 0)), 0) : 0;
        if (min) band.min = min;
        return band;
      });
      var closed = bands.filter(function (b) { return b.to != null; }).sort(function (a, b) { return a.to - b.to; });
      var open = bands.filter(function (b) { return b.to == null; })[0];
      if (open) closed.push(open);
      if (!closed.length) return;
      out.types.push({
        id: id, label: String(t.label || id).slice(0, 40), unit: t.unit === "kW" ? "kW" : "cc",
        luxThreshold: money(t.luxThreshold, 0), luxRate: pct(t.luxRate, 0), bands: closed
      });
    });
    if (!out.types.length) out.types = clone(d.types);
    return out;
  }

  /* in: { price, currency: "JPY"|"USD"|"LKR", rate (LKR per unit), basis: "CIF"|"FOB", type, size, age: 0|1|2, extras: bool }
   * out: { ok, error?, lines: [{ key, label, amount, note }], cif, gov, other, total } */
  function calc(config, input) {
    var c = config || DEFAULTS, i = input || {};
    var t = c.types.filter(function (x) { return x.id === i.type; })[0] || c.types[0];
    var price = num(i.price, 0), size = num(i.size, 0), age = [0, 1, 2].indexOf(Number(i.age)) >= 0 ? Number(i.age) : 1;
    var cur = i.currency === "LKR" || CURRENCIES.some(function (k) { return k.code === i.currency; }) ? i.currency : "JPY";
    var rate = cur === "LKR" ? 1 : num(i.rate, c.fx[cur]);
    if (price <= 0) return { ok: false, error: "Enter the car's price." };
    if (rate <= 0) return { ok: false, error: "Enter the exchange rate." };
    if (size <= 0) return { ok: false, error: t.unit === "kW" ? "Enter the motor power in kW." : "Enter the engine capacity in cc." };

    var fob = i.basis === "FOB";
    var freight = fob ? c.freightJPY * (cur === "JPY" ? 1 : c.fx.JPY / rate) : 0;   // in the price's currency
    var cif = (price + freight) * rate;

    var band = t.bands.filter(function (b) { return b.to == null || size <= b.to; })[0];
    var perUnit = band ? band.rates[age] : null;
    if (perUnit == null) return { ok: false, error: "There is no excise rate for this age in the " + t.label + " table. Cars of this age may not be allowed to be imported." };
    // Whole rupees per line; an exact half goes to the even rupee (661,696.50 -> 661,696), as in official worked sheets.
    function r(x) { var f = Math.floor(x), d = x - f; if (Math.abs(d - 0.5) < 1e-7) return f % 2 === 0 ? f : f + 1; return Math.round(x); }
    // Each line is worked out from the rounded lines before it, the way an assessment sheet is filled in.
    cif = r(cif);
    var excise = r(Math.max(size * perUnit, band.min || 0));
    var cid = r(cif * c.cidRate / 100);
    var sur = c.surchargeOn ? r(cid * c.surchargeRate / 100) : 0;
    var lux = cif > t.luxThreshold ? r((cif - t.luxThreshold) * t.luxRate / 100) : 0;
    var base = cif * (1 + c.vatUplift / 100) + cid + sur + excise;
    var sscl = r(base * c.ssclRate / 100), vat = r((base + (c.ssclInVatBase ? sscl : 0)) * c.vatRate / 100);
    var fees = c.vel + c.customsFees;

    var bank = i.extras ? r(cif * c.bankPct / 100) : 0, clearing = i.extras ? c.clearing : 0, service = i.extras ? c.serviceFee : 0;
    var perText = perUnit.toLocaleString("en-US") + " per " + t.unit + (band.min && excise === band.min ? " (minimum " + band.min.toLocaleString("en-US") + " applies)" : "");
    var lines = [
      { key: "cif", label: "CIF value in rupees", amount: r(cif), note: fob ? "Your price plus about " + c.freightJPY.toLocaleString("en-US") + " JPY freight and insurance" : "Cost, insurance and freight" },
      { key: "cid", label: "Customs Import Duty (CID)", amount: r(cid), note: c.cidRate + "% of CIF" },
      { key: "sur", label: "Customs Duty Surcharge (SUR)", amount: r(sur), note: c.surchargeOn ? c.surchargeRate + "% of the customs duty" : "Not charged at the moment" },
      { key: "xid", label: "Excise Duty (XID)", amount: r(excise), note: size.toLocaleString("en-US") + " " + t.unit + " × Rs " + perText },
      { key: "lux", label: "Luxury Tax (LXT)", amount: r(lux), note: lux ? t.luxRate + "% of the CIF above Rs " + t.luxThreshold.toLocaleString("en-US") : "CIF is under Rs " + t.luxThreshold.toLocaleString("en-US") },
      { key: "vat", label: "VAT", amount: r(vat), note: c.vatRate + "% of (CIF + " + c.vatUplift + "%) + CID + SUR + XID" + (c.ssclInVatBase ? " + SSCL" : "") },
      { key: "sscl", label: "SSCL", amount: r(sscl), note: c.ssclRate + "% of (CIF + " + c.vatUplift + "%) + CID + SUR + XID" },
      { key: "fees", label: "Entitlement levy and customs fees", amount: r(fees), note: "Fixed charges" }
    ];
    if (i.extras) lines.push(
      { key: "bank", label: "Bank and LC charges", amount: r(bank), note: "About " + c.bankPct + "% of CIF", extra: true },
      { key: "clearing", label: "Clearing and port handling", amount: r(clearing), note: "Typical clearing agent cost", extra: true });
    if (i.extras && service) lines.push({ key: "service", label: "Direct Auto service fee", amount: r(service), note: "", extra: true });
    // Totals are the sums of the rounded lines, so the breakdown always adds up exactly.
    var sum = function (keys) { return lines.filter(function (l) { return keys.indexOf(l.key) >= 0; }).reduce(function (a, l) { return a + l.amount; }, 0); };
    var govR = sum(["cid", "sur", "xid", "lux", "vat", "sscl", "fees"]), otherR = sum(["bank", "clearing", "service"]), cifR = sum(["cif"]);
    return { ok: true, type: t, cif: cifR, gov: govR, other: otherR, total: cifR + govR + otherR, lines: lines };
  }

  return { AGES: AGES, CURRENCIES: CURRENCIES, DEFAULTS: DEFAULTS, clean: clean, calc: calc };
});
