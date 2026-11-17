import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { catalogIndex, searchCatalog, showFragment } from '../../src/cli/catalog.ts';

describe('catalog', () => {
  it('has the pinned version and the fixture, frame and component recordings per major', () => {
    for (const major of [13, 14] as const) {
      const index = catalogIndex(major);
      assert.match(index.typo3, new RegExp(`^${major}\\.`));
      const ids = index.fragments.map((fragment) => fragment.id);
      for (const id of [
        'frame/main',
        'frame/settings',
        'frame/module-menu',
        'frame/page-tree-data',
        'module/fixture',
      ]) {
        assert.ok(ids.includes(id), `${id} in catalog/v${major}`);
      }
      assert.ok(ids.some((id) => id.startsWith('components/modal/')));
    }
  });

  it('finds fragments containing every word and prints one by id', () => {
    const found = searchCatalog('MODAL size', 14).map((fragment) => fragment.id);
    assert.ok(found.includes('components/modal/size'));
    assert.ok(found.every((id) => id.includes('modal') && id.includes('size')));
    assert.match(showFragment('components/modal/size', 14)?.content ?? '', /^<h2>/);
    assert.equal(showFragment('components/nope', 14), null);
  });
});
