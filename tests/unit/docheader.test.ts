import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { packageRoot } from '../../src/paths.ts';
import { type PageData, Project } from '../../src/project/project.ts';
import { docHeaderButtons, pageContext } from '../../src/server/module-page.ts';

describe('docheader buttons from page JSON', () => {
  const fixture = new Project(join(packageRoot, 'snapshot/fixture'));
  const render = async (major: 13 | 14, buttons: unknown[]) =>
    docHeaderButtons(
      await pageContext(fixture, major),
      { template: 'x', docHeader: { buttons } } as PageData,
      'x.json',
    );

  it('throws like ButtonBar::addButton() for invalid generic, dropdown and fully rendered buttons', async () => {
    await assert.rejects(render(14, [{ type: 'generic', label: 'x' }]), /a generic button needs "label" and "icon"/);
    await assert.rejects(
      render(14, [{ type: 'dropdown', label: 'x', icon: 'actions-menu' }]),
      /a dropdown button needs/,
    );
    await assert.rejects(
      render(14, [{ type: 'dropdown', label: 'x', icon: 'actions-menu', items: [{ type: 'radio' }] }]),
      /items\[0\]: a dropdown radio needs a "label"/,
    );
    await assert.rejects(render(14, [{ type: 'fullyRendered', html: ' ' }]), /a fullyRendered button needs "html"/);
    await assert.rejects(render(14, [{ type: 'split' }]), /type must be "link", "input", "generic", "dropdown"/);
  });

  it('rejects setters TYPO3 13 does not have', async () => {
    const dropdown = { type: 'dropdown', label: 'x', icon: 'actions-menu', items: [{ type: 'item', label: 'a' }] };
    await assert.rejects(render(13, [{ ...dropdown, showActiveLabelText: true }]), /showActiveLabelText doesn't exist/);
    await assert.rejects(
      render(13, [{ type: 'generic', label: 'x', icon: 'actions-menu', disabled: true }]),
      /disabled/,
    );
    assert.equal((await render(14, [{ ...dropdown, showActiveLabelText: true }])).length, 1);
  });

  it('shows the active radio label @14 with showActiveLabelText, in the title without label text', async () => {
    const items = [
      { type: 'radio', label: 'List', active: true },
      { type: 'radio', label: 'Tiles' },
    ];
    const [shown] = await render(14, [
      { type: 'dropdown', label: 'View', showLabelText: true, showActiveLabelText: true, items },
    ]);
    assert.match(shown?.html ?? '', /<button [^>]+><span class="visually-hidden">View:<\/span> List<\/button>/);
    const [hidden] = await render(14, [
      { type: 'dropdown', label: 'View', icon: 'actions-menu', showActiveLabelText: true, items },
    ]);
    assert.match(hidden?.html ?? '', /aria-label="View: List" title="View: List"/);
  });

  it('lets a generic button override attributes like a PHP array', async () => {
    const [button] = await render(14, [
      { type: 'generic', label: 'x', icon: 'actions-menu', attributes: { class: 'ignored', type: 'submit' } },
    ]);
    assert.match(button?.html ?? '', /^<button class="btn btn-sm btn-default" type="submit" title="x">/);
  });
});
