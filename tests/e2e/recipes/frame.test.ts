import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Page } from 'playwright-core';
import { serveRecipe } from './recipe.ts';

/**
 * The backend frame (PLAN.md 4, gate G8) with the module recipe, whose module shows the page tree, and core
 * modules as placeholders. A module URL opened in the browser redirects into the frame, like core does.
 */
const recipe = serveRecipe('module', 'e2e_frame', { frame: true });

const moduleFrame = (page: Page) => page.frames().find((frame) => frame.name() === 'list_frame');
const iframePath = (page: Page) => {
  const url = new URL(moduleFrame(page)?.url() ?? 'about:blank');
  url.searchParams.delete('token');
  return url.pathname + url.search;
};
const addressBar = (page: Page) => new URL(page.url()).pathname + new URL(page.url()).search;
const tree = (page: Page) => page.locator('[role="treeitem"]');

async function moduleLoaded(page: Page, identifier: string): Promise<void> {
  await page
    .frameLocator('iframe[name="list_frame"]')
    .locator(`.module[data-module-name="${identifier}"]`)
    .waitFor({ timeout: 15_000 });
}

describe('backend frame', () => {
  for (const major of [13, 14]) {
    it(`TYPO3 ${major}: frame: deep link mounts the menu, page tree and module`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-frame`);
      await moduleLoaded(page, 'web_e2eframe');
      // G8: the page tree mounts on the initial load of a module with a navigation component (failed in the 14 spike)
      await tree(page).nth(1).waitFor({ timeout: 15_000 });
      assert.deepEqual((await tree(page).allInnerTexts()).map((text) => text.trim()).slice(0, 2), [
        'e2e_frame',
        'styleguide TCA demo',
      ]);
      const active = page.locator('.modulemenu-action-active, .modulemenu-action[aria-current="location"]');
      const activeIdentifiers = await active.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-modulemenu-identifier')),
      );
      assert.equal(activeIdentifiers.at(-1), 'web_e2eframe');
      // G8: no group or module icon falls back to the "not found" icon (the 14 spike showed "?" for its group)
      const icons = page.locator('[data-modulemenu] [data-identifier]');
      assert.ok((await icons.count()) > 10);
      assert.equal(await page.locator('[data-modulemenu] [data-identifier="default-not-found"]').count(), 0);
      assert.equal(addressBar(page), `/${major}/typo3/module/web/e2e-frame`);
      assert.deepEqual(errors, []);
      await close();
    });

    it(`TYPO3 ${major}: frame: tree click, reload and back/forward keep the module state`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-frame`);
      await moduleLoaded(page, 'web_e2eframe');
      await tree(page).nth(1).click();
      await page.waitForURL(`**/${major}/typo3/module/web/e2e-frame?id=1`);
      assert.equal(iframePath(page), `/${major}/typo3/module/web/e2e-frame?id=1`);

      // G8: reload on the deep link restores module, page id and tree selection
      await page.reload();
      await moduleLoaded(page, 'web_e2eframe');
      await page.waitForURL(`**/${major}/typo3/module/web/e2e-frame?id=1`);
      assert.equal(addressBar(page), `/${major}/typo3/module/web/e2e-frame?id=1`);
      assert.equal(iframePath(page), `/${major}/typo3/module/web/e2e-frame?id=1`);
      await page.locator('.node-selected').first().waitFor({ timeout: 15_000 });
      assert.equal(((await page.locator('.node-selected').first().textContent()) ?? '').trim(), 'styleguide TCA demo');

      // A core module: placeholder page, keeps the page id; then back and forward
      await page.locator('[data-modulemenu-identifier="web_layout"]').click();
      await moduleLoaded(page, 'web_layout');
      assert.match(addressBar(page), new RegExp(`^/${major}/typo3/module/web/layout\\?id=1`));
      const placeholder = page.frameLocator('iframe[name="list_frame"]').locator('.callout-title');
      assert.match(((await placeholder.textContent()) ?? '').trim(), /isn't available in the playground$/);
      await page.goBack();
      await moduleLoaded(page, 'web_e2eframe');
      assert.equal(addressBar(page), `/${major}/typo3/module/web/e2e-frame?id=1`);
      await page.goForward();
      await moduleLoaded(page, 'web_layout');

      // A module without a navigation component hides the page tree
      await page.locator('[data-modulemenu-identifier="site_configuration"]').click();
      await moduleLoaded(page, 'site_configuration');
      await page.locator('[role="tree"]').waitFor({ state: 'hidden', timeout: 15_000 });
      assert.deepEqual(errors, []);
      await close();
    });
  }
});
