import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { replaces, withoutNonces } from '../../snapshot/replay/store.ts';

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

describe('replay store: which response a key keeps', () => {
  it('keeps the first arrival among equals', () => {
    assert.equal(replaces({ arrival: 5, own: false }, null), true);
    assert.equal(replaces({ arrival: 5, own: false }, { arrival: 3, own: false }), false);
    assert.equal(replaces({ arrival: 2, own: false }, { arrival: 3, own: false }), true);
    assert.equal(replaces({ arrival: 9, own: true }, { arrival: 4, own: true }), false);
  });

  it("lets a step's own target replace an incidental earlier response, never the other way round", () => {
    // TypoScript module: a link step requests /typo3/module/web/ts?id=… after its click stored another submodule
    assert.equal(replaces({ arrival: 90, own: true }, { arrival: 12, own: false }), true);
    assert.equal(replaces({ arrival: 3, own: false }, { arrival: 90, own: true }), false);
  });
});
