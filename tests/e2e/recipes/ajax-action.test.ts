import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flows } from './flows.ts';
import { serveRecipe } from './recipe.ts';

const recipe = serveRecipe('ajax-action', 'e2e_demo');

describe('ajax-action recipe', () => {
  for (const major of [13, 14]) {
    it(`TYPO3 ${major}: spinner while running, success and warning notifications`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
      await flows['ajax-action']({ page, content: page, key: 'e2e-demo', delayedMocks: true });
      assert.deepEqual(errors, []);
      await close();
    });
  }
});
