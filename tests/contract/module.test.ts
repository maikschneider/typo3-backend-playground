import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { find, parseHtml, serializeHtml } from '../../snapshot/html.ts';
import { normalizeNodes } from '../../snapshot/normalize.ts';
import { type Major, packageRoot } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import { pageContext, renderModulePage } from '../../src/server/module-page.ts';
import * as shell13 from '../../src/shell/v13.ts';
import * as shell14 from '../../src/shell/v14.ts';

/**
 * Contract tests (PLAN.md 7, gate G6): the playground renders the contract fixture
 * (`snapshot/fixture`) exactly like real TYPO3 did when the snapshot job recorded it.
 * The PHP controller and `playground/pages/web_tbpfixture.json` describe the same page.
 */

const fixture = new Project(join(packageRoot, 'snapshot/fixture'));

function recorded(major: Major, file: string): string {
  return readFileSync(join(packageRoot, 'catalog', `v${major}`, file), 'utf8');
}

async function playgroundPage(major: Major) {
  const context = await pageContext(fixture, major);
  const module = (await fixture.modules()).find((candidate) => candidate.identifier === 'web_tbpfixture');
  assert.ok(module);
  return parseHtml((await renderModulePage(context, module, { dev: false })).html);
}

for (const major of [13, 14] as const) {
  describe(`TYPO3 ${major}: contract fixture`, () => {
    test('module layout, docheader buttons of every type, flash messages and icons equal the recording', async () => {
      const body = find(await playgroundPage(major), (node) => node.name === 'body');
      assert.ok(body);
      const normalized = normalizeNodes(body.children, { major, assets: {}, ownExtensions: [] });
      assert.equal(serializeHtml(normalized), recorded(major, 'module/fixture.html'));
    });

    test('a module page loads the modules core loads, in the same order', () => {
      const head = JSON.parse(recorded(major, 'module/fixture-head.json')) as { moduleScripts: string[] };
      const importMap = JSON.parse(
        readFileSync(join(packageRoot, 'dist/typo3', `v${major}`, 'importmap.json'), 'utf8'),
      ) as {
        imports: Record<string, string>;
      };
      const resolve = (specifier: string) => {
        if (importMap.imports[specifier]) return importMap.imports[specifier];
        const prefix = Object.keys(importMap.imports)
          .filter((key) => key.endsWith('/') && specifier.startsWith(key))
          .sort((a, b) => b.length - a.length)[0];
        assert.ok(prefix, `${specifier} is not in the import map`);
        return importMap.imports[prefix] + specifier.slice(prefix.length);
      };
      const headModules = major === 13 ? shell13.headModules : shell14.headModules;
      assert.deepEqual(headModules.map(resolve), head.moduleScripts);
    });

    test('a module page has the html attributes core renders', () => {
      const head = JSON.parse(recorded(major, 'module/fixture-head.json')) as {
        htmlAttributes: Record<string, string>;
      };
      assert.deepEqual(major === 13 ? shell13.htmlAttributes : shell14.htmlAttributes, head.htmlAttributes);
    });
  });
}
