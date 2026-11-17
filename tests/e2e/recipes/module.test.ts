import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flows } from './flows.ts';
import { serveRecipe } from './recipe.ts';

const recipe = serveRecipe('module', 'e2e_demo');

describe('module recipe', () => {
  for (const major of [13, 14]) {
    it(`TYPO3 ${major}: docheader, flash messages, create in a modal, delete after confirm`, async () => {
      const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
      await flows.module({ page, content: page, key: 'e2e-demo', delayedMocks: true });
      assert.deepEqual(errors, []);
      await close();
    });
  }
});
