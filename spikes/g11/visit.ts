// G11 spike: shared module walk for record.ts (real backend) and replay.ts (HAR only).
import { join } from 'node:path';
import type { Page } from 'playwright-core';

export interface ModuleResult {
  module: string;
  url: string;
  title: string;
  errors: string[];
  failed: string[];
  /** Level B probes: in-module links followed and what happened */
  probes: { href: string; errors: string[]; failed: string[] }[];
}

/** Opens each module through the core module menu API and records what went wrong. `module@id=5` adds params. */
export async function visitModules(
  page: Page,
  modules: string[],
  shots: string,
  probe = 3,
  password?: string,
): Promise<ModuleResult[]> {
  let errors: string[] = [];
  let failed: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror ${error.message.slice(0, 200)}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console ${message.text().slice(0, 200)}`);
  });
  page.on('requestfailed', (request) => failed.push(`${request.method()} ${short(request.url())} ${request.failure()?.errorText ?? ''}`));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.request().method()} ${short(response.url())}`);
  });
  const results: ModuleResult[] = [];
  for (const module of modules) {
    errors = [];
    failed = [];
    const [identifier, params = ''] = module.split('@');
    const ok = await page
      .evaluate(
        ([id, query]) => {
          // biome-ignore lint/suspicious/noExplicitAny: spike
          const app = (globalThis as any).TYPO3?.ModuleMenu?.App;
          if (!app) return 'no TYPO3.ModuleMenu.App';
          app.showModule(id, query);
          return 'ok';
        },
        [identifier, params],
      )
      .catch((error: Error) => error.message);
    await settle(page);
    // Sudo mode (v14 admin modules): verify once while recording; the replay gets the module behind it
    const sudo = page.locator('input[type="password"]:visible').first();
    if (password && (await sudo.count()) > 0) {
      await sudo.fill(password);
      await sudo.press('Enter');
      await settle(page);
      errors = [];
      failed = [];
      await page.evaluate(([id, query]) => (globalThis as any).TYPO3.ModuleMenu.App.showModule(id, query), [identifier, params]);
      await settle(page);
    }
    const frame = page.frames().find((candidate) => candidate.name() === 'list_frame') ?? page.frames()[1];
    const url = frame ? short(frame.url()) : '';
    const title = frame ? await frame.title().catch(() => '') : '';
    await page.screenshot({ path: join(shots, `${module.replace(/[^a-z0-9_-]/gi, '_')}.png`) });
    const result: ModuleResult = { module, url, title, errors: ok === 'ok' ? errors : [ok, ...errors], failed, probes: [] };
    // Level B: follow the first in-module links (same backend, no actions that write)
    if (frame && probe > 0) {
      const hrefs = await frame
        .$$eval('a[href*="/typo3/"]', (links) =>
          links
            .map((link) => (link as HTMLAnchorElement).getAttribute('href') ?? '')
            .filter((href) => !/delete|logout|cmd\[|redirect|tce_db|clear|flush|download|export/i.test(href)),
        )
        .catch(() => [] as string[]);
      for (const href of [...new Set(hrefs)].slice(0, probe)) {
        errors = [];
        failed = [];
        await frame.evaluate((target) => {
          location.href = target;
        }, href).catch(() => {});
        await settle(page);
        result.probes.push({ href: short(href), errors, failed });
      }
    }
    results.push(result);
    console.log(`${module}: ${result.errors.length} errors, ${result.failed.length} failed, probes ${result.probes.map((p) => p.errors.length + p.failed.length).join('/')}`);
  }
  return results;
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(600);
}

function short(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, '').replace(/token=[0-9a-f]+/g, 'token=…').slice(0, 160);
}
