'use strict';
// claude-zh-cn — LiteLoaderCC plugin for Claude Desktop (3P mode).
//
// Makes the 3P frontend (ion-dist, served over the app:// protocol) load our
// Simplified Chinese catalogs: the locale whitelist arrays get "zh-Hans"
// appended, index.html gets a tiny script that pins localStorage["spa:locale"],
// and /i18n/zh-Hans.json (+ dynamic / frame-shell) is answered from assets/.
// Nothing on disk is modified: Electron's protocol.handle is wrapped in memory.
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_ID = 'claude-zh-cn';
const BASE_LIST = '["en-US","de-DE","fr-FR","ko-KR","ja-JP","es-419","es-ES","it-IT","hi-IN","pt-BR","id-ID"]';
const ZH_LIST = BASE_LIST.slice(0, -1) + ',"zh-Hans"]';
const LOCALE_KEY = '__liteloadercc_zh_locale__';
const LOCALE_STAMP = 'zh-Hans:v1';
const LOCALE_SCRIPT = '<script>' +
  '(function(){try{var k="' + LOCALE_KEY + '",t="zh-Hans",s="' + LOCALE_STAMP + '",c=localStorage.getItem("spa:locale");' +
  'if(localStorage.getItem(k)!==s||!c||(c!==t&&(c==="zh-CN"||c==="zh-TW"||c==="zh-HK"||c==="zh-Hans"||c==="zh-Hant"))){' +
  'localStorage.setItem(k,s);localStorage.setItem("spa:locale",t);localStorage.removeItem("spa:locale-source")}}catch(e){}})();' +
  '</script>';

const CATALOG_FILES = {
  '/i18n/zh-Hans.json': 'i18n-zh-Hans.json',
  '/i18n/dynamic/zh-Hans.json': 'i18n-dynamic-zh-Hans.json',
  '/i18n/frame-shell/zh-Hans.json': 'i18n-frame-shell-zh-Hans.json',
};

function patchLocaleList(text) {
  if (typeof text !== 'string') return text;
  if (!text.includes('"en-US","de-DE","fr-FR","ko-KR","ja-JP"')) return text;
  return text.split(BASE_LIST).join(ZH_LIST);
}

function injectLocaleScript(html) {
  if (typeof html !== 'string' || html.includes(LOCALE_KEY)) return html;
  const m = /<meta\b[^>]*charset\s*=[^>]*>/i.exec(html);
  if (m) {
    const pos = m.index + m[0].length;
    return html.slice(0, pos) + LOCALE_SCRIPT + html.slice(pos);
  }
  return LOCALE_SCRIPT + html;
}

function patchHtml(html) {
  if (typeof html !== 'string') return html;
  let out = patchLocaleList(html);
  if (out.includes('data-i18n-catalogs') || out.includes('spa:locale')) out = injectLocaleScript(out);
  return out;
}

/** Reads the catalogs that exist in assetsDir; missing files are simply left out. */
function createCatalogs(assetsDir) {
  const map = Object.create(null);
  for (const [route, file] of Object.entries(CATALOG_FILES)) {
    try {
      const buf = fs.readFileSync(path.join(assetsDir, file));
      JSON.parse(buf.toString('utf8')); // reject damaged files early
      map[route] = buf;
    } catch { /* leave this catalog out */ }
  }
  return map;
}

function jsonResponse(buf) {
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function rebuildResponse(text, orig) {
  const headers = new Headers();
  orig.headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k === 'content-length' || k === 'content-encoding') return;
    headers.set(key, value);
  });
  return new Response(text, { status: orig.status, statusText: orig.statusText, headers });
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

/**
 * Returns the (possibly rewritten) response for one protocol request.
 * `catalogs` maps pathname -> Buffer; `counters` is a mutable stats object.
 */
