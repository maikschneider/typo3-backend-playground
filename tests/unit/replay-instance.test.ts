import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { composerJson } from '../../snapshot/instance.ts';
import { fixtureTraces, replayPackageOptions } from '../../snapshot/replay/instance.ts';

describe('replay: recording instance packages', () => {
  const dirs: string[] = [];
  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('installs core packages only, without the contract fixture or a path repository', () => {
    for (const major of [13, 14] as const) {
      const composer = composerJson({ tag: 'v14.3.12', ...replayPackageOptions(major) });
      const require = composer.require as Record<string, string>;
      assert.ok(
        Object.keys(require).every((name) => name.startsWith('typo3/cms-')),
        JSON.stringify(require),
      );
      assert.equal(require['typo3/cms-styleguide'], '14.3.12');
      assert.deepEqual(composer.repositories, []);
    }
  });

  it('keeps the fixture and its path repository for the catalog instance', () => {
    const composer = composerJson({ tag: 'v14.3.12' });
    assert.equal((composer.require as Record<string, string>)['tbp/fixture'], '@dev');
    const [repository] = composer.repositories as { type: string; url: string }[];
    assert.equal(repository?.type, 'path');
    assert.match(repository?.url ?? '', /snapshot\/fixture\/packages\/\*$/);
  });

  it('finds a store recorded with the fixture', () => {
    const store = mkdtempSync(join(tmpdir(), 'tbp-traces-'));
    dirs.push(store);
    assert.deepEqual(fixtureTraces(store), []);
    mkdirSync(join(store, 'bodies'));
    writeFileSync(join(store, 'bodies', 'a.html'), '<a data-modulemenu-identifier="dashboard">');
    assert.deepEqual(fixtureTraces(store), []);
    writeFileSync(join(store, 'bodies', 'b.html'), '<a data-modulemenu-identifier="web_tbpfixture">');
    writeFileSync(join(store, 'bodies', 'c.json'), '{"url":"/_assets/x/tbp_fixture.svg"}');
    assert.deepEqual(fixtureTraces(store), ['b.html', 'c.json']);
  });
});
