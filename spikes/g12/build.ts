// G12 spike: turns a G11 store into a static site below a sub-path, answered by a bootstrap dispatcher or a
// Service Worker. `node spikes/g12/build.ts <13|14> <dispatch|sw> [--base /demo/] [--out .cache/g12/<mode>]`
// Layout: <out>/<base>/<major>/_assets/… real files, <major>/typo3/<path>/index.html stubs for every recorded document,
// <major>/_replay/index.json + bodies, _g12/*.js shared scripts, sw.js at the base (scope = base).
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { keyOf } from './key.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { base: { type: 'string', default: '/demo/' }, out: { type: 'string' } },
});
const major = positionals[0] ?? '14';
const mode = positionals[1] ?? 'dispatch';
if (!/^1[34]$/.test(major) || !/^(dispatch|sw|hybrid)$/.test(mode)) {
  throw new Error('usage: build.ts <13|14> <dispatch|sw|hybrid>');
}
// hybrid: the worker when the browser allows one, the dispatcher otherwise (needs the dispatcher's label files)
const dispatcher = mode !== 'sw';
const base = values.base ?? '/demo/';
const root = join(import.meta.dirname, '..', '..', '.cache', 'g12', mode);
const out = values.out ?? root;
const site = join(out, base);
const rec = join(import.meta.dirname, '..', 'g11', `rec-v${major}`, 'store');

interface Entry {
  method: string;
  url: string;
  bodyHash: string;
  status: number;
  headers: Record<string, string>;
  file: string | null;
}
const entries = JSON.parse(readFileSync(join(rec, 'index.json'), 'utf8')) as Entry[];
const prefix = `${base}${major}/`;

