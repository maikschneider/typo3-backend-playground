import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import type { Response } from 'playwright-core';
import { launchChromium } from '../../src/cli/browser.ts';
import { createProject } from '../../src/cli/new.ts';
import { exportSite } from '../../src/export/export.ts';
import { serveStatic } from '../../src/export/static-server.ts';
import { isMajor, type Major } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import { openReplayBundle } from '../../src/replay/bundle.ts';
import type { StoreEntry } from '../../src/replay/source.ts';
import { repoRoot } from '../instance.ts';

/**
 * Budget R2 (PLAN.md 13.4): what a visitor of the homepage demo transfers. Exports the bundle (a module-recipe
 * project, base `/demo/`) and measures, per major, with gzip as a static host compresses text:
 * - **frame**: a cold load of `<base><major>/typo3/` (empty cache, until the network is idle);
 * - **screen**: a cold load of the recording's largest module document, the frame included;
 * - **total**: every file of the major's folder plus the shared ones (`_playground`, `_t3/<major>`, `_ext`).
 * Fails when a value exceeds its budget. `node snapshot/replay/budget.ts [13 14] [--bundle dir|archive] [--json file]`
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    bundle: { type: 'string', default: join(repoRoot, '.cache', 'replay-bundle') },
    json: { type: 'string', default: join(repoRoot, '.cache', 'replay', 'budget.json') },
  },
});
const requested = positionals.length > 0 ? positionals.map(Number) : [13, 14];
if (!requested.every(isMajor)) {
  console.error('usage: node snapshot/replay/budget.ts [13 14] [--bundle dir|archive] [--json file]');
  process.exit(2);
}
const majors = requested as Major[];

/** R2 in bytes, gzipped: measured 13 / 14 frame 0.91 / 1.29, screen 0.89 / 1.45, total 10.6 / 12.8 MB, plus ~50 % */
export const budget = { frame: 2_000_000, screen: 2_500_000, total: 20_000_000 };

/** Static hosts (GitHub Pages) gzip these; the rest goes as it is */
const compressed = /^(?:text\/|application\/(?:json|javascript|xml)|image\/svg)/;
const textExtensions = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.md', '.xml', '.map']);
const gz = (buffer: Buffer) => gzipSync(buffer, { level: 6 }).length;

function folderBytes(dir: string): number {
  let bytes = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    bytes += textExtensions.has(extname(entry.name)) ? gz(readFileSync(file)) : statSync(file).size;
  }
  return bytes;
}

const bundle = openReplayBundle(values.bundle);
const scratch = mkdtempSync(join(tmpdir(), 'tbp-replay-budget-'));
const project = join(scratch, 'project');
createProject({ target: project, recipe: 'module', extension: { vendor: 'tbp', extKey: 'replay_budget' } });
const config = JSON.parse(readFileSync(join(project, 'playground.json'), 'utf8')) as Record<string, unknown>;
writeFileSync(join(project, 'playground.json'), JSON.stringify({ ...config, typo3: majors }));
const site = join(scratch, 'site');
const browser = await launchChromium();
type Measure = { bytes: number; requests: number };
const results: Record<string, { frame: Measure; screen: Measure & { module: string }; total: number }> = {};
let failed = false;
try {
  await exportSite(new Project(project), { out: site, base: '/demo/', majors, replay: bundle.dir });
  const server = await serveStatic(site, '/demo/', { port: 0, host: '127.0.0.1' });
  /** `expect`: a path the load must answer with 200 (the module document), or the measure counts another screen */
  const coldLoad = async (path: string, expect?: string): Promise<Measure> => {
    // A fresh context per load: an empty HTTP cache, as a first visit
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const sizes: Promise<number>[] = [];
    let opened = expect === undefined;
    page.on('response', (response: Response) => {
      if (!response.url().startsWith(server.url)) return;
      if (expect && response.status() === 200 && new URL(response.url()).pathname === expect) opened = true;
      sizes.push(
        response
          .body()
          .then((body: Buffer) => (compressed.test(response.headers()['content-type'] ?? '') ? gz(body) : body.length))
          .catch(() => 0),
      );
    });
    await page.goto(server.url + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const bytes = (await Promise.all(sizes)).reduce((sum, size) => sum + size, 0);
    await context.close();
    if (!opened) throw new Error(`${path}: ${expect} never loaded, the measure would count another screen`);
    return { bytes, requests: sizes.length };
  };
  try {
    for (const major of majors) {
      const index = JSON.parse(
        readFileSync(join(bundle.dir, `v${major}`, 'store', 'index.json'), 'utf8'),
      ) as StoreEntry[];
      const store = join(bundle.dir, `v${major}`, 'store', 'bodies');
      const largest = index
        .filter((entry) => entry.file && entry.type.includes('html') && entry.url.startsWith('/typo3/module/'))
        // the heaviest transfer, as a host sends it (gzip), not the largest file
        .map((entry) => ({ entry, size: gz(readFileSync(join(store, entry.file ?? ''))) }))
        .sort((a, b) => b.size - a.size)[0]?.entry;
      if (!largest) throw new Error(`TYPO3 ${major}: no module document in the recording`);
      const url = new URL(largest.url, 'http://recording');
      url.searchParams.delete('token');
      const total =
        folderBytes(join(site, String(major))) +
        folderBytes(join(site, '_playground')) +
        folderBytes(join(site, '_t3', String(major))) +
        folderBytes(join(site, '_ext'));
      results[major] = {
        frame: await coldLoad(`/demo/${major}/typo3/`),
        // The stub sends the module URL to the frame, which loads the stored document (`_replay/bodies/…`)
        screen: {
          ...(await coldLoad(
            `/demo/${major}${url.pathname}/${url.search}`,
            `/demo/${major}/_replay/${bodyFile(major, largest)}`,
          )),
          module: largest.url,
        },
        total,
      };
    }
  } finally {
    await server.close();
  }
} finally {
  await browser.close();
  bundle.dispose();
  rmSync(scratch, { recursive: true, force: true });
}

function bodyFile(major: Major, entry: StoreEntry): string {
  const index = JSON.parse(readFileSync(join(site, String(major), '_replay', 'index.json'), 'utf8')) as Record<
    string,
    [string | null]
  >;
  const file = index[entry.key]?.[0];
  if (!file) throw new Error(`TYPO3 ${major}: ${entry.key} is not in the export`);
  return file;
}

const mb = (bytes: number) => `${(bytes / 1e6).toFixed(2)} MB`;
for (const [major, result] of Object.entries(results)) {
  const over = (value: number, limit: number) => {
    if (value <= limit) return '';
    failed = true;
    return ` OVER ${mb(limit)}`;
  };
  console.log(`TYPO3 ${major} (gzip):`);
  console.log(
    `  frame  ${mb(result.frame.bytes)} in ${result.frame.requests} requests${over(result.frame.bytes, budget.frame)}`,
  );
  console.log(
    `  screen ${mb(result.screen.bytes)} in ${result.screen.requests} requests (${result.screen.module.slice(0, 70)})${over(result.screen.bytes, budget.screen)}`,
  );
  console.log(`  total  ${mb(result.total)}${over(result.total, budget.total)}`);
}
writeFileSync(values.json, `${JSON.stringify({ budget, results }, null, 1)}\n`);
console.log(
  `→ ${relative(process.cwd(), values.json)} (R2: frame ${mb(budget.frame)}, screen ${mb(budget.screen)}, total ${mb(budget.total)})`,
);
process.exitCode = failed ? 1 : 0;
