import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareTags, newestTag, plan } from '../../scripts/sync-bot.ts';

const tags = [
  'v13.4.38',
  'v13.4.39',
  'v13.4.40',
  'v14.3.10',
  'v14.3.11',
  'v14.4.0',
  'v15.0.0',
  'v14.5.0-rc1',
  'TYPO3_6-2-0',
];
const pins = { '13': 'v13.4.39', '14': 'v14.3.11' };

describe('sync bot', () => {
  it('compares tags numerically', () => {
    assert.ok(compareTags('v14.3.10', 'v14.3.9') > 0);
    assert.equal(compareTags('v13.4.39', 'v13.4.39'), 0);
    assert.throws(() => compareTags('main', 'v14.3.11'), /Not a release tag: main/);
  });

  it('finds the newest release tag of a major', () => {
    assert.equal(newestTag(tags, 13), 'v13.4.40');
    assert.equal(newestTag(tags, 14), 'v14.4.0');
    assert.equal(newestTag([], 14), null);
  });

  it('pins the newest tag of every major that has one', () => {
    assert.deepEqual(
      plan(pins, tags, undefined, false),
      new Map([
        [13, 'v13.4.40'],
        [14, 'v14.4.0'],
      ]),
    );
    assert.deepEqual(plan(pins, ['v13.4.39', 'v14.3.11'], undefined, false), new Map());
  });

  it('pins a requested tag, an older one only in a dry run', () => {
    assert.deepEqual(plan(pins, tags, 'v14.3.10', true), new Map([[14, 'v14.3.10']]));
    assert.throws(() => plan(pins, tags, 'v14.3.10', false), /older than the pin v14\.3\.11; only a --dry-run/);
    assert.deepEqual(plan(pins, tags, 'v14.3.11', false), new Map());
    assert.throws(() => plan(pins, tags, 'v15.0.0', true), /expected vX\.Y\.Z of a pinned major \(13, 14\)/);
    assert.throws(() => plan(pins, tags, 'v14.3.99', true), /no such tag/);
  });
});
