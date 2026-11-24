import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from 'playwright-core';
import { launchChromium } from '../../src/cli/browser.ts';
import { createProject } from '../../src/cli/new.ts';
import { exportSite } from '../../src/export/export.ts';
import { serveStatic } from '../../src/export/static-server.ts';
import type { Major } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import { openReplayBundle } from '../../src/replay/bundle.ts';
import { requestKey } from '../../src/replay/key.ts';
import { readAssetsManifest, readManifest } from '../../src/replay/manifest.ts';
import { recordedSitename } from '../../src/server/frame.ts';
import { startServer } from '../../src/server/server.ts';
import { repoRoot } from '../instance.ts';
import { replayPublicDir } from './assets.ts';
import type { StoreEntry } from './store.ts';
import { type Step, Walker } from './walk.ts';

/**
 * Replays a recording with no server (PLAN.md 13.7, replay contract): every request to the recording origin is
 * answered from `store/` by `requestKey`, `/_assets/` from the synced public files (`assets.ts`); then every step of `walk.json` runs
 * again. A step passes when it opens, adds no error or failed request over the recording and its module iframe is
 * within 1 % of the recorded one (grayscale difference > 24). `node snapshot/replay/check.ts <13|14> [--dir …] [--shards 4]`
 *
 * `--serve <bundle>` (`npm run replay:bundle`): the same steps through `tbp serve --replay <bundle>` instead, below
 * `/<major>/` as a visitor gets it: the server's URL rewriting, answer chain and frame are what is checked; any
 * 404/501 the server sends is a miss.
 *
 * `--export <bundle>`: the same steps through `tbp export --replay <bundle> --base /demo/` on a static file server
 * (GitHub Pages' rules: `index.html` per folder, `404.html`): the dispatcher stubs and `runtime.js` answer, a miss is
 * what they report as not recorded, or a 404/501 of the host.
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    shards: { type: 'string', default: '4' },
    serve: { type: 'string' },
    export: { type: 'string' },
  },
});
const major = Number(positionals[0]) as Major;
if ((major !== 13 && major !== 14) || (values.serve && values.export))
  throw new Error(
    'usage: check.ts <13|14> [--dir .cache/replay/rec-v<major>] [--shards n] [--serve <bundle> | --export <bundle>]',
  );
const dir = values.dir ?? join(repoRoot, '.cache', 'replay', `rec-v${major}`);
const state = JSON.parse(readFileSync(join(repoRoot, '.cache', 'replay', `state-v${major}.json`), 'utf8')) as {
  url: string;
};
const origin = new URL(state.url).origin;
// A store whose bodies changed after recording (or an old layout) proves nothing
const manifest = readManifest(join(dir, 'store'));
// `/_assets/` from the synced public files of the store's tag, not the instance: the replay needs neither
const publicDir = replayPublicDir(major);
const assets = readAssetsManifest(publicDir, major, manifest.tag);
console.log(
  `assets ${assets.tag}: ${Object.keys(assets.packages).length} packages, ${(assets.bytes / 1e6).toFixed(1)} MB`,
);
console.log(
  `store ${manifest.tag} (${manifest.commit.slice(0, 10)}): ${manifest.entries} entries, ${manifest.contentHash.slice(0, 12)}`,
);
const entries = new Map(
  (JSON.parse(readFileSync(join(dir, 'store', 'index.json'), 'utf8')) as StoreEntry[]).map((entry) => [
    entry.key,
    entry,
  ]),
);
const walk = JSON.parse(readFileSync(join(dir, 'walk.json'), 'utf8')) as { mainUrl: string; steps: Step[] };
const types: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.html': 'text/html',
};

/** Parallel browser contexts: the replay needs no server and every step opens its own module, so steps are independent */
const shardCount = Math.max(1, Number(values.shards));
/** Every miss of every shard (each shard attributes its own to its steps) */
const misses: string[] = [];
/** Requests that followed a redirect outside the route (must stay empty) */
const leaks: string[] = [];
type Result = { key: string; ok: boolean; why: string[]; pixels: number | null; shots: [string, string] };
const opened = walk.steps.filter((step) => step.opened);
const results: Result[] = new Array(opened.length);
// One folder and result per mode: a later --serve run must not overwrite the shots of an --export failure
const mode = values.serve ? '-serve' : values.export ? '-export' : '-store';
const shots = join(dir, `replay-shots${mode}`);
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const browser = await launchChromium();
/** Scratch projects and exports of `--serve`/`--export`, removed at the end */
const scratch: string[] = [];
/** `--serve`/`--export`: the server over a scratch project with one module, and the base the backend lives below */
const served = values.serve
  ? await startReplayServer(values.serve)
  : values.export
    ? await startReplayExport(values.export)
    : null;
