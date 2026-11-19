// G11 spike: walks every navigable module of the running instance in the real backend, the page module × page
// matrix, page tree clicks and read-only in-module links; stores every completed response (rec-v<major>/store/) and
// the baseline per step (errors, failed requests, spinners, iframe screenshot).
// `node spikes/g11/record.ts <13|14>`
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChromium } from '../../src/cli/browser.ts';
import { login } from '../../snapshot/crawl.ts';
import { Recorder } from './store.ts';
import { moduleInfo, targets, Walker } from './visit.ts';

const major = Number(process.argv[2]) as 13 | 14;
const state = JSON.parse(readFileSync(join(import.meta.dirname, `state-v${major}.json`), 'utf8')) as {
  url: string;
  password: string;
};
const out = join(import.meta.dirname, `rec-v${major}`);
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'shots'), { recursive: true });
const host = /^http:\/\/127\.0\.0\.1:182\d\d\//;

// Page ids: the frontend demo root, its first five subpages, one TCA demo page
const pageIds = JSON.parse(
  spawnSync(
    'docker',
    [
      'exec',
      `probe-g11-${major}`,
      'php8.3',
      '-r',
      '$p=new PDO("sqlite:".glob("var/sqlite/*.sqlite")[0]);$root=$p->query("SELECT uid FROM pages WHERE pid=0 AND deleted=0 AND title LIKE \'%frontend%\'")->fetchColumn();echo json_encode(array_merge([(int)$root],array_map("intval",$p->query("SELECT uid FROM pages WHERE pid=$root AND deleted=0 AND sys_language_uid=0 ORDER BY sorting LIMIT 5")->fetchAll(PDO::FETCH_COLUMN)),[22]));',
    ],
    { encoding: 'utf8' },
  ).stdout,
) as number[];
// The system information badge counts sys_log rows: empty it so record and replay show the same toolbar
spawnSync('docker', [
  'exec',
  `probe-g11-${major}`,
  'php8.3',
  '-r',
  '$p=new PDO("sqlite:".glob("var/sqlite/*.sqlite")[0]);$p->exec("DELETE FROM sys_log");',
]);

const browser = await launchChromium();
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const recorder = new Recorder(join(out, 'store'), host);
  recorder.attach(context);
  const page = await context.newPage();
  const mainResponse = page.waitForResponse((response) => response.url().includes('/typo3/main?'));
  await login(page, state);
  writeFileSync(join(out, 'main-url.txt'), (await mainResponse).url());
  const plan = targets(await moduleInfo(page), pageIds);
  writeFileSync(join(out, 'plan.json'), JSON.stringify(plan, null, 2));
  const walker = new Walker(page, join(out, 'shots'), state.password);
  walker.mainUrl = readFileSync(join(out, 'main-url.txt'), 'utf8');
  for (const target of plan) await walker.walk(target, target.params === '' ? 3 : 1);
  // Page tree clicks with the page module and the list module
  for (const target of plan.filter((entry) => entry.params === '' && /^(web_layout|records|web_list)$/.test(entry.key))) {
    await walker.treeClicks(target, 4);
  }
  writeFileSync(join(out, 'baseline.json'), JSON.stringify(walker.steps, null, 2));
  writeFileSync(join(out, 'retries.json'), JSON.stringify(walker.retries, null, 2));
  console.log(`retried after a frame reload: ${walker.retries.length} ${walker.retries.join(', ')}`);
  await recorder.save();
  await context.close();
  console.log(`recorded ${walker.steps.length} steps, ${recorder.entries.size} stored responses`);
} finally {
  await browser.close();
}
