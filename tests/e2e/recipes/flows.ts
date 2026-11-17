import assert from 'node:assert/strict';
import type { FrameLocator, Page, Response } from 'playwright-core';

/**
 * The main flow of each recipe, shared by the recipe e2e tests (playground) and the port test
 * (`snapshot/port-test.ts`, the same extension installed in real TYPO3). `content` is where the module renders:
 * the page itself in standalone mode, the module iframe in the backend frame; modals and notifications
 * always render in `page`. `key` is the extension key with dashes (`tbp new --ext acme/e2e_demo` → `e2e-demo`).
 */
export interface FlowContext {
  page: Page;
  content: Page | FrameLocator;
  key: string;
  /** Playground mocks answer with a delay, so states during a request can be asserted. */
  delayedMocks: boolean;
}

export type Recipe = 'wizard' | 'module' | 'ajax-action' | 'lit-element';

export const flows: Record<Recipe, (context: FlowContext) => Promise<void>> = {
  async wizard({ page, content }) {
    await content.locator('#recent-runs li').first().waitFor();
    assert.equal(await content.locator('#recent-runs li').count(), 2);

    await content.locator('#open-wizard').click();
    const wizard = page.locator('.modal-multi-step-wizard');
    await wizard.locator('.carousel-item.active[data-bs-slide="name"]').waitFor();
    // The progress tracker needs the top-level module import handler.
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
  },

  async module({ page, content, key }) {
    const rows = content.locator(`#${key}-imports tbody tr`);
    await rows.first().waitFor();
    assert.equal(await rows.count(), 3);
    assert.deepEqual(await content.locator('.typo3-messages .alert-title').allTextContents(), [
      'Next run tonight',
      'An import failed',
    ]);
    const newButton = content
      .locator('.t3js-module-docheader-bar-buttons, .t3js-module-docheader-buttons')
      .locator(`a.t3js-${key}-new`);
    assert.equal((await newButton.textContent())?.trim(), 'New import');

    await newButton.click();
    const createModal = page.locator('typo3-backend-modal');
    await createModal.locator('input[type="text"]').first().fill('Autumn feed');
    await createModal.locator('button[name="create"]').click();
    await page.getByText('"Autumn feed" runs tonight for the first time.').waitFor();
    await createModal.waitFor({ state: 'detached' });
    assert.equal(await rows.count(), 4);
    assert.equal((await rows.last().locator('.badge').textContent())?.trim(), 'Not run yet');

    await content.locator(`.t3js-${key}-delete-failed`).click();
    const confirm = page.locator('typo3-backend-modal');
    await confirm.getByText('Delete "Legacy newsletter"?').waitFor();
    await confirm.locator('button[name="delete"]').click();
    await content.locator('tr[data-import-status="error"]').waitFor({ state: 'detached' });
    assert.equal(await rows.count(), 3);
  },

  async 'ajax-action'({ page, content, key, delayedMocks }) {
    const main = content.locator('tr[data-site="main"]');
    await main.waitFor();
    assert.equal(await content.locator(`#${key}-sites tbody tr`).count(), 3);
    assert.equal((await main.locator('.col-pages').textContent())?.trim(), '12');

    const button = main.locator('button');
    await button.click();
    if (delayedMocks) {
      await main.locator('typo3-backend-icon[identifier="spinner-circle"]').waitFor();
      assert.equal(await button.isDisabled(), true);
    }
    await page.getByText('Main site: 128 pages cached.').waitFor();
    assert.equal((await main.locator('.col-pages').textContent())?.trim(), '128');
    assert.equal(await button.isDisabled(), false);
    assert.equal(await main.locator('typo3-backend-icon[identifier="spinner-circle"]').count(), 0);

    await content.locator('tr[data-site="archive"] button').click();
    await page.getByText('Archive did not answer.').waitFor();
  },

  async 'lit-element'({ page, content, key }) {
    const checklist = content.locator(`${key}-checklist`);
    const items = checklist.locator('li');
    const progress = checklist.locator('typo3-backend-progress-bar');
    await items.first().waitFor();
    assert.equal(await items.count(), 3);
    assert.equal(await progress.getAttribute('value'), '1');
    assert.equal(await progress.getAttribute('max'), '3');

    let saved = 0;
    const countSaves = (response: Response) => {
      if (response.url().includes(`/${key}/toggle`)) saved++;
    };
    page.on('response', countSaves);
    // Two requests in flight at once, as when an editor ticks quickly
    await content.locator(`#${key}-item-2`).check();
    await checklist.locator('typo3-backend-progress-bar[value="2"]').waitFor();
    await content.locator(`#${key}-item-3`).check();
    const complete = page.getByText('Every item is done. Ready to release.');
    await complete.first().waitFor();
    for (let waited = 0; saved < 2; waited += 50) {
      assert.ok(waited < 10_000, `${saved} of 2 toggle requests answered after 10 s`);
      await page.waitForTimeout(50);
    }
    page.off('response', countSaves);
    await page.waitForTimeout(300);
    assert.equal(await complete.count(), 1);
    assert.equal(await progress.getAttribute('value'), '3');

    await content.locator(`#${key}-hide-done`).check();
    await checklist.getByText('Nothing left to do.').waitFor();
    assert.equal(await items.count(), 0);
  },
};
