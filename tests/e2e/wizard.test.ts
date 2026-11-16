import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Browser } from 'playwright-core';
import { launchChromium } from '../../src/cli/browser.ts';
import { createProject } from '../../src/cli/new.ts';
import { Project } from '../../src/project/project.ts';
import { type PlaygroundServer, startServer } from '../../src/server/server.ts';

/**
 * Recipe e2e (PLAN.md 7): `new` the wizard recipe, serve it and click the main flow on 13 and 14.
 * Needs `npm run sync 13 14` and a Chromium (see src/cli/browser.ts).
 */

const scratch = mkdtempSync(join(tmpdir(), 'tbp-e2e-'));
let server: PlaygroundServer;
let browser: Browser;

before(async () => {
  createProject({
    target: join(scratch, 'demo'),
    recipe: 'wizard',
    extension: { vendor: 'acme', extKey: 'e2e_demo' },
  });
  server = await startServer(new Project(join(scratch, 'demo')), {
    port: 0,
    host: '127.0.0.1',
    dev: false,
    log: () => {},
  });
  browser = await launchChromium();
});

after(async () => {
  await browser?.close();
  await server?.close();
  rmSync(scratch, { recursive: true, force: true });
});

describe('wizard recipe', () => {
  for (const major of [13, 14]) {
    it(`TYPO3 ${major}: open, Next ×2, finish, notification`, async () => {
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(error.message));

      const response = await page.goto(`${server.url}/${major}/typo3/module/web/e2e-demo`, {
        waitUntil: 'networkidle',
      });
      assert.equal(response?.status(), 200);
      assert.equal(await page.locator('#recent-runs li').count(), 2);

      await page.click('#open-wizard');
      const wizard = page.locator('.modal-multi-step-wizard');
      await wizard.locator('.carousel-item.active[data-bs-slide="name"]').waitFor();
      // The progress tracker needs the top-level module import handler (module-only mode provides it).
      await wizard.locator('typo3-backend-progress-tracker').waitFor();
      await wizard.locator('input[type="text"]').fill('Autumn');

      await wizard.locator('button[name="next"]').click();
      await wizard.locator('.carousel-item.active[data-bs-slide="options"]').waitFor();
      await wizard.locator('input[type="checkbox"]').check();
      await wizard.locator('button[name="next"]').click();
      await wizard.locator('.carousel-item.active[data-bs-slide="summary"]').waitFor();
      assert.match(
        (await wizard.locator('.carousel-item.active').textContent()) ?? '',
        /Autumn\s*Editors will be notified\./,
      );

      await wizard.locator('button[name="next"]').click();
      await page.getByText('"Autumn" is ready.').waitFor();
      await wizard.waitFor({ state: 'detached' });
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
});
