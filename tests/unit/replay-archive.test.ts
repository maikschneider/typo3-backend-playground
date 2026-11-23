import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { openReplayBundle, writeReplayArchive } from '../../src/replay/bundle.ts';
import { ReplaySource } from '../../src/replay/source.ts';
import { writeReplayBundle } from './replay-bundle.ts';

describe('replay: archives and the installed tag', () => {
  const dirs: string[] = [];
  const scratch = (name: string) => {
    const dir = mkdtempSync(join(tmpdir(), `tbp-${name}-`));
    dirs.push(dir);
    return dir;
  };
  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('reads a bundle directory, an archive and a directory of archives alike', () => {
    const bundle = scratch('bundle');
    writeReplayBundle(bundle);
    const plain = openReplayBundle(bundle);
    assert.equal(plain.dir, bundle);
    assert.deepEqual(plain.archives, []);

    const artifacts = scratch('artifacts');
    const archive = writeReplayArchive(bundle, 14, artifacts);
    assert.equal(archive, join(artifacts, 'replay-v14.tar.gz'));
    for (const path of [archive, artifacts]) {
      const opened = openReplayBundle(path);
      try {
        assert.notEqual(opened.dir, bundle);
        assert.deepEqual(opened.archives, [archive]);
        assert.equal(new ReplaySource(opened.dir, 14).manifest.entries, new ReplaySource(bundle, 14).manifest.entries);
      } finally {
        opened.dispose();
      }
      assert.ok(!existsSync(opened.dir), 'dispose() removes the unpacked copy');
    }
  });

  it('refuses archives with entries outside the bundle layout', () => {
    const evil = scratch('evil');
    mkdirSync(join(evil, 'v14', 'store'), { recursive: true });
    writeFileSync(join(evil, 'v14', 'store', 'x'), 'x');
    writeFileSync(join(evil, 'notes.txt'), 'x');
    const out = scratch('evil-out');
    const archive = join(out, 'replay-v14.tar.gz');
    assert.equal(spawnSync('tar', ['-czf', archive, '-C', evil, 'v14', 'notes.txt']).status, 0);
    assert.throws(() => openReplayBundle(archive), /unexpected entry notes\.txt/);
    assert.throws(() => openReplayBundle(join(out, 'missing.tar.gz')), /not found/);
    writeFileSync(join(out, 'bundle.zip'), 'x');
    assert.throws(() => openReplayBundle(join(out, 'bundle.zip')), /expected a directory or a \.tar\.gz/);
  });

  it('refuses a recording of another TYPO3 tag than the installed core', () => {
    const bundle = scratch('old-tag');
    writeReplayBundle(bundle, [], {}, 'v14.0.0');
    assert.throws(() => new ReplaySource(bundle, 14), /recorded with v14\.0\.0, the installed core is v14\./);
  });
});
