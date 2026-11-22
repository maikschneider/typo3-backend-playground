import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { repoRoot } from '../../snapshot/instance.ts';
import { assetsHash } from '../../snapshot/replay/assets.ts';

describe('replay assets', () => {
  it("names a package's directory as core does for a Composer instance", () => {
    // `public/_assets/0304760f2d5b5a1f133ce43f8d460a02 -> ../../vendor/typo3/cms-adminpanel/Resources/Public`
    assert.equal(assetsHash('typo3/cms-adminpanel'), '0304760f2d5b5a1f133ce43f8d460a02');
  });

  it('never ship in the npm package (they live below .cache/, not dist/)', () => {
    const result = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    // npm 10 prints a list, npm 12 an object keyed by package name
    const parsed = JSON.parse(result.stdout) as Record<string, { files: { path: string }[] }>;
    const pack = Object.values(parsed)[0];
    assert.ok(pack && pack.files.length > 0, 'npm pack listed no files');
    const leaked = pack.files
      .map((file) => file.path)
      .filter((path) => /(^|\/)(\.cache|replay-public|_assets)\//.test(path));
    assert.deepEqual(leaked, []);
  });
});
