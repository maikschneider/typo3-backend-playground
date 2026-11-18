// G11 spike: visits every module of the running instance in the real backend frame, records everything into a HAR
// (rec-v<major>/backend.har.zip) plus a baseline per module: console errors, failed requests, screenshot.
// `node spikes/g11/record.ts <13|14> [module …]`
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { launchChromium } from '../../src/cli/browser.ts';
import { login } from '../../snapshot/crawl.ts';
import { visitModules } from './visit.ts';

const major = Number(process.argv[2]) as 13 | 14;
const state = JSON.parse(readFileSync(join(import.meta.dirname, `state-v${major}.json`), 'utf8')) as {
  url: string;
  password: string;
};
const out = join(import.meta.dirname, `rec-v${major}`);
mkdirSync(join(out, 'shots'), { recursive: true });

const browser = await launchChromium();
try {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    recordHar: { path: join(out, 'backend.har.zip'), content: 'attach', urlFilter: /127\.0\.0\.1/ },
  });
  const page: Page = await context.newPage();
  // The frame document as requested (core rewrites the address bar to the module URL afterwards)
  const mainResponse = page.waitForResponse((response) => response.url().includes('/typo3/main?'));
  await login(page, state);
  writeFileSync(join(out, 'main-url.txt'), (await mainResponse).url());
  const modules = await page.evaluate(() => {
    const nav = document.querySelector('[data-modules-information]');
    return Object.keys(JSON.parse(nav?.getAttribute('data-modules-information') ?? '{}'));
  });
  writeFileSync(join(out, 'modules.json'), JSON.stringify(modules, null, 2));
  // Level B matrix: page-based modules × demo pages (frontend demo root, its first subpages, one TCA demo page)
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
  const matrix = ['web_layout', 'records', 'web_info_overview', 'web_ts'].flatMap((module) =>
    pageIds.map((id) => `${module}@id=${id}`),
  );
  const only = process.argv.slice(3);
  const results = await visitModules(page, only.length ? only : [...modules, ...matrix], join(out, 'shots'), 3, state.password);
  writeFileSync(join(out, 'baseline.json'), JSON.stringify(results, null, 2));
  await context.close();
  console.log(`recorded ${results.length} modules`);
} finally {
  await browser.close();
}
