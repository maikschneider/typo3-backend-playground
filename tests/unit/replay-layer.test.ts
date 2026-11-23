import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Site } from '../../src/client/mock-layer.ts';
import { answer } from '../../src/client/replay-layer.ts';
import { requestKey } from '../../src/replay/key.ts';

type Entry = [string | null, number, string, string?];

/** A static host in memory: `files` below `/demo/`, a 404 for the rest, every fetch logged. */
function host(files: Record<string, string>) {
  const fetched: string[] = [];
  let major = 14;
  const site = (): Site => ({
    base: '/demo/',
    major,
    networkFetch: (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetched.push(url);
      const body = files[url];
      return body === undefined ? new Response('<html>404</html>', { status: 404 }) : new Response(body);
    }) as typeof fetch,
  });
  return {
    fetched,
    site,
    // each test its own major: the layer keeps one index per URL
    use: (next: number) => {
      major = next;
    },
  };
}

const index = (entries: Record<string, Entry>) => JSON.stringify(entries);
const request = (path: string, init?: RequestInit) => new Request(`http://demo.test/demo/${path}`, init);
const warnings: string[] = [];
console.warn = (line: string) => warnings.push(line);
beforeEach(() => {
  warnings.length = 0;
});

describe('replay layer: answers in the browser', () => {
  let n = 100;
  const setup = (entries: (major: number) => Record<string, Entry>, bodies: Record<string, string> = {}) => {
    const major = n++;
    const files: Record<string, string> = {
      [`/demo/${major}/_replay/index.json`]: index(entries(major)),
      [`/demo/_playground/v${major}/core.json`]: JSON.stringify({ routes: {} }),
    };
    for (const [file, body] of Object.entries(bodies)) files[`/demo/${major}/_replay/${file}`] = body;
    const fake = host(files);
    fake.use(major);
    return { ...fake, files, major, path: (path: string) => `${major}/${path}` };
  };

  it('answers a recorded GET with its status and type', async () => {
    const t = setup(
      () => ({ [requestKey('GET', '/typo3/ajax/x', '?a=1', '', '')]: ['bodies/a.json', 200, 'application/json'] }),
      {
        'bodies/a.json': '{"ok":1}',
      },
    );
    const response = await answer(request(t.path('typo3/ajax/x?a=1')), t.site());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(await response.text(), '{"ok":1}');
  });

  it('follows 302 as GET, 307 with method and body, at most 5 hops', async () => {
    const post = { method: 'POST', body: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } };
    // recorded redirect targets are below the prefix, as `servedText()` wrote them
    const t = setup(
      (major) => ({
        [requestKey('GET', '/typo3/r', '', '', '')]: [null, 302, 'text/html', `/demo/${major}/typo3/target`],
        [requestKey('GET', '/typo3/target', '', '', '')]: ['bodies/t.html', 200, 'text/html'],
        [requestKey('POST', '/typo3/p', '', 'a=1', 'application/x-www-form-urlencoded')]: [
          null,
          307,
          'text/html',
          `/demo/${major}/typo3/q`,
        ],
        [requestKey('POST', '/typo3/q', '', 'a=1', 'application/x-www-form-urlencoded')]: [
          'bodies/q.json',
          200,
          'application/json',
        ],
        [requestKey('GET', '/typo3/loop', '', '', '')]: [null, 302, 'text/html', `/demo/${major}/typo3/loop`],
      }),
      { 'bodies/t.html': 'target', 'bodies/q.json': '"kept"' },
    );
    assert.equal(await (await answer(request(t.path('typo3/r')), t.site())).text(), 'target');
    assert.equal(await (await answer(request(t.path('typo3/p'), post), t.site())).text(), '"kept"');
    assert.equal((await answer(request(t.path('typo3/loop')), t.site())).status, 404);
  });

  it('answers 204 without a body, a CSP report with 204, a write with 501', async () => {
    const t = setup(() => ({ [requestKey('GET', '/typo3/empty', '', '', '')]: [null, 204, 'text/plain'] }));
    const empty = await answer(request(t.path('typo3/empty')), t.site());
    assert.equal(empty.status, 204);
    assert.equal(empty.body, null);
    const report = await answer(
      request(t.path('typo3/@http-reporting?csp=report'), { method: 'POST', body: '{}' }),
      t.site(),
    );
    assert.equal(report.status, 204);
    const write = await answer(request(t.path('typo3/ajax/record/process'), { method: 'POST', body: 'x=1' }), t.site());
    assert.equal(write.status, 501);
    assert.match(warnings.join('\n'), /\[tbp replay\] not saved: POST \/typo3\/ajax\/record\/process/);
    const read = await answer(request(t.path('typo3/ajax/nothing')), t.site());
    assert.equal(read.status, 404);
    assert.match(warnings.join('\n'), /not recorded: GET \/typo3\/ajax\/nothing/);
  });

  it('loads the index again once when a body is gone, then says the demo was updated', async () => {
    const key = requestKey('GET', '/typo3/ajax/x', '', '', '');
    // the frame loads the index of the old export first
    const stale = setup(() => ({ [key]: ['bodies/old.json', 200, 'application/json'] }));
    await answer(request(stale.path('typo3/ajax/nothing')), stale.site());
    // a redeploy: new index and body, the old body gone
    stale.files[`/demo/${stale.major}/_replay/index.json`] = index({
      [key]: ['bodies/new.json', 200, 'application/json'],
    });
    stale.files[`/demo/${stale.major}/_replay/bodies/new.json`] = '"new"';
    const fresh = await answer(request(stale.path('typo3/ajax/x')), stale.site());
    assert.equal(await fresh.text(), '"new"');
    assert.equal(stale.fetched.filter((url) => url.endsWith('index.json')).length, 2);

    // gone in the new index too: a 503 that says so, never the host's 404 page as JSON
    const gone = setup(() => ({ [key]: ['bodies/gone.json', 200, 'application/json'] }));
    const response = await answer(request(gone.path('typo3/ajax/x')), gone.site());
    assert.equal(response.status, 503);
    assert.match(await response.text(), /demo was updated/);
  });

  it('forgets a failed index load, so the next request tries again', async () => {
    const key = requestKey('GET', '/typo3/ajax/x', '', '', '');
    const t = setup(() => ({ [key]: ['bodies/a.json', 200, 'application/json'] }), { 'bodies/a.json': '1' });
    const saved = t.files[`/demo/${t.major}/_replay/index.json`] as string;
    delete t.files[`/demo/${t.major}/_replay/index.json`];
    await assert.rejects(answer(request(t.path('typo3/ajax/x')), t.site()), /index\.json: 404/);
    t.files[`/demo/${t.major}/_replay/index.json`] = saved;
    assert.equal(await (await answer(request(t.path('typo3/ajax/x')), t.site())).text(), '1');
  });
});
