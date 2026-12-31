// Builds the Chinese catalogs for the claude-zh-cn plugin from local sources.
//   node build-assets.mjs [--ion <ion-dist.asar>] [--resources <ClaudeDesktopZhCnInstaller/resources>]
// Sources:
//   frontend-zh-CN.json   (primary)      dynamic-zh-CN.json
//   Claude-Chinese-Patch/zh-CN.json (fills ids missing from the primary)
//   ion-dist.asar -> i18n/frame-shell/ja-JP.json (key set for the frame-shell catalog)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, def) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; }
const LOCAL = process.env.LOCALAPPDATA;
const resources = arg('--resources', path.join(LOCAL, 'ClaudeDesktopZhCnInstaller', 'resources'));
const patchDir = arg('--patch', path.join(LOCAL, 'Claude-Chinese-Patch'));
const ion = arg('--ion', 'C:/Program Files/WindowsApps/Claude_20.10192.1.0_x64__pzs8sxrjxfjjc/app/resources/ion-dist.asar');
const assets = path.join(here, 'assets');
fs.mkdirSync(assets, { recursive: true });

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const frontZh = readJson(path.join(resources, 'frontend-zh-CN.json'));
const patchZh = readJson(path.join(patchDir, 'zh-CN.json'));
const dynamicZh = readJson(path.join(resources, 'dynamic-zh-CN.json'));
const merged = Object.assign({}, patchZh, frontZh); // frontend-zh-CN wins where both exist
// The primary dictionary kept the English word "Artifact(s)" for a few ids; use the Chinese term.
for (const k of Object.keys(frontZh)) {
  const v = frontZh[k];
  if (typeof v === 'string' && /^Artifacts?$/i.test(v.trim())) merged[k] = '制品';
}

function readAsarEntry(file, want) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const headerSize = head.readUInt32LE(4), jsonLen = head.readUInt32LE(12);
    const j = Buffer.alloc(jsonLen);
    fs.readSync(fd, j, 0, jsonLen, 16);
    const hdr = JSON.parse(j.toString('utf8'));
    let e = hdr;
    for (const part of want.split('/')) e = e.files[part];
    if (!e || e.offset === undefined) throw new Error('entry not found: ' + want);
    const buf = Buffer.alloc(e.size);
    fs.readSync(fd, buf, 0, e.size, 8 + headerSize + Number(e.offset));
    return buf;
  } finally { fs.closeSync(fd); }
}

const frameKeys = Object.keys(readJson0(readAsarEntry(ion, 'i18n/frame-shell/ja-JP.json')));
function readJson0(buf) { return JSON.parse(buf.toString('utf8')); }
const frameZh = {};
for (const k of frameKeys) if (Object.prototype.hasOwnProperty.call(merged, k)) frameZh[k] = merged[k];

const out = {
  'i18n-zh-Hans.json': merged,
  'i18n-dynamic-zh-Hans.json': dynamicZh,
  'i18n-frame-shell-zh-Hans.json': frameZh,
};
for (const [name, obj] of Object.entries(out)) {
  fs.writeFileSync(path.join(assets, name), JSON.stringify(obj));
  console.log(name, Object.keys(obj).length, 'keys', fs.statSync(path.join(assets, name)).size, 'bytes');
}
