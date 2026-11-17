import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { serveRecipe } from './recipe.ts';

const recipes = [
  { frame: false, recipe: serveRecipe('wizard', 'e2e_demo') },
  { frame: true, recipe: serveRecipe('wizard', 'e2e_demo', { frame: true }) },
];

for (const { frame, recipe } of recipes) {
  describe(`wizard recipe${frame ? ' in frame' : ''}`, () => {
    for (const major of [13, 14]) {
      it(`TYPO3 ${major}: open, Next ×2, finish, notification`, async () => {
        const { page, errors, close } = await recipe.open(`/${major}/typo3/module/web/e2e-demo`);
        const content = frame ? page.frameLocator('iframe[name="list_frame"]') : page;
        await content.locator('#recent-runs li').first().waitFor();
        assert.equal(await content.locator('#recent-runs li').count(), 2);

        await content.locator('#open-wizard').click();
        const wizard = page.locator('.modal-multi-step-wizard');
        await wizard.locator('.carousel-item.active[data-bs-slide="name"]').waitFor();
        // The progress tracker needs the top-level module import handler (module-only mode provides it).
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
        assert.deepEqual(errors, []);
        await close();
      });
    }
  });
}