/** Root-relative and absolute backend URLs → below `<base><major>/`, also in JSON-escaped form. */
function rewrite(text: string): string {
  const escaped = prefix.replaceAll('/', '\\/');
  return text
    .replace(/http:\/\/127\.0\.0\.1:182\d\d(?=\/)/g, '')
    .replace(/http:\\\/\\\/127\.0\.0\.1:182\d\d(?=\\\/)/g, '')
    .replace(/(?<=^|["'(=\s,;]|\\u0022|&quot;)\/(?=typo3(?:[/?"'\s]|$)|(?:_assets(?:_install)?|fileadmin|typo3temp)\/)/g, prefix)
    .replace(/(?<="|&quot;|\\u0022)\\\/(?=typo3\\\/|(?:_assets(?:_install)?|fileadmin|typo3temp)\\\/)/g, escaped);
}

const stub = (kind: string) =>
  `<!doctype html><meta charset="utf-8"><title>TYPO3</title><script src="${base}_g12/stub.js" data-base="${base}" data-major="${major}" data-mode="${mode}" data-kind="${kind}"></script>\n`;
const head = `<script src="${base}_g12/boot.js" data-base="${base}" data-major="${major}" data-mode="${mode}"></script>`;

rmSync(join(site, major), { recursive: true, force: true });
mkdirSync(join(site, major, '_replay'), { recursive: true });
// Every public resource of the instance, not only the recorded ones (lazy imports, cached loads): P13b's sync
const instance = join(import.meta.dirname, '..', '..', '.cache', 'g11', `v${major}`, 'public');
for (const dir of ['_assets', '_assets_install', 'fileadmin', 'typo3temp']) {
  if (!existsSync(join(instance, dir))) continue;
  // `_assets/<hash>` are symlinks to `Resources/Public`: copy the targets (static hosts don't follow links)
  for (const name of readdirSync(join(instance, dir))) {
    cpSync(realpathSync(join(instance, dir, name)), join(site, major, dir, name), { recursive: true });
  }
}
// dispatch: core imports label domains (`~labels/…`) as modules; a static host only serves them as JS with an extension
const labels: Record<string, string> = {};
const index: Record<string, [string | null, number, string, string?]> = {};
const documents = new Set<string>();
let assets = 0;
let bytes = 0;
for (const entry of entries) {
  const url = new URL(entry.url);
  const type = entry.headers['content-type'] ?? 'application/octet-stream';
  const body = entry.file ? readFileSync(join(rec, 'bodies', entry.file)) : null;
  // Assets: real files at their path (a static host ignores the query; asset paths are unique)
  if (/^\/_assets(_install)?\//.test(url.pathname)) {
    if (entry.method !== 'GET' || entry.status !== 200 || body === null) continue;
    const file = join(site, major, decodeURIComponent(url.pathname));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    assets++;
    continue;
  }
  const key = keyOf(entry.method, url.pathname, url.search, '');
  const label = /^\/typo3\/language\/domain\/[^/]+\/[^/]+\/([^/]+)$/.exec(url.pathname);
  if (dispatcher && label && body && entry.status === 200) {
    const file = join(site, major, `${url.pathname}.js`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    labels[`~labels/${label[1]}`] = `${prefix}${url.pathname.slice(1)}.js`;
  }
  let stored: Buffer | null = body;
  if (body && /html|json/.test(type)) {
    let text = rewrite(body.toString('utf8'));
    if (type.includes('html')) text = text.replace(/<head([^>]*)>/i, (tag) => `${tag}${head}`);
    stored = Buffer.from(text, 'utf8');
  }
  let file: string | null = null;
  if (stored) {
    file = `${createHash('sha1').update(key).digest('hex')}.bin`;
    writeFileSync(join(site, major, '_replay', file), stored);
    bytes += stored.length;
  }
  const location = entry.headers.location ? rewrite(entry.headers.location) : undefined;
  index[key] = location ? [file, entry.status, type, location] : [file, entry.status, type];
  if (entry.method === 'GET' && type.includes('html') && url.pathname.startsWith('/typo3')) documents.add(url.pathname);
}
// dispatch: explicit import map entries per recorded label domain (more specific than `~labels/`)
if (dispatcher) {
  for (const [file, , type] of Object.values(index)) {
    if (!file || !type.includes('html')) continue;
    const path = join(site, major, '_replay', file);
    const html = readFileSync(path, 'utf8').replace(
      /(<script type="importmap"[^>]*>)(.*?)(<\/script>)/s,
      (_match, open: string, json: string, close: string) => {
        const map = JSON.parse(json) as { imports: Record<string, string> };
        Object.assign(map.imports, labels);
        return open + JSON.stringify(map) + close;
      },
    );
    writeFileSync(path, html);
  }
}
writeFileSync(join(site, major, '_replay', 'index.json'), JSON.stringify(index));

// A stub at every document path: cold deep links and (dispatch) every navigation land there
for (const path of documents) {
  const dir = join(site, major, path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), stub('document'));
}
mkdirSync(join(site, major), { recursive: true });
writeFileSync(
  join(site, major, 'index.html'),
  `<!doctype html><meta charset="utf-8"><script>location.replace(${JSON.stringify(`${prefix}typo3/main`)})</script>\n`,
);
writeFileSync(join(site, '404.html'), stub('404'));

mkdirSync(join(site, '_g12'), { recursive: true });
// replay.js goes in front of every script: one key function for all of them
const client = (file: string) => readFileSync(join(import.meta.dirname, 'client', file), 'utf8');
for (const file of ['stub.js', 'boot.js']) writeFileSync(join(site, '_g12', file), client('replay.js') + client(file));
writeFileSync(join(site, 'sw.js'), client('replay.js') + client('sw.js'));
// Same-origin embedding (the homepage on the demo's origin): `window.TYPO3` of the homepage forwards to the demo frame,
// because v13 core reads `top.TYPO3` (a cross-origin homepage can't offer that)
writeFileSync(
  join(site, 'embed.html'),
  `<!doctype html><title>Homepage</title><style>body{margin:0}iframe{border:0;width:1400px;height:900px;display:block}</style>
<script>const demo = () => document.querySelector('iframe')?.contentWindow; Object.defineProperty(window, 'TYPO3', { configurable: true, get: () => demo()?.TYPO3, set: (value) => { if (demo()) demo().TYPO3 = value; } });</script>
<iframe name="demo"></iframe><script>document.querySelector('iframe').src = new URLSearchParams(location.search).get('src') ?? '${base}14/';</script>\n`,
);
writeFileSync(
  join(site, 'index.html'),
  `<!doctype html><meta charset="utf-8"><title>G12</title><ul><li><a href="13/">TYPO3 13</a><li><a href="14/">TYPO3 14</a></ul>\n`,
);
console.log(
  `[g12 ${major} ${mode}] ${site}: ${Object.keys(index).length} replay entries (${(bytes / 1e6).toFixed(1)} MB), ${documents.size} document paths, ${assets} assets`,
);