const base = values.serve ? `/${major}` : values.export ? `/demo/${major}` : '';
/** A cancelled request for a file every replay has: below the major, or the export's shared `_playground/` */
const cancelledFile = new RegExp(
  String.raw` (?:${values.export ? '/demo' : ''})?/_(?:assets|replay|playground)/\S+ net::ERR_ABORTED$`,
);
try {
  await Promise.all(shards(opened, shardCount).map(([first, steps], shard) => replay(shard, first, steps)));
} finally {
  await browser.close();
  await served?.close();
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
}

/** A project as `tbp new` creates it, for the checked major only, named as the recorded site. */
/** A bundle folder, an archive or a folder of archives, as `tbp --replay` opens it; the unpacked copy goes at the end */
function openBundle(path: string): string {
  const bundle = openReplayBundle(resolve(path));
  scratch.push(...(bundle.archives.length > 0 ? [bundle.dir] : []));
  return bundle.dir;
}

function scratchProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tbp-replay-check-'));
  scratch.push(dir);
  const project = join(dir, 'project');
  createProject({ target: project, recipe: 'module', extension: { vendor: 'tbp', extKey: 'replay_check' } });
  // Only the checked major: the bundle may hold just this one (`npm run replay:bundle -- 14`)
  const config = JSON.parse(readFileSync(join(project, 'playground.json'), 'utf8')) as Record<string, unknown>;
  // The recorded site name: the server writes the project's name where TYPO3 shows it, the shots must stay comparable
  writeFileSync(
    join(project, 'playground.json'),
    JSON.stringify({ ...config, name: recordedSitename, typo3: [major] }),
  );
  return project;
}

async function startReplayServer(bundle: string) {
  // The recording answers everything the project's one module doesn't
  return startServer(new Project(scratchProject()), {
    port: 0,
    host: '127.0.0.1',
    dev: false,
    replay: openBundle(bundle),
    log: () => {},
  });
}

async function startReplayExport(bundle: string) {
  const project = scratchProject();
  const out = join(project, '..', 'site');
  await exportSite(new Project(project), { out, base: '/demo/', majors: [major], replay: openBundle(bundle) });
  return serveStatic(out, '/demo/', { port: 0, host: '127.0.0.1' });
}

/** A line of the served replay as the recording wrote it: paths without the `/<major>` base. */
function unbase(line: string): string {
  return base === '' ? line : line.replaceAll(`${base}/`, '/');
}

/**
 * Splits the steps into `count` contiguous parts of about equal length that each start with a module step: link and
 * tree steps build on the module the step before them opened. Returns `[position of the first step, steps]`.
 */
function shards(steps: Step[], count: number): [number, Step[]][] {
  const starts = steps.flatMap((step, index) => (index === 0 || step.action.kind === 'module' ? [index] : []));
  const parts: [number, Step[]][] = [];
  let first = 0;
  for (let part = 1; part <= count; part++) {
    const target = Math.round((steps.length * part) / count);
    const end = part === count ? steps.length : (starts.find((start) => start >= target) ?? steps.length);
    if (end > first) parts.push([first, steps.slice(first, end)]);
    first = Math.max(first, end);
  }
  return parts;
}

