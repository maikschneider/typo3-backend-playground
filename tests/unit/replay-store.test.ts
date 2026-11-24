import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BrowserContext, Response } from 'playwright-core';
import { replaces, Store, withoutNonces } from '../../snapshot/replay/store.ts';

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

describe('replay store: own targets in a recording', () => {
  const origin = 'http://recording';
  /** A context whose `response` events the test fires, with Playwright-shaped responses */
  const recording = () => {
    let listener: (response: Response) => void = () => {};
    const context = { on: (_event: string, handler: (response: Response) => void) => (listener = handler) };
    const store = new Store(origin);
    store.attach(context as unknown as BrowserContext);
    const respond = (path: string, body: string, status = 200) =>
      listener({
        url: () => `${origin}${path}`,
        status: () => status,
        body: async () => Buffer.from(body),
        allHeaders: async () => ({ 'content-type': 'text/html; charset=utf-8' }),
        request: () => ({
          method: () => 'GET',
          postDataBuffer: () => null,
          allHeaders: async () => ({}),
          resourceType: () => 'document',
        }),
      } as unknown as Response);
    const at = async (step: string, target: string | null, path: string, body: string, status?: number) => {
      store.step = step;
      store.target = target;
      respond(path, body, status);
      await store.settle();
    };
    return { store, at };
  };
  const key = 'GET /typo3/module/web/ts?id=1';
  const path = '/typo3/module/web/ts?id=1';

  it('keeps the target step document over an incidental earlier one, and gives it back on forget', async () => {
    const { store, at } = recording();
    await at('link step', null, path, 'edit record');
    assert.equal(store.entries.get(key)?.step, 'link step');
    await at('web_ts@id=1', key, path, 'overview');
    assert.equal(store.entries.get(key)?.step, 'web_ts@id=1');
    // a later incidental request doesn't take it back
    await at('another step', null, path, 'something else');
    assert.equal(store.entries.get(key)?.step, 'web_ts@id=1');
    // the target step opens again (sudo dialog): its document goes, the displaced one returns
    await store.forget('web_ts@id=1');
    assert.equal(store.entries.get(key)?.step, 'link step');
  });

  it('never lets an error answer of the target replace a working one', async () => {
    const { store, at } = recording();
    await at('link step', null, path, 'overview');
    await at('web_ts@id=1', key, path, 'Not found', 404);
    assert.equal(store.entries.get(key)?.status, 200);
    assert.equal(store.entries.get(key)?.step, 'link step');
  });
});
