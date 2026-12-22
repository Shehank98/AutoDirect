// Live auction proxy.
//
// The Live auction page shows a third-party auction site inside a frame. Browsers stop that site from saving its
// login cookie inside our page and block its "open in a new tab" links. This proxy fetches the site on the server
// and serves it from /live-proxy/<token>/<host>/<path>, so:
//   - links, forms and pop-ups are rewritten to stay inside the same frame,
//   - the site's login cookies are kept on OUR server (one small jar per visitor, found by the random token in the
//     URL), so the member stays logged in even though the browser would have blocked them.
//
// Safety:
//   - Off unless the admin switches it on (setting liveProxy) or LIVE_PROXY=1 is set.
//   - Only the auction site's own domain (taken from the Live auction link) and the hosts in LIVE_PROXY_HOSTS can be
//     fetched. Hosts that resolve to private addresses are refused.
//   - Every response carries a "Content-Security-Policy: sandbox" header, so the proxied page runs in an opaque origin:
//     it cannot read this site's storage, cookies or sign-in. Our own cookies are never sent to the auction site.
//   - Request bodies (including login forms) are passed straight through and never logged or stored.
const dns = require('dns').promises;
const net = require('net');
const express = require('express');
const db = require('../db/pool');
const settings = require('./settings');

const router = express.Router();

// The last problems seen in the viewer (page script errors, failed fetches, bridge failures), shown in
// Admin > Site details > Live auction so a stuck viewer can be explained without the browser console.
const events = [];
function note(kind, text) {
  const line = String(text || '').replace(/[\r\n]+/g, ' ').slice(0, 300);
  console.warn('[liveproxy] ' + kind + ' ' + line);
  events.push({ at: new Date().toISOString(), kind, text: line });
  if (events.length > 100) events.shift();
}

// Optional second web address for the proxy (LIVE_PROXY_ORIGIN, e.g. https://live.example.com) pointing at this same
// server. On its own address the auction pages can share one origin, so their frames can talk to each other, while
// they still cannot reach this site's storage or sign-in, which live on the main address.
const PROXY_ORIGIN = (() => {
  try { const u = new URL(String(process.env.LIVE_PROXY_ORIGIN || '').trim()); return { origin: u.origin, host: u.host.toLowerCase() }; } catch (_e) { return null; }
})();
function onProxyHost(req) { return !!PROXY_ORIGIN && String(req.get('host') || '').toLowerCase() === PROXY_ORIGIN.host; }
// Mounted first in server.js: the proxy's address serves the proxy and nothing else (never our app or its sign-in).
// A request that escaped the rewriting (for example a script sending the page to "/lots") arrives at the root of the
// proxy's address; the Referer (same-origin only) says which proxied site it belongs to, so it is sent back there.
function hostGuard(req, res, next) {
  if (onProxyHost(req) && !req.path.startsWith(PREFIX.slice(0, -1))) {
    const m = /\/live-proxy\/([a-f0-9]{32,64})\/([^/?#]+)/.exec(String(req.get('referer') || ''));
    if (m && (req.method === 'GET' || req.method === 'HEAD' || req.method === 'POST')) return res.redirect(307, PREFIX + m[1] + '/' + m[2] + req.originalUrl);
    return res.status(404).type('text').send('Not found');
  }
  next();
}
const PREFIX = '/live-proxy/';
const TOKEN_RE = /^[a-f0-9]{32,64}$/;
const MAX_BODY = 30 * 1024 * 1024;
const MAX_JAR = 120;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// ---------- which hosts may be fetched ----------
let cfg = { at: 0, v: null };
async function config() {
  if (cfg.v && Date.now() - cfg.at < 30000) return cfg.v;
  const o = await settings.overrides();
  const link = o.liveAuctionUrl || process.env.LIVE_AUCTION_URL || 'https://jpcenter.ru/on?classic';
  // The auction viewer is spread over more than one company domain (jpcenter.ru pages load their lots from carvector.com),
  // so both are allowed by default, plus the domain of the configured link and any in LIVE_PROXY_DOMAINS.
  const bases = new Set(['jpcenter.ru', 'carvector.com']);
  try { bases.add(baseDomain(new URL(link).hostname)); } catch (_e) { /* bad link */ }
  for (const d of String(process.env.LIVE_PROXY_DOMAINS || '').split(',')) { const t = d.trim().toLowerCase(); if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t)) bases.add(t); }
  const explicit = new Map();   // "host[:port]" -> "http" | "https"
  for (const raw of String(process.env.LIVE_PROXY_HOSTS || '').split(',')) {
    try { const u = new URL(raw.trim()); explicit.set(u.host.toLowerCase(), u.protocol.replace(':', '')); } catch (_e) { /* skip */ }
  }
  cfg = { at: Date.now(), v: { enabled: o.liveProxy === true || process.env.LIVE_PROXY === '1', bases: [...bases], explicit,
    autoLogin: o.liveAutoLogin !== false && !!(process.env.LIVE_LOGIN_USER && process.env.LIVE_LOGIN_PASS) } };
  return cfg.v;
}
function baseDomain(h) { const p = String(h).toLowerCase().split('.'); return p.length <= 2 ? p.join('.') : p.slice(-2).join('.'); }

function allowed(c, host) {
  host = String(host || '').toLowerCase();
  if (c.explicit.has(host)) return { scheme: c.explicit.get(host), checkIp: false };
  const name = host.split(':')[0];
  if (host === name && /^[a-z0-9.-]+$/.test(name) && c.bases.some((b) => name === b || name.endsWith('.' + b))) return { scheme: 'https', checkIp: true };
  return null;
}

