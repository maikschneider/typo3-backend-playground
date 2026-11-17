import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { find, findAll, type HtmlNode, parseHtml, serializeHtml } from '../../src/html-tree.ts';
import { packageRoot } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import { recordsOf, renderEditForm } from '../../src/server/edit-form.ts';
import { pageContext } from '../../src/server/module-page.ts';

/**
 * Edit form contract (PLAN.md 5.3): composed from the fixture's own TCA and demo record, the playground's form
 * equals the form real TYPO3 rendered for that record. Field ids and tab ids are generated on both sides
 * (`StringUtility::getUniqueId()`, md5) and are compared by their order of appearance.
 */

const fixture = new Project(join(packageRoot, 'snapshot/fixture'));
const table = 'tx_tbpfixture_item';
const uid = '4711';

function editForm(nodes: HtmlNode[]): string {
  const form = find(nodes, (node) => node.name === 'form' && node.attributes.get('name') === 'editform');
  assert.ok(form, 'form[name=editform]');
  const byOrder = () => {
    const ids = new Map<string, string>();
    return (id: string) => {
      if (!ids.has(id)) ids.set(id, `id${ids.size + 1}`);
      return ids.get(id) ?? id;
    };
  };
  const tabId = byOrder();
  const fieldId = byOrder();
  // The catalog indents textarea content; compose sets the value
  for (const textarea of findAll([form], (node) => node.name === 'textarea')) {
    textarea.children = [{ type: 'text', value: textOf(textarea).trim() }];
  }
  return serializeHtml([form])
    .replace(/DTM-[0-9a-f{}md5]+/g, (id) => `DTM-${tabId(id)}`)
    .replace(/(?<=[-_])(?:uniqid\d{4}|[0-9a-f]{13})(?![0-9a-z])/g, fieldId);
}

for (const major of [13, 14] as const) {
  describe(`TYPO3 ${major}: edit form`, () => {
    test('the composed fixture form equals the recorded one', async () => {
      const context = await pageContext(fixture, major);
      const state = JSON.parse(readFileSync(join(packageRoot, 'snapshot/fixture/playground/state.json'), 'utf8'));
      const values = recordsOf(state)[table]?.[uid] ?? null;
      const composed = await renderEditForm(context, {
        request: { table, uid, command: 'edit', returnUrl: null },
        values,
        posted: null,
        dev: false,
      });
      assert.deepEqual(composed.notices, []);
      const recorded = parseHtml(
        readFileSync(join(packageRoot, 'catalog', `v${major}`, 'formengine/fixture/edit.html'), 'utf8'),
      );
      assert.equal(editForm(parseHtml(composed.html)), editForm(recorded));
    });
  });
}

function textOf(node: HtmlNode): string {
  return node.type === 'text' ? node.value : node.children.map(textOf).join('');
}
