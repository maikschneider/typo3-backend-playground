import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  bodyHash,
  canonicalBody,
  canonicalIconQuery,
  canonicalQuery,
  keyScript,
  requestKey,
} from '../../src/replay/key.ts';

const get = (url: string) => {
  const parsed = new URL(url, 'http://127.0.0.1');
  return requestKey('GET', parsed.pathname, parsed.search, '', '');
};

describe('replay keys: icons', () => {
  const icon = (overlay: string) =>
    get(
      `/typo3/ajax/icons?token=x&icon=${encodeURIComponent(`["apps-pagetree-page-default","small",${overlay},"default","inline"]`)}`,
    );

  it("treats an empty overlay as none, as core's icon cache does", () => {
    assert.equal(icon('""'), icon('null'));
  });

  it('keeps a real overlay and every other route as sent', () => {
    assert.notEqual(icon('"overlay-hidden"'), icon('null'));
    assert.equal(canonicalIconQuery('/typo3/ajax/other', 'icon=%5B1%2C2%2C%22%22%5D'), 'icon=%5B1%2C2%2C%22%22%5D');
    assert.equal(canonicalIconQuery('/typo3/ajax/icons', 'icon=not-json'), 'icon=not-json');
  });
});

describe('replay keys: query', () => {
  it('drops tokens, cache busters, deep links and return URLs, and sorts', () => {
    assert.equal(
      get('/typo3/module/web/layout?token=abc&returnUrl=%2Ftypo3%2F&id=7&bust=1&deeplink=x&a=1'),
      'GET /typo3/module/web/layout?a=1&id=7',
    );
  });

  it('keeps the last value of a repeated parameter, like PHP', () => {
    assert.equal(get('/typo3/module/web/list?id=0&id=192'), 'GET /typo3/module/web/list?id=192');
  });

  it('keeps every value of an array parameter in order', () => {
    assert.equal(canonicalQuery('b[]=2&a=1&b[]=1', []), 'a=1&b%5B%5D=2&b%5B%5D=1');
  });

  it('never merges requests PHP reads differently', () => {
    const differ = (one: string, two: string) =>
      assert.notEqual(canonicalQuery(one, []), canonicalQuery(two, []), `${one} vs ${two}`);
    differ('items[][uid]=1&items[][uid]=2', 'items[][uid]=2');
    differ('id=1&id[]=2', 'id[]=2&id=1');
    differ('a[x]=1&a[y]=2', 'a[y]=2&a[x]=1');
    // fixed nested names overwrite like scalars, and groups of different base names are independent
    assert.equal(
      canonicalQuery('edit[pages][7]=new&edit[pages][7]=edit', []),
      canonicalQuery('edit[pages][7]=edit', []),
    );
    assert.equal(canonicalQuery('b=1&a[x]=1&a[y]=2', []), canonicalQuery('a[x]=1&a[y]=2&b=1', []));
  });

  it('keeps nested PHP names with their values', () => {
    assert.equal(
      get('/typo3/record/edit?edit[tt_content][5]=edit&token=x'),
      'GET /typo3/record/edit?edit%5Btt_content%5D%5B5%5D=edit',
    );
  });
});

describe('replay keys: path', () => {
  it('is the same below any origin, serve prefix or export base, with or without a trailing slash', () => {
    const keys = [
      get('http://127.0.0.1:18214/typo3/module/web/layout?id=1'),
      get('/14/typo3/module/web/layout/?id=1'),
      get('/demo/14/typo3/module/web/layout/?id=1&token=t'),
    ];
    assert.deepEqual(new Set(keys), new Set(['GET /typo3/module/web/layout?id=1']));
  });

  it('covers the Install Tool and keeps paths outside /typo3', () => {
    assert.equal(
      get('/typo3/install.php?install[controller]=maintenance'),
      'GET /typo3/install.php?install%5Bcontroller%5D=maintenance',
    );
    assert.equal(get('/_assets_install/x.css'), 'GET /_assets_install/x.css');
    assert.equal(get('/typo3'), 'GET /typo3');
  });

  it('does not take /typo3something for the backend', () => {
    assert.equal(get('/demo/typo3conf/x'), 'GET /demo/typo3conf/x');
  });
});

