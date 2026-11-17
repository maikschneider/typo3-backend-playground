import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { coreModules, importProblems } from '../../src/cli/smoke.ts';

/** Needs `npm run sync 13 14`. */
describe('smoke', () => {
  it('lists every non-Contrib core module as a bare specifier', () => {
    for (const major of [13, 14] as const) {
      const modules = coreModules(major);
      assert.ok(modules.includes('@typo3/backend/modal.js'));
      assert.ok(modules.includes('@typo3/core/ajax/ajax-request.js'));
      assert.ok(modules.includes('@typo3/filelist/file-list-dragdrop.js'));
      assert.ok(!modules.some((module) => module.includes('/Contrib/')));
    }
  });

  it('fails on a new import failure and on an allowed failure that went away', () => {
    const allowed = { 'a.js': 'needs window.opener' };
    assert.deepEqual(importProblems({ 'a.js': 'TypeError' }, allowed), []);
    assert.deepEqual(importProblems({ 'a.js': 'TypeError', 'b.js': 'SyntaxError' }, allowed), ['b.js: SyntaxError']);
    assert.deepEqual(importProblems({}, allowed), ['a.js imports now; remove it from allowedImportFailures']);
  });
});
