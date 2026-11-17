import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { checkoutRef, git } from '../../src/sync/fetch.ts';
import { assertSupportedRef, sync } from '../../src/sync/index.ts';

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

  it('refuses tags older than the minimum or of another major, and passes branches', async () => {
    await assert.rejects(sync(13, dir, 'v13.4.19'), /v13\.4\.19 is older than v13\.4\.20, the oldest supported tag/);
    assert.throws(() => assertSupportedRef(13, 'v13.3.5'), /older than v13\.4\.20/);
    assert.throws(() => assertSupportedRef(13, 'v14.3.11'), /v14\.3\.11 is not a TYPO3 13 tag/);
    for (const ref of ['v13.4.20', 'v13.5.0', 'v14.0.0', 'main']) {
      assert.doesNotThrow(() => assertSupportedRef(ref.startsWith('v13') ? 13 : 14, ref), ref);
    }
  });
});