/** Replays `steps` (starting at position `first` of the opened steps) in a browser context of its own. */
async function replay(shard: number, first: number, steps: Step[]): Promise<void> {
  if (steps.length === 0) return;
  /** This shard's misses, in order: `slice(before)` attributes them to the step that caused them */
  const own: string[] = [];
  const miss = (key: string) => {
    own.push(key);
    misses.push(key);
  };
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  if (served) {
    // Every answer comes from the server; a 404/501 below the base (or outside it: a URL the rewriting missed) is a
    // request the replay can't answer
    const serverOrigin = new URL(served.url).origin;
    context.on('response', async (response) => {
      const request = response.request();
      const url = new URL(request.url());
      if (url.origin !== serverOrigin || (response.status() !== 404 && response.status() !== 501)) return;
      if (url.pathname.startsWith(`${base}/_assets/`)) return;
      const pathname = url.pathname.startsWith(`${base}/`) ? url.pathname.slice(base.length) : url.pathname;
      miss(
        requestKey(
          request.method(),
          pathname,
          url.search,
          request.postDataBuffer()?.toString('utf8') ?? '',
          (await request.allHeaders())['content-type'] ?? '',
        ),
      );
    });
    context.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.origin !== serverOrigin) leaks.push(request.url());
    });
    // The export's badge sits over the module iframe on narrow menus: an overlay the shots don't compare
    if (values.export) {
      await context.addInitScript(() => {
        const hide = () => {
          const style = document.createElement('style');
          style.textContent = 'tbp-presenter{display:none!important}';
          (document.head ?? document.documentElement).append(style);
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hide);
        else hide();
      });
    }
    // The export answers in the browser: its dispatcher and runtime report what the recording lacks
    context.on('console', (message) => {
      const found = /^\[tbp replay\] not (?:recorded|saved): (.*)$/.exec(message.text());
      if (found?.[1]) miss(found[1]);
    });
  } else {
    await context.route(
      (url) => url.origin === origin,
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname.startsWith('/_assets/')) {
          const file = join(publicDir, decodeURIComponent(url.pathname));
          if (!existsSync(file)) return route.fulfill({ status: 404 });
          return route.fulfill({
            body: readFileSync(realpathSync(file)),
            contentType: types[extname(file)] ?? 'application/octet-stream',
          });
        }
        const key = requestKey(
          request.method(),
          url.pathname,
          url.search,
          request.postDataBuffer()?.toString('utf8') ?? '',
          (await request.allHeaders())['content-type'] ?? '',
        );
        let entry = entries.get(key);
        if (!entry) {
          miss(key);
          return route.abort('failed');
        }
        // Chromium follows a fulfilled redirect without asking the route again: it would reach the network (the live
        // instance, if it still runs). A document gets a page that navigates on, which goes through the route like any
        // static host; an AJAX request gets the target's answer directly.
        if (entry.location) {
          const target = new URL(entry.location, origin);
          if (request.resourceType() === 'document') {
            return route.fulfill({
              status: 200,
              contentType: 'text/html',
              body: `<!doctype html><script>location.replace(${JSON.stringify(target.href)})</script>`,
            });
          }
          for (let hops = 0; entry?.location && hops < 5; hops++) {
            const next = new URL(entry.location, origin);
            const nextKey = requestKey('GET', next.pathname, next.search, '', '');
            entry = entries.get(nextKey);
            if (!entry) {
              miss(nextKey);
              return route.abort('failed');
            }
          }
          if (!entry || entry.location) return route.abort('failed');
        }
        const body = entry.file ? readFileSync(join(dir, 'store', 'bodies', entry.file)) : undefined;
        return route.fulfill({ status: entry.status, headers: { 'content-type': entry.type }, body });
      },
    );
    // Anything that got past the route above would reach the network: count it, the replay must not need a server
    context.on('request', (request) => {
      if (new URL(request.url()).origin === origin && request.redirectedFrom()) leaks.push(request.url());
    });
  }
  const page = await context.newPage();
  const mainUrl = new URL(`${base}${walk.mainUrl}`, served?.url ?? origin).href;
  await page.goto(mainUrl, { waitUntil: 'networkidle', referer: mainUrl });
  const walker = new Walker(page, mainUrl, shots, undefined, `${shard + 1}-`, base);
  const diffPage = await context.newPage();
  for (const [offset, recorded] of steps.entries()) {
    const before = own.length;
    const replayed = await walker.run(recorded.action);
    const why: string[] = [];
    if (!replayed.opened) why.push(`did not open (${replayed.url})`);
    const extra = (now: string[], then: string[]) => now.filter((line) => !then.includes(line));
    // A request the page cancelled itself (next navigation) is timing, not a gap, when the replay had the answer: an
    // asset from disk, or a stored answer
    const answerable = (line: string) =>
      // files every export has: the next navigation cancelled them (the runtime's own modules included). `_playground/`
      // sits at the export's base, above `<base><major>`, so its path keeps the base after `unbase()`
      cancelledFile.test(line) || (line.endsWith(' net::ERR_ABORTED') && entries.has(keyOfFailed(line)));
    const failed = replayed.failed.map((line) => untoken(unbase(line))).filter((line) => !answerable(line));
    why.push(...extra(replayed.errors.map(unbase), recorded.errors), ...extra(failed, recorded.failed.map(untoken)));
    // A miss counts unless the same request failed in the recording too (core aborts some icon requests itself)
    const failedThen = recorded.failed.map((line) => keyOfFailed(line));
    const newMisses = own.slice(before).filter((key) => !failedThen.includes(key));
    why.push(...newMisses.map((key) => `miss ${key}`));
    // the replay's failed line for such a miss is the browser's view of the same request
    for (const key of own.slice(before).filter((key) => failedThen.includes(key))) {
      const index = why.findIndex((line) => keyOfFailed(line) === key);
      if (index >= 0) why.splice(index, 1);
    }
    const pixels = await ratio(diffPage, join(dir, 'shots', recorded.shot), join(shots, replayed.shot));
    if (pixels === null || pixels > 0.01)
      why.push(`pixels ${pixels === null ? 'n/a' : `${(pixels * 100).toFixed(2)} %`}`);
    results[first + offset] = {
      key: recorded.key,
      ok: why.length === 0,
      why: [...new Set(why)],
      pixels,
      shots: [recorded.shot, replayed.shot],
    };
  }
  await context.close();
}

