import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createProject } from '../../src/cli/new.ts';
import { find, findAll, parseHtml } from '../../src/html-tree.ts';
import { Project } from '../../src/project/project.ts';
import { localUrl, parseEditRequest, recordsOf, renderEditForm } from '../../src/server/edit-form.ts';
import { pageContext } from '../../src/server/module-page.ts';

/** record/edit composed from the prototype TCA and the recorded fixture form. Needs `npm run sync 13 14`. */

const scratch = mkdtempSync(join(tmpdir(), 'tbp-edit-form-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const table = 'tx_efdemo_product';
const tcaFile = 'packages/ef_demo/Configuration/TCA/tx_efdemo_product.php';
let count = 0;

function project(seed: (dir: string) => void = () => {}): Project {
  const dir = join(scratch, `p${count++}`);
  createProject({ target: dir, recipe: 'formengine-element', extension: { vendor: 'acme', extKey: 'ef_demo' } });
  seed(dir);
  return new Project(dir);
}

async function compose(major: 13 | 14, values: Record<string, string> | null, seed?: (dir: string) => void) {
  const context = await pageContext(project(seed), major);
  const form = await renderEditForm(context, {
    request: {
      table,
      uid: values ? '1' : '0',
      command: values ? 'edit' : 'new',
      returnUrl: '/typo3/module/web/ef-demo',
    },
    values,
    posted: null,
    dev: false,
  });
  return { ...form, nodes: parseHtml(form.html) };
}

const named = (nodes: ReturnType<typeof parseHtml>, name: string) =>
  findAll(nodes, (node) => (node.attributes.get('name') ?? node.attributes.get('data-formengine-input-name')) === name);

describe('edit form compose', () => {
  for (const major of [13, 14] as const) {
    it(`TYPO3 ${major}: a new record posts every showitem field under its NEW id, on the TCA tabs`, async () => {
      const { nodes, notices, warnings } = await compose(major, null);
      assert.deepEqual(notices, []);
      assert.deepEqual(warnings, []);
      const title = find(nodes, (node) =>
        /^data\[tx_efdemo_product\]\[NEW[0-9a-f]+\]\[title\]$/.test(
          node.attributes.get('data-formengine-input-name') ?? '',
        ),
      );
      assert.ok(title, 'title field');
      const uid = /\[(NEW[0-9a-f]+)\]/.exec(title.attributes.get('data-formengine-input-name') ?? '')?.[1];
      for (const field of ['title', 'rating', 'description', 'category', 'release', 'featured']) {
        assert.ok(named(nodes, `data[${table}][${uid}][${field}]`).length > 0, `${field} is posted`);
      }
      assert.deepEqual(JSON.parse(title.attributes.get('data-formengine-validation-rules') ?? ''), [
        { type: 'required' },
      ]);
      assert.equal(title.attributes.get('maxlength'), '100');
      // Nothing of the fixture table is left
      const html = (await compose(major, null)).html;
      assert.ok(!html.includes('tx_tbpfixture_item'), 'fixture table name replaced');
      const tabs = findAll(nodes, (node) => node.attributes.get('role') === 'tab').map((node) => textOf(node));
      assert.deepEqual(tabs, ['General', 'Details']);
      // The custom element: the project's template with core's field variables
      const stars = find(nodes, (node) => node.name === 'ef-demo-stars');
      assert.ok(stars, 'custom element rendered');
      assert.ok(find([stars], (node) => node.attributes.get('name') === `data[${table}][${uid}][rating]`));
    });

    it(`TYPO3 ${major}: an existing record renders its stored values`, async () => {
      const { nodes } = await compose(major, {
        title: 'Desk lamp',
        rating: '4',
        description: 'Warm & bright',
        category: 'software',
        featured: '1',
        release: '2026-03-01T00:00:00',
      });
      const field = (name: string) => `data[${table}][1][${name}]`;
      const hidden = (name: string) =>
        named(nodes, field(name))
          .find((node) => node.attributes.get('type') === 'hidden')
          ?.attributes.get('value');
      assert.equal(hidden('title'), 'Desk lamp');
      assert.equal(hidden('rating'), '4');
      // 13 renders the value like date('c'), with the offset of the (UTC) server
      assert.equal(hidden('release'), major === 13 ? '2026-03-01T00:00:00+00:00' : '2026-03-01T00:00:00');
      const textarea = named(nodes, field('description')).find((node) => node.name === 'textarea');
      assert.equal(textarea && textOf(textarea).trim(), 'Warm & bright');
      const select = named(nodes, field('category')).find((node) => node.name === 'select');
      const selected = select && find([select], (node) => node.name === 'option' && node.attributes.has('selected'));
      assert.equal(selected?.attributes.get('value'), 'software');
      const checkbox = findAll(nodes, (node) => node.attributes.get('type') === 'checkbox').find((node) =>
        (node.attributes.get('data-formengine-input-name') ?? '').startsWith(field('featured')),
      );
      assert.ok(checkbox?.attributes.has('checked'), 'featured checked');
    });

    it(`TYPO3 ${major}: other types compose from their nearest recorded row or are skipped with a notice`, async () => {
      const { nodes, notices } = await compose(major, null, (dir) => {
        const file = join(dir, tcaFile);
        writeFileSync(
          file,
          readFileSync(file, 'utf8')
            .replace(
              "'columns' => [",
              "'columns' => [\n        'mail' => ['label' => 'Mail', 'config' => ['type' => 'email']],\n        'files' => ['label' => 'Files', 'config' => ['type' => 'file']],",
            )
            .replace(
              '--div--;LLL:EXT:ef_demo/Resources/Private/Language/locallang_db.xlf:tab.general, title,',
              '--div--;LLL:EXT:ef_demo/Resources/Private/Language/locallang_db.xlf:tab.general, title, mail, files, missing,',
            ),
        );
      });
      assert.deepEqual(notices, [
        'mail: nearest match input (differs in type)',
        'files (file): no recorded row to compose from, skipped. Look it up: tbp catalog formengine file',
        'missing: not in the TCA columns of tx_efdemo_product, skipped',
      ]);
      assert.ok(find(nodes, (node) => /\]\[mail\]$/.test(node.attributes.get('data-formengine-input-name') ?? '')));
      assert.ok(!find(nodes, (node) => /\]\[files\]/.test(node.attributes.get('name') ?? '')));
      // The notices are shown above the form
      assert.ok(find(nodes, (node) => node.name === 'li' && textOf(node).startsWith('mail: nearest match')));
    });
  }

  it('renders values with replacement patterns literally', async () => {
    const title = "Cost $& more $' end";
    const { html, nodes } = await compose(14, { title });
    assert.ok(!html.includes('First item'), 'no fixture title in the form');
    assert.equal(textOf(find(nodes, (node) => node.name === 'h1') ?? { type: 'text', value: '' }).trim(), title);
  });

  it('reads edit[<table>][<uid>] and stores posted values as strings', () => {
    assert.deepEqual(parseEditRequest(new URLSearchParams('edit[tx_a][3]=edit&returnUrl=/typo3/x')), {
      table: 'tx_a',
      uid: '3',
      command: 'edit',
      returnUrl: '/typo3/x',
    });
    // Like GeneralUtility::sanitizeLocalUrl(): no redirect off the playground
    for (const returnUrl of ['https://evil.example/', '//evil.example/', '/\\evil.example', 'javascript:alert(1)']) {
      const query = new URLSearchParams({ 'edit[tx_a][3]': 'edit', returnUrl });
      assert.equal(parseEditRequest(query).returnUrl, null, returnUrl);
      assert.equal(localUrl(returnUrl), null, returnUrl);
    }
    assert.throws(() => parseEditRequest(new URLSearchParams('edit[tx_a][3]=delete')), /edit\[<table>\]/);
    const state: Record<string, unknown> = {};
    recordsOf(state).tx_a = { 1: { title: 'x' } };
    assert.deepEqual(state, { records: { tx_a: { 1: { title: 'x' } } } });
  });
});

function textOf(node: ReturnType<typeof parseHtml>[number]): string {
  return node.type === 'text' ? node.value : node.children.map(textOf).join('');
}
