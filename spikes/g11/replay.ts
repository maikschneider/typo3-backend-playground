// G11 spike: replays the recorded HAR with no server behind it (unknown requests abort) and walks the same modules.
// Compares console errors and failed requests with the real backend's baseline. `node spikes/g11/replay.ts <13|14>`
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChromium } from '../../src/cli/browser.ts';
import { type ModuleResult, visitModules } from './visit.ts';

const major = Number(process.argv[2]) as 13 | 14;
const state = JSON.parse(readFileSync(join(import.meta.dirname, `state-v${major}.json`), 'utf8')) as { url: string };
const rec = join(import.meta.dirname, `rec-v${major}`);
const out = join(import.meta.dirname, `out-v${major}`);
mkdirSync(join(out, 'shots'), { recursive: true });
const baseline = JSON.parse(readFileSync(join(rec, 'baseline.json'), 'utf8')) as ModuleResult[];

const browser = await launchChromium();
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  // Anything outside the recording fails, like a static host that has no file for it
  await context.routeFromHAR(join(rec, 'har', 'har.har'), { notFound: 'abort', url: /127\.0\.0\.1/ });
  const page = await context.newPage();
  // The recorded frame URL (after the login redirect, with its token)
  const main = readFileSync(join(rec, 'main-url.txt'), 'utf8').trim();
  await page.goto(main, { waitUntil: 'networkidle' });
  const results = await visitModules(page, baseline.map((entry) => entry.module), join(out, 'shots'));
  writeFileSync(join(out, 'replay.json'), JSON.stringify(results, null, 2));
  // Verdict per module: replay adds no errors/failures over the real backend
  const verdict = results.map((result) => {
    const real = baseline.find((entry) => entry.module === result.module);
    const extra = (a: string[], b: string[] = []) => a.filter((line) => !b.includes(line));
    const added = [...extra(result.errors, real?.errors), ...extra(result.failed, real?.failed)];
    const probes = result.probes.map((probe, index) => {
      const realProbe = real?.probes[index];
      return [...extra(probe.errors, realProbe?.errors), ...extra(probe.failed, realProbe?.failed)];
    });
    return { module: result.module, clean: added.length === 0, added, probesClean: probes.filter((p) => p.length === 0).length, probes: probes.length, probeIssues: probes.flat().slice(0, 6) };
  });
  writeFileSync(join(out, 'verdict.json'), JSON.stringify(verdict, null, 2));
  const clean = verdict.filter((entry) => entry.clean).length;
  const probeClean = verdict.reduce((sum, entry) => sum + entry.probesClean, 0);
  const probeTotal = verdict.reduce((sum, entry) => sum + entry.probes, 0);
  console.log(`\nmodules clean on replay: ${clean}/${verdict.length}; probes clean: ${probeClean}/${probeTotal}`);
  for (const entry of verdict.filter((item) => !item.clean)) console.log(`  ${entry.module}: ${entry.added.slice(0, 4).join(' | ')}`);
} finally {
  await browser.close();
}
