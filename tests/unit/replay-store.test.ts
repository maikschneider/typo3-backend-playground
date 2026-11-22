import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withoutNonces } from '../../snapshot/replay/store.ts';

describe('replay store: drift', () => {
  it('ignores the nonces TYPO3 makes for every request', () => {
    const page = (nonce: string) =>
      Buffer.from(
        `<script nonce="${nonce}">Object.assign(globalThis, {"litNonce":"${nonce}x"})</script><meta content="script-src 'nonce-${nonce}'">`,
      );
    assert.equal(withoutNonces(page('abc')), withoutNonces(page('Z9_-')));
  });

  it('keeps every other difference', () => {
    assert.notEqual(
      withoutNonces(Buffer.from('<div nonce="a">1</div>')),
      withoutNonces(Buffer.from('<div nonce="b">2</div>')),
    );
  });
});
