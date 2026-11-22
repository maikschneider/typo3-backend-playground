import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from 'playwright-core';
import { launchChromium } from '../../src/cli/browser.ts';
import type { Major } from '../../src/paths.ts';
import { requestKey } from '../../src/replay/key.ts';
import { repoRoot } from '../instance.ts';
import type { StoreEntry } from './store.ts';
import { type Step, Walker } from './walk.ts';

/**
 * Replays a recording with no server (PLAN.md 13.7, replay contract): every request to the recording origin is
 * answered from `store/` by `requestKey`, `/_assets/` from the instance's files; then every step of `walk.json` runs
 * again. A step passes when it opens, adds no error or failed request over the recording and its module iframe is
 * within 1 % of the recorded one (grayscale difference > 24). `node snapshot/replay/check.ts <13|14> [--dir …]`
 */
const { values, positionals } = parseArgs({ allowPositionals: true, options: { dir: { type: 'string' } } });
const major = Number(positionals[0]) as Major;
if (major !== 13 && major !== 14) throw new Error('usage: check.ts <13|14> [--dir .cache/replay/rec-v<major>]');
const dir = values.dir ?? join(repoRoot, '.cache', 'replay', `rec-v${major}`);
const publicDir = join(repoRoot, '.cache', 'replay', `v${major}`, 'public');
const state = JSON.parse(readFileSync(join(repoRoot, '.cache', 'replay', `state-v${major}.json`), 'utf8')) as {
  url: string;
};
const origin = new URL(state.url).origin;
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

const misses: string[] = [];
/** Requests that followed a redirect outside the route (must stay empty) */
const leaks: string[] = [];
const browser = await launchChromium();
const results: { key: string; ok: boolean; why: string[]; pixels: number | null; shots: [string, string] }[] = [];
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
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
        misses.push(key);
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
            misses.push(nextKey);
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
  const page = await context.newPage();
  const mainUrl = new URL(walk.mainUrl, origin).href;
  await page.goto(mainUrl, { waitUntil: 'networkidle', referer: mainUrl });
  const shots = join(dir, 'replay-shots');
  mkdirSync(shots, { recursive: true });
  const walker = new Walker(page, mainUrl, shots);
  const diffPage = await context.newPage();
  for (const recorded of walk.steps) {
    if (!recorded.opened) continue;
    const before = misses.length;
    const replayed = await walker.run(recorded.action);
    const why: string[] = [];
    if (!replayed.opened) why.push(`did not open (${replayed.url})`);
    const extra = (now: string[], then: string[]) => now.filter((line) => !then.includes(line));
    // A request the page cancelled itself (next navigation) is timing, not a gap, when the replay had the answer: an
    // asset from disk, or a stored answer
    const answerable = (line: string) =>
      / \/_assets\/\S+ net::ERR_ABORTED$/.test(line) ||
      (line.endsWith(' net::ERR_ABORTED') && entries.has(keyOfFailed(line)));
    const failed = replayed.failed.map(untoken).filter((line) => !answerable(line));
    why.push(...extra(replayed.errors, recorded.errors), ...extra(failed, recorded.failed.map(untoken)));
    // A miss counts unless the same request failed in the recording too (core aborts some icon requests itself)
    const failedThen = recorded.failed.map((line) => keyOfFailed(line));
    const newMisses = misses.slice(before).filter((key) => !failedThen.includes(key));
    why.push(...newMisses.map((key) => `miss ${key}`));
    // the replay's failed line for such a miss is the browser's view of the same request
    for (const key of misses.slice(before).filter((key) => failedThen.includes(key))) {
      const index = why.findIndex((line) => keyOfFailed(line) === key);
      if (index >= 0) why.splice(index, 1);
    }
    const pixels = await ratio(diffPage, join(dir, 'shots', recorded.shot), join(shots, replayed.shot));
    if (pixels === null || pixels > 0.01)
      why.push(`pixels ${pixels === null ? 'n/a' : `${(pixels * 100).toFixed(2)} %`}`);
    results.push({
      key: recorded.key,
      ok: why.length === 0,
      why: [...new Set(why)],
      pixels,
      shots: [recorded.shot, replayed.shot],
    });
  }
} finally {
  await browser.close();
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
  join(dir, 'check.json'),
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