describe('replay keys: bodies', () => {
  it('ignores the multipart boundary and the field order', () => {
    const part = (boundary: string, fields: [string, string][]) =>
      `${fields.map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('')}--${boundary}--\r\n`;
    const one = canonicalBody(
      part('A1', [
        ['a', '1'],
        ['b', '2'],
      ]),
      'multipart/form-data; boundary=A1',
    );
    const two = canonicalBody(
      part('----Z9', [
        ['b', '2'],
        ['a', '1'],
      ]),
      'multipart/form-data; boundary=----Z9',
    );
    assert.equal(one, two);
    assert.notEqual(
      one,
      canonicalBody(
        part('A1', [
          ['a', '1'],
          ['b', '3'],
        ]),
        'multipart/form-data; boundary=A1',
      ),
    );
  });

  it('sorts form fields and JSON keys', () => {
    assert.equal(canonicalBody('b=2&a=1', 'application/x-www-form-urlencoded'), 'a=1&b=2');
    assert.equal(canonicalBody('{"b":1,"a":{"d":1,"c":2}}', 'application/json'), '{"a":{"c":2,"d":1},"b":1}');
    assert.equal(canonicalBody('{broken', 'application/json'), '{broken');
  });

  it('hashes POST bodies into the key, not GETs', () => {
    const one = requestKey(
      'post',
      '/typo3/ajax/sudo-mode/verify',
      '?token=x&claim=c',
      '{"password":"a"}',
      'application/json',
    );
    const two = requestKey(
      'POST',
      '/14/typo3/ajax/sudo-mode/verify',
      '?claim=c',
      '{ "password": "a" }',
      'application/json',
    );
    assert.equal(one, two);
    assert.match(one, /^POST \/typo3\/ajax\/sudo-mode\/verify\?claim=c #[0-9a-f]{16}$/);
    assert.equal(requestKey('GET', '/typo3/x', '', 'ignored', 'text/plain'), 'GET /typo3/x');
  });

  it('matches body-insensitive routes by method, path and action only', () => {
    const key = (body: string) =>
      requestKey(
        'POST',
        '/typo3/clipboard/process',
        '?token=t&action=getClipboardData',
        body,
        'application/x-www-form-urlencoded',
      );
    assert.equal(key('tab=normal'), key('tab=_1'));
    assert.equal(key('tab=normal'), 'POST /typo3/clipboard/process?action=getClipboardData');
  });

  it('reads the action of a body-insensitive route like PHP: the last value', () => {
    const key = (search: string, body: string) =>
      requestKey('POST', '/typo3/clipboard/process', search, body, 'application/x-www-form-urlencoded');
    assert.notEqual(
      key('?action=getClipboardData&action=other', 'a=1'),
      key('?action=getClipboardData&action=other', 'a=2'),
    );
    assert.equal(
      key('?action=other&action=getClipboardData', 'a=1'),
      key('?action=other&action=getClipboardData', 'a=2'),
    );
  });

  it('hashes to 16 hex digits and tells bodies apart', () => {
    assert.match(bodyHash(''), /^[0-9a-f]{16}$/);
    assert.notEqual(bodyHash('a=1'), bodyHash('a=2'));
  });
});

describe('replay keys: browser source', () => {
  it('computes the same keys as the module', () => {
    const cases: [string, string, string, string, string][] = [
      ['GET', '/demo/14/typo3/module/web/list/', '?id=0&id=192&token=x', '', ''],
      ['GET', '/typo3/record/edit', '?edit[pages][7]=edit&returnUrl=%2Ftypo3', '', ''],
      ['POST', '/typo3/ajax/sudo-mode/verify', '?claim=c', '{"b":1,"a":2}', 'application/json'],
      ['POST', '/typo3/clipboard/process', '?action=getClipboardData', 'x=1', 'application/x-www-form-urlencoded'],
      ['GET', '/typo3/ajax/icons', '?icon=%5B%22a%22%2C%22small%22%2C%22%22%2C%22default%22%2C%22inline%22%5D', '', ''],
      [
        'POST',
        '/typo3/ajax/upload',
        '',
        '--Q\r\nContent-Disposition: form-data; name="f"; filename="a.txt"\r\n\r\nhi\r\n--Q--\r\n',
        'multipart/form-data; boundary=Q',
      ],
    ];
    const sandbox = { URLSearchParams, cases, keys: [] as string[] };
    runInNewContext(`${keyScript()}\nfor (const c of cases) keys.push(requestKey(...c));`, sandbox);
    assert.deepEqual(
      sandbox.keys,
      cases.map((c) => requestKey(...c)),
    );
  });

  it('ships no TypeScript syntax', () => {
    assert.doesNotMatch(keyScript(), /: string|as Record|readonly/);
  });
});
