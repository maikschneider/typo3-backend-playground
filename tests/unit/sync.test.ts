import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { checkoutRef, git } from '../../src/sync/fetch.ts';
import { sync } from '../../src/sync/index.ts';

describe('sync refs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tbp-sync-ref-'));

  before(() => {
    git(['init', '--quiet', '--initial-branch', 'main'], dir);
    writeFileSync(join(dir, 'README'), 'x');
    git(['add', 'README'], dir);
    git(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'init'], dir);
    git(['tag', 'v14.9.9'], dir);
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  it('lists the tags at HEAD and the branch', () => {
    assert.deepEqual(checkoutRef(dir), ['v14.9.9', 'main']);
    git(['checkout', '--quiet', '--detach'], dir);
    assert.deepEqual(checkoutRef(dir), ['v14.9.9']);
    git(['checkout', '--quiet', 'main'], dir);
  });

  it('refuses a checkout that is not at the requested ref before writing anything', async () => {
    await assert.rejects(sync(14, dir, 'v14.9.8'), /is at v14\.9\.9, main, but v14\.9\.8 was requested/);
  });
});
