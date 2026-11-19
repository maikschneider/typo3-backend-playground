import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  botEmail,
  type Commit,
  catalogMismatches,
  d4,
  gate,
  newestReleaseTag,
  nextVersion,
} from '../../scripts/release.ts';
import { packageRoot } from '../../src/paths.ts';

const bot = (subject: string): Commit => ({ sha: `b${subject.length}`.padEnd(40, '0'), email: botEmail, subject });
const human: Commit = { sha: 'c0ffee'.padEnd(40, '0'), email: 'maik@example.com', subject: 'feat: something new' };

describe('D4 publish rule', () => {
  it('lets the bot publish when every commit since the last release is a bot commit', () => {
    const decision = d4('v0.1.0', [bot('chore(sync): pin TYPO3 14.3.12'), bot('chore(sync): pin TYPO3 13.4.40')]);
    assert.equal(decision.publish, true);
    assert.match(decision.reason, /All 2 commits since v0\.1\.0 are bot commits/);
  });

  it('needs a manual release for a mixed history', () => {
    const decision = d4('v0.1.0', [bot('chore(sync): pin TYPO3 14.3.12'), human]);
    assert.equal(decision.publish, false);
    assert.match(decision.reason, /1 of 2 commits since v0\.1\.0 are not bot commits/);
    assert.match(decision.reason, /c0ffee0 feat: something new <maik@example\.com>/);
  });

  it('needs a manual release when there is no release tag yet', () => {
    const decision = d4(null, [bot('chore(sync): pin TYPO3 14.3.12')]);
    assert.equal(decision.publish, false);
    assert.match(decision.reason, /No release tag yet/);
  });

  it('publishes nothing when nothing changed since the last release', () => {
    assert.equal(d4('v0.1.0', []).publish, false);
  });
});

describe('release versions', () => {
  it('takes the newest vX.Y.Z tag as the last release', () => {
    assert.equal(newestReleaseTag(['v0.2.0', 'v0.10.0', 'v0.9.1', 'v1.0.0-rc1', 'other']), 'v0.10.0');
    assert.equal(newestReleaseTag([]), null);
  });

  it('bumps from the last release, or from 0.0.0 before the first', () => {
    assert.equal(nextVersion('v0.1.9', 'patch'), '0.1.10');
    assert.equal(nextVersion('v0.1.9', 'minor'), '0.2.0');
    assert.equal(nextVersion('v0.1.9', 'major'), '1.0.0');
    assert.equal(nextVersion(null, 'minor'), '0.1.0');
  });
});

describe('D4 gate on a git history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbp-release-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  function git(args: string[], email = 'maik@example.com'): void {
    const env = { ...process.env, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: 'a' };
    const result = spawnSync('git', args, { cwd: dir, env: { ...env, GIT_COMMITTER_EMAIL: email } });
    assert.equal(result.status, 0, result.stderr?.toString());
  }
  function commit(subject: string, email?: string): void {
    writeFileSync(join(dir, 'file.txt'), subject);
    git(['add', 'file.txt']);
    git(['commit', '--quiet', '--message', subject], email);
  }

  it('reads tags and commit authors from git', () => {
    git(['init', '--quiet', '--initial-branch', 'main']);
    commit('feat: first');
    assert.match(gate(dir).reason, /No release tag yet/);

    git(['tag', '--annotate', 'v0.1.0', '--message', 'Release 0.1.0']);
    assert.deepEqual(gate(dir), { publish: false, reason: 'Nothing to release since v0.1.0.' });

    commit('chore(sync): pin TYPO3 14.3.12', botEmail);
    assert.equal(gate(dir).publish, true);

    commit('fix: something');
    commit('chore(sync): pin TYPO3 14.3.13', botEmail);
    const mixed = gate(dir);
    assert.equal(mixed.publish, false);
    assert.match(mixed.reason, /1 of 3 commits since v0\.1\.0 .*\n {2}[0-9a-f]{7} fix: something </);
  });
});

describe('catalog matches the pins', () => {
  it('accepts the committed catalog for the committed pins', () => {
    assert.deepEqual(catalogMismatches(JSON.parse(readFileSync(join(packageRoot, 'typo3-versions.json'), 'utf8'))), []);
  });

  it('names every major whose catalog was recorded from another version or is missing', () => {
    // A fixture, not the committed catalog: the sync bot moves that with every pin
    const root = mkdtempSync(join(tmpdir(), 'tbp-catalog-'));
    after(() => rmSync(root, { recursive: true, force: true }));
    for (const [major, typo3] of [
      ['13', '13.4.39'],
      ['14', '14.3.11'],
    ]) {
      mkdirSync(join(root, 'catalog', `v${major}`), { recursive: true });
      writeFileSync(join(root, 'catalog', `v${major}`, 'index.json'), JSON.stringify({ typo3 }));
    }
    assert.deepEqual(catalogMismatches({ '13': 'v13.4.40', '14': 'v14.3.11', '15': 'v15.0.0' }, root), [
      'catalog/v13 holds 13.4.39, the pin is v13.4.40: run `npm run snapshot -- 13`',
      'catalog/v15 holds nothing, the pin is v15.0.0: run `npm run snapshot -- 15`',
    ]);
  });
});
