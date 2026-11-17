import assert from 'node:assert/strict';
import type { Frame, FrameLocator, Page, Response } from 'playwright-core';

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

export type Recipe = 'wizard' | 'wizard-form' | 'module' | 'ajax-action' | 'lit-element' | 'formengine-element';

/** The frame the module renders in, to run code in its window. */
async function moduleFrame(content: Page | FrameLocator): Promise<Frame> {
  if ('mainFrame' in content) return content.mainFrame();
  const frame = await (await content.owner().elementHandle())?.contentFrame();
  assert.ok(frame, 'module iframe not found');
  return frame;
}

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

  async 'wizard-form'({ page, content, key }) {
    const rows = content.locator(`#${key}-events tbody tr`);
    await rows.first().waitFor();
    assert.equal(await rows.count(), 2);

    await content.locator(`.t3js-${key}-new`).click();
    const wizard = page.locator('.modal-multi-step-wizard');
    const next = wizard.locator('button[name="next"]');
    const title = wizard.locator(`#${key}-title`);
    const date = wizard.locator(`#${key}-date`);
    // The slide callback marks its fields when it listens (on 13 only after the modal faded in).
    await wizard.locator(`#${key}-title[data-ready]`).waitFor();
    assert.equal(await next.isDisabled(), true);
    assert.equal(await wizard.locator('.has-error').count(), 0, 'an untouched step shows no errors');

    // Invalid: a cleared title is marked and keeps "Next" locked
    await title.fill('Summer party');
    await title.fill('   ');
    await wizard.locator(`.form-group.has-error #${key}-title.is-invalid`).waitFor();
    assert.equal(await wizard.locator(`#${key}-title-error`).isVisible(), true);
    assert.equal(await next.isDisabled(), true);
    // Still invalid: the date is missing
    await title.fill('Summer party');
    assert.equal(await wizard.locator('.has-error').count(), 0);
    assert.equal(await next.isDisabled(), true);
    await date.fill('2027-07-02');
    assert.equal(await next.isDisabled(), false);

    await next.click();
    const category = wizard.locator(`#${key}-category`);
    await wizard.locator(`#${key}-category[data-ready]`).waitFor();
    assert.equal(await next.isDisabled(), true);
    await category.selectOption('meetup');
    await wizard.locator(`#${key}-published`).check();
    assert.equal(await next.isDisabled(), false);
    // Back and forth: the first step is validated again on its revisit and stays valid
    await wizard.locator('button[name="prev"]').click();
    await wizard.locator('.carousel-item.active[data-bs-slide="details"]').waitFor();
    assert.equal(await title.inputValue(), 'Summer party');
    await next.click();
    await wizard.locator('.carousel-item.active[data-bs-slide="options"]').waitFor();
    assert.equal(await next.isDisabled(), false);

    await next.click();
    await wizard.locator('.carousel-item.active[data-bs-slide="summary"]').waitFor();
    assert.match(
      (await wizard.locator('.carousel-item.active').textContent()) ?? '',
      /Summer party\s*Meetup · 2027-07-02\s*Goes live right away\./,
    );
    await next.click();
    await page.getByText('"Summer party" was added to the list.').waitFor();
    await wizard.waitFor({ state: 'detached' });
    // The row comes from the list route, so the create route wrote it to the state (playground) or registry (PHP)
    await content.locator(`#${key}-events tbody tr:nth-child(3)`).waitFor();
    assert.equal(await rows.count(), 3);
    assert.match((await rows.last().textContent()) ?? '', /Summer party\s*2027-07-02\s*Meetup\s*Published/);

    // The server validates the same rules (a request outside the page, so the console stays clean)
    const frame = await moduleFrame(content);
    const route = `${key.replaceAll('-', '_')}_create`;
    const url = new URL(String(await frame.evaluate(`TYPO3.settings.ajaxUrls[${JSON.stringify(route)}]`)), frame.url());
    const rejected = await page.request.post(url.href, {
      form: { title: ' ', date: '2027-02-30', category: 'party', published: '1' },
    });
    assert.equal(rejected.status(), 400);
    assert.deepEqual(await rejected.json(), { success: false, errors: ['title', 'date', 'category'] });
    const outOfRange = await page.request.post(url.href, {
      form: { title: 'Summer party', date: '2027-13-45', category: 'meetup', published: '0' },
    });
    assert.equal(outOfRange.status(), 400);
    assert.deepEqual(await outOfRange.json(), { success: false, errors: ['date'] });
    assert.equal(await rows.count(), 3);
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

  async 'formengine-element'({ page, content, key }) {
    // The module links to core's edit form of a new product
    await content.locator(`#${key}-new`).click();
    const stars = content.locator(`${key}-stars`);
    const title = content.locator('input[data-formengine-input-name$="[title]"]');
    const save = content.locator('button[name="_savedok"]');
    await stars.locator('button').first().waitFor();
    // FormEngine runs: saving with the required title empty shows core's alert and marks the field
    await content.locator('input[data-formengine-input-name$="[title]"][data-formengine-input-initialized]').waitFor();
    await save.click();
    const alert = page.locator('.modal-body').filter({ hasText: 'not yet correctly filled in' });
    await alert.waitFor();
    await page.locator('.modal-footer button').first().click();
    await alert.waitFor({ state: 'hidden' });
    assert.equal(
      await content
        .locator(
          '.has-error input[data-formengine-input-name$="[title]"], input.has-error[data-formengine-input-name$="[title]"]',
        )
        .count(),
      1,
    );

    // The element keeps its value in the hidden input FormEngine posts
    await title.fill('Desk lamp');
    await stars.locator('button[data-value="4"]').click();
    assert.equal(await stars.locator('button.btn-primary').count(), 4);
    assert.equal(await stars.locator('input[type="hidden"]').inputValue(), '4');
    await stars.locator('[data-rating-output]', { hasText: '4 of 5' }).waitFor();
    await save.click();

    // Saved: the form of the stored record (a uid instead of NEW…) renders the posted value
    await content
      .locator(
        'input[data-formengine-input-name$="[title]"]:not([data-formengine-input-name*="[NEW"])[data-formengine-input-initialized]',
      )
      .waitFor();
    await stars.locator('[data-rating-output]', { hasText: '4 of 5' }).waitFor();
    assert.equal(await stars.locator('input[type="hidden"]').inputValue(), '4');
    assert.equal(await stars.locator('button.btn-primary').count(), 4);
    assert.equal(await title.inputValue(), 'Desk lamp');
    // Clicking the current rating again clears it
    await stars.locator('button[data-value="4"]').click();
    assert.equal(await stars.locator('button.btn-primary').count(), 0);
    await stars.locator('[data-rating-output]', { hasText: 'Not rated' }).waitFor();
  },
};
