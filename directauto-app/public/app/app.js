/* Direct Auto storefront - router, API client, Firebase auth and pages.
   Components live in ds.js (window.AD); this file wires them to the Express API. */
(function () {
  "use strict";
  var R = window.React, h = R.createElement, useState = R.useState, useEffect = R.useEffect, useRef = R.useRef, Frag = R.Fragment;
  var A = window.AD, D = A.data, fmt = A.format, hooks = A.hooks;

  /* ------------------------------------------------------------------ API */
  var fb = null;            // firebase namespace once initialised (null when auth isn't configured)
  var authReady;            // promise resolving when Firebase has been initialised (or found missing)
  var me = null;            // profile row from /api/account/me for the signed-in user

  var cfgInfo = { adminEmails: false };   // from /api/config

  function token() {
    try { return fb && fb.auth().currentUser ? fb.auth().currentUser.getIdToken() : Promise.resolve(""); }
    catch (e) { return Promise.resolve(""); }
  }
  // Every call (including admin) carries the signed-in Firebase user's ID token; the server checks the admin flag.
  function authFor() { return token(); }

  function request(method, url, body) {
    return authFor(url).then(function (t) {
      var headers = { "Content-Type": "application/json" };
      if (t) headers.Authorization = "Bearer " + t;
      return fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) {
          var e = new Error((data && data.error) || "Something went wrong (" + res.status + ")"); e.status = res.status; throw e;
        }
        return data;
      });
    });
  }
  var api = { get: function (u) { return request("GET", u); }, post: function (u, b) { return request("POST", u, b); },
    put: function (u, b) { return request("PUT", u, b); }, del: function (u) { return request("DELETE", u); }, token: token, authFor: authFor };
  A.api = api;

  /* ------------------------------------------------------------------ routes */
  var PATHS = { home: "/", stock: "/our-stock", compare: "/compare", auction: "/live-auction", request: "/request-a-bid", buy: "/how-to-buy", duty: "/duty-calculator",
    sheet: "/how-to-read-auction-sheet", vocab: "/vocabulary", faq: "/faq", about: "/about-us", contact: "/contact-us", login: "/login", register: "/register",
    account: "/my-account", admin: "/admin", authaction: "/auth-action" };
  // Browser-tab and Google titles; keep in step with PAGES in src/seo.js (the server sends the same ones).
  var TITLES = { home: "Import Cars from Japan to Sri Lanka", stock: "Imported Cars for Sale in Sri Lanka | Ex Stock", compare: "Compare vehicles", auction: "Live Japanese Car Auctions for Sri Lanka", request: "Request a Bid at Japanese Car Auctions",
    buy: "How to Import a Car from Japan to Sri Lanka", duty: "Vehicle Import Duty Calculator Sri Lanka 2026", sheet: "How to Read a Japanese Auction Sheet", vocab: "Car Import Terms Explained (FOB, CIF, LC)", faq: "Car Import FAQ: Japan to Sri Lanka", about: "About Us | Car Importers in Sri Lanka", contact: "Contact Us | Car Import Showroom in Malabe", login: "Sign in", register: "Create account",
    account: "My account", admin: "Admin", authaction: "Your account" };
  var ACCOUNT_TABS = { "live-auction-request": "auction", "profile-settings": "profile", "my-inquiries": "inquiries" };

  hooks.href = function (id) { return PATHS[id] || "/"; };

  function parse() {
    var path = location.pathname.replace(/\/+$/, "") || "/";
    var q = new URLSearchParams(location.search);
    var m = /^\/our-stock\/([^/]+)$/.exec(path);
    if (m) { try { return { page: "vehicle", seo: decodeURIComponent(m[1]), tab: q.get("tab") || "" }; } catch (e) { return { page: "notfound" }; } }
    if (/^\/my-account(\/|$)/.test(path)) return { page: "account", tab: ACCOUNT_TABS[path.split("/")[2]] || q.get("tab") || "overview" };
    if (/^\/admin(\/|$)/.test(path)) return { page: "admin" };
    if (path === "/auth-action") return { page: "authaction", mode: q.get("mode") || "", code: q.get("oobCode") || "" };
    for (var k in PATHS) if (PATHS[k] === path) {
      if (k === "stock") {
        var f = {};
        ["make", "type", "location"].forEach(function (n) { if (q.get(n)) f[n] = q.get(n); });
        if (q.get("min") || q.get("max")) f.budget = [Number(q.get("min")) || 0, Number(q.get("max")) || 1e12];
        if (q.get("from")) f.yearFrom = q.get("from");
        return { page: "stock", filters: f };
      }
      return { page: k };
    }
    return { page: "notfound" };
  }
  function urlFor(page, arg) {
    if (page === "vehicle") {
      var seo = arg && typeof arg === "object" ? arg.seo : arg, tab = arg && typeof arg === "object" && arg.tab ? "?tab=" + encodeURIComponent(arg.tab) : "";
      return "/our-stock/" + encodeURIComponent(seo) + tab;
    }
    if (page === "stock" && arg) {
      var q = new URLSearchParams();
      ["make", "type", "location"].forEach(function (n) { if (arg[n]) q.set(n, arg[n]); });
      if (arg.budget) { q.set("min", arg.budget[0]); q.set("max", arg.budget[1]); }
      if (arg.yearFrom) q.set("from", arg.yearFrom);
      return PATHS.stock + (q.toString() ? "?" + q.toString() : "");
    }
    if (page === "account" && arg && arg.tab && arg.tab !== "overview") return PATHS.account + "?tab=" + arg.tab;
    return PATHS[page] || "/";
  }
  function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }

  /* ------------------------------------------------------------------ Firebase auth */
  var FRIENDLY = {
    "auth/invalid-credential": "Incorrect email or password.", "auth/wrong-password": "Incorrect email or password.", "auth/user-not-found": "Incorrect email or password.",
    "auth/invalid-email": "Enter a valid email address.", "auth/email-already-in-use": "An account with this email already exists. Try signing in.",
    "auth/weak-password": "Choose a stronger password (at least 8 characters).", "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
    "auth/network-request-failed": "Network problem. Check your connection and try again."
  };
  function initFirebase() {
    return api.get("/api/config").then(function (cfg) {
      cfgInfo.adminEmails = !!cfg.adminEmails;
      if (!cfg.authEnabled || !cfg.firebase || !cfg.firebase.apiKey || !window.firebase) return null;
      if (!firebase.apps.length) firebase.initializeApp(cfg.firebase);
      fb = firebase;
      return fb;
    }).catch(function () { return null; });
  }
  function fbError(e) { return new Error(FRIENDLY[e.code] || e.message || "Something went wrong."); }
  function needFb() { if (!fb) throw new Error("Sign-in isn’t available yet. Please call us instead."); return fb; }

  // "Confirm your email" email from our own address (through the server); Firebase's own email is only the fallback.
  function sendVerificationMail() {
    var fu = fb && fb.auth().currentUser;
    if (!fu) return Promise.reject(new Error("Please sign in first."));
    function viaFirebase() { return fu.sendEmailVerification().then(function () { return { ok: true }; }); }
    return api.post("/api/account/send-verification", {}).then(function (r) { return r && (r.ok || r.alreadyVerified) ? r : viaFirebase(); }, function (e) { if (e.status === 429) throw e; return viaFirebase(); });
  }

  hooks.auth = function (mode, d) {
    return Promise.resolve().then(function () {
      var f = needFb(), au = f.auth();
      if (mode === "forgot") {
        var NO_ACCOUNT = "We couldn’t find an account with that email. Check the spelling, or create an account.";
        var viaFirebase = function () { return au.sendPasswordResetEmail(d.email).then(function () { return ""; }, function (e) { if (e && e.code === "auth/user-not-found") throw new Error(NO_ACCOUNT); throw e; }); };
        return api.post("/api/auth/forgot", { email: d.email }).then(function (r) { if (r && r.notFound) throw new Error(NO_ACCOUNT); return r && r.ok ? "" : viaFirebase(); }, function (e) { if (e.status === 429 || e.status === 400) throw e; return viaFirebase(); });
      }
      if (mode === "login") {
        return au.setPersistence(d.remember ? f.auth.Auth.Persistence.LOCAL : f.auth.Auth.Persistence.SESSION)
          .then(function () { return au.signInWithEmailAndPassword(d.email, d.pw); }).then(function (c) { return c.user.displayName || d.email.split("@")[0]; });
      }
      return au.createUserWithEmailAndPassword(d.email, d.pw).then(function (c) {
        return c.user.updateProfile({ displayName: d.name }).then(function () { return c.user.getIdToken(true); })
          .then(function () { return api.put("/api/account/me", { name: d.name, phone: d.phone || "", address: "" }).catch(function () {}); })
          .then(function () { return sendVerificationMail().catch(function () {}); })   // best effort
          .then(function () { return d.name; });
      });
    }).catch(function (e) { throw e.code ? fbError(e) : e; });
  };
  hooks.isAuthed = function () { return !!me; };
  hooks.authOn = function () { return !!fb; };   // customer accounts exist only when Firebase is configured
  hooks.me = function () { return me ? { name: me.name, email: me.email, phone: me.phone } : null; };

  /* ------------------------------------------------------------------ server actions used by the forms */
  hooks.subscribe = function (email) { return api.post("/api/newsletter", { email: email }); };
  hooks.sendInquiry = function (p) { return api.post("/api/inquiries", p); };
  hooks.sendRequest = function (d) {
    return api.post("/api/live-inquiries", { make: d.make, model: d.model, chassis: d.chassis, yFrom: d.yFrom, yTo: d.yTo, colours: d.colours,
      budget: d.budget, km: d.km, grade: d.grade, name: d.name, phone: d.phone });
  };
  hooks.sendContact = function (topic, d) {
    var message = d.msg || "";
    if (topic === "sell") message = ["Sell your car: " + [d.year, d.make, d.model].filter(Boolean).join(" "), d.km ? "Mileage: " + d.km + " km" : "", d.ask ? "Asking: LKR " + d.ask : "", message].filter(Boolean).join("\n");
    return api.post("/api/inquiries", { kind: topic === "sell" ? "Sell your car" : "Contact", name: d.name, phone: d.phone, message: message, location: topic === "visit" ? d.location : "" });
  };

  /* ------------------------------------------------------------------ optional chat + analytics (set on the server) */
  function loadScript(src, attrs) { var el = document.createElement("script"); el.src = src; el.async = true; Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); }); document.head.appendChild(el); return el; }
  function initThirdParty(site) {
    // Never on the admin screens, and only well-formed ids are accepted.
    if (/^\/admin/.test(location.pathname)) return;
    if (/^G-[A-Z0-9]{4,20}$/.test(site.gaId || "")) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      loadScript("https://www.googletagmanager.com/gtag/js?id=" + site.gaId);
      window.gtag("js", new Date()); window.gtag("config", site.gaId, { send_page_view: false });
    }
    if (/^[a-f0-9]{24}$/i.test(site.tawkId || "") && /^[a-z0-9]{1,40}$/i.test(site.tawkWidget || "default")) {
      window.Tawk_API = window.Tawk_API || {}; window.Tawk_LoadStart = new Date();
      loadScript("https://embed.tawk.to/" + site.tawkId + "/" + (site.tawkWidget || "default"), { crossorigin: "*" });
    }
  }
  function trackPage() {
    if (/^\/admin/.test(location.pathname)) { if (window.Tawk_API && window.Tawk_API.hideWidget) window.Tawk_API.hideWidget(); return; }
    if (window.Tawk_API && window.Tawk_API.showWidget) window.Tawk_API.showWidget();
    if (window.gtag) window.gtag("event", "page_view", { page_path: location.pathname + location.search, page_title: document.title });
  }

  /* ------------------------------------------------------------------ small helpers */
  function byRef(id) { return D.vehicles.filter(function (v) { return v.id === id; })[0]; }
  function bySeo(seo) { return D.vehicles.filter(function (v) { return v.seo === seo; })[0]; }
  function setMeta(title, home) { document.title = home ? "Direct Auto | " + title : (title ? title + " | " : "") + "Direct Auto"; }

  function PageHead(p) {
    // "bare" pages show only the breadcrumb and action; the title stays as a visually hidden h1.
    if (p.bare) return h("section", { className: "ad-sec ad-pagehead" }, h("div", { className: "ad-wrap" }, h("h1", { className: "ad-sr" }, p.title),
      h("div", { className: "ad-row ad-row--between" },
        p.crumb ? h("nav", { className: "ad-crumbs", "aria-label": "Breadcrumb" }, h("a", { href: "/", onClick: function (e) { e.preventDefault(); hooks.go("home"); } }, "Home"), h(A.Icon, { name: "chevron-right", size: 14 }), h("span", { "aria-current": "page" }, p.crumb)) : h("span"),
        p.action || null)));
    return h("section", { className: "ad-sec ad-pagehead" }, h("div", { className: "ad-wrap" },
      p.crumb ? h("nav", { className: "ad-crumbs", "aria-label": "Breadcrumb" }, h("a", { href: "/", onClick: function (e) { e.preventDefault(); hooks.go("home"); } }, "Home"), h(A.Icon, { name: "chevron-right", size: 14 }), h("span", { "aria-current": "page" }, p.crumb)) : null,
      h("div", { className: "ad-sec__head" },
        h("div", null, p.kicker ? h("div", { className: "ad-kicker" }, p.live ? h("span", { className: "ad-pulse", "aria-hidden": true }) : null, p.kicker) : null,
          h("h1", { className: "ad-displayl" }, p.title), p.lead ? h("p", { className: "ad-bodyl ad-muted" }, p.lead) : null),
        p.action || null)));
  }
  function Sec(p) {
    return h("section", { className: "ad-sec" + (p.tint ? " ad-sec--tint" : "") + (p.tight ? " ad-sec--tight" : "") }, h("div", { className: "ad-wrap" },
      p.title ? h("div", { className: "ad-sec__head" }, h("div", null, p.kicker ? h("div", { className: "ad-kicker" }, p.kicker) : null, h("h2", { className: "ad-h1" }, p.title), p.lead ? h("p", { className: "ad-bodyl ad-muted" }, p.lead) : null), p.action || null) : null,
      p.children));
  }
  function CTA(p) {
    return h("div", { className: "ad-cta" }, h("div", null, h("h2", { className: "ad-h1" }, p.title), h("p", { className: "ad-bodyl" }, p.text)), h("div", { className: "ad-row" }, p.children));
  }
  function Loading(p) { return h("div", { className: "ad-wrap ad-pagebody" }, h("p", { className: "ad-muted" }, p.text || "Loading…")); }

  /* ------------------------------------------------------------------ pages */
  function Home(p) {
    return h(Frag, null,
      h("section", { className: "ad-sec ad-hb-sec" }, h("div", { className: "ad-wrap" },
        h("h1", { className: "ad-sr" }, A.T("seoTitle", TITLES.home) + " | Direct Auto"),
        h(A.HomeStock, { onSearch: p.onSearch, onRequest: function () { p.nav("request"); }, renderCard: function (v, i) { return vehicleCard(p, v, i < 3); },
          tray: h(A.CompareTray, { floating: true, items: p.cmp.map(byRef).filter(Boolean), onRemove: p.toggleCmp, onClear: p.clearCmp, onCompare: function () { p.nav("compare"); } }) }))),
      !A.on("showAuction") ? null : h(Sec, { tint: true, kicker: "Live auction", title: A.T("auctionTitle", "Watch Japan auctions live"), lead: A.T("auctionLead", "Browse live lots from Japanese auction houses without leaving Direct Auto."),
        action: h(A.Button, { variant: "accent", icon: "gavel", onClick: function () { p.nav("auction"); } }, "Open live auction") },
        h("div", { className: "ad-infostrip" },
          A.list("auctionPoints", A.defaults.auctionPoints).map(function (x, i) {
            return h("div", { key: x.title + i }, h(A.Icon, { name: ["gavel", "doc", "shield"][i % 3], size: 22 }), h("b", null, x.title), h("p", { className: "ad-small ad-muted" }, x.text));
          }))),
      D.testimonials.length && A.on("showReviews") ? h(Sec, { kicker: "Reviews", title: A.T("reviewsTitle", "What our customers say") }, h(A.Testimonials, null)) : null,
      !A.on("showCta") ? null : h(Sec, { tight: true }, h(CTA, { title: A.T("ctaTitle", "Looking for one exact car?"), text: A.T("ctaText", "Tell us the model, year and budget. We shortlist lots and send every sheet before bidding.") },
        h(A.Button, { variant: "accent", size: "l", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a bid"),
        h(A.Button, { variant: "secondary", size: "l", icon: "phone", onClick: function () { p.nav("contact"); } }, "Talk to us")))
    );
  }

  function vehicleCard(p, v, eager) {
    return h(A.VehicleCard, { key: v.id, vehicle: v, eager: !!eager, onOpen: function () { p.nav("vehicle", v.seo); }, onPrice: function () { p.nav("vehicle", { seo: v.seo, tab: "inquiry" }); }, compared: p.cmp.indexOf(v.id) >= 0, compareDisabled: p.cmp.length >= 4,
      onCompare: function () { p.toggleCmp(v.id); }, saved: p.saved.indexOf(v.id) >= 0, onSave: function () { p.toggleSave(v.id); } });
  }

  function Stock(p) {
    return h(Frag, null,
      h(PageHead, { bare: true, crumb: "Ex Stock", title: "Ex Stock" }),
      h("div", { className: "ad-wrap ad-pagebody" }, h(A.StockBrowser, {
        key: JSON.stringify(p.filters), initial: p.filters, vehicles: D.vehicles,
        cmp: p.cmp, onToggleCmp: p.toggleCmp, onClearCmp: p.clearCmp, saved: p.saved, onToggleSave: p.toggleSave,
        onOpen: function (v) { p.nav("vehicle", v.seo); }, onPrice: function (v) { p.nav("vehicle", { seo: v.seo, tab: "inquiry" }); }, onCompare: function () { p.nav("compare"); }, onRequest: function () { p.nav("request"); }
      })));
  }

  function Vehicle(p) {
    var v = bySeo(p.seo);
    var t = useState(p.tab0 === "inquiry" || p.tab0 === "loan" ? p.tab0 : "specs"), tab = t[0], setTab = t[1];
    useEffect(function () {
      var first = p.tab0 === "inquiry" || p.tab0 === "loan" ? p.tab0 : "specs";
      setTab(first);
      if (first !== "specs") setTimeout(function () { var el = document.getElementById("vp-tabs"); if (el) el.scrollIntoView({ block: "start" }); }, 120);
    }, [p.seo, p.tab0]);
    useEffect(function () { if (v) setMeta((fmt.title(v) + " " + (v.grade || "")).trim() + " for Sale in Sri Lanka"); }, [p.seo]);
    if (!v) return h("div", { className: "ad-wrap ad-pagebody" },
      h(A.Empty, { icon: "car", title: "We couldn’t find that vehicle", text: "It may have been sold or taken down. Browse what’s in stock or ask us to find a similar car." },
        h("div", { className: "ad-row" }, h(A.Button, { onClick: function () { p.nav("stock"); } }, "Ex Stock"), h(A.Button, { variant: "accent", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a bid"))));
    var inCmp = p.cmp.indexOf(v.id) >= 0, saved = p.saved.indexOf(v.id) >= 0, sold = v.status === "Sold";
    var monthly = v.price > 0 ? (function () { var P = v.price * 0.7, r = 14.5 / 1200, n = 60; return P * r / (1 - Math.pow(1 + r, -n)); })() : 0;
    function goTab(x) { setTab(x); setTimeout(function () { var el = document.getElementById("vp-tabs"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 30); }
    var similar = D.vehicles.filter(function (x) { return x.id !== v.id && x.status !== "Sold"; })
      .sort(function (a, b) { return ((b.make === v.make) * 2 + (b.type === v.type)) - ((a.make === v.make) * 2 + (a.type === v.type)); }).slice(0, 3);
    var items = v.images.map(function (src, i) { return { src: src, label: "Photo " + (i + 1) }; });
    return h("div", { className: "ad-wrap ad-vp" },
      h("nav", { className: "ad-crumbs", "aria-label": "Breadcrumb" }, h("a", { href: "/our-stock", onClick: function (e) { e.preventDefault(); p.nav("stock"); } }, "Ex Stock"), h(A.Icon, { name: "chevron-right", size: 14 }),
        h("a", { href: urlFor("stock", { make: v.make }), onClick: function (e) { e.preventDefault(); p.nav("stock", { make: v.make }); } }, v.make), h(A.Icon, { name: "chevron-right", size: 14 }), h("span", { "aria-current": "page" }, (v.model + " " + v.grade).trim())),
      h("div", { className: "ad-vp__top" },
        h(A.VehicleGallery, { key: v.id, alt: fmt.title(v), items: items }),
        h("aside", { className: "ad-vp__buy" },
          h("div", { className: "ad-row" }, A.vehicleLabel(v) ? A.labelBadge(A.vehicleLabel(v)) : null, h("span", { className: "ad-mono ad-muted ad-small" }, v.id)),
          h("h1", { className: "ad-h1" }, fmt.title(v)), h("p", { className: "ad-muted" }, [v.grade, v.color].filter(Boolean).join(" · ")),
          h("ul", { className: "ad-vcard__specs ad-vp__specs" },
            h(A.Spec, { icon: "gauge" }, v.mileage ? fmt.num(v.mileage) + " km" : "-"), h(A.Spec, { icon: "fuel" }, v.fuel || "-"),
            h(A.Spec, { icon: "gear" }, v.trans || "-"), h(A.Spec, { icon: "car" }, v.engine ? v.engine + " cc" : "-")),
          h("div", { className: "ad-vp__price" }, h("div", null, h("div", { className: "ad-label" }, sold ? "Sold for" : "Price, duty paid"), h("div", { className: "ad-price" }, fmt.lkrFull(v.price)),
            monthly ? h("button", { type: "button", className: "ad-link ad-small", onClick: function () { goTab("loan"); } }, "≈ " + fmt.lkrFull(Math.round(monthly)) + "/month · 30% down, 5 yrs") : null),
            v.auctionGrade ? h(A.GradeSeal, { grade: v.auctionGrade, interior: v.interior, size: 64 }) : null),
          h(A.Button, { size: "l", block: true, icon: "doc", disabled: sold, onClick: function () { goTab("inquiry"); } }, sold ? "Sold" : "Request a quote"),
          h("div", { className: "ad-row" },
            h(A.Button, { variant: "secondary", block: true, icon: inCmp ? "check" : "compare", onClick: function () { p.toggleCmp(v.id); }, "aria-pressed": inCmp }, inCmp ? "In compare (" + p.cmp.length + ")" : "Compare"),
            h(A.Button, { variant: "secondary", icon: "heart", "aria-label": saved ? "Remove from saved" : "Save", "aria-pressed": saved, className: saved ? "is-saved" : "", onClick: function () { p.toggleSave(v.id); } }),
            h(A.Button, { variant: "secondary", icon: "whatsapp", "aria-label": "Share on WhatsApp", href: "https://wa.me/?text=" + encodeURIComponent(fmt.title(v) + " " + v.grade + " at Direct Auto " + location.origin + "/our-stock/" + v.seo), target: "_blank", rel: "noopener" })),
          h("p", { className: "ad-small ad-muted ad-vp__trust" }, h(A.Icon, { name: "shield", size: 15 }), "Original auction sheet and translation available on request"))),
      h("div", { id: "vp-tabs" }, h(A.Tabs, { variant: "line", label: "Vehicle details", tabs: [{ id: "specs", label: "Specs & features" }, { id: "loan", label: "Loan calculator" }, { id: "inquiry", label: "Inquiry" }], value: tab, onChange: setTab })),
      h("div", { className: "ad-vp__panel" }, tab === "specs" ? h(A.SpecSheet, { vehicle: v }) : tab === "loan" ? h(A.LoanCalculator, { key: v.id, price: v.price }) :
        h("div", { className: "ad-iqgrid" }, h(A.InquiryForm, { key: v.id, vehicle: v, onTrack: function () { p.nav("account", { tab: "inquiries" }); } }), h(A.InquiryAside, { vehicle: v }))),
      similar.length ? h(Frag, null,
        h("div", { className: "ad-sec__head ad-vp__similar" }, h("h2", { className: "ad-h2" }, "Similar vehicles"), h(A.Button, { variant: "ghost", iconRight: "arrow-right", onClick: function () { p.nav("stock"); } }, "All stock")),
        h("div", { className: "ad-stock__grid ad-stock__grid--3" }, similar.map(function (x) { return vehicleCard(p, x); }))) : null);
  }

  function Compare(p) {
    var list = p.cmp.map(byRef).filter(Boolean);
    return h(Frag, null,
      h(PageHead, { bare: true, crumb: "Compare", title: "Compare vehicles", action: h(A.Button, { variant: "secondary", icon: "plus", onClick: function () { p.nav("stock"); } }, "Add from stock") }),
      h("div", { className: "ad-wrap ad-pagebody" }, h(A.CompareTable, { key: p.cmp.join(","), vehicles: list, onRemove: p.toggleCmp, onQuote: function (v) { p.nav("vehicle", v.seo); } })));
  }

  function Auction(p) {
    var site = A.site;
    return h(Frag, null,
      h(PageHead, { bare: true, crumb: "Live auction", title: "Live auction", action: h(A.Button, { variant: "accent", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a specific car") }),
      h("div", { className: "ad-wrap ad-pagebody" },
        site.liveAuctionUrl ? h(A.LiveAuctionFrame, { url: site.liveAuctionUrl, hint: site.liveAuctionHint, admin: p.admin })
          : h(A.Empty, { icon: "gavel", title: "Live auction is not set up yet", text: "Tell us what you want and we’ll shortlist matching lots from this week’s auctions." }),
        h(CTA, { title: "Not finding the right car?", text: "Tell us the model, year and budget and we’ll shortlist the lots." },
          h(A.Button, { variant: "accent", size: "l", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a bid"),
          h(A.Button, { variant: "secondary", size: "l", onClick: function () { p.nav("sheet"); } }, "How to read a sheet"))));
  }

  function Request(p) {
    return h(Frag, null,
      h(PageHead, { crumb: "Request a bid", kicker: "Auction request", title: "Tell us the car. We’ll find the lot.", lead: "Three short steps. We reply with matching lots and translated sheets before any bid." }),
      h("div", { className: "ad-wrap ad-pagebody ad-split" },
        h(A.AuctionRequestForm, { initial: p.prefill }),
        h("aside", { className: "ad-sidecard" },
          h("h2", { className: "ad-h3" }, "What happens next"),
          h("ol", { className: "ad-mini-steps" },
            h("li", null, h("b", null, "Shortlist"), h("span", null, "We match lots from USS, TAA and JU auctions.")),
            h("li", null, h("b", null, "Sheets"), h("span", null, "You get each auction sheet with an English translation.")),
            h("li", null, h("b", null, "Deposit & bid"), h("span", null, "After a refundable deposit we bid up to your approved amount.")),
            h("li", null, h("b", null, "Track"), h("span", null, "Follow LC, shipping and delivery in My account."))),
          h(A.Button, { variant: "ghost", iconRight: "arrow-right", onClick: function () { p.nav("buy"); } }, "Full buying guide"))));
  }

  /* Duty calculator: Sri Lanka import duties and taxes for a car, from rates the admin keeps up to date. */
  function Duty(p) {
    var DC = window.DutyCalc;
    var c = useState(null), cfg = c[0], setCfg = c[1];
    var x = useState(null), fx = x[0], setFx = x[1];
    var s = useState({ price: "", currency: "JPY", rate: "", ownRate: false, type: "hybrid", size: "", age: "1" }), f = s[0], setF = s[1];
    // Results appear only after "Calculate" is pressed, for exactly the details entered at that moment.
    var rn = useState(null), ranKey = rn[0], setRanKey = rn[1];
    var tr = useState(false), tried = tr[0], setTried = tr[1];
    useEffect(function () {
      var alive = true;
      api.get("/api/duty-config").then(function (v) { if (alive) setCfg(v); }, function () { if (alive && DC) setCfg(DC.clean({})); });
      api.get("/api/fx").then(function (v) { if (alive) setFx(v); }, function () {});
      return function () { alive = false; };
    }, []);
    if (!DC) return h(Loading, null);
    if (!cfg) return h(Loading, { text: "Loading the latest rates…" });
    // Thousands separators while typing: "2750000" shows as "2,750,000" (the calculation ignores the commas).
    function commas(v) {
      var t = String(v).replace(/[^0-9.]/g, ""), dot = t.indexOf(".");
      var whole = dot >= 0 ? t.slice(0, dot) : t, frac = dot >= 0 ? "." + t.slice(dot + 1).replace(/\./g, "").slice(0, 2) : "";
      whole = whole.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return whole + frac;
    }
    function set(k) { return function (e) { var o = Object.assign({}, f); o[k] = e && e.target ? e.target.value : e; if (k === "currency") { o.rate = ""; o.ownRate = false; }
      if (k === "type") { var nt = cfg.types.filter(function (t) { return t.id === o.type; })[0], ot = cfg.types.filter(function (t) { return t.id === f.type; })[0]; if (nt && ot && nt.unit !== ot.unit) o.size = ""; }
      setF(o); }; }
    var type = cfg.types.filter(function (t) { return t.id === f.type; })[0] || cfg.types[0];
    // Age only matters when the excise rates differ by age (electric and e-SMART with the standard rates).
    var ageMatters = type.bands.some(function (b) { return b.rates[0] !== b.rates[1] || b.rates[1] !== b.rates[2]; });
    // Today's rate: live from the server when it has one, otherwise the rate set in the admin.
    var live = fx && fx.live && f.currency !== "LKR" && fx[f.currency] > 0 && (!fx.liveCodes || fx.liveCodes.indexOf(f.currency) >= 0);
    var today = f.currency === "LKR" ? 1 : live ? fx[f.currency] : (cfg.fx[f.currency] || (fx && fx[f.currency]) || 0);
    var rate = f.currency === "LKR" ? 1 : f.ownRate && f.rate !== "" ? f.rate : today;
    var res = DC.calc(cfg, { price: f.price, currency: f.currency, rate: rate, basis: "CIF", type: type.id, size: f.size, age: ageMatters ? f.age : 1, extras: false });
    function money(n) { return "Rs " + Math.round(n).toLocaleString("en-US"); }
    var inputKey = JSON.stringify([f.price, f.currency, String(rate), type.id, f.size, ageMatters ? f.age : 1]);
    var ready = ranKey !== null && ranKey === inputKey && res.ok;   // changing any detail clears the result until Calculate is pressed again
    function calculate(e) {
      if (e) e.preventDefault();
      setTried(true);
      if (!res.ok) return;
      setRanKey(inputKey);
      // On phones the result is below the form: bring it into view.
      setTimeout(function () { var el = document.querySelector(".ad-duty__res"); if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
    }
    var asOf = cfg.asOf ? new Date(cfg.asOf + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
    // e.g. "Hi Direct Auto, I used the duty calculator: e-SMART / e-POWER hybrid, 78 kW, CIF 2,082,968 JPY. Can you confirm the customs duty estimate?"
    var sizeText = String(f.size).trim() ? Number(String(f.size).replace(/,/g, "")).toLocaleString("en-US") + " " + type.unit : "";
    var wa = A.site.whatsapp ? "https://wa.me/" + A.site.whatsapp + "?text=" + encodeURIComponent("Hi Direct Auto, I used the duty calculator: " + type.label + (sizeText ? ", " + sizeText : "") + (String(f.price).trim() ? ", CIF " + f.price + " " + f.currency : "") + ". Can you confirm the customs duty estimate?") : null;
    // A "?" that shows its explanation on hover, keyboard focus or tap.
    function tip(text, about) { return text ? h("button", { type: "button", className: "ad-tip", "aria-label": "About " + about + ": " + text, "data-tip": text }, "?") : null; }
    var rateText = f.currency === "LKR" ? null : "Rs " + today + " per " + f.currency + (live ? " (live rate)" : "");
    return h(Frag, null,
      h(PageHead, { bare: true, crumb: "Duty calculator", title: "Duty calculator" }),
      h("div", { className: "ad-wrap ad-pagebody" },
        h("div", { className: "ad-duty" },
          h("form", { className: "ad-card ad-duty__form", onSubmit: calculate, noValidate: true, "aria-label": "Car details" },
            h("h2", { className: "ad-h3" }, "Your car"),
            h(A.SelectField, { label: "Fuel type", value: type.id, onChange: set("type"), options: cfg.types.map(function (t) { return { value: t.id, label: t.label }; }) }),
            h("div", { className: "ad-duty__cif" },
              h(A.SelectField, { label: "Currency", value: f.currency, onChange: set("currency"), options: DC.CURRENCIES.map(function (k) { return { value: k.code, label: k.label }; }).concat([{ value: "LKR", label: "LKR (Sri Lankan rupee)" }]) }),
              h(A.TextField, { label: "CIF value (" + f.currency + ")", inputMode: "decimal", value: f.price, onChange: function (e) { setF(Object.assign({}, f, { price: commas(e.target.value) })); }, placeholder: (DC.CURRENCIES.filter(function (k) { return k.code === f.currency; })[0] || { example: "5,600,000" }).example,
                // Shows the rupee value as you type, so a price entered in the wrong currency is obvious at once.
                hint: f.currency !== "LKR" && parseFloat(String(f.price).replace(/,/g, "")) > 0 && parseFloat(rate) > 0 ? "= " + money(parseFloat(String(f.price).replace(/,/g, "")) * parseFloat(rate)) + " in rupees" : null })),
            f.currency === "LKR" ? null : h("div", { className: "ad-duty__rate" },
              f.ownRate
                ? h(A.TextField, { label: "Your rate: Rs for 1 " + f.currency, inputMode: "decimal", value: f.rate, onChange: set("rate"), autoFocus: true })
                : h("p", { className: "ad-small ad-muted" }, "Exchange rate: ", h("b", null, rateText)),
              h("button", { type: "button", className: "ad-link ad-small", onClick: function () { setF(Object.assign({}, f, f.ownRate ? { ownRate: false, rate: "" } : { ownRate: true, rate: String(today) })); } }, f.ownRate ? "Use today's rate" : "Use my own rate")),
            h("div", { className: ageMatters ? "ad-fgrid" : "" },
              h(A.TextField, { label: type.unit === "kW" ? "Motor power (kW)" : "Engine capacity (cc)", inputMode: "numeric", value: f.size, onChange: set("size"), placeholder: type.unit === "kW" ? "80" : "1496" }),
              ageMatters ? h(A.SelectField, { label: "Age when shipped", value: String(f.age), onChange: set("age"), options: DC.AGES.map(function (a, i) { return { value: String(i), label: a.label }; }) }) : null),
            tried && !res.ok ? h("p", { className: "ad-field__error", role: "alert" }, res.error) : null,
            h(A.Button, { type: "submit", variant: "accent", size: "l", block: true }, ready ? "Calculated" : "Calculate")),
          h("div", { className: "ad-duty__res", "aria-live": "polite" },
            h("div", { className: "ad-duty__cards" },
              h("div", { className: "ad-card ad-duty__card is-total" }, h("span", { className: "ad-small ad-muted" }, "Total Landed Cost"), h("b", null, ready ? money(res.total) : "Rs -")),
              h("div", { className: "ad-card ad-duty__card" }, h("span", { className: "ad-small ad-muted" }, "CIF value"), h("b", null, ready ? money(res.cif) : "Rs -")),
              h("div", { className: "ad-card ad-duty__card" }, h("span", { className: "ad-small ad-muted" }, "Total Payable Duties & Taxes"), h("b", null, ready ? money(res.gov) : "Rs -")),
              h("div", { className: "ad-card ad-duty__card is-note" }, h("span", { className: "ad-small ad-muted" }, "Other charges (not included)"),
                h("p", { className: "ad-small" }, cfg.otherCharges || "Bank and LC charges, clearing agent, port handling and vehicle registration. Ask us for a full quote."))),
            ready ? h("div", { className: "ad-card" },
              h("table", { className: "ad-duty__table" },
                h("tbody", null, res.lines.map(function (l) {
                  return h("tr", { key: l.key }, h("th", { scope: "row" }, h("span", null, l.label), tip(l.note, l.label)), h("td", null, money(l.amount)));
                }).concat([
                  h("tr", { key: "gov", className: "is-sum" }, h("th", { scope: "row" }, h("span", null, "Total Payable Duties & Taxes"), tip("Sum of all duties, taxes and fees", "Total Payable Duties & Taxes")), h("td", null, money(res.gov))),
                  h("tr", { key: "total", className: "is-sum is-total" }, h("th", { scope: "row" }, h("span", null, "Total Landed Cost"), tip("CIF + Total Payable Duties & Taxes", "Total Landed Cost")), h("td", null, money(res.total)))
                ]))),
              h("div", { className: "ad-row" },
                wa ? h(A.Button, { variant: "secondary", className: "ad-btn-wa", icon: "whatsapp", href: wa, target: "_blank", rel: "noopener" }, "Confirm on WhatsApp") : null)) : null,
            h("aside", { className: "ad-duty__disc", "aria-label": "Disclaimer" },
              h("b", null, h(A.Icon, { name: "info", size: 15 }), "Disclaimer"),
              h("p", null, cfg.note),
              h("p", { className: "ad-muted" }, (asOf ? "Duty rates as of " + asOf + ". " : "") + (live ? "Exchange rate updated daily; your bank\u2019s TT selling rate may differ slightly." : "Exchange rate set by Direct Auto.") + " Please treat this as an estimate, as Customs applies its own weekly published exchange rates at the time of assessment.")))),
        h(CTA, { title: "Want an exact figure?", text: "Send us the auction lot or the car you want and we'll confirm the landed cost before you open an LC." },
          h(A.Button, { variant: "accent", size: "l", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a bid"),
          h(A.Button, { variant: "secondary", size: "l", onClick: function () { p.nav("buy"); } }, "How buying works"))));
  }

  function Buy(p) {
    return h(Frag, null,
      h(PageHead, { crumb: "How to buy", kicker: "How to buy", title: A.T("buyTitle", "From auction floor to your driveway"), lead: A.T("buyLead", "No hidden charges. The whole process is visible in My account.") }),
      h("div", { className: "ad-wrap ad-pagebody" }, h(A.ProcessSteps, { onStart: function () { p.nav("request"); } }),
        h("div", { className: "ad-infostrip" },
          [["clock", "30-45 days", "Typical time from opening the LC to delivery."], ["doc", "LC within 7 days", "Of the pro-forma invoice. We prepare the bank documents with you."], ["ship", "~20 days at sea", "After loading. Duty is paid directly to Sri Lanka Customs."]].map(function (x) {
            return h("div", { key: x[1] }, h(A.Icon, { name: x[0], size: 22 }), h("b", null, x[1]), h("p", { className: "ad-small ad-muted" }, x[2]));
          })),
        h(CTA, { title: "Ready to start?", text: "Send a request, or browse cars that have already landed." },
          h(A.Button, { variant: "accent", size: "l", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a bid"),
          h(A.Button, { variant: "secondary", size: "l", onClick: function () { p.nav("stock"); } }, "Browse stock"))));
  }

  function Sheet(p) {
    return h(Frag, null,
      h(PageHead, { crumb: "Auction sheet guide", kicker: "Auction sheet guide", title: "Read an auction sheet in a minute", lead: "Tap a code on the car, type any code you see, or pick a grade to learn what it means." }),
      h("div", { className: "ad-wrap ad-pagebody" }, h(A.AuctionSheetDecoder, { showSheet: false }),
        h("div", { className: "ad-sheetref" },
          h("div", null, h("div", { className: "ad-kicker" }, "Real example"), h("h2", { className: "ad-h1" }, "An annotated sheet"),
            h("p", { className: "ad-bodyl ad-muted" }, "Red boxes are the inspector’s report and damage map. Blue boxes are lot number, model year, chassis, mileage, grade and equipment. We send this with an English translation for every lot before you bid."),
            h(A.Button, { variant: "secondary", iconRight: "arrow-right", onClick: function () { p.nav("vocab"); } }, "Import vocabulary")),
          h("img", { src: D.images.sheet, alt: "Annotated Japanese auction sheet with 27 numbered fields" }))));
  }

  function Vocab() {
    return h(Frag, null, h(PageHead, { crumb: "Vocabulary", kicker: "Vocabulary", title: "Import terms, explained", lead: "FOB, CIF, LC and the rest, in plain English." }),
      h("div", { className: "ad-wrap ad-pagebody ad-narrow" }, h(A.Glossary, null)));
  }

  // Questions people ask before importing (the same text the server sends to Google, with FAQ markup).
  function Faq(p) {
    var items = (window.DA_CONTENT && window.DA_CONTENT.FAQ) || [];
    return h(Frag, null, h(PageHead, { crumb: "FAQ", kicker: "FAQ", title: "Importing a car to Sri Lanka: your questions", lead: "Timelines, duty, deposits, auction sheets and payment, answered in plain English." }),
      h("div", { className: "ad-wrap ad-pagebody ad-narrow" },
        h("div", { className: "ad-faqlist" }, items.map(function (x, i) {
          return h("details", { key: i, className: "ad-faqitem", open: i === 0 }, h("summary", null, h("h2", { className: "ad-faqitem__q" }, x.q)), h("p", null, x.a));
        })),
        h(CTA, { title: "Still have a question?", text: "Call or WhatsApp us and we will answer within working hours." },
          h(A.Button, { variant: "accent", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a bid"),
          h(A.Button, { variant: "secondary", iconRight: "arrow-right", onClick: function () { p.nav("duty"); } }, "Duty calculator"))));
  }

  function About(p) {
    var ICONS = ["shield", "tag", "pin", "clock"];
    var pts = A.list("aboutValues", A.defaults.aboutValues).map(function (x, i) { return [ICONS[i % ICONS.length], x.title, x.text]; });
    return h(Frag, null,
      h(PageHead, { bare: true, crumb: "About", title: "About us" }),
      h("div", { className: "ad-wrap ad-pagebody" },
        h("div", { className: "ad-values" }, pts.map(function (x) { return h("div", { key: x[1] }, h("span", { className: "ad-contact__ic" }, h(A.Icon, { name: x[0], size: 20 })), h("h2", { className: "ad-h3" }, x[1]), h("p", { className: "ad-muted" }, x[2])); })),
        h(CTA, { title: A.T("aboutCtaTitle", "Visit us in Malabe or Colombo 07"), text: A.T("aboutCtaText", "See landed stock in person, or sit down with our LC desk.") },
          h(A.Button, { size: "l", icon: "pin", onClick: function () { p.nav("contact"); } }, "Contact & locations"))));
  }

  function Contact() {
    return h(Frag, null, h(PageHead, { bare: true, crumb: "Contact", title: "Contact us" }), h("div", { className: "ad-wrap ad-pagebody" }, h(A.ContactPanel, null)));
  }

  function NotFound(p) {
    return h("div", { className: "ad-wrap ad-pagebody" }, h(A.Empty, { h1: true, icon: "search", title: "Page not found", text: "That page doesn’t exist any more." },
      h("div", { className: "ad-row" }, h(A.Button, { onClick: function () { p.nav("home"); } }, "Go home"), h(A.Button, { variant: "secondary", onClick: function () { p.nav("stock"); } }, "Ex Stock"))));
  }

  function Login(p) {
    return h("div", { className: "ad-wrap ad-authpage" }, h("h1", { className: "ad-sr" }, p.mode === "register" ? "Create an account" : "Sign in"), h(A.AuthCard, { key: p.mode, mode: p.mode, onDone: p.onLogin }),
      p.note ? h("p", { className: "ad-small ad-muted ad-center" }, p.note) : null);
  }

  function Account(p) {
    var o = useState(null), orders = o[0], setOrders = o[1];
    var e = useState(""), err = e[0], setErr = e[1];
    useEffect(function () { api.get("/api/account/orders").then(setOrders, function (x) { setErr(x.message); setOrders([]); }); }, []);
    return h("div", { className: "ad-wrap ad-pagebody ad-pad-top" },
      err ? h("p", { className: "ad-field__error", role: "alert" }, h(A.Icon, { name: "info", size: 14 }), err) : null,
      orders === null ? h("p", { className: "ad-muted" }, "Loading your account…") : h(A.AccountDashboard, {
        tab: p.tab, orders: orders, user: { name: me.name, email: me.email, phone: me.phone, city: me.address },
        savedVehicles: p.saved.map(byRef).filter(Boolean), onToggleSave: p.toggleSave, onOpenVehicle: function (v) { p.nav("vehicle", v.seo); },
        onGo: p.nav, onSignOut: p.signOut,
        onSaveProfile: function (prof) {
          return api.put("/api/account/me", { name: prof.name, phone: prof.phone, address: prof.city }).then(function (row) {
            me = row; return fb && fb.auth().currentUser ? fb.auth().currentUser.updateProfile({ displayName: prof.name }) : null;
          });
        } }));
  }

  function AccountsOff(p) {
    return h("div", { className: "ad-wrap ad-pagebody" }, h(A.Empty, { h1: true, icon: "user", title: "Customer accounts are not available yet", text: "You can still request quotes and auction bids without an account. We reply by phone or WhatsApp." },
      h("div", { className: "ad-row" }, h(A.Button, { variant: "accent", icon: "gavel", onClick: function () { p.nav("request"); } }, "Request a bid"), h(A.Button, { variant: "secondary", onClick: function () { p.nav("stock"); } }, "Ex Stock"))));
  }

  /* Staff sign-in with the ADMIN_USERNAME / ADMIN_PASSWORD server variables. */
  // The page the emailed links open: confirm the email address, or choose a new password.
  function AuthAction(p) {
    var st = useState("working"), state = st[0], setState = st[1];
    var ms = useState(""), msg = ms[0], setMsg = ms[1];
    var em = useState(""), email = em[0], setEmail = em[1];
    var pw = useState({ a: "", b: "" }), f = pw[0], setF = pw[1];
    var bz = useState(false), busy = bz[0], setBusy = bz[1];
    var ad = useState(false), isAdmin = ad[0], setIsAdmin = ad[1];
    function oops(e) { setState("error"); setMsg((e && e.code === "auth/weak-password") ? "Choose a stronger password (at least 8 characters)." : /expired|invalid-action|used/i.test((e && (e.code + e.message)) || "") ? "This link has expired or was already used." : FRIENDLY[e && e.code] || (e && e.message) || "Something went wrong."); }
    useEffect(function () {
      authReady.then(function () {
        if (!fb) { setState("error"); setMsg("Sign-in isn’t available right now. Please try again later."); return; }
        var au = fb.auth();
        if (!p.code) { setState("error"); setMsg("This link is incomplete. Open the email again and tap the button."); return; }
        if (p.mode === "verifyEmail") {
          au.applyActionCode(p.code).then(function () {
            setState("verified");
            var fu = au.currentUser;   // already signed in here: refresh so admin access is picked up
            if (fu) fu.reload().then(function () { return fu.getIdToken(true); }).then(function () { return api.get("/api/account/me"); }).then(function (row) { me = row; p.onUser(row); setIsAdmin(!!row.is_admin); }).catch(function () {});
          }, oops);
        } else if (p.mode === "resetPassword") {
          au.verifyPasswordResetCode(p.code).then(function (e) { setEmail(e); setState("reset"); }, oops);
        } else { setState("error"); setMsg("This link isn’t recognised."); }
      });
    }, []);
    function submit(ev) {
      ev.preventDefault(); setMsg("");
      if (f.a.length < 8) { setMsg("Use at least 8 characters."); return; }
      if (f.a !== f.b) { setMsg("The two passwords don’t match."); return; }
      setBusy(true);
      fb.auth().confirmPasswordReset(p.code, f.a).then(function () { setBusy(false); setState("done"); }, function (e) { setBusy(false); oops(e); });
    }
    var body;
    if (state === "working") body = [h("h2", { key: "t", className: "ad-h2" }, "One moment…"), h("p", { key: "p", className: "ad-muted" }, "Checking your link.")];
    else if (state === "verified") body = [h("div", { key: "i", className: "ad-success__icon" }, h(A.Icon, { name: "check", size: 26, stroke: 2.2 })), h("h2", { key: "t", className: "ad-h2" }, "Email confirmed"),
      h("p", { key: "p", className: "ad-muted" }, p.user ? "Thank you. Your email address is confirmed." : "Thank you. Your email address is confirmed. Sign in to continue."),
      h("div", { key: "b", className: "ad-row" }, isAdmin ? h(A.Button, { icon: "settings", onClick: function () { p.nav("admin"); } }, "Open the admin") : null,
        p.user ? h(A.Button, { variant: isAdmin ? "secondary" : "primary", onClick: function () { p.nav(isAdmin ? "home" : "account"); } }, isAdmin ? "Go to the website" : "Go to my account") : h(A.Button, { onClick: function () { p.signin(); } }, "Sign in"))];
    else if (state === "reset") body = [h("h2", { key: "t", className: "ad-h2" }, "Choose a new password"), h("p", { key: "p", className: "ad-muted ad-small" }, "For " + email),
      h("form", { key: "f", className: "ad-modal__form", onSubmit: submit, noValidate: true },
        h(A.TextField, { label: "New password", type: "password", autoComplete: "new-password", value: f.a, onChange: function (e) { setF(Object.assign({}, f, { a: e.target.value })); }, hint: "At least 8 characters." }),
        h(A.TextField, { label: "Repeat the password", type: "password", autoComplete: "new-password", value: f.b, onChange: function (e) { setF(Object.assign({}, f, { b: e.target.value })); } }),
        msg ? h("p", { className: "ad-field__error", role: "alert" }, h(A.Icon, { name: "info", size: 14 }), msg) : null,
        h(A.Button, { type: "submit", block: true, size: "l", loading: busy }, "Save password"))];
    else if (state === "done") body = [h("div", { key: "i", className: "ad-success__icon" }, h(A.Icon, { name: "check", size: 26, stroke: 2.2 })), h("h2", { key: "t", className: "ad-h2" }, "Password changed"), h("p", { key: "p", className: "ad-muted" }, "You can now sign in with your new password."), h(A.Button, { key: "b", onClick: function () { p.signin(); } }, "Sign in")];
    else body = [h("h2", { key: "t", className: "ad-h2" }, "This link doesn’t work"), h("p", { key: "p", className: "ad-field__error", role: "alert" }, h(A.Icon, { name: "info", size: 14 }), msg),
      h("div", { key: "b", className: "ad-row" }, p.user && p.mode === "verifyEmail" ? h(A.Button, { onClick: function () { p.resend().then(function () { setMsg("A new email is on its way."); }, function (e) { setMsg(e.message); }); } }, "Send a new email") : null,
        h(A.Button, { variant: "secondary", onClick: function () { p.signin(); } }, "Sign in"))];
    return h("div", { className: "ad-wrap ad-authpage" }, h("div", { className: "ad-auth", style: { textAlign: "left" } }, h(A.Logo, { size: 20 }), body));
  }

  // Shown to someone whose email is on the admin list but not verified yet, so they know exactly what is missing.
  function AdminPendingBar(p) {
    var st = useState(""), msg = st[0], setMsg = st[1], bz = useState(false), busy = bz[0], setBusy = bz[1];
    function check() { setBusy(true); setMsg(""); p.onCheck().then(function (row) { setBusy(false); if (!(row && row.is_admin)) setMsg("Still not verified. Open the link in the email first."); }, function (e) { setBusy(false); setMsg(e.message || "Couldn’t check just now."); }); }
    function resend() { sendVerificationMail().then(function () { setMsg("Verification email sent. Check your inbox and spam folder."); }, function (e) { setMsg(FRIENDLY[e.code] || e.message || "Couldn’t send the email."); }); }
    return h("div", { className: "ad-pendingbar", role: "status" },
      h("span", { className: "ad-pendingbar__t" }, h(A.Icon, { name: "mail", size: 16 }), h("span", null, h("b", null, "Admin access is waiting for your email to be verified. "), "Open the verification email sent to ", p.email, ", then press Check again.", msg ? h("em", null, " " + msg) : null)),
      h("span", { className: "ad-row" }, h(A.Button, { size: "s", loading: busy, onClick: check }, "Check again"), h(A.Button, { size: "s", variant: "secondary", onClick: resend }, "Send the email again")));
  }

  // Sign-in pop-up opened from "Sign in" in the header. Customers and staff use the same one.
  function SignInDialog(p) {
    useEffect(function () {
      function k(e) { if (e.key === "Escape") p.onClose(); }
      document.addEventListener("keydown", k); document.body.style.overflow = "hidden";
      return function () { document.removeEventListener("keydown", k); document.body.style.overflow = ""; };
    }, []);
    return h("div", { className: "ad-modal ad-modal--auth", role: "dialog", "aria-modal": true, "aria-label": "Sign in", onMouseDown: function (e) { if (e.target === e.currentTarget) p.onClose(); } },
      h("div", { className: "ad-signin" },
        h("button", { type: "button", className: "ad-signin__x", "aria-label": "Close", onClick: p.onClose }, h(A.Icon, { name: "x", size: 18 })),
        h(A.AuthCard, { mode: "login", onDone: p.onDone })));
  }

  /* Admin console is a separate file, loaded only when somebody opens /admin. */
  var adminLoading = false;
  function Admin(p) {
    var s = useState(0), setTick = s[1];
    useEffect(function () {
      if (window.AD_ADMIN || adminLoading) return;
      adminLoading = true;
      var el = document.createElement("script"); el.src = "/app/admin.js";
      el.onload = function () { setTick(function (x) { return x + 1; }); };
      el.onerror = function () { adminLoading = false; };
      document.body.appendChild(el);
    }, []);
    if (!window.AD_ADMIN) return h(Loading, { text: "Loading admin…" });
    return h("div", { className: "ad-adminroot" }, h(window.AD_ADMIN.Console, { user: { email: p.adminName, name: p.adminLabel }, onSignOut: p.signOut, onExit: function () { p.nav("home"); }, onDataChanged: p.reloadCatalog }));
  }

  /* ------------------------------------------------------------------ seasons: falling effect + greeting banner */
  // Draws falling snow / confetti / petals / lights on a click-through canvas above the page.
  function SeasonFX(p) {
    var ref = useRef(null);
    useEffect(function () {
      var cv = ref.current;
      if (!cv || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
      var ctx = cv.getContext("2d"), W = 0, H = 0, raf = 0, parts = [], kind = p.kind;
      var base = { light: 35, normal: 70, heavy: 130 }[p.density] || 70;
      var COLS = { confetti: ["#f2b729", "#d6336c", "#2f9e44", "#1c7ed6", "#e8590c"], petals: ["#f08c00", "#fcc419", "#e8590c", "#f06595"], eggs: ["#f783ac", "#74c0fc", "#ffd43b", "#b197fc", "#8ce99a"], sparkles: ["#ffd43b", "#ff922b", "#fff3bf"] };
      function rnd(a, b) { return a + Math.random() * (b - a); }
      function make(top) {
        var s = { x: rnd(0, W), y: top ? rnd(-H, 0) : rnd(-20, -4), r: rnd(1.5, 4.2), v: rnd(0.6, 1.8), ph: rnd(0, 6.28), sw: rnd(0.3, 1.1), rot: rnd(0, 6.28), vr: rnd(-0.04, 0.04) };
        if (kind === "confetti") { s.v = rnd(1.2, 3); s.w = rnd(5, 9); s.h = rnd(8, 14); s.c = COLS.confetti[(Math.random() * 5) | 0]; }
        if (kind === "petals") { s.v = rnd(0.7, 1.6); s.w = rnd(5, 9); s.h = rnd(3, 5); s.c = COLS.petals[(Math.random() * 4) | 0]; }
        if (kind === "lights") { s.v = rnd(0.3, 0.9); s.r = rnd(3, 8); }
        if (kind === "eggs") { s.v = rnd(0.8, 1.8); s.w = rnd(5, 8); s.h = s.w * 1.3; s.c = COLS.eggs[(Math.random() * 5) | 0]; s.vr = rnd(-0.02, 0.02); }
        if (kind === "sparkles") { s.v = rnd(0.5, 1.4); s.r = rnd(4, 9); s.c = COLS.sparkles[(Math.random() * 3) | 0]; }
        return s;
      }
      function size() {
        var dpr = Math.min(window.devicePixelRatio || 1, 2); W = window.innerWidth; H = window.innerHeight;
        cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        var n = Math.round(base * Math.min(1, Math.max(0.4, W / 1100)));
        while (parts.length < n) parts.push(make(true)); parts.length = Math.min(parts.length, n);
      }
      function frame(t) {
        ctx.clearRect(0, 0, W, H);
        for (var i = 0; i < parts.length; i++) {
          var s = parts[i]; s.y += s.v; s.x += Math.sin(t / 1000 * s.sw + s.ph) * 0.6; s.rot += s.vr;
          if (s.y > H + 20) parts[i] = s = make(false);
          if (kind === "snow") { ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = "rgba(110,140,180,.55)"; ctx.lineWidth = 1; ctx.stroke(); }
          else if (kind === "eggs") { ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.rot * 0.5); ctx.fillStyle = s.c; ctx.beginPath(); ctx.ellipse(0, 0, s.w, s.h, 0, 0, 6.283); ctx.fill(); ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.fillRect(-s.w, -1, s.w * 2, 2.4); ctx.restore(); }
          else if (kind === "sparkles") { var tw = 0.5 + 0.5 * Math.sin(t / 250 + s.ph); var q = s.r * (0.6 + 0.6 * tw); ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.rot * 0.3); ctx.fillStyle = s.c; ctx.globalAlpha = 0.55 + 0.45 * tw; ctx.beginPath(); ctx.moveTo(0, -q); ctx.quadraticCurveTo(0, 0, q, 0); ctx.quadraticCurveTo(0, 0, 0, q); ctx.quadraticCurveTo(0, 0, -q, 0); ctx.quadraticCurveTo(0, 0, 0, -q); ctx.fill(); ctx.restore(); }
          else if (kind === "lights") { var g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 3); var a = 0.55 + 0.35 * Math.sin(t / 400 + s.ph); g.addColorStop(0, "rgba(255,214,102," + a + ")"); g.addColorStop(1, "rgba(255,214,102,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, s.r * 3, 0, 6.283); ctx.fill(); }
          else { ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.rot); ctx.fillStyle = s.c; if (kind === "petals") { ctx.beginPath(); ctx.ellipse(0, 0, s.w, s.h, 0, 0, 6.283); ctx.fill(); } else ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h); ctx.restore(); }
        }
        raf = requestAnimationFrame(frame);
      }
      size(); raf = requestAnimationFrame(frame);
      window.addEventListener("resize", size);
      return function () { cancelAnimationFrame(raf); window.removeEventListener("resize", size); };
    }, [p.kind, p.density]);
    return h("canvas", { ref: ref, className: "ad-fx", "aria-hidden": true });
  }
  A.SeasonFX = SeasonFX;

  function SeasonBanner(p) {
    var s = useState(function () { try { return sessionStorage.getItem("ad-season-x") === p.st.id; } catch (e) { return false; } }), closed = s[0], setClosed = s[1];
    if (closed) return null;
    return h("div", { className: "ad-seasonbar", role: "note", style: { background: p.st.def.brand } },
      h("span", { className: "ad-seasonbar__t" }, p.st.message),
      h("button", { type: "button", className: "ad-seasonbar__x", "aria-label": "Close greeting", onClick: function () { try { sessionStorage.setItem("ad-season-x", p.st.id); } catch (e) { /* ignore */ } setClosed(true); } }, h(A.Icon, { name: "x", size: 16 })));
  }

  /* ------------------------------------------------------------------ app shell */
  function WhatsAppFab() {
    var num = String(A.site.whatsapp || A.site.phone || "").replace(/[^0-9]/g, "");
    if (!num || !A.on("showWhatsapp") || /^\/admin/.test(location.pathname)) return null;
    return h("a", { className: "ad-wafab", href: "https://wa.me/" + num + "?text=" + encodeURIComponent(A.T("whatsappMessage", "Hi Direct Auto, I have a question about importing a car.")), target: "_blank", rel: "noopener", "aria-label": "Chat with us on WhatsApp" },
      h(A.Icon, { name: "whatsapp", size: 26, stroke: 1.6 }), h("span", { className: "ad-wafab__t" }, "WhatsApp"));
  }

  function ThemeToggle() {
    var saved = store("ad-theme");
    var s = useState(document.documentElement.getAttribute("data-theme") || saved || (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")), t = s[0], setT = s[1];
    useEffect(function () {
      document.documentElement.setAttribute("data-theme", t);
      function sync(e) { setT(e.detail); }
      window.addEventListener("ad-theme", sync);
      return function () { window.removeEventListener("ad-theme", sync); };
    }, []);
    function flip() { var n = t === "dark" ? "light" : "dark"; document.documentElement.setAttribute("data-theme", n); store("ad-theme", n); setT(n); try { window.dispatchEvent(new CustomEvent("ad-theme", { detail: n })); } catch (e) { /* old browser */ } }
    return h("button", { type: "button", className: "ad-themebtn", onClick: flip, "aria-label": "Switch to " + (t === "dark" ? "daylight" : "night auction") + " theme" },
      h("span", { className: "ad-themebtn__dot", "aria-hidden": true }), t === "dark" ? "Night auction" : "Daylight");
  }

  function App(p) {
    var r = useState(parse), route = r[0], setRoute = r[1];
    var u = useState(undefined), user = u[0], setUser = u[1];          // undefined = still checking, null = signed out
    var c = useState(function () { return (store("ad-compare") || []).filter(byRef); }), cmp = c[0], setCmp = c[1];
    var sv = useState(function () { return (store("ad-saved") || []).filter(byRef); }), saved = sv[0], setSaved = sv[1];
    var rq = useState(null), prefill = rq[0], setPrefill = rq[1];
    var si = useState(false), signin = si[0], setSignin = si[1];
    var rl = useState(0), setVer = rl[1];

    useEffect(function () { function on() { setRoute(parse()); window.scrollTo(0, 0); } window.addEventListener("popstate", on); return function () { window.removeEventListener("popstate", on); }; }, []);
    useEffect(function () { store("ad-compare", cmp); }, [cmp]);
    useEffect(function () { store("ad-saved", saved); }, [saved]);
    useEffect(function () {
      authReady.then(function () {
        if (!fb) { setUser(null); return; }
        fb.auth().onAuthStateChanged(function (fu) {
          if (!fu) { me = null; setUser(null); return; }
          api.get("/api/account/me").then(function (row) { me = row; setUser(row); }, function () { me = { name: fu.displayName || "", email: fu.email || "", phone: "", address: "", is_admin: false }; setUser(me); });
        });
      });
    }, []);

    useEffect(function () {
      if (!(user && user.admin_pending)) return;
      function back() { recheckAdmin().then(function (row) { if (row && row.is_admin) nav("admin"); }, function () {}); }
      window.addEventListener("focus", back);
      return function () { window.removeEventListener("focus", back); };
    }, [user && user.admin_pending]);

    function reloadCatalog() { return api.get("/api/catalog").then(function (c) { D.load(c); A.applySiteTheme(c.site); setVer(function (x) { return x + 1; }); }); }
    function nav(page, arg, opts) {
      if (page === "request") setPrefill(arg && typeof arg === "object" ? arg : null);
      var url = urlFor(page, page === "request" ? null : arg);
      if (location.pathname + location.search !== url) history.pushState(null, "", url);
      if (route.page === "admin" && page !== "admin") reloadCatalog();
      setRoute(parse()); window.scrollTo(0, 0);
    }
    hooks.go = nav;
    function toggle(list, set, id, max) { set(list.indexOf(id) >= 0 ? list.filter(function (x) { return x !== id; }) : (max && list.length >= max ? list : list.concat([id]))); }
    function signOut() {
      (fb ? fb.auth().signOut() : Promise.resolve()).then(function () { me = null; setUser(null); nav("home"); });
    }
    // Re-reads the account after the owner verifies their email (a fresh token carries email_verified).
    function recheckAdmin() {
      var fu = fb && fb.auth().currentUser;
      if (!fu) return Promise.resolve();
      return fu.reload().then(function () { return fu.getIdToken(true); }).then(function () { return api.get("/api/account/me"); }).then(function (row) { me = row; setUser(row); return row; });
    }

    var common = { nav: nav, cmp: cmp, saved: saved, clearCmp: function () { setCmp([]); },
      toggleCmp: function (id) { toggle(cmp, setCmp, id, 4); }, toggleSave: function (id) { toggle(saved, setSaved, id); }, signOut: signOut, reloadCatalog: reloadCatalog, admin: !!(user && user.is_admin) };
    var pg = route.page, body;
    function needLogin(note) {
      if (user === undefined) return h(Loading, null);
      return h(Login, { mode: "login", note: note, onLogin: function () { setRoute(parse()); } });
    }

    if (pg === "stock") body = h(Stock, Object.assign({ filters: route.filters || {} }, common));
    else if (pg === "vehicle") body = h(Vehicle, Object.assign({ seo: route.seo, tab0: route.tab }, common));
    else if (pg === "compare") body = h(Compare, common);
    else if (pg === "auction") body = h(Auction, common);
    else if (pg === "request") body = h(Request, Object.assign({ prefill: prefill }, common));
    else if (pg === "buy") body = h(Buy, common);
    else if (pg === "duty") body = h(Duty, common);
    else if (pg === "sheet") body = h(Sheet, common);
    else if (pg === "vocab") body = h(Vocab, common);
    else if (pg === "faq") body = h(Faq, common);
    else if (pg === "about") body = h(About, common);
    else if (pg === "contact") body = h(Contact, common);
    else if ((pg === "login" || pg === "register") && !fb) body = h(AccountsOff, common);
    else if (pg === "login" || pg === "register") body = user ? h(Loading, null) : h(Login, { mode: pg, note: "Sign in to request auction data and track your import.", onLogin: function () { nav("account"); } });
    else if (pg === "account" && !fb) body = h(AccountsOff, common);
    else if (pg === "account") body = user ? h(Account, Object.assign({ tab: route.tab }, common)) : needLogin("Sign in to see your inquiries and imports.");
    else if (pg === "admin") {
      // No sign-in page here: typing /admin shows "not found" to everyone except a signed-in admin.
      if (user === undefined) body = h(Loading, null);
      else if (!fb || !user || !user.is_admin) body = h(NotFound, common);
      else body = h(Admin, Object.assign({ adminName: user.email, adminLabel: user.name }, common));
    }
    else if (pg === "authaction") body = h(AuthAction, { key: route.code, mode: route.mode, code: route.code, user: user, nav: nav, resend: sendVerificationMail, signin: function () { if (fb) { nav("home"); setSignin(true); } else nav("login"); }, onUser: function (row) { me = row; setUser(row); } });
    else if (pg === "notfound") body = h(NotFound, common);
    else body = h(Home, Object.assign({ onSearch: function (q) {
      if (q.mode === "stock") {
        var f = {}; if (q.make) f.make = q.make; if (q.type) f.type = q.type; if (q.yearFrom) f.yearFrom = q.yearFrom;
        if (q.budget[0] !== q.bounds[0] || q.budget[1] !== q.bounds[1]) f.budget = q.budget;
        nav("stock", f);
      } else nav("request", { make: q.make, model: q.model, chassis: q.chassis });
    } }, common));

    useEffect(function () { if (pg !== "vehicle") setMeta(pg === "home" ? A.T("seoTitle", TITLES.home) : TITLES[pg] || "", pg === "home"); }, [pg]);
    useEffect(function () { var t = setTimeout(trackPage, 50); return function () { clearTimeout(t); }; }, [pg, route.seo]);
    // Signed in while on the login / register page -> go to the account.
    useEffect(function () { if (user && (pg === "login" || pg === "register")) { history.replaceState(null, "", PATHS.account); setRoute(parse()); window.scrollTo(0, 0); } }, [user, pg]);
    var active = pg === "vehicle" ? "stock" : pg === "request" ? "auction" : (pg === "login" || pg === "register") ? "login" : pg;
    var userName = user ? (user.name || (user.email || "").split("@")[0]) : null;
    // The admin is its own full-screen app: no public header, footer or floating buttons.
    if (pg === "admin") return h("div", { className: "ad-page is-admin" }, h("main", { key: "admin", className: "ad-main ad-main--admin" }, body));
    var season = A.seasonState(A.site);
    return h("div", { className: "ad-page" },
      season && season.effect ? h(SeasonFX, { kind: season.def.effect, density: season.density }) : null,
      season && season.banner ? h(SeasonBanner, { st: season }) : null,
      user && user.admin_pending ? h(AdminPendingBar, { email: user.email, onCheck: function () { return recheckAdmin().then(function (row) { if (row && row.is_admin) nav("admin"); return row; }); } }) : null,
      h(A.SiteHeader, { active: active, onNavigate: function (id, init) { if (id === "logout") signOut(); else if (id === "login" && fb && !user) setSignin(true); else nav(id, init); }, compareCount: cmp.length, user: userName, isAdmin: !!(user && user.is_admin) }),
      h("main", { key: pg + (route.seo || ""), className: "ad-main" }, body),
      h(A.SiteFooter, { onNavigate: function (id, init) { nav(id, init); } }),
      signin ? h(SignInDialog, { onClose: function () { setSignin(false); }, onDone: function () {
        // Fresh details, then staff go straight to the admin and customers to their account.
        api.get("/api/account/me").then(function (row) { me = row; setUser(row); setSignin(false); nav(row.is_admin ? "admin" : "account"); }, function () { setSignin(false); nav("account"); });
      } }) : null,
      h(WhatsAppFab, null),
      h(ThemeToggle, null));
  }

  /* ------------------------------------------------------------------ boot */
  authReady = initFirebase();
  var root = document.getElementById("app");
  // The server puts the catalogue in the page (window.__DA_CATALOG__), saving a round trip before photos can start.
  var inlined = window.__DA_CATALOG__; window.__DA_CATALOG__ = null;
  (inlined && inlined.vehicles ? Promise.resolve(inlined) : api.get("/api/catalog")).then(function (c) {
    D.load(c);
    A.applySiteTheme(c.site);
    initThirdParty(c.site || {});
    ReactDOM.createRoot(root).render(h(App));
  }).catch(function (e) {
    root.innerHTML = '<div class="ad-boot"><p><b>We couldn’t load the site just now.</b><br>' + String(e.message || e).replace(/</g, "&lt;") +
      '</p><p><button class="ad-btn ad-btn--primary" onclick="location.reload()">Try again</button></p></div>';
  });
})();