const passed = results.filter((result) => result.ok).length;
console.log(
  `TYPO3 ${major}: ${passed}/${results.length} recorded steps replay clean, ${new Set(misses).size} distinct misses`,
);
for (const result of results.filter((entry) => !entry.ok))
  console.log(`  ${result.key}: ${result.why.join(' | ').slice(0, 400)}`);
if (leaks.length > 0) {
  console.error(
    `${leaks.length} requests went past the store to the network:\n  ${[...new Set(leaks)].slice(0, 10).join('\n  ')}`,
  );
}
writeFileSync(
  join(dir, `check${mode}.json`),
  `${JSON.stringify({ passed, total: results.length, results, misses: [...new Set(misses)], leaks: [...new Set(leaks)] }, null, 1)}\n`,
);
// A leak fails the check even when every step passed: the live server may have answered what the store lacks
process.exitCode = passed === results.length && leaks.length === 0 ? 0 : 1;

/** `GET /typo3/ajax/icons?token=…&icon=… net::ERR_ABORTED` (a walker failure line) → its request key, or '' */
function keyOfFailed(line: string): string {
  const match = /^(?:\d{3} )?([A-Z]+) (\/\S*)/.exec(line);
  if (!match?.[1] || !match[2]) return '';
  const url = new URL(match[2], origin);
  return requestKey(match[1], url.pathname, url.search, '', '');
}

function untoken(line: string): string {
  return line.replace(/token=[^&\s]+/g, 'token=…');
}

/** Share of pixels whose grayscale differs by more than 24, compared in a browser canvas (no image library). */
async function ratio(page: Page, one: string, two: string): Promise<number | null> {
  if (!existsSync(one) || !existsSync(two)) return null;
  const url = (file: string) => `data:image/png;base64,${readFileSync(file).toString('base64')}`;
  return page.evaluate(
    async ([a, b]) => {
      const load = (src: string) =>
        new Promise<HTMLImageElement>((done, fail) => {
          const image = new Image();
          image.onload = () => done(image);
          image.onerror = fail;
          image.src = src;
        });
      const [first, second] = await Promise.all([load(a as string), load(b as string)]);
      const width = first.naturalWidth;
      const height = first.naturalHeight;
      const gray = (image: HTMLImageElement) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d') as CanvasRenderingContext2D;
        context.drawImage(image, 0, 0, width, height);
        const data = context.getImageData(0, 0, width, height).data;
        const values = new Float32Array(width * height);
        for (let index = 0; index < values.length; index++) {
          values[index] =
            0.299 * (data[index * 4] ?? 0) + 0.587 * (data[index * 4 + 1] ?? 0) + 0.114 * (data[index * 4 + 2] ?? 0);
        }
        return values;
      };
      const x = gray(first);
      const y = gray(second);
      let differing = 0;
      for (let index = 0; index < x.length; index++) if (Math.abs((x[index] ?? 0) - (y[index] ?? 0)) > 24) differing++;
      return differing / x.length;
    },
    [url(one), url(two)],
  );
}
