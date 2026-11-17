import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseHtml, serializeHtml } from '../../snapshot/html.ts';
import {
  normalizeHtml,
  normalizeJson,
  normalizeSettings,
  normalizeString,
  normalizeSystemInformation,
  normalizeUniqueIds,
} from '../../snapshot/normalize.ts';

const context = { major: 14 as const, assets: { '0123456789abcdef0123456789abcdef': 'backend' }, ownExtensions: [] };

describe('snapshot: canonical HTML', () => {
  it('sorts attributes, decodes and re-escapes entities, drops comments and blank text', () => {
    assert.equal(
      serializeHtml(parseHtml('<div title=\'a "b"\' class="x"><!-- c --> <p>A &amp; B&nbsp;</p>\n<br/></div>')),
      '<div class="x" title="a &quot;b&quot;">\n  <p>\n    A &amp; B&nbsp;\n  </p>\n  <br>\n</div>\n',
    );
  });

  it('closes li and p implicitly and keeps script text raw', () => {
    assert.equal(
      serializeHtml(parseHtml('<ul><li>a<li>b</ul><p>x<div>y</div><script>if (a < b) {}</script>')),
      '<ul>\n  <li>\n    a\n  </li>\n  <li>\n    b\n  </li>\n</ul>\n<p>\n  x\n</p>\n<div>\n  y\n</div>\n<script>\nif (a < b) {}\n</script>\n',
    );
  });
});

describe('snapshot: normalizer', () => {
  it('drops host, tokens and cache busters and rewrites assets and backend URLs to playground routes', () => {
    assert.equal(
      normalizeString('http://127.0.0.1:18014/typo3/module/web/x?token=abc123&id=1', context),
      '/14/typo3/module/web/x?id=1',
    );
    assert.equal(normalizeString('/typo3/record/edit?token=abc123', context), '/14/typo3/record/edit');
    assert.equal(
      normalizeString('/_assets/0123456789abcdef0123456789abcdef/Css/backend.css?1794308556', context),
      '/_t3/14/public/backend/Css/backend.css',
    );
    assert.equal(
      normalizeString('"\\/typo3\\/ajax\\/x?token=abc\\u0026skip=1"', context),
      '"\\/14\\/typo3\\/ajax\\/x?skip=1"',
    );
    assert.equal(normalizeString('EXT:foo/typo3/bar', context), 'EXT:foo/typo3/bar');
  });

  it('normalizes JSON attributes as JSON and removes nonces', () => {
    assert.equal(
      normalizeHtml('<x-a nonce="n" nodes=\'[{"url":"\\/typo3\\/m?token=1"}]\'></x-a>', context),
      '<x-a nodes="[{&quot;url&quot;:&quot;/14/typo3/m&quot;}]">\n</x-a>\n',
    );
    assert.deepEqual(normalizeJson({ a: ['/typo3/x?token=ff'] }, context), { a: ['/14/typo3/x'] });
  });

  it('numbers uniqid() values of the run, equal values alike', () => {
    const from = new Date(0x6afbd900 * 1000);
    const to = new Date(0x6afbda00 * 1000);
    assert.equal(
      normalizeUniqueIds(
        'id="a6afbd96696a0b" for="a6afbd96696a0b" x="6afbd96696c66391500371" y="5afbd96696a0b"',
        from,
        to,
      ),
      'id="auniqid0001" for="auniqid0001" x="uniqid0002" y="5afbd96696a0b"',
    );
  });
});

describe('snapshot: host-dependent values', () => {
  const row = (icon: string, value: string) =>
    `<tr><th data-type="title"><span class="t3js-icon icon ${icon}"></span> Title</th><td data-type="value">${value}</td></tr>`;

  it('replaces web server, PHP, database and OS of the system information, keeps the TYPO3 values', () => {
    const nodes = parseHtml(
      `<table>${row('icon-information-typo3-version', '14.3.11')}${row('icon-information-webserver', 'PHP/8.3.36 (Development Server)')}${row('icon-information-php-version', '8.3.36')}${row('icon-information-database', 'SQLite 3.46.1')}${row('icon-information-application-context', 'Production')}${row('icon-information-os-linux', 'Linux 6.12.113+deb13-amd64')}</table>`,
    );
    const values = serializeHtml(normalizeSystemInformation(nodes))
      .split('\n')
      .filter((line) => !line.trim().startsWith('<'))
      .map((line) => line.trim())
      .filter((line) => line !== '' && line !== 'Title');
    assert.deepEqual(values, ['14.3.11', '{host}', '{host}', '{host}', 'Production', '{host}']);
  });

  it('replaces the icon cache identifier, which hashes the project path', () => {
    assert.deepEqual(normalizeSettings({ cache: { iconCacheIdentifier: '7e255e5a' }, ajaxUrls: {} }), {
      cache: { iconCacheIdentifier: '{host}' },
      ajaxUrls: {},
    });
  });
});
