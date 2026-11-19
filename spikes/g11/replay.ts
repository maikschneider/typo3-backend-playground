// G11 spike: replays the same walk from the store only (no server; unknown requests fail like a missing file) and
// compares every step with the real backend. Nothing is filtered: every new error, failed or aborted request counts.
// `node spikes/g11/replay.ts <13|14>`
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChromium } from '../../src/cli/browser.ts';
import { replayFrom } from './store.ts';
import { type Step, type Target, Walker } from './visit.ts';

const major = Number(process.argv[2]) as 13 | 14;
const rec = join(import.meta.dirname, `rec-v${major}`);
const out = join(import.meta.dirname, `out-v${major}`);
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'shots'), { recursive: true });
const plan = JSON.parse(readFileSync(join(rec, 'plan.json'), 'utf8')) as Target[];
const baseline = JSON.parse(readFileSync(join(rec, 'baseline.json'), 'utf8')) as Step[];
const host = /^http:\/\/127\.0\.0\.1:182\d\d\//;

const browser = await launchChromium();
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const log = await replayFrom(context, join(rec, 'store'), host);
  const page = await context.newPage();
  await page.goto(readFileSync(join(rec, 'main-url.txt'), 'utf8').trim(), { waitUntil: 'networkidle' });
  const walker = new Walker(page, join(out, 'shots'));
  walker.mainUrl = readFileSync(join(rec, 'main-url.txt'), 'utf8').trim();
  for (const target of plan) await walker.walk(target, target.params === '' ? 3 : 1);
  for (const target of plan.filter((entry) => entry.params === '' && /^(web_layout|records|web_list)$/.test(entry.key))) {
    await walker.treeClicks(target, 4);
  }
  writeFileSync(join(out, 'replay.json'), JSON.stringify(walker.steps, null, 2));
  writeFileSync(join(out, 'router.json'), JSON.stringify(log, null, 2));

  // Verdict: only steps that opened in the real backend count; compare step by step
  const real = new Map(baseline.map((step) => [step.key, step]));
  const added = (a: string[], b: string[]) => a.filter((line) => !b.includes(line));
  const rows = walker.steps.map((step) => {
    const base = real.get(step.key);
    const issues = base
      ? [
          ...(step.opened ? [] : ['did not open']),
          ...added(step.errors, base.errors),
          ...added(step.failed, base.failed),
          ...(step.spinners > base.spinners ? [`${step.spinners - base.spinners} more spinners`] : []),
        ]
      : ['not in baseline'];
    return { key: step.key, valid: base?.opened ?? false, issues };
  });
  const missingSteps = baseline.filter((step) => !walker.steps.some((entry) => entry.key === step.key)).length;
  const valid = rows.filter((row) => row.valid);
  const kind = (row: { key: string }) => (row.key.includes('→ link') ? 'link' : row.key.includes('→ tree') ? 'tree' : 'screen');
  const summary: Record<string, string> = {};
  for (const name of ['screen', 'link', 'tree']) {
    const of = valid.filter((row) => kind(row) === name);
    summary[name] = `${of.filter((row) => row.issues.length === 0).length}/${of.length}`;
  }
  const notOpenedReal = baseline.filter((step) => !step.opened).map((step) => step.key);
  writeFileSync(join(out, 'verdict.json'), JSON.stringify({ summary, notOpenedReal, missingSteps, rows }, null, 2));
  console.log(`\nTYPO3 ${major} clean: screens ${summary.screen}, links ${summary.link}, tree clicks ${summary.tree}`);
  console.log(`steps that didn't open in the real backend (excluded): ${notOpenedReal.length} ${notOpenedReal.join(', ')}`);
  console.log(`router: ${log.hits} hits, ${log.bodyFallback.length} body-insensitive, ${log.misses.length} misses`);
  console.log(`retried after a frame reload: ${walker.retries.length} ${walker.retries.join(', ')}`);
  for (const row of valid.filter((entry) => entry.issues.length > 0)) {
    console.log(`  ${row.key}: ${row.issues.slice(0, 3).join(' | ').slice(0, 300)}`);
  }
} finally {
  await browser.close();
}
