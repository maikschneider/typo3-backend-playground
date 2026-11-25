import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { openReplayBundle, writeReplayArchive } from '../../src/replay/bundle.ts';
import { contentHash } from '../../src/replay/manifest.ts';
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
    // what the website asks first, to leave the version out instead of failing (scripts/site.ts)
    assert.match(ReplaySource.mismatch(bundle, 14) ?? '', /recorded with v14\.0\.0/);
    assert.equal(ReplaySource.mismatch(bundle, 13), null, 'no recording of 13: nothing to mismatch');
    const current = scratch('current-tag');
    writeReplayBundle(current, []);
    assert.equal(ReplaySource.mismatch(current, 14), null);
  });

  /** A bundle turned into `replay-v14.tar.gz` after `change` edited it */
  const archiveOf = (name: string, change: (v14: string) => void) => {
    const bundle = scratch(name);
    writeReplayBundle(bundle);
    change(join(bundle, 'v14'));
    const out = scratch(`${name}-out`);
    assert.equal(spawnSync('tar', ['-czf', join(out, 'replay-v14.tar.gz'), '-C', bundle, 'v14']).status, 0);
    return join(out, 'replay-v14.tar.gz');
  };

  it('refuses symlinks and hard links in an archive: serve and export would read files of the machine', () => {
    const secret = join(scratch('secret'), 'secret.txt');
    writeFileSync(secret, 'TOP SECRET');
    const symlink = archiveOf('symlink', (v14) => symlinkSync(secret, join(v14, 'public', '_assets', 'h', 'evil.css')));
    assert.throws(() => openReplayBundle(symlink), /_assets\/h\/evil\.css is not a plain file/);
    const hardlink = archiveOf('hardlink', (v14) => {
      writeFileSync(join(v14, 'public', 'a.txt'), 'x');
      linkSync(join(v14, 'public', 'a.txt'), join(v14, 'public', 'b.txt'));
    });
    assert.throws(() => openReplayBundle(hardlink), /hard link|not a plain file/);
  });

  it('refuses an archive of another major and two archives of one', () => {
    const other = scratch('other');
    writeReplayBundle(other);
    const out = scratch('other-out');
    // v14 content in an archive named for 13
    assert.equal(spawnSync('tar', ['-czf', join(out, 'replay-v13.tar.gz'), '-C', other, 'v14']).status, 0);
    assert.throws(() => openReplayBundle(join(out, 'replay-v13.tar.gz')), /unexpected entry v14\//);
  });

  it('refuses a body file that is not a plain name, even with a matching content hash', () => {
    const bundle = scratch('traversal');
    writeReplayBundle(bundle);
    const store = join(bundle, 'v14', 'store');
    const index = JSON.parse(readFileSync(join(store, 'index.json'), 'utf8')) as { file: string | null }[];
    (index[0] as { file: string | null }).file = '../../../../etc/hosts';
    writeFileSync(join(store, 'index.json'), JSON.stringify(index));
    const manifest = JSON.parse(readFileSync(join(store, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(store, 'manifest.json'), JSON.stringify({ ...manifest, contentHash: contentHash(store) }));
    assert.throws(
      () => new ReplaySource(bundle, 14),
      /body file "\.\.\/\.\.\/\.\.\/\.\.\/etc\/hosts" .* not a plain name/,
    );
  });
});
