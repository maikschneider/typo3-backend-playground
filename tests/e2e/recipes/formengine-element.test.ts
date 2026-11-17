import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flows } from './flows.ts';
import { serveRecipe } from './recipe.ts';

const recipes = [
  { frame: false, recipe: serveRecipe('formengine-element', 'e2e_demo') },
  { frame: true, recipe: serveRecipe('formengine-element', 'e2e_demo', { frame: true }) },
];

for (const { frame, recipe } of recipes) {
  describe(`formengine-element recipe${frame ? ' in frame' : ''}`, () => {
    for (const major of [13, 14]) {
      it(`TYPO3 ${major}: required title blocks saving, the star rating is posted and rendered again`, async () => {
        const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
        const content = frame ? page.frameLocator('iframe[name="list_frame"]') : page;
        await flows['formengine-element']({ page, content, key: 'e2e-demo', delayedMocks: true });
        assert.deepEqual(errors, []);
        await close();
      });
    }
  });
}
