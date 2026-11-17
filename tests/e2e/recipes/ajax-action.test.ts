import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { serveRecipe } from './recipe.ts';

const recipe = serveRecipe('ajax-action', 'e2e_demo');

describe('ajax-action recipe', () => {
  for (const major of [13, 14]) {
    it(`TYPO3 ${major}: spinner while running, success and warning notifications`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
      const main = page.locator('tr[data-site="main"]');
      assert.equal(await page.locator('#e2e-demo-sites tbody tr').count(), 3);
      assert.equal((await main.locator('.col-pages').textContent())?.trim(), '12');

      const button = main.locator('button');
      await button.click();
      await main.locator('typo3-backend-icon[identifier="spinner-circle"]').waitFor();
      assert.equal(await button.isDisabled(), true);
      await page.getByText('Main site: 128 pages cached.').waitFor();
      assert.equal((await main.locator('.col-pages').textContent())?.trim(), '128');
      assert.equal(await button.isDisabled(), false);
      assert.equal(await main.locator('typo3-backend-icon[identifier="spinner-circle"]').count(), 0);

      await page.locator('tr[data-site="archive"] button').click();
      await page.getByText('Archive did not answer.').waitFor();
      assert.deepEqual(errors, []);
      await close();
    });
  }
});
