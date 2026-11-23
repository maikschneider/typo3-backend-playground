import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linkClosure, moduleOf } from '../../snapshot/replay/closure.ts';
import { requestKey } from '../../src/replay/key.ts';
import type { StoreEntry } from '../../src/replay/source.ts';

const entry = (url: string, step: string, type = 'text/html; charset=utf-8', file: string | null = 'x'): StoreEntry => {
  const parsed = new URL(url, 'http://recording');
  return { key: requestKey('GET', parsed.pathname, parsed.search, '', ''), url, status: 200, type, file, step };
};

describe('replay: link closure', () => {
  it('names the module of a step key', () => {
    assert.equal(moduleOf('web_layout@id=192'), 'web_layout');
    assert.equal(moduleOf('web_ts → /typo3/module/web/typoscript/records-overview?token=…&id=219'), 'web_ts');
    assert.equal(moduleOf('records'), 'records');
  });

  it('counts each backend URL of a stored document once, against the store, per module and route', () => {
    const layout = entry('/typo3/module/web/layout?token=playground&id=1', 'web_layout@id=1');
    const entries = [
      layout,
      entry('/typo3/module/web/layout?token=playground&id=2', 'web_layout@id=2'),
      entry("/typo3/module/web/layout?id=2&title='x'", 'web_layout@id=2'),
      // not documents: AJAX, a JSON answer
      entry('/typo3/ajax/icons?icon=x', 'web_layout', 'text/html'),
      entry('/typo3/module/web/list?id=1', 'records', 'application/json'),
    ];
    const bodies: Record<string, string> = {
      [layout.key]: [
        // recorded (token and entity-encoded &amp; don't matter)
        '<a href="/typo3/module/web/layout?token=playground&amp;id=2">',
        '<a href="/typo3/module/web/layout?id=2">',
        // open, twice the same: counted once
        '<button data-edit-url="/typo3/record/edit?token=playground&amp;edit%5Bpages%5D%5B1%5D=edit">',
        '<a href="/typo3/record/edit?edit%5Bpages%5D%5B1%5D=edit">',
        '<a href="/typo3/record/commit?cmd=1">',
        // a form posts: not a link
        '<form action="/typo3/module/web/layout?id=9">',
        // &#039; decodes like the recorder keyed it
        `<a href="/typo3/module/web/layout?token=playground&amp;id=2&amp;title=&#039;x&#039;">`,
        // not counted: AJAX, another origin, a path that only contains /typo3/
        '<a href="/typo3/ajax/record/process">',
        '<a href="https://docs.typo3.org/typo3/x">',
        '<img src="/fileadmin/typo3/x.png">',
      ].join('\n'),
    };
    const report = linkClosure(entries, (item) => bodies[item.key] ?? '');
    assert.equal(report.documents, 3);
    assert.deepEqual([report.links, report.closed, report.open], [4, 2, 2]);
    assert.deepEqual(report.modules.web_layout, { links: 4, closed: 2, open: 2 });
    assert.deepEqual(report.routes, [
      ['/record/commit', 1],
      ['/record/edit', 1],
    ]);
  });
});
