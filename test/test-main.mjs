// Unit tests for claude-zh-cn — run with: node test/test-main.mjs
// Fixtures (index.html / a JS chunk with the locale whitelist) are read from the
// locally installed Claude Desktop MSIX (ion-dist.asar); set CLAUDE_ION_DIST to override.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const main = require(path.join(root, 'main.cjs'));
const I = main._internals;

let failed = 0;
function check(name, cond) { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) failed++; }

function findIonDist() {
  const cands = [process.env.CLAUDE_ION_DIST,
    'C:/Program Files/WindowsApps/Claude_20.10192.1.0_x64__pzs8sxrjxfjjc/app/resources/ion-dist.asar'];
  try {
    const base = 'C:/Program Files/WindowsApps';
    for (const d of fs.readdirSync(base)) if (/^Claude_/i.test(d)) cands.push(path.join(base, d, 'app', 'resources', 'ion-dist.asar'));
  } catch { /* listing WindowsApps may need admin; the candidates above still work */ }
  return cands.find((p) => p && fs.existsSync(p)) || null;
}

function openAsar(file) {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0);
  const headerSize = head.readUInt32LE(4), jsonLen = head.readUInt32LE(12);
  const j = Buffer.alloc(jsonLen); fs.readSync(fd, j, 0, jsonLen, 16);
  const hdr = JSON.parse(j.toString('utf8'));
  const dataStart = 8 + headerSize;
  const entries = [];
  (function walk(n, p) {
    for (const [k, v] of Object.entries(n.files || {})) {
      const np = p ? p + '/' + k : k;
      if (v.files) walk(v, np); else if (v.offset !== undefined) entries.push([np, v]);
    }
  })(hdr, '');
  const read = (name) => {
    const e = entries.find(([n]) => n === name)?.[1];
    if (!e) return null;
    const b = Buffer.alloc(e.size); fs.readSync(fd, b, 0, e.size, dataStart + Number(e.offset)); return b;
  };
  return { entries, read };
}

const ANCHOR = '"en-US","de-DE","fr-FR","ko-KR","ja-JP"';
let html = null, js = null;
const ionPath = findIonDist();
if (ionPath) {
  const ion = openAsar(ionPath);
  html = ion.read('index.html')?.toString('utf8') ?? null;
  for (const [n, e] of ion.entries) {
    if (!/^assets\/v1\/.*\.js$/.test(n) || e.size > 4e6) continue;
    const t = ion.read(n).toString('utf8');
    if (t.includes(ANCHOR) && t.includes(I.BASE_LIST)) { js = t; break; }
  }
  console.log('fixture: ' + ionPath + ' (html=' + !!html + ', js=' + !!js + ')');
} else {
  console.log('SKIP fixture tests: ion-dist.asar not found (set CLAUDE_ION_DIST)');
}

const syntheticHtml = '<html><head><meta charset="UTF-8"><meta name="i18n-catalogs" data-i18n-catalogs="x">' +
  '</head><body><script>var e=' + I.BASE_LIST + ';</script></body></html>';

// --- patchLocaleList ---------------------------------------------------------
const jsSample = js || ('var Nh=' + I.BASE_LIST + ';function x(){}');
check('js sample has the base list', jsSample.split(I.BASE_LIST).length - 1 >= 1);
const jsPatched = I.patchLocaleList(jsSample);
check('js: base list replaced by zh-Hans list', jsPatched.includes(I.ZH_LIST) && !jsPatched.includes(I.BASE_LIST));
check('js patch is idempotent', I.patchLocaleList(jsPatched) === jsPatched);

// --- patchHtml -----------------------------------------------------------------
const htmlSample = html || syntheticHtml;
const htmlPatched = I.patchHtml(htmlSample);
check('html: no bare base list remains', !htmlPatched.includes(I.BASE_LIST));
check('html: all base lists get zh-Hans', htmlPatched.split('"id-ID","zh-Hans"]').length - 1 === htmlSample.split(I.BASE_LIST).length - 1);
check('html: locale script injected', htmlPatched.includes(I.LOCALE_KEY) && htmlPatched.includes('setItem("spa:locale",t)'));
check('html: script sits right after <meta charset>', /<meta charset="UTF-8"><script>\(function\(\)\{try\{var k="__liteloadercc_zh_locale__"/.test(htmlPatched));
check('html patch is idempotent', I.patchHtml(htmlPatched) === htmlPatched);
check('html without i18n markers: whitelist only, no script',
  !I.patchHtml('<html><head><meta charset="utf-8"></head><body>hi</body></html>').includes(I.LOCALE_KEY));

// --- catalogs ----------------------------------------------------------------
const cats = I.createCatalogs(path.join(root, 'assets'));
check('three catalogs loaded', Object.keys(cats).length === 3);
check('base catalog parses', JSON.parse(cats['/i18n/zh-Hans.json'].toString('utf8')) !== null);
check('missing dir gives no catalogs', Object.keys(I.createCatalogs(path.join(root, 'nope'))).length === 0);

// --- rewriteResponse ---------------------------------------------------------
const counters = { requests: 0, rewritten: 0, catalogHits: 0, errors: 0 };
const req = (u) => ({ url: u });
const htmlRes = () => new Response(htmlSample, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(htmlSample)) } });

