import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { buildSite } from '../../../scripts/site.ts';
import { launchChromium } from '../../../src/cli/browser.ts';
import { serveStatic } from '../../../src/export/static-server.ts';
import { type Major, typo3Dir } from '../../../src/paths.ts';
import type { PlaygroundServer } from '../../../src/server/server.ts';

/**
 * The project website (`npm run site`, `.github/workflows/pages.yml`) served below the GitHub Pages sub-path:
 * the landing page, its links and the live demo of every synced TYPO3 version. With `TBP_SITE_REPLAY=<bundle or
 * folder of replay-v<major>.tar.gz>` the site carries the recorded backend too (`backend/<major>/typo3/`), and its
 * frame and a core module are checked; without it those tests are skipped.
 */
const base = '/typo3-backend-playground/';
const steps = 7;
// CI syncs one major per recipe job (`test:recipes:<major>`)
const majors = ([13, 14] as Major[]).filter((major) => existsSync(join(typo3Dir(major), 'manifest.json')));
const replay = process.env.TBP_SITE_REPLAY;
const state = {} as { server: PlaygroundServer; browser: Browser; site: string };

before(async () => {
  state.site = mkdtempSync(join(tmpdir(), 'tbp-e2e-site-'));
  await buildSite({ out: state.site, base, majors, ...(replay ? { replay } : {}) });
  state.server = await serveStatic(state.site, base, { port: 0, host: '127.0.0.1' });
  state.browser = await launchChromium();
});

after(async () => {
  await state.browser?.close();
  await state.server?.close();
  rmSync(state.site, { recursive: true, force: true });
});

async function open(path: string): Promise<{ page: Page; errors: string[]; close: () => Promise<void> }> {
  const context = await state.browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`);
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(state.server.url + path);
  return { page, errors, close: () => context.close() };
}

describe('project website', () => {
  for (const major of majors) {
    it(`TYPO3 ${major}: site: the landing page renders and its local links resolve`, async () => {
      const { page, errors, close } = await open(base);
      await page.locator('h1').waitFor();
      await page.waitForLoadState('load');
      const images = await page.locator('img').evaluateAll((elements) =>
        elements.map((element) => ({
          src: (element as unknown as { currentSrc: string }).currentSrc,
          width: (element as unknown as { naturalWidth: number }).naturalWidth,
        })),
      );
      assert.ok(images.length >= 8, `${images.length} images`);
      for (const image of images) {
        // lazy images outside the viewport have no currentSrc yet; their URLs are checked with the links
        if (image.src) assert.ok(image.width > 0, `${image.src} did not load`);
      }
      const urls = await page
        .locator('a[href], img[src], link[href]')
        .evaluateAll((elements) =>
          elements.map(
            (element) =>
              (element as unknown as { href?: string; src?: string }).href ||
              (element as unknown as { src: string }).src,
          ),
        );
      // A CI job syncs one version, so the site has only that version's demo
      const missing = majors.length === 2 ? [] : ([13, 14] as Major[]).filter((other) => !majors.includes(other));
      const local = [...new Set(urls)].filter(
        (url) =>
          url.startsWith(state.server.url) &&
          !missing.some((other) => url.includes(`/demo/v${other}/`) || url.includes(`/demo/_t3/${other}/`)),
      );
      assert.ok(local.some((url) => url.includes(`/demo/v${major}/`)));
      assert.equal(
        local.some((url) => url.includes(`/backend/${major}/typo3/`)),
        Boolean(replay) && majors.length === 2,
        'the backend section follows the recording',
      );
      for (const url of local) {
        const response = await fetch(url);
        await response.arrayBuffer();
        assert.equal(response.status, 200, url);
      }
      assert.deepEqual(errors, []);
      await close();
    });

    it(`TYPO3 ${major}: site: demo/v${major}/ starts the tour, and it runs to the end`, async () => {
      const { page, errors, close } = await open(`${base}demo/v${major}/`);
      const presenter = page.locator('tbp-presenter');
      for (let step = 1; step <= steps; step++) {
        if (step > 1) await presenter.locator('button[data-action="next"]').click();
        await page
          .locator(`tbp-presenter[data-step="${step}"]:is([data-status="ready"], [data-status="failed"])`)
          .waitFor({ state: 'attached', timeout: 60_000 });
        assert.equal(await presenter.getAttribute('data-status'), 'ready', `step ${step} failed`);
      }
      const url = new URL(page.url());
      assert.ok(url.pathname.startsWith(`${base}demo/${major}/typo3/`), url.pathname);
      assert.deepEqual(errors, []);
      await close();
    });

    it(`TYPO3 ${major}: site: backend/${major}/typo3/ is the recorded backend`, {
      skip: replay ? false : 'TBP_SITE_REPLAY not set',
    }, async () => {
      const { page, errors, close } = await open(`${base}backend/${major}/typo3/`);
      const settled = (identifier: string) =>
        page.waitForFunction(
          (name) => {
            const doc = document.querySelector<HTMLIFrameElement>('iframe[name="list_frame"]')?.contentDocument;
            return doc?.readyState === 'complete' && doc.querySelector(`[data-module-name="${name}"]`) !== null;
          },
          identifier,
          { timeout: 30_000 },
        );
      // The recorded start module, under the recording's badge; idle first: navigating away cancels its requests
      await settled('dashboard');
      await page.waitForLoadState('networkidle');
      assert.equal(await page.getByText('Recorded TYPO3 backend').count(), 1);
      // A core module the playground alone can't show: the record list of the styleguide root, recorded
      const list = major === 13 ? 'web_list' : 'records';
      await page.evaluate(
        (identifier) =>
          (
            window as unknown as { TYPO3: { ModuleMenu: { App: { showModule: (i: string, p: string) => unknown } } } }
          ).TYPO3.ModuleMenu.App.showModule(identifier, 'id=1'),
        list,
      );
      await settled(list);
      const frame = page.frameLocator('iframe[name="list_frame"]');
      assert.equal(await frame.getByText('Not in this demo').count(), 0);
      assert.ok((await frame.locator('table').count()) > 0, 'the record list has tables');
      assert.deepEqual(errors, []);
      await close();
    });
  }
});