async function rewriteResponse(request, response, catalogs, counters) {
  try {
    if (!response) return response;
    let url;
    try { url = new URL(request.url); } catch { return response; }
    if (url.protocol !== 'app:' && url.protocol !== 'claude-ui:') return response;
    if (counters) counters.requests = (counters.requests || 0) + 1;

    const cat = catalogs && catalogs[url.pathname];
    if (cat) {
      if (counters) {
        counters.catalogHits = (counters.catalogHits || 0) + 1;
        counters.rewritten = (counters.rewritten || 0) + 1;
      }
      return jsonResponse(cat);
    }

    const ct = String((response.headers && response.headers.get && response.headers.get('content-type')) || '').toLowerCase();
    const isHtml = ct.includes('text/html');
    const isJs = /javascript|ecmascript/.test(ct);
    if (!isHtml && !isJs) return response;
    if (!response.body || NULL_BODY_STATUS.has(response.status)) return response;

    let text;
    try { text = await response.text(); } catch { return response; }
    const out = isHtml ? patchHtml(text) : patchLocaleList(text);
    if (out !== text && counters) counters.rewritten = (counters.rewritten || 0) + 1;
    return rebuildResponse(out, response);
  } catch (err) {
    if (counters) counters.errors = (counters.errors || 0) + 1;
    return response;
  }
}

function countKeys(buf) {
  try { return Object.keys(JSON.parse(buf.toString('utf8'))).length; } catch { return 0; }
}

function patchProtocol(electron, log, catalogs, state) {
  const session = electron && electron.session;
  if (!session || !session.defaultSession) throw new Error('session.defaultSession unavailable');
  const proto = session.defaultSession.protocol;
  let owner = proto;
  while (owner && !Object.prototype.hasOwnProperty.call(owner, 'handle')) owner = Object.getPrototypeOf(owner);
  if (!owner) throw new Error('protocol.handle not found');
  if (owner.__claudeZhCnPatched) { state.patched = true; return; }
  const origHandle = owner.handle;
  owner.handle = function (scheme, handler) {
    if (typeof handler !== 'function') return origHandle.call(this, scheme, handler);
    const wrapped = async (request) => {
      const response = await handler(request);
      return rewriteResponse(request, response, catalogs, state.counters);
    };
    return origHandle.call(this, scheme, wrapped);
  };
  owner.__claudeZhCnPatched = true;
  state.patched = true;
  try { log('protocol.handle patched'); } catch { /* ignore */ }
}

/** Plugin entry: called by the plugin host while the app is starting. */
function install(ctx, deps) {
  const state = {
    counters: { requests: 0, rewritten: 0, catalogHits: 0, errors: 0 },
    catalogKeys: {},
    patched: false,
  };
  const log = (msg) => { try { ctx.log(String(msg)); } catch { /* ignore */ } };

  let catalogs = Object.create(null);
  try {
    catalogs = createCatalogs(path.join(ctx.dir, 'assets'));
    for (const [route, buf] of Object.entries(catalogs)) state.catalogKeys[route] = countKeys(buf);
    const missing = Object.keys(CATALOG_FILES).filter((r) => !catalogs[r]);
    if (missing.length) log('catalogs missing: ' + missing.join(', '));
    log('catalogs loaded: ' + Object.keys(catalogs).length + ' file(s)');
  } catch (err) {
    log('catalog load failed: ' + (err && err.stack || err));
  }

  let electron = deps && deps.electron;
  if (!electron) { try { electron = require('electron'); } catch (err) { electron = null; } }

  try {
    ctx.rpc.handle('status', () => ({
      id: PLUGIN_ID,
      patched: state.patched,
      catalogs: state.catalogKeys,
      counters: state.counters,
    }));
  } catch (err) { log('rpc status registration failed: ' + err); }

  if (!electron || !electron.app) { log('electron unavailable; plugin idle'); return; }
  const app = electron.app;
  const start = () => {
    if (state.patched) return;
    try { patchProtocol(electron, log, catalogs, state); }
    catch (err) { log('protocol patch failed: ' + (err && err.stack || err)); }
  };
  if (typeof app.isReady === 'function' && app.isReady()) { start(); return; }
  try { app.once('ready', start); } catch { /* ignore */ }
  try { app.whenReady().then(start).catch((err) => log('whenReady failed: ' + err)); } catch { /* ignore */ }
}

module.exports = install;
module.exports._internals = {
  PLUGIN_ID, BASE_LIST, ZH_LIST, LOCALE_KEY, LOCALE_SCRIPT, CATALOG_FILES,
  patchLocaleList, injectLocaleScript, patchHtml, createCatalogs,
  rewriteResponse, rebuildResponse, patchProtocol,
};
