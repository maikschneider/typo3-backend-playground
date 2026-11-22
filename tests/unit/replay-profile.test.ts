import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { corePackages } from '../../snapshot/instance.ts';
import { changedTables } from '../../snapshot/replay/instance.ts';
import { replayPackages, volatile } from '../../snapshot/replay/profile.ts';

describe('replay: demo profile', () => {
  it('has 32 packages on 14 and 33 on 13 (+ viewpage), styleguide included, no duplicates', () => {
    const v14 = replayPackages(14);
    const v13 = replayPackages(13);
    assert.equal(v14.length, 32);
    assert.equal(v13.length, 33);
    assert.equal(new Set(v14).size, v14.length);
    assert.ok(v14.includes('styleguide'));
    assert.deepEqual(
      v13.filter((name) => !v14.includes(name)),
      ['viewpage'],
    );
  });

  it("leaves the catalog's package list alone", () => {
    const before = [...corePackages];
    replayPackages(13);
    replayPackages(14);
    assert.deepEqual(corePackages, before);
  });

  it('never checksums sessions or the log', () => {
    for (const table of ['be_sessions', 'sys_log']) assert.ok(volatile.tables.includes(table));
  });
});

describe('replay: database checksum', () => {
  it('names the tables that changed, appeared or vanished', () => {
    assert.deepEqual(changedTables({ a: '1', b: '2', c: '3' }, { a: '1', b: '9', d: '4' }), ['b', 'c', 'd']);
    assert.deepEqual(changedTables({ a: '1' }, { a: '1' }), []);
  });
});
