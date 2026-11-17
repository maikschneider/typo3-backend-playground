import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { find, parseHtml, serializeHtml } from '../../src/html-tree.ts';
import { packageRoot } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import { parseModuleMenu } from '../../src/server/frame.ts';
import { pageContext } from '../../src/server/module-page.ts';
import { moduleMenu } from '../../src/shell/module-menu.ts';

/**
 * Menu contract (PLAN.md 4.3): the recorded module menu model, rendered with the playground's `moduleMenu()`
 * template, must equal the `<nav>` real TYPO3 rendered. Core icons are taken from the recording (13 inlines
 * SVG files the playground doesn't ship); the fixture module's own SVG icon is inlined by the playground.
 */

const fixture = new Project(join(packageRoot, 'snapshot/fixture'));

for (const major of [13, 14] as const) {
  describe(`TYPO3 ${major}: backend frame`, () => {
    test('the module menu template renders the recorded menu', async () => {
      const recorded = parseHtml(readFileSync(join(packageRoot, 'catalog', `v${major}`, 'frame/main.html'), 'utf8'));
      const nav = find(recorded, (node) => node.name === 'nav' && node.attributes.has('data-modulemenu'));
      assert.ok(nav);
      const model = parseModuleMenu(nav);
      assert.ok(model.modules.length >= 5, 'the recording has a module menu');
      const context = await pageContext(fixture, major);
      const rendered = moduleMenu(model.modules, model.information, {
        label: model.label,
        // Core icons as recorded; the fixture's own SVG icon as the playground inlines it
        icon: (identifier) =>
          identifier === 'module-tbp-fixture'
            ? context.icons.markup(identifier, 'medium', null, 'default', null, true)
            : (model.icons.get(identifier) ?? ''),
      });
      assert.equal(serializeHtml(parseHtml(rendered)), serializeHtml([nav]));
    });
  });
}
