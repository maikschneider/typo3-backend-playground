import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flows } from './flows.ts';
import { serveRecipe } from './recipe.ts';

const recipe = serveRecipe('lit-element', 'e2e_demo');

describe('lit-element recipe', () => {
  for (const major of [13, 14]) {
    it(`TYPO3 ${major}: progress, tick items, completion notification, hide done items`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
      await flows['lit-element']({ page, content: page, key: 'e2e-demo', delayedMocks: true });
      assert.deepEqual(errors, []);
      await close();
    });

    it(`TYPO3 ${major}: a failed request resets the checkbox and shows an error`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
      await page.route('**/e2e-demo/toggle**', (route) => route.fulfill({ status: 500, body: '{}' }));
      const first = page.locator('#e2e-demo-item-1');
      // click(), not uncheck(): the element restores the box as soon as the stubbed request fails
      await first.click();
      await page.getByText('Could not save the item').waitFor();
      assert.equal(await first.isChecked(), true);
      assert.equal(await page.locator('e2e-demo-checklist typo3-backend-progress-bar').getAttribute('value'), '1');
      assert.deepEqual(
        errors.filter((error) => !error.includes('status of 500')),
        [],
      );
      await close();
    });
  }
});
