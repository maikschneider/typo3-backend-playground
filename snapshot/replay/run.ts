import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { launchChromium } from '../../src/cli/browser.ts';
import type { Major } from '../../src/paths.ts';
import { requestKey } from '../../src/replay/key.ts';
import { login } from '../crawl.ts';
import { repoRoot } from '../instance.ts';
import {
  changedTables,
  checksum,
  clearLog,
  describeChanges,
  readState,
  replayInstance,
  restoreUserSettings,
} from './instance.ts';
import { Store } from './store.ts';
import { type Action, diverse, idParam, moduleInfo, moduleTargets, type Step, treeModules, Walker } from './walk.ts';

/**
 * Replay recorder (PLAN.md 13.3): `node snapshot/replay/run.ts <13|14> [--docker]` walks the running replay instance
 * (`snapshot/replay/boot.ts`) and writes `.cache/replay/rec-v<major>/`: `store/` (index + bodies), `walk.json` (the
 * replayable steps), `shots/` (module iframe per step) and `report.json`. The run fails when the walk changed the
 * database.
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    docker: { type: 'boolean', default: false },
    out: { type: 'string' },
    /** In-module links per module (page module × page targets: 1) */
    links: { type: 'string', default: '8' },
  },
});
const major = Number(positionals[0]) as Major;
if (major !== 13 && major !== 14) throw new Error('usage: run.ts <13|14> [--docker] [--out dir] [--links n]');
const out = values.out ?? join(repoRoot, '.cache', 'replay', `rec-v${major}`);
const linkBudget = Number(values.links);
const state = readState(major);
const instance = replayInstance(major, values.docker, (line) => console.log(line));
const origin = new URL(state.url).origin;

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'shots'), { recursive: true });
clearLog(instance);
// Fresh settings, as boot.ts saved them (fails on an instance booted before settings were saved: boot again)
restoreUserSettings(instance);

const browser = await launchChromium();
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const store = new Store(origin);
  store.attach(context);
  const page = await context.newPage();
  // The replayable frame document is the `/typo3/main` response, not the address bar (core rewrites it)
  const main = page.waitForResponse(
    (response) => new URL(response.url()).pathname.replace(/\/$/, '') === '/typo3/main',
  );
  await login(page, state);
  const mainUrl = (await main).url();
  // After the first login: it creates the default dashboard, which isn't the walk's doing
  let last = checksum(instance);
  /** Steps after which the database changed, with the tables */
  const writes: string[] = [];

  const walker = new Walker(page, mainUrl, join(out, 'shots'), state.password);
  walker.onStep = (key) => {
    store.step = key;
  };
  walker.onReopen = () => store.forget(store.step);
  // A checksum after every step names the step that wrote (about 0.3 s each). It is taken after the settings are
  // restored, so the restore never counts as the next step's write, and keeps a copy to tell what changed.
  const run = async (action: Action) => {
    restoreUserSettings(instance);
    last = checksum(instance, true);
    const step = await walker.run(action);
    const changed = changedTables(last, checksum(instance));
    if (changed.length > 0) {
      const detail = describeChanges(instance, changed);
      console.log(`wrote after ${step.key}:\n${detail}`);
      writes.push(`${step.key}: ${changed.join(', ')}\n${detail}`);
    }
    return step;
  };
  const seen = new Set<string>();
  const remember = (path: string) => {
    const url = new URL(path, origin);
    const key = requestKey('GET', url.pathname, url.search, '', '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const targets = moduleTargets(await moduleInfo(page), state.pages);
  for (const target of targets) remember(`${target.path}?${target.params}`);

  for (const root of targets) {
    const step = await run(root);
    if (!step.opened) continue;
    // In-module links breadth-first to depth 2, within the module's budget
    const budget = root.params === '' ? linkBudget : 1;
    const queue = diverse(await walker.links(origin)).map((href) => ({ href, depth: 1 }));
    let followed = 0;
    while (queue.length > 0 && followed < budget) {
      const next = queue.shift();
      if (!next || !remember(next.href)) continue;
      const url = new URL(next.href, origin);
      const action: Action = { kind: 'link', root, href: next.href, path: trim(url.pathname), id: idParam(url.search) };
      const linked = await run(action);
      followed++;
      if (linked.opened && next.depth < 2) {
        for (const href of diverse(await walker.links(origin)).slice(0, 4)) queue.push({ href, depth: 2 });
      }
    }
  }
  // Page tree clicks with the page module and the list module (level B)
  for (const root of targets.filter((target) => target.params === '' && treeModules.test(target.module))) {
    const step = await run(root);
    if (!step.opened) continue;
    const ids = await walker.treeIds();
    for (let index = 1; index <= Math.min(4, ids.length - 1); index++) {
      await run({ kind: 'tree', root, index, id: ids[index] ?? '' });
    }
  }

  await store.settle();
  await context.close();
  await store.save(join(out, 'store'));
  writeFileSync(
    join(out, 'walk.json'),
    `${JSON.stringify({ mainUrl: short(mainUrl), steps: walker.steps }, null, 1)}\n`,
  );
  const report = {
    steps: walker.steps.length,
    opened: walker.steps.filter((step) => step.opened).length,
    notOpened: walker.steps.filter((step) => !step.opened).map((step) => step.key),
    retries: walker.retries,
    stored: store.entries.size,
    errorAnswers: store.errors().map((entry) => `${entry.status} ${entry.key} (${entry.step})`),
    /** GET answers whose body changed between two requests (the replay serves the last one) */
    drifted: [...store.drifted].sort(),
    withErrors: walker.steps.filter((step: Step) => step.errors.length > 0).map((step) => step.key),
    writes,
  };
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 1)}\n`);
  console.log(
    `recorded ${report.steps} steps (${report.opened} opened, ${report.retries.length} retried), ${report.stored} answers, ` +
      `${report.errorAnswers.length} with status >= 400, ${report.drifted.length} drifted`,
  );
  // Kept for inspection, but a recording that wrote is never valid: the link that wrote must leave the allow-list
  if (writes.length > 0) {
    console.error(`the walk wrote to the database:\n  ${writes.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log('database unchanged');
  }
} finally {
  await browser.close();
}

function trim(path: string): string {
  return path.length > 1 ? path.replace(/\/$/, '') : path;
}

function short(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, '');
}