let r = await I.rewriteResponse(req('app://localhost/i18n/zh-Hans.json'), htmlRes(), cats, counters);
check('catalog path -> 200 json', r.status === 200 && /application\/json/.test(r.headers.get('content-type')));
check('catalog body equals asset', (await r.text()) === cats['/i18n/zh-Hans.json'].toString('utf8'));

r = await I.rewriteResponse(req('app://localhost/epitaxy/local_x/i18n/zh-Hans.json'), htmlRes(), cats, counters);
check('prefixed path is not treated as a catalog (serves the html)', /text\/html/.test(r.headers.get('content-type')));

r = await I.rewriteResponse(req('app://localhost/i18n/dynamic/zh-Hans.json'), htmlRes(), cats, counters);
check('dynamic catalog served', (await r.text()) === cats['/i18n/dynamic/zh-Hans.json'].toString('utf8'));
r = await I.rewriteResponse(req('claude-ui://bundle/i18n/frame-shell/zh-Hans.json'), htmlRes(), cats, counters);
check('frame-shell catalog served over claude-ui', (await r.text()) === cats['/i18n/frame-shell/zh-Hans.json'].toString('utf8'));

r = await I.rewriteResponse(req('app://localhost/'), htmlRes(), cats, counters);
let body = await r.text();
check('html rewritten', body.includes('"id-ID","zh-Hans"]') && body.includes(I.LOCALE_KEY));
check('content-length header dropped', !r.headers.has('content-length'));
check('content-type kept', /text\/html/.test(r.headers.get('content-type')));

r = await I.rewriteResponse(req('claude-ui://bundle/assets/v1/chunk.js'), new Response(jsSample, { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8' } }), cats, counters);
check('js rewritten via claude-ui scheme', (await r.text()).includes('"id-ID","zh-Hans"]'));

const untouched = new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
r = await I.rewriteResponse(req('app://localhost/api/x.json'), untouched, cats, counters);
check('json response returned untouched (same object)', r === untouched);

const httpsRes = new Response('x', { status: 200, headers: { 'content-type': 'text/html' } });
r = await I.rewriteResponse(req('https://claude.ai/i18n/zh-Hans.json'), httpsRes, cats, counters);
check('https scheme untouched (same object)', r === httpsRes);

const notMod = new Response(null, { status: 304 });
r = await I.rewriteResponse(req('app://localhost/'), notMod, cats, counters);
check('304 returned untouched', r === notMod);

const broken = { status: 200, headers: new Headers({ 'content-type': 'text/html' }), body: {}, text: async () => { throw new Error('boom'); } };
r = await I.rewriteResponse(req('app://localhost/'), broken, cats, counters);
check('text() failure falls back to the original response', r === broken);

r = await I.rewriteResponse(req('app://localhost/'), htmlRes(), {}, counters);
check('empty catalog map still patches html', (await r.text()).includes(I.LOCALE_KEY));

// --- plugin entry with a mocked electron ---------------------------------------
class FakeProtocol {
  constructor() { this.registered = new Map(); }
  handle(scheme, handler) { this.registered.set(scheme, handler); return Promise.resolve(); }
}
const readyCbs = [];
const fakeElectron = {
  app: {
    isReady: () => false,
    once: (ev, cb) => { if (ev === 'ready') readyCbs.push(cb); },
    whenReady: () => new Promise(() => {}),
  },
  session: { defaultSession: { protocol: new FakeProtocol() } },
};
const origHandleRef = FakeProtocol.prototype.handle;
const logged = [];
const rpc = new Map();
const ctx = { dir: root, log: (m) => logged.push(String(m)), rpc: { handle: (m, fn) => rpc.set(m, fn) } };
main(ctx, { electron: fakeElectron });
const proto = fakeElectron.session.defaultSession.protocol;
check('handle not patched before ready', FakeProtocol.prototype.handle === origHandleRef);
readyCbs.forEach((cb) => cb());
check('handle patched on ready', FakeProtocol.prototype.handle !== origHandleRef);
check('status rpc answers', rpc.has('status') && JSON.parse(JSON.stringify(rpc.get('status')())).catalogs['/i18n/zh-Hans.json'] > 1000);

proto.handle('app', async () => htmlRes());
proto.handle('https', async () => new Response('external', { status: 200, headers: { 'content-type': 'text/html' } }));
const appHandler = proto.registered.get('app');
const httpsHandler = proto.registered.get('https');
let out = await appHandler({ url: 'app://localhost/' });
check('wrapped app handler rewrites html', (await out.text()).includes(I.LOCALE_KEY));
out = await httpsHandler({ url: 'https://claude.ai/' });
check('wrapped https handler passes through', (await out.text()) === 'external');
out = await proto.registered.get('app')({ url: 'app://localhost/i18n/zh-Hans.json' });
check('wrapped app handler serves zh catalog', /application\/json/.test(out.headers.get('content-type')));
check('second install is a no-op (flag)', (() => { const before = proto.handle; main(ctx, { electron: fakeElectron }); return before === proto.handle; })());
check('patch logged', logged.some((l) => l.includes('protocol.handle patched')));

console.log(failed === 0 ? '\nALL PASSED' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
