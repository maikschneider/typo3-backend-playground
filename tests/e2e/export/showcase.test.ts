import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launchChromium } from '../../../src/cli/browser.ts';
import { exportSite } from '../../../src/export/export.ts';
import { serveStatic } from '../../../src/export/static-server.ts';
import { type Major, packageRoot, typo3Dir } from '../../../src/paths.ts';
import { Project } from '../../../src/project/project.ts';
import type { PlaygroundServer } from '../../../src/server/server.ts';

/**
 * The click dummy (PLAN.md 11): `examples/showcase` exported below a sub-path and served by a plain static file
 * server; the tour, the demo state and the frame have to work without the playground server.
 */
const base = '/typo3-backend-playground/';
const scenario = 'plan-an-event';
const steps = 7;
// CI syncs one major per recipe job (`test:recipes:<major>`)
const majors = ([13, 14] as Major[]).filter((major) => existsSync(join(typo3Dir(major), 'manifest.json')));
const state = {} as { server: PlaygroundServer; browser: Browser; site: string };

before(async () => {
  state.site = mkdtempSync(join(tmpdir(), 'tbp-e2e-export-'));
  await exportSite(new Project(join(packageRoot, 'examples/showcase')), { out: state.site, base, majors });
  state.server = await serveStatic(state.site, base, { port: 0, host: '127.0.0.1' });
  state.browser = await launchChromium();
});

after(async () => {
  await state.browser?.close();
  await state.server?.close();
  rmSync(state.site, { recursive: true, force: true });
});

/** A fresh page that records console errors, uncaught exceptions and failed requests. */
async function open(path: string): Promise<{ page: Page; errors: string[]; close: () => Promise<void> }> {
  const context = await state.browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(state.server.url + path);
  return { page, errors, close: () => context.close() };
}

const presenter = (page: Page) => page.locator('tbp-presenter');
const rows = (page: Page) => page.frameLocator('iframe[name="list_frame"]').locator('#event-planner-events tbody tr');
const newEvent = (page: Page) =>
  page.frameLocator('iframe[name="list_frame"]').locator('#event-planner-events tr[data-event-uid="10"]');

async function stepReady(page: Page, step: number): Promise<void> {
  await page
    .locator(`tbp-presenter[data-step="${step}"]:is([data-status="ready"], [data-status="failed"])`)
    .waitFor({ state: 'attached', timeout: 60_000 });
  assert.equal(await presenter(page).getAttribute('data-status'), 'ready', `step ${step} failed`);
}

describe('static export of examples/showcase', () => {
  for (const major of majors) {
    it(`TYPO3 ${major}: export: the tour runs through every step on a sub-path`, async () => {
      const { page, errors, close } = await open(`${base}${major}/typo3/?tour=${scenario}`);
      await stepReady(page, 1);
      assert.equal(await rows(page).count(), 3);
      assert.match((await presenter(page).locator('.count').textContent()) ?? '', /^1 \/ 7$/);
      for (let step = 2; step <= steps; step++) {
        await presenter(page).locator('button[data-action="next"]').click();
        await stepReady(page, step);
        if (step === 5) {
          await page.getByText('"Summer barbecue" was added to the page.').waitFor();
          assert.equal(await rows(page).count(), 4);
        }
      }
      // Step 6 selected "Workshops" in the page tree, step 7 "Events" again: the new event survived the reloads
      assert.equal(await newEvent(page).count(), 1);
      assert.equal(await presenter(page).locator('button[data-action="next"]').isDisabled(), true);
      assert.ok(new URL(page.url()).pathname.startsWith(`${base}${major}/typo3/module/web/event-planner/`));
      assert.deepEqual(errors, []);
      await close();
    });

    it(`TYPO3 ${major}: export: deep link, back and keys replay the steps on a fresh demo state`, async () => {
      const { page, errors, close } = await open(`${base}${major}/typo3/?tour=${scenario}&step=5`);
      await stepReady(page, 5);
      assert.equal(await newEvent(page).count(), 1, 'the deep link created the event exactly once');

      await presenter(page).locator('button[data-action="prev"]').click();
      await stepReady(page, 4);
      await page.locator('.modal-multi-step-wizard .carousel-item.active[data-bs-slide="summary"]').waitFor();
      const saved = await page.evaluate((key) => sessionStorage.getItem(key), `tbp-state:${base}:${major}`);
      assert.equal((JSON.parse(saved ?? '{"events":[]}') as { events: unknown[] }).events.length, 5);

      await page.goto(`${state.server.url}${base}${major}/typo3/?tour=${scenario}&step=1`);
      await stepReady(page, 1);
      await page.keyboard.press('ArrowRight');
      await stepReady(page, 2);
      await page.keyboard.press('h');
      assert.equal(
        await presenter(page)
          .locator('.card')
          .evaluate((card) => getComputedStyle(card).visibility),
        'hidden',
      );
      assert.deepEqual(errors, []);
      await close();
    });

    it(`TYPO3 ${major}: export: the demo state survives module switches and reloads, Reset restores it`, async () => {
      const { page, errors, close } = await open(`${base}${major}/typo3/?tour=${scenario}&step=7`);
      await stepReady(page, 7);
      await presenter(page).locator('button[data-action="close"]').click();
      assert.equal(await presenter(page).locator('.card').isHidden(), true);

      await page.locator('[data-modulemenu-identifier="web_layout"]').click();
      await page.frameLocator('iframe[name="list_frame"]').locator('.module[data-module-name="web_layout"]').waitFor();
      await page.locator('[data-modulemenu-identifier="web_eventplanner"]').click();
      await newEvent(page).waitFor();

      await page.reload();
      await newEvent(page).waitFor();
      assert.equal(await rows(page).count(), 4);

      await page.evaluate(() => Object.assign(window, { beforeReset: true }));
      await presenter(page).locator('button[data-action="reset"]').click();
      await page.waitForFunction(() => !('beforeReset' in window));
      await page.waitForURL(new RegExp(`${base}${major}/typo3/module/web/event-planner/\\?id=2$`));
      await rows(page).nth(2).waitFor();
      assert.equal(await newEvent(page).count(), 0);
      assert.equal(await rows(page).count(), 3);
      assert.deepEqual(errors, []);
      await close();
    });
  }
});
