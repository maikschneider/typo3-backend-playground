import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { serveRecipe } from './recipe.ts';

const recipe = serveRecipe('module', 'e2e_demo');

describe('module recipe', () => {
  for (const major of [13, 14]) {
    it(`TYPO3 ${major}: docheader, flash messages, create in a modal, delete after confirm`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
      const rows = page.locator('#e2e-demo-imports tbody tr');
      assert.equal(await rows.count(), 3);
      assert.deepEqual(await page.locator('.typo3-messages .alert-title').allTextContents(), [
        'Next run tonight',
        'An import failed',
      ]);
      const newButton = page
        .locator('.t3js-module-docheader-bar-buttons, .t3js-module-docheader-buttons')
        .locator('a.t3js-e2e-demo-new');
      assert.equal((await newButton.textContent())?.trim(), 'New import');

      await newButton.click();
      const createModal = page.locator('typo3-backend-modal');
      await createModal.locator('input[type="text"]').first().fill('Autumn feed');
      await createModal.locator('button[name="create"]').click();
      await page.getByText('"Autumn feed" runs tonight for the first time.').waitFor();
      await createModal.waitFor({ state: 'detached' });
      assert.equal(await rows.count(), 4);
      assert.equal((await rows.last().locator('.badge').textContent())?.trim(), 'Not run yet');

      await page.click('.t3js-e2e-demo-delete-failed');
      const confirm = page.locator('typo3-backend-modal');
      await confirm.getByText('Delete "Legacy newsletter"?').waitFor();
      await confirm.locator('button[name="delete"]').click();
      await page.locator('tr[data-import-status="error"]').waitFor({ state: 'detached' });
      assert.equal(await rows.count(), 3);
      assert.deepEqual(errors, []);
      await close();
    });
  }
});