function privateIp(ip) {
  if (net.isIPv6(ip)) return ip === '::1' || /^f[cd]/i.test(ip) || /^fe80/i.test(ip) || /^::ffff:(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./i.test(ip);
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
const dnsCache = new Map();   // host -> { ok, at }: one lookup per host every 5 minutes, not one per request
async function publicHost(name) {
  const hit = dnsCache.get(name);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.ok;
  const rows = await dns.lookup(name, { all: true });
  const ok = rows.length > 0 && rows.every((r) => !privateIp(r.address));
  dnsCache.set(name, { ok, at: Date.now() });
  if (dnsCache.size > 200) dnsCache.delete(dnsCache.keys().next().value);
  return ok;
}

// ---------- cookie jars (kept on the server, one per visitor token) ----------
const jars = new Map();   // token -> { jar: {key: cookie}, dirty }
async function loadJar(token) {
  if (jars.has(token)) return jars.get(token);
  let jar = {};
  try { const r = await db.query('SELECT jar FROM live_jar WHERE token = $1', [token]); if (r.rows[0]) jar = r.rows[0].jar || {}; } catch (_e) { /* table missing: memory only */ }
  const entry = { jar };
  jars.set(token, entry);
  if (jars.size > 2000) jars.delete(jars.keys().next().value);
  return entry;
}
async function saveJar(token, entry) {
  try {
    await db.query(`INSERT INTO live_jar (token, jar) VALUES ($1, $2::jsonb)
                    ON CONFLICT (token) DO UPDATE SET jar = EXCLUDED.jar, updated_at = now()`, [token, JSON.stringify(entry.jar)]);
  } catch (_e) { /* memory only */ }
}
function storeCookies(entry, host, setCookies) {
  let changed = false;
  const hostname = host.split(':')[0];
  for (const line of setCookies) {
    const parts = line.split(';').map((s) => s.trim());
    const eq = parts[0].indexOf('=');
    if (eq < 1) continue;
    const name = parts[0].slice(0, eq), value = parts[0].slice(eq + 1);
    let domain = hostname, expires = 0, drop = false, httpOnly = false;
    for (const a of parts.slice(1)) {
      const i = a.indexOf('='), k = (i < 0 ? a : a.slice(0, i)).toLowerCase(), v = i < 0 ? '' : a.slice(i + 1);
      if (k === 'httponly') httpOnly = true;
      else if (k === 'domain' && v) domain = v.replace(/^\./, '').toLowerCase();
      else if (k === 'max-age') { const n = parseInt(v, 10); if (isFinite(n)) { if (n <= 0) drop = true; else expires = Date.now() + n * 1000; } }
      else if (k === 'expires' && !expires) { const t = Date.parse(v); if (isFinite(t)) { if (t <= Date.now()) drop = true; else expires = t; } }
    }
    if (domain !== hostname && !hostname.endsWith('.' + domain)) continue;   // a site can only set cookies for itself
    const key = domain + '|' + name;
    if (drop || !value) { if (entry.jar[key]) { delete entry.jar[key]; changed = true; } continue; }
    if (Object.keys(entry.jar).length >= MAX_JAR && !entry.jar[key]) continue;
    entry.jar[key] = { n: name, v: value.slice(0, 4000), d: domain, e: expires, h: httpOnly ? 1 : 0 };
    changed = true;
  }
  return changed;
}
function cookieHeader(entry, host, scriptOnly) {
  const hostname = host.split(':')[0], now = Date.now(), out = [];
  for (const k of Object.keys(entry.jar)) {
    const c = entry.jar[k];
    if (c.e && c.e < now) { delete entry.jar[k]; continue; }
    if (scriptOnly && c.h) continue;
    if (hostname === c.d || hostname.endsWith('.' + c.d)) out.push(c.n + '=' + c.v);
  }
  return out.join('; ');
}

// ---------- shared company login (Carvector) ----------
// With LIVE_LOGIN_USER / LIVE_LOGIN_PASS set (Railway Variables, never in code or the database), the server signs in to
// Carvector once and lends that session to every visitor who has not signed in with their own account, so everyone
// sees full auction details. The shared session is view only: account, bidding and sign-out pages are refused.
const SHARED_HOST = 'auc.carvector.com';
const SHARED_BLOCK = /log-?out|logoff|exit|passw|retrieve|profile|cabinet|account|settings|balance|payment|deposit|invoice|bid|order|purchase|buy|cart|delete|remove|my_/i;
const shared = { entry: null, at: 0, pending: null, error: '', tried: 0 };
async function sharedLogin() {
  const user = process.env.LIVE_LOGIN_USER, pass = process.env.LIVE_LOGIN_PASS;
  const entry = { jar: {} };
  const base = 'https://' + SHARED_HOST;
  const hdr = () => ({ 'user-agent': UA, 'accept-language': 'en', referer: base + '/japan', cookie: cookieHeader(entry, SHARED_HOST) });
  const keep = (r) => storeCookies(entry, SHARED_HOST, r.headers.getSetCookie ? r.headers.getSetCookie() : []);
  keep(await fetch(base + '/japan', { headers: hdr(), redirect: 'manual', signal: AbortSignal.timeout(20000) }));
  const form = new URLSearchParams({ username: user, password: pass, is_login: '1', ref: 'aj_neo' }).toString();
  const post = (path) => fetch(base + path, { method: 'POST', body: form, redirect: 'manual', signal: AbortSignal.timeout(20000),
    headers: { ...hdr(), 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  const check = await post('/m?name=login&file=xloader'); keep(check);
  const answer = await check.text();
  if (!/'q'\s*:\s*'1'/.test(answer)) throw new Error('Carvector did not accept the login (check LIVE_LOGIN_USER and LIVE_LOGIN_PASS).');
  keep(await post('/set'));
  if (!Object.values(entry.jar).some((x) => x.n === 'ajuser')) throw new Error('Carvector accepted the login but sent no session.');
  return entry;
}
async function sharedEntry(c) {
  if (!c.autoLogin) return null;
  if (shared.entry && Date.now() - shared.at < 12 * 3600e3) return shared.entry;
  if (!shared.entry && shared.error && Date.now() - shared.tried < 10 * 60e3) return null;   // wait 10 min after a failure
  if (!shared.pending) {
    shared.tried = Date.now();
    shared.pending = sharedLogin().then((e) => { shared.entry = e; shared.at = Date.now(); shared.error = ''; return e; })
      .catch((e) => { shared.error = String(e && e.message || e).slice(0, 200); note('shared login', shared.error); return shared.entry; })
      .finally(() => { shared.pending = null; });
  }
  return shared.pending;
}
const hasOwnLogin = (entry) => Object.values(entry.jar).some((x) => x.n === 'ajuser');

// ---------- rewriting ----------
function mapper(token, c, baseUrl) {
  return function (u) {
    if (!u) return u;
    const s = String(u).trim();
    if (!s || s[0] === '#' || /^(javascript|data|mailto|tel|blob|about):/i.test(s)) return u;
    // Plain string rewrites first, so template placeholders such as {$id} are kept exactly as written
    // (URL parsing would encode the braces and break the page's own templates).
    let baseHost = '';
    try { baseHost = new URL(baseUrl).host; } catch (_e) { /* ignore */ }
    if (/^\/(?!\/)/.test(s)) return baseHost && allowed(c, baseHost) ? PREFIX + token + '/' + baseHost + s : u;
    const m = /^(?:https?:)?\/\/([^/?#]+)(.*)$/i.exec(s);
    if (m) return allowed(c, m[1].toLowerCase()) ? PREFIX + token + '/' + m[1].toLowerCase() + (m[2] && m[2][0] === '/' ? m[2] : '/' + (m[2] || '')) : u;
    if (/[{}$]/.test(s)) return u;   // relative template value: the browser resolves it against the proxied page
    let abs;
    try { abs = new URL(s, baseUrl); } catch (_e) { return u; }
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return u;
    if (!allowed(c, abs.host)) return u;
    return PREFIX + token + '/' + abs.host + abs.pathname + abs.search + abs.hash;
  };
}
function rewriteCss(text, map) {
  return text.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (m, q, u) => 'url(' + q + map(u) + q + ')');
}
function shim(token, c, host, cookies) {
  const cfgJson = JSON.stringify({ p: PREFIX + token + '/', h: host, b: c.bases, x: [...c.explicit.keys()], k: cookies || '' }).replace(/</g, '\\u003c');
  // Runs first in every proxied page. Keeps links, forms, pop-ups and script requests inside the proxy and stands in for
  // storage the sandboxed page cannot use.
  return '<script>(function(){var C=' + cfgJson + ';' +
    'function ok(h){h=h.toLowerCase();for(var i=0;i<C.b.length;i++){if(h===C.b[i]||h.slice(-C.b[i].length-1)==="."+C.b[i])return true;}return C.x.indexOf(h)>-1;}' +
    'function map(u){try{if(u==null)return u;var s=String(u);if(!s||s.charAt(0)==="#"||/^(javascript|data|mailto|tel|blob|about):/i.test(s))return u;' +
    'if(s.indexOf(C.p)===0)return u;' +
    'if(s.charAt(0)==="/"&&s.charAt(1)!=="/")return C.p+C.h+s;' +
    'var a=new URL(s,location.href);if(a.origin===location.origin){return a.pathname.indexOf(C.p)===0?u:C.p+C.h+a.pathname+a.search+a.hash;}' +
    'if((a.protocol==="http:"||a.protocol==="https:")&&ok(a.host.split(":")[0])||ok(a.host))return C.p+a.host+a.pathname+a.search+a.hash;}catch(e){}return u;}' +
    'try{var f=window.fetch;if(f)window.fetch=function(i,o){try{if(typeof i==="string"||i instanceof URL)i=map(i);else if(i&&i.url)i=new Request(map(i.url),i);}catch(e){}return f.call(this,i,o);};}catch(e){}' +
    'try{var xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){arguments[1]=map(u);return xo.apply(this,arguments);};}catch(e){}' +
    'try{window.open=function(u){if(u)location.href=map(u);return null;};}catch(e){}' +
    'try{var sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){var l=String(n).toLowerCase();if(l==="href"||l==="src"||l==="action")v=map(v);if(l==="target"&&/^_(blank|new|top|parent)$/i.test(v))v="_self";return sa.call(this,n,v);};}catch(e){}' +
    'document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href");var m=map(h);if(m!==h)a.setAttribute("href",m);if(a.target&&a.target!=="_self")a.target="_self";},true);' +
    'function mem(){var d={};return{getItem:function(k){return k in d?d[k]:null;},setItem:function(k,v){d[k]=String(v);},removeItem:function(k){delete d[k];},clear:function(){d={};},key:function(i){return Object.keys(d)[i]||null;},get length(){return Object.keys(d).length;}};}' +
    'try{window.localStorage;}catch(e){try{Object.defineProperty(window,"localStorage",{value:mem(),configurable:true});Object.defineProperty(window,"sessionStorage",{value:mem(),configurable:true});}catch(e2){}}' +
    'if(true){try{var cj={};String(C.k).split("; ").forEach(function(p){var i=p.indexOf("=");if(i>0)cj[p.slice(0,i)]=p.slice(i+1);});' +
    'Object.defineProperty(document,"cookie",{get:function(){return Object.keys(cj).map(function(k){return k+"="+cj[k];}).join("; ");},' +
    'set:function(s){s=String(s);var p=s.split(";")[0],i=p.indexOf("=");if(i<1)return;var k=p.slice(0,i).trim(),v=p.slice(i+1);' +
    'if(/max-age=(0|-)|expires=[^;]*19[0-6]\\d|expires=thu, 01 jan 1970/i.test(s))delete cj[k];else cj[k]=v;' +
    'try{if(!(navigator.sendBeacon&&navigator.sendBeacon(C.p+"__cookie/"+C.h,new Blob([s],{type:"text/plain"})))){var x=new XMLHttpRequest();x.open("POST",C.p+"__cookie/"+C.h,true);x.setRequestHeader("Content-Type","text/plain");x.send(s);}}catch(e3){}},configurable:true});}catch(e2){}' +
    'try{Object.defineProperty(navigator,"cookieEnabled",{get:function(){return true;},configurable:true});}catch(e4){}}' +
    'function rep(m){try{navigator.sendBeacon(C.p+"__log",String(m).slice(0,300));}catch(e){}try{window.top.postMessage({__daViewer:1,t:"problem: "+String(m).slice(0,300)},"*");}catch(e){}}' +
    'window.addEventListener("error",function(e){rep("js error: "+e.message+" @ "+(e.filename||"").slice(-80));});' +
    'window.addEventListener("unhandledrejection",function(e){rep("promise: "+(e.reason&&e.reason.message||e.reason));});' +
    '})();</script>';
}
// Runs in every proxied page after the shim.
// 1) Form posts: actions go through the proxy, and posts aimed at a window that does not exist stay in this frame.
// 2) Frame bridge. On the main address every proxied page is its own locked (opaque) origin, so a hidden results
//    frame cannot call into the page that asked for it (the auction's filters do `parent.ajx.dataReady(...)`).
//    `parent` is a replaceable property, so in such a frame it is swapped for a stand-in that turns
//    `parent.a.b(args)` into a postMessage; the parent page checks the message came from one of its own frames and
//    makes the same call. With a separate proxy address (LIVE_PROXY_ORIGIN) frames can already reach each other,
//    and the bridge stays off.
// Carvector's own header, footer, cookie bar and floating WhatsApp button: our page has its own, so hide them
// by name (exact, and the same on every screen size), instead of cropping the frame by pixels.
const HIDE_CARVECTOR = '<style>header.header,#cvr-header,#cvr-top-menu,footer,#cvr-footer,.fz152div,.mobile-contacts,.callbackkiller{display:none!important}</style>';

const FRAME_BRIDGE = String.raw`<script>(function(){
var P=__P__,H=__H__;
// Is this the viewer's main page (its parent is our page, the top window)? Checked before "parent" is replaced below.
var isMain=false;try{isMain=window.parent===window.top&&window.parent!==window;}catch(e){}
if(isMain){try{window.top.postMessage({__daNav:1,url:location.href},"*");}catch(e){}
  // Phones: the auction page is wider than a phone screen. A phone browser zooms such a page out to fit;
  // inside a frame it does not, so do the same here: scale the page down until it fits the frame's width.
  var fitT=0,lastW=0;function fit(){var de=document.documentElement;if(!de||!document.body)return;var v=window.innerWidth;if(v>=900){if(de.style.zoom)de.style.zoom="";return;}
    de.style.zoom="";var w=Math.max(de.scrollWidth,document.body.scrollWidth);if(w>v+2){var z=Math.max(.45,v/w);de.style.zoom=z.toFixed(3);}lastW=w;}
  function fitSoon(){clearTimeout(fitT);fitT=setTimeout(fit,250);}
  window.addEventListener("load",fit);window.addEventListener("resize",fitSoon);document.addEventListener("DOMContentLoaded",fit);
  try{new MutationObserver(function(){fitSoon();}).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  window.addEventListener("message",function(e){if(e.source===window.top&&e.data&&e.data.__daCmd==="back")history.back();});}
var TRK=/(^|\/\/|\.)(googletagmanager\.com|google-analytics\.com|mc\.yandex\.ru|mc\.yandex\.com|connect\.facebook\.net|doubleclick\.net)/i,NOOP="data:text/javascript,";
try{var sd=Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype,"src");Object.defineProperty(HTMLScriptElement.prototype,"src",{get:sd.get,set:function(v){sd.set.call(this,TRK.test(String(v))?NOOP:v);},configurable:true});}catch(e){}
try{var sa2=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){if(this.tagName==="SCRIPT"&&String(n).toLowerCase()==="src"&&TRK.test(String(v)))v=NOOP;return sa2.call(this,n,v);};}catch(e){}
function tell(m){try{window.top.postMessage({__daViewer:1,t:String(m).slice(0,300)},"*");}catch(e){}}
function rep(m){try{navigator.sendBeacon(P+"__log",String(m).slice(0,300));}catch(e){}tell("problem: "+m);}
// Status for the admin box under the viewer (only shown to signed-in admins on our page).
(function(){var t0=Date.now(),where=location.pathname.split("/").slice(3).join("/").slice(0,80)||"/";tell("page opened: "+where+(window.parent!==window?" (inner frame)":""));
  var done=false;
  window.addEventListener("load",function(){if(done)return;done=true;tell("page finished loading: "+where+" in "+((Date.now()-(performance.timing&&performance.timing.navigationStart||t0))/1000).toFixed(1)+" s");});
  // Files the page is still waiting for (anything in the page that has no finished network entry yet).
  function pending(){var seen={},out=[];try{performance.getEntriesByType("resource").forEach(function(e){seen[e.name]=1;});}catch(e){}
    function add(u,kind){if(!u||/^(data|javascript|about|blob):/i.test(u))return;try{u=new URL(u,document.baseURI).href;}catch(e){return;}if(seen[u]||out.length>=8)return;seen[u]=1;out.push(kind+" "+u.replace(/^https?:\/\/[^/]+\/live-proxy\/[a-f0-9]+\//,"").slice(0,100));}
    [].forEach.call(document.images,function(i){if(!i.complete)add(i.currentSrc||i.src,"image");});
    [].forEach.call(document.scripts,function(x){if(x.src)add(x.src,"script");});
    [].forEach.call(document.querySelectorAll('link[rel~="stylesheet"]'),function(l){add(l.href,"style");});
    [].forEach.call(document.getElementsByTagName("iframe"),function(f){var x=f.getAttribute("src");if(x)add(x,"frame");});
    return out.join(" | ")||"nothing the page lists (a background request)";}
  // The auction site starts its search lists only when the page has fully loaded. If one file never finishes
  // (a blocked tracker, a slow image server), start the page anyway instead of waiting for ever.
  setTimeout(function(){if(!done)tell("still loading after 8 s, waiting for: "+pending());},8000);
  setTimeout(function(){if(done)return;tell("still loading after 12 s, waiting for: "+pending()+". Starting the page anyway.");rep("page load never finished; waiting for: "+pending());done=true;
    try{if(document.readyState!=="complete")window.dispatchEvent(new Event("load"));}catch(e){}},12000);
})();
function map(u){try{if(u==null)return u;var s=String(u);if(!s||s.charAt(0)==="#"||/^(javascript|data|mailto|tel|blob|about):/i.test(s))return u;if(s.indexOf(P)===0)return u;if(s.charAt(0)==="/"&&s.charAt(1)!=="/")return P+H+s;var a=new URL(s,document.baseURI);if(a.origin===location.origin&&a.pathname.indexOf(P)!==0)return P+H+a.pathname+a.search+a.hash;return a.href;}catch(e){return u;}}
function frameNamed(n){if(!n)return false;if(/^_(self|parent|top)$/i.test(n))return n.toLowerCase()==="_self";try{for(var i=0;i<window.frames.length;i++){var el=document.getElementsByTagName("iframe")[i];if(el&&(el.name===n||el.id===n))return true;}}catch(e){}return !!(document.getElementsByName(n)[0]&&document.getElementsByName(n)[0].tagName==="IFRAME");}
function fixForm(f){var ac=f.getAttribute("action");if(ac!=null){var m=map(ac);if(m!==ac)f.setAttribute("action",m);}var t=f.getAttribute("target");if(t&&!frameNamed(t))f.setAttribute("target","_self");}
document.addEventListener("submit",function(e){if(e.target&&e.target.getAttribute)fixForm(e.target);},true);
// Carvector's ajx helper posts searches into a hidden frame (name jshr_i_N) whose answer calls parent.ajx.dataReady.
// In the sandbox that hand-over between frames is fragile, so the post is fetched directly instead and the answer's
// scripts run here with parent and top pointing at this page. No frames involved.
function ajxPost(f){var t=f.getAttribute("target")||f.target||"";if(!/^jshr_i_/.test(t)||String(window.origin)!=="null"||!window.fetch||!window.FormData)return false;
  var url=map(f.getAttribute("action")||f.action||location.href),method=String(f.getAttribute("method")||f.method||"post").toUpperCase(),fd;
  try{fd=new FormData(f);}catch(e){return false;}
  var opt={method:method,credentials:"omit"};
  if(method==="GET"){var q=new URLSearchParams(fd).toString();if(q)url+=(url.indexOf("?")<0?"?":"&")+q;}else opt.body=fd;
  var t0=Date.now();tell("search sent: "+url.split("?")[0].split("/").slice(3).join("/"));
  fetch(url,opt).then(function(r){return r.text();}).then(function(html){
    var re=/<script[^>]*>([\s\S]*?)<\/script>/gi,m,ran=0;
    while((m=re.exec(html))){var code=m[1];if(/__daBridge|sendBeacon\(C\.p|var C=\{"p"/.test(code))continue;
      code=code.replace(/^\s*<!--/,"").replace(/\/\/\s*-->\s*$/,"");if(!/\S/.test(code))continue;
      try{(new Function("parent","top",code))(window,window);ran++;}catch(e){var em=String(e&&e.message||e);if(!/unknown pending id/i.test(em))rep("ajx: answer script failed: "+em);}}
    if(ran)tell("search answered in "+((Date.now()-t0)/1000).toFixed(1)+" s ("+html.length+" chars)");
    if(!ran)rep("ajx: the answer had no script ("+html.length+" chars) from "+url.split("?")[0].split("/").slice(3).join("/"));
    else if(Date.now()-t0>8000)rep("ajx: slow answer, "+Math.round((Date.now()-t0)/1000)+" s");
  }).catch(function(e){rep("ajx: request failed: "+(e&&e.message||e));});
  return true;}
try{var sub=HTMLFormElement.prototype.submit;HTMLFormElement.prototype.submit=function(){fixForm(this);if(ajxPost(this))return;return sub.call(this);};}catch(e){}
var BAD={constructor:1,prototype:1,__proto__:1,eval:1,Function:1,location:1,document:1};
function okPath(p){if(!Array.isArray(p)||!p.length||p.length>6)return false;for(var i=0;i<p.length;i++){if(typeof p[i]!=="string"||!/^[A-Za-z_$][\w$]*$/.test(p[i])||BAD[p[i]])return false;}return true;}
// Parent side: run calls that arrive from one of this page's own frames.
window.addEventListener("message",function(e){var d=e.data;if(!d||d.__daBridge!==1||!okPath(d.path))return;
  var mine=false;for(var i=0;i<window.frames.length;i++){if(window.frames[i]===e.source){mine=true;break;}}if(!mine)return;
  try{var o=window;for(var k=0;k<d.path.length-1;k++)o=o[d.path[k]];var fn=o[d.path[d.path.length-1]];if(typeof fn==="function")fn.apply(o,Array.isArray(d.args)?d.args:[]);else rep("bridge: "+d.path.join(".")+" is not a function on "+location.pathname.split("/").slice(3).join("/"));}catch(err){var m=String(err&&err.message||err);if(!/unknown pending id/i.test(m))rep("bridge: "+d.path.join(".")+" failed: "+m);}
});
// Child side: only when the parent is out of reach because of the sandbox.
if(window.parent&&window.parent!==window){var real=window.parent,locked=false;try{void real.document;}catch(e){locked=true;}
  if(locked&&typeof Proxy==="function"){
    var stub=function(path){return new Proxy(function(){},{
      get:function(t,k){if(typeof k!=="string")return undefined;if(path.length===0&&(k==="postMessage"||k==="frames"||k==="length"||k==="closed"||k==="window"||k==="self"))return k==="postMessage"?function(){return real.postMessage.apply(real,arguments);}:real[k];return stub(path.concat(k));},
      apply:function(t,th,args){var a;try{a=JSON.parse(JSON.stringify(args));}catch(e){a=[];}try{real.postMessage({__daBridge:1,path:path,args:a},"*");}catch(e){}return undefined;}
    });};
    try{window.parent=stub([]);}catch(e){}
    if(window.parent===real)rep("bridge: could not replace parent in "+location.pathname.split("/").slice(3).join("/"));
  }
}
})();</script>`;
function rewriteHtml(html, token, c, host, pageUrl, cookies) {
  let base = pageUrl;
  const bm = /<base\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>/i.exec(html);
  if (bm) { try { base = new URL(bm[2], pageUrl).href; } catch (_e) { /* keep */ } html = html.replace(bm[0], ''); }
  const map = mapper(token, c, base);
  // Rewrite only the markup. Script bodies are left exactly as they are: links inside JavaScript strings are handled
  // in the browser by the shim, and rewriting them here breaks the page's scripts.
  const out = [];
  const re = /(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi;
  let last = 0, m;
  while ((m = re.exec(html))) {
    out.push(rewriteMarkup(html.slice(last, m.index), map), rewriteMarkup(m[1], map), m[2], m[3]);
    last = re.lastIndex;
  }
  out.push(rewriteMarkup(html.slice(last), map));
  html = out.join('');
  const tag = shim(token, c, host, cookies) + (/(^|\.)carvector\.com$/i.test(host) ? HIDE_CARVECTOR : '') + FRAME_BRIDGE.replace('__P__', JSON.stringify(PREFIX + token + '/')).replace('__H__', JSON.stringify(host).replace(/</g, '\\u003c'));
  const head = /<head(\s[^>]*)?>/i;
  return head.test(html) ? html.replace(head, (x) => x + tag) : tag + html;
}

// The auction site's own visitor tracking (Google, Yandex, Facebook). Not needed in our viewer, and when a network
// drops these hosts the page waits on them and never finishes loading, so the search lists never start.
const TRACKERS = /(^|\/\/|\.)(googletagmanager\.com|google-analytics\.com|mc\.yandex\.ru|mc\.yandex\.com|connect\.facebook\.net|doubleclick\.net)/i;
function rewriteMarkup(html, map) {
  html = html.replace(/(<script\b[^>]*?\bsrc\s*=\s*["'])([^"']+)(["'])/gi, (x, a, u, b) => (TRACKERS.test(u) ? a + 'data:text/javascript,' + b : x));
  const q = (v, quote) => quote + (quote === '"' ? v.replace(/"/g, '&quot;') : v.replace(/'/g, '&#39;')) + quote;
  html = html.replace(/(\s(?:href|src|action|poster|data-src|data-href|data-url|formaction)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
    (x, pre, dq, sq) => pre + (dq != null ? q(map(dq), '"') : q(map(sq), "'")));
  html = html.replace(/(\ssrcset\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (x, pre, dq, sq) => {
    const v = (dq != null ? dq : sq).split(',').map((part) => { const t = part.trim().split(/\s+/); t[0] = map(t[0]); return t.join(' '); }).join(', ');
    return pre + q(v, dq != null ? '"' : "'");
  });
  html = html.replace(/(<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*?url=)([^"';]+)/gi, (x, pre, u) => pre + map(u));
  html = rewriteCss(html, map);
  html = html.replace(/\starget\s*=\s*(["']?)_(blank|new|top|parent)\1/gi, ' target="_self"');   // nothing opens a new tab
  html = html.replace(/\s(integrity|nonce)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
  return html;
}

// ---------- shared cache for the auction site's static files ----------
// Images, fonts, scripts and stylesheets are the same for every visitor, so a copy is kept for a few hours
// instead of fetching ~40 files from Japan on every page view. Pages and data (HTML, search results) are never cached.
const STATIC_RE = /\.(png|jpe?g|gif|svg|webp|ico|bmp|cur|woff2?|ttf|otf|eot|css|js)$/i;
const CACHE_TTL = 6 * 60 * 60 * 1000, CACHE_MAX = 60 * 1024 * 1024, CACHE_ITEM = 3 * 1024 * 1024;
const fileCache = new Map();   // key -> { type, buf, at }
let cacheBytes = 0;
function cacheGet(key) {
  const e = fileCache.get(key);
  if (!e) return null;
  if (Date.now() - e.at > CACHE_TTL) { fileCache.delete(key); cacheBytes -= e.buf.length; return null; }
  fileCache.delete(key); fileCache.set(key, e);   // most recently used last
  return e;
}
function cachePut(key, type, buf) {
  if (buf.length > CACHE_ITEM) return;
  const old = fileCache.get(key); if (old) { fileCache.delete(key); cacheBytes -= old.buf.length; }
  fileCache.set(key, { type, buf, at: Date.now() }); cacheBytes += buf.length;
  while (cacheBytes > CACHE_MAX && fileCache.size) { const [k, v] = fileCache.entries().next().value; fileCache.delete(k); cacheBytes -= v.buf.length; }
}

// ---------- the route ----------
router.use((req, res, next) => {
  // The auction page loads its search results into frames of its own. Those frames sit inside the sandboxed page,
  // so our site-wide X-Frame-Options would block them; proxied pages are sandboxed and need no such header.
  res.removeHeader('X-Frame-Options');
  const isolated = onProxyHost(req);
  // With a proxy address configured, proxy pages are only served there.
  if (PROXY_ORIGIN && !isolated && (req.method === 'GET' || req.method === 'HEAD')) return res.redirect(302, PROXY_ORIGIN.origin + req.originalUrl);
  res.set({
    // Main address: opaque origin, no access to this site's storage or sign-in. Proxy address: its own origin, shared by the auction frames.
    'Content-Security-Policy': isolated ? 'sandbox allow-scripts allow-forms allow-downloads allow-same-origin' : 'sandbox allow-scripts allow-forms allow-downloads',
    'Referrer-Policy': isolated ? 'same-origin' : 'no-referrer',   // same-origin only: lets hostGuard route stray requests, never leaks the token
    'X-Robots-Tag': 'noindex',
  });
  // The proxied page runs in a sandbox, so its own background requests arrive from origin "null", often with
  // credentials. Answer them as the auction site would for its own pages (login cookies live on our server, not here).
  const origin = req.get('origin');
  if (origin === 'null') res.set({ 'Access-Control-Allow-Origin': 'null', 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' });
  else res.set('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.set({
      'Access-Control-Allow-Methods': 'GET, POST, HEAD',
      'Access-Control-Allow-Headers': String(req.get('access-control-request-headers') || 'Content-Type, X-Requested-With').slice(0, 500),
      'Access-Control-Max-Age': '600',
    });
    return res.status(204).end();
  }
  next();
});
router.use(require('compression')());   // pages and scripts travel to the visitor compressed
router.use(express.raw({ type: () => true, limit: '5mb' }));

// Errors reported by the proxied page itself, so a blank or stuck page can be diagnosed from the server log. No page content, no passwords.
const logCount = new Map();
router.post(/^\/([a-f0-9]{32,64})\/__log$/, (req, res) => {
  const k = req.params[0], now = Date.now(), e = logCount.get(k) || { t: now, n: 0 };
  if (now - e.t > 60000) { e.t = now; e.n = 0; }
  if (++e.n <= 15 && Buffer.isBuffer(req.body)) note('page', req.body.toString('utf8'));
  logCount.set(k, e); if (logCount.size > 500) logCount.delete(logCount.keys().next().value);
  res.status(204).end();
});

// "Start a fresh session": forget this visitor's saved auction-site cookies (signs them out of the viewer).
router.post(/^\/([a-f0-9]{32,64})\/__reset$/, async (req, res) => {
  const token = req.params[0];
  jars.delete(token);
  try { await db.query('DELETE FROM live_jar WHERE token = $1', [token]); } catch (_e) { /* ignore */ }
  res.status(204).end();
});

// Cookies the page sets with its own scripts (document.cookie). The sandboxed page cannot keep them, so they are saved in
// the visitor's jar here and sent with the next request, like a normal browser would.
router.post(/^\/([a-f0-9]{32,64})\/__cookie\/([^/]+)$/, async (req, res) => {
  try {
    const token = req.params[0], host = String(req.params[1]).toLowerCase();
    const c = await config();
    if (!c.enabled || !allowed(c, host) || !Buffer.isBuffer(req.body)) return res.status(204).end();
    const line = req.body.toString('utf8').slice(0, 4096);
    const entry = await loadJar(token);
    if (storeCookies(entry, host, [line])) await saveJar(token, entry);
  } catch (_e) { /* ignore */ }
  res.status(204).end();
});

router.all(/^\/([a-f0-9]{32,64})\/([^/]+)(\/.*)?$/, async (req, res) => {
  const token = req.params[0], host = String(req.params[1]).toLowerCase(), rest = req.params[2] || '/';
  try {
    if (!TOKEN_RE.test(token)) return res.status(400).type('text').send('Bad request');
    const c = await config();
    if (!c.enabled) return res.status(404).type('text').send('Not found');
    const ok = allowed(c, host);
    if (!ok) return res.status(403).type('text').send('This address is not available here.');
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return res.status(405).type('text').send('Method not allowed');
    if (ok.checkIp && !(await publicHost(host))) return res.status(403).type('text').send('This address is not available here.');

    const qIndex = req.originalUrl.indexOf('?');
    const query = qIndex >= 0 ? req.originalUrl.slice(qIndex) : '';
    const target = ok.scheme + '://' + host + rest + query;
    const entry = await loadJar(token);
    const headers = {
      'user-agent': UA, 'accept': req.get('accept') || '*/*', 'accept-language': req.get('accept-language') || 'en',
      'referer': ok.scheme + '://' + host + '/',
    };
    // Visitors without their own Carvector login borrow the shared, view-only company session.
    let lent = null;
    if (c.autoLogin && host === SHARED_HOST && !hasOwnLogin(entry)) {
      const se = await sharedEntry(c);
      if (se) {
        if (SHARED_BLOCK.test(decodeURIComponent((rest + query).replace(/%(?![0-9a-f]{2})/gi, '')))) {
          note('shared blocked', host + (rest + query).slice(0, 120));
          return res.status(403).type('html').send('<!doctype html><meta charset=utf-8><body style="font:15px/1.5 sans-serif;padding:24px;color:#333">' +
            '<p><b>Not available in this viewer.</b> Bidding and account pages need your own login.</p><p><a href="javascript:history.back()">Go back</a></p></body>');
        }
        lent = Object.values(se.jar).filter((x) => x.n === 'ajuser').map((x) => x.n + '=' + x.v).join('; ');
      }
    }
    const ck = [cookieHeader(entry, host), lent].filter(Boolean).join('; '); if (ck) headers.cookie = ck;
    if (req.method === 'POST') {
      headers.origin = ok.scheme + '://' + host;
      if (req.get('content-type')) headers['content-type'] = req.get('content-type');
    }
    if (req.get('x-requested-with')) headers['x-requested-with'] = req.get('x-requested-with');
    if (req.get('range')) headers.range = req.get('range');

    const cacheKey = req.method === 'GET' && !req.get('range') && STATIC_RE.test(rest.split('?')[0]) ? host + rest + query : null;
    const hit = cacheKey && cacheGet(cacheKey);
    if (hit) {
      res.set({ 'Content-Type': hit.type, 'X-Proxy-Cache': 'hit' });
      if (/text\/css/i.test(hit.type)) { res.set('Cache-Control', 'private, max-age=3600'); return res.send(rewriteCss(hit.buf.toString('utf8'), mapper(token, c, target))); }
      res.set('Cache-Control', 'private, max-age=86400');
      return res.send(hit.buf);
    }

    const up = await fetch(target, {
      method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(25000),
      body: req.method === 'POST' && Buffer.isBuffer(req.body) && req.body.length ? req.body : undefined,
    });
    // A borrowed session never ends up in the visitor's own jar (they keep using it only while it is lent).
    const setCk = (up.headers.getSetCookie ? up.headers.getSetCookie() : []).filter((l) => !(lent && /^\s*ajuser=/i.test(l)));
    if (storeCookies(entry, host, setCk)) await saveJar(token, entry);

    if (up.status >= 400) note('upstream', up.status + ' ' + req.method + ' ' + host + rest.split('?')[0].slice(0, 120));
    const map = mapper(token, c, target);
    res.status(up.status);
    if (up.status >= 300 && up.status < 400 && up.headers.get('location')) {
      res.set('Location', map(up.headers.get('location')));
      return res.end();
    }
    const type = up.headers.get('content-type') || 'application/octet-stream';
    for (const h of ['content-disposition', 'last-modified', 'content-range', 'accept-ranges']) if (up.headers.get(h)) res.set(h, up.headers.get(h));
    res.set('Content-Type', type);
    if (req.method === 'HEAD') return res.end();
    const len = parseInt(up.headers.get('content-length') || '0', 10);
    if (len > MAX_BODY) return res.status(502).type('text').send('Too large');
    const buf = Buffer.from(await up.arrayBuffer());
    if (buf.length > MAX_BODY) return res.status(502).type('text').send('Too large');
    // Shared only when it is really a static file: no cookies set, not marked private, and served as a plain file
    // (ETag or Last-Modified). Scripts that the auction site builds per visitor have none of those and stay private.
    const upCc = up.headers.get('cache-control') || '';
    const shareable = cacheKey && up.status === 200 && !(up.headers.getSetCookie ? up.headers.getSetCookie() : []).length
      && !/private|no-store|no-cache/i.test(upCc) && !/cookie|\*/i.test(up.headers.get('vary') || '')
      && !!(up.headers.get('etag') || up.headers.get('last-modified'))
      && /^(image\/|font\/|text\/css|application\/(javascript|x-javascript|font|vnd\.ms-fontobject|octet-stream)|text\/javascript)/i.test(type);
    if (/text\/(html|css)/i.test(type)) {
      const cs = (/charset\s*=\s*["']?([\w-]+)/i.exec(type) || [])[1] || (/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(buf.slice(0, 2048).toString('latin1')) || [])[1] || 'utf-8';
      let text;
      try { text = new TextDecoder(cs).decode(buf); } catch (_e) { text = buf.toString('utf8'); }
      res.set('Content-Type', type.split(';')[0] + '; charset=utf-8');
      // Shared session: never show the company's account name, and hide its account menu.
      if (lent && process.env.LIVE_LOGIN_USER) text = text.split(process.env.LIVE_LOGIN_USER).join('Direct Auto');
      if (/html/i.test(type)) {
        res.set('Cache-Control', 'no-store');
        let html = rewriteHtml(text.replace(/(<meta[^>]+charset\s*=\s*["']?)[\w-]+/i, '$1utf-8'), token, c, host, target, cookieHeader(entry, host, true));
        if (lent) html = html.replace(/<\/head>/i, '<style>td.aj_navi_guest,#login_user{visibility:hidden!important}</style></head>');
        return res.send(html);
      }
      if (shareable) cachePut(cacheKey, type.split(';')[0] + '; charset=utf-8', Buffer.from(text, 'utf8'));
      res.set('Cache-Control', 'private, max-age=3600');
      return res.send(rewriteCss(text, map));
    }
    if (shareable) { cachePut(cacheKey, type, buf); res.set('Cache-Control', 'private, max-age=86400'); return res.send(buf); }
    res.set('Cache-Control', up.headers.get('cache-control') && /no-store|private/i.test(up.headers.get('cache-control')) ? 'no-store' : 'private, max-age=300');
    return res.send(buf);
  } catch (e) {
    note('failed', req.method + ' ' + host + rest.split('?')[0].slice(0, 120) + ' - ' + (e && e.message || e));
    return res.status(502).type('text').send('The auction site did not answer. Press Reload and try again.');
  }
});
router.use((_req, res) => res.status(404).type('text').send('Not found'));

// Admin check: fetch the Live auction link from this server and say what came back (blocked? challenge page? fine?).
async function probe() {
  const c = await config();
  const o = await settings.overrides();
  const link = o.liveAuctionUrl || process.env.LIVE_AUCTION_URL || 'https://jpcenter.ru/on?classic';
  const out = { link, enabled: c.enabled };
  let u;
  try { u = new URL(link); } catch (_e) { out.problem = 'The Live auction link is not a valid web address.'; return out; }
  const ok = allowed(c, u.host);
  if (!ok) { out.problem = 'This address is not allowed by the proxy.'; return out; }
  const t0 = Date.now();
  try {
    const r = await fetch(link, { headers: { 'user-agent': UA, accept: 'text/html,*/*', 'accept-language': 'en' }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const body = Buffer.from(await r.arrayBuffer()).toString('utf8');
    out.status = r.status; out.ms = Date.now() - t0; out.bytes = body.length;
    out.contentType = r.headers.get('content-type') || '';
    out.redirect = r.headers.get('location') || '';
    out.cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).length;
    out.frameBlock = r.headers.get('x-frame-options') || (/frame-ancestors/i.test(r.headers.get('content-security-policy') || '') ? 'CSP frame-ancestors' : '');
    out.title = ((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body) || [])[1] || '').trim().slice(0, 120);
    out.blocked = /just a moment|checking your browser|attention required|cf-chl|captcha|ddos-guard|access denied|enable javascript and cookies/i.test(body.slice(0, 20000));
    out.looksEmpty = body.length < 800;
  } catch (e) { out.problem = 'Our server could not reach the site: ' + (e && e.cause && e.cause.code || e.message || e); }
  return out;
}

// Forget logins that have not been used for 60 days.
async function cleanup() { try { await db.query("DELETE FROM live_jar WHERE updated_at < now() - interval '60 days'"); } catch (_e) { /* ignore */ } }

module.exports = router;
module.exports.cleanup = cleanup;
module.exports.probe = probe;
module.exports.sharedStatus = async () => {
  const c = await config();
  const user = process.env.LIVE_LOGIN_USER || '';
  if (c.autoLogin && !shared.entry) await sharedEntry(c);
  return { configured: !!(user && process.env.LIVE_LOGIN_PASS), on: c.autoLogin, user: user.replace(/^(.{2}).*(@.*)$/, '$1***$2'),
    ok: !!shared.entry, since: shared.at || null, error: shared.error || '' };
};
module.exports.events = () => events.slice().reverse();
module.exports.hostGuard = hostGuard;
