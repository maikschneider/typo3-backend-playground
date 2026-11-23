import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createProject } from '../../src/cli/new.ts';
import { Project } from '../../src/project/project.ts';
import { requestKey } from '../../src/replay/key.ts';
import { contentHash } from '../../src/replay/manifest.ts';
import { servedText } from '../../src/replay/source.ts';
import { recordedSitename, withSitename, withToken } from '../../src/server/frame.ts';
import { type PlaygroundServer, startServer } from '../../src/server/server.ts';

describe('replay: served text', () => {
  it('moves root-relative backend URLs below the prefix, in every escaping', () => {
    assert.equal(
      servedText('<a href="/typo3/module/web/layout?id=1">', '/14/'),
      '<a href="/14/typo3/module/web/layout?id=1">',
    );
    assert.equal(servedText('<script src="/_assets/abc/x.js">', '/14/'), '<script src="/14/_assets/abc/x.js">');
    assert.equal(servedText('url(/_assets/abc/bg.png)', '/14/'), 'url(/14/_assets/abc/bg.png)');
    assert.equal(servedText('{"url":"\\/typo3\\/ajax\\/icons"}', '/13/'), '{"url":"\\/13\\/typo3\\/ajax\\/icons"}');
    assert.equal(
      servedText('data-x="{&quot;link&quot;:&quot;\\/typo3\\/module\\/web&quot;}"', '/14/'),
      'data-x="{&quot;link&quot;:&quot;\\/14\\/typo3\\/module\\/web&quot;}"',
    );
    assert.equal(
      servedText('"/?__typo3_install&install[controller]=x"', '/14/'),
      '"/14/?__typo3_install&install[controller]=x"',
    );
    assert.equal(servedText('entry-point="/typo3/"', '/14/'), 'entry-point="/14/typo3/"');
  });

  it('leaves other paths and hosts alone', () => {
    for (const text of ['"/var/www/html/typo3conf/x"', '"https://typo3.org/"', '"/typo3conf/ext"', 'a/typo3/b']) {
      assert.equal(servedText(text, '/14/'), text);
    }
  });
});

describe('replay: site name', () => {
  const names = ["Shop $' X", 'A $$ B $& C', 'Acme "Demo" C:\\x', '<b>&co</b>'];
  const decode = (value: string) =>
    value
      .replaceAll('&quot;', '"')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&#039;', "'")
      .replaceAll('&amp;', '&');

  it('writes any name literally, escaped for where it stands', () => {
    const html = `<title>${recordedSitename}</title><nav data-x="{&quot;label&quot;:&quot;${recordedSitename}&quot;}" title="${recordedSitename}"></nav><script>TYPO3.settings = {"sitename":"${recordedSitename}"};</script>`;
    for (const name of names) {
      const out = withSitename(html, 'text/html', name);
      assert.ok(!out.includes(recordedSitename), out);
      assert.equal(decode(/<title>(.*)<\/title>/.exec(out)?.[1] ?? ''), name);
      assert.equal(decode(/ title="([^"]*)"/.exec(out)?.[1] ?? ''), name);
      assert.deepEqual(JSON.parse(decode(/data-x="([^"]*)"/.exec(out)?.[1] ?? '')), { label: name });
      const script = /TYPO3\.settings = (.*);<\/script>/.exec(out)?.[1] ?? '';
      assert.deepEqual(JSON.parse(script), { sitename: name });
      assert.doesNotMatch(script, /<\/?b>/);
      assert.deepEqual(JSON.parse(withSitename(`[{"name":"${recordedSitename}"}]`, 'application/json', name)), [
        { name },
      ]);
    }
  });
});

describe('replay: tokens', () => {
  it("adds the token unless the URL's own query has one", () => {
    assert.equal(withToken('/a?id=1'), '/a?id=1&token=playground');
    assert.equal(withToken('/a?token=x'), '/a?token=x');
    assert.equal(withToken('/a?returnUrl=%2Fb%3Ftoken%3Dx'), '/a?returnUrl=%2Fb%3Ftoken%3Dx&token=playground');
  });
});

describe('replay: serve --replay', () => {
  let server: PlaygroundServer;
  let projectDir = '';
  const dirs: string[] = [];
  const information = {
    dashboard: {
      name: 'dashboard',
      aliases: [],
      parent: '',
      link: '/typo3/module/dashboard',
      navigationComponentId: '',
    },
    web: {
      name: 'web',
      aliases: [],
      parent: '',
      link: '',
      navigationComponentId: '@typo3/backend/tree/page-tree-element',
    },
    styleguide: {
      name: 'styleguide',
      aliases: [],
      parent: '',
      link: '/typo3/module/styleguide',
      navigationComponentId: '',
    },
    web_layout: {
      name: 'web_layout',
      aliases: ['page'],
      parent: 'web',
      link: '/typo3/module/web/layout',
      navigationComponentId: '@typo3/backend/tree/page-tree-element',
    },
  };
  // Escaped as core's Fluid writes it: JSON with `\/`, then HTML-escaped
  const attribute = JSON.stringify(information).replaceAll('/', '\\/').replaceAll('"', '&quot;');
  const frame = `<html><head><title>TYPO3 playground snapshot</title>
<script type="importmap" nonce="abc">{"imports":{"@typo3/core/":"/_assets/h/JavaScript/"}}</script></head><body>
<nav data-modulemenu aria-label="Modules" data-modules-information="${attribute}"><ul>
<li><a class="modulemenu-action" data-modulemenu-identifier="dashboard" href="/typo3/module/dashboard?token=playground" title="Dashboard"><span data-identifier="module-dashboard"></span></a></li>
<li><a class="modulemenu-action" data-modulemenu-identifier="styleguide" href="/typo3/module/styleguide?token=playground" title="Styleguide"></a></li>
<li class="modulemenu-group"><button class="modulemenu-action" data-modulemenu-identifier="web" title="Web"></button><ul>
<li><a class="modulemenu-action" data-modulemenu-identifier="web_layout" href="/typo3/module/web/layout?token=playground" title="Page"></a></li>
</ul></li></ul></nav>
<typo3-backend-module-router
  module="dashboard"
  endpoint="/typo3/module/dashboard?token=playground"
></typo3-backend-module-router></body></html>`;

  before(async () => {
    const bundle = mkdtempSync(join(tmpdir(), 'tbp-replay-bundle-'));
    const scratch = mkdtempSync(join(tmpdir(), 'tbp-replay-project-'));
    dirs.push(bundle, scratch);
    const project = join(scratch, 'project');
    projectDir = project;
    createProject({ target: project, recipe: 'module', extension: { vendor: 'tbp', extKey: 'replay_test' } });
    const store = join(bundle, 'v14', 'store');
    mkdirSync(join(store, 'bodies'), { recursive: true });
    const get = (url: string) => {
      const parsed = new URL(url, 'http://x');
      return requestKey('GET', parsed.pathname, parsed.search, '', '');
    };
    const entries = [
      { key: get('/typo3/main'), url: '/typo3/main', status: 200, type: 'text/html', file: 'main.html', step: 'a' },
      {
        key: get('/typo3/module/web/layout?id=1'),
        url: '/typo3/module/web/layout?token=playground&id=1',
        status: 200,
        type: 'text/html; charset=utf-8',
        file: 'layout.html',
        step: 'a',
      },
      {
        key: get('/typo3/ajax/page/tree/fetchData'),
        url: '/typo3/ajax/page/tree/fetchData',
        status: 200,
        type: 'application/json; charset=utf-8',
        file: 'tree.json',
        step: 'a',
      },
      {
        key: get('/typo3/module/old'),
        url: '/typo3/module/old',
        status: 303,
        type: 'text/html',
        location: '/typo3/module/web/layout?id=1',
        file: null,
        step: 'a',
      },
    ];
    writeFileSync(join(store, 'bodies', 'main.html'), frame);
    writeFileSync(join(store, 'bodies', 'layout.html'), '<img src="/_assets/h/icon.svg"><a href="/typo3/record/edit">');
    writeFileSync(join(store, 'bodies', 'tree.json'), '[{"identifier":"0","name":"TYPO3 playground snapshot"}]');
    writeFileSync(join(store, 'index.json'), JSON.stringify(entries));
    const manifest = {
      schema: 1,
      major: 14,
      tag: 'v14.3.12',
      commit: 'c',
      packages: [],
      steps: { total: 1, opened: 1 },
    };
    writeFileSync(
      join(store, 'manifest.json'),
      JSON.stringify({ ...manifest, entries: entries.length, bytes: 0, contentHash: contentHash(store) }),
    );
    const assets = join(bundle, 'v14', 'public');
    mkdirSync(join(assets, '_assets', 'h'), { recursive: true });
    writeFileSync(join(assets, '_assets', 'h', 'icon.svg'), '<svg/>');
    writeFileSync(
      join(assets, 'manifest.json'),
      JSON.stringify({ schema: 1, major: 14, tag: 'v14.3.12', commit: 'c', packages: {}, bytes: 6 }),
    );
    // the recipe lists 13 and 14, the bundle holds 14 only: 13 keeps its placeholders
    server = await startServer(new Project(project), {
      port: 0,
      host: '127.0.0.1',
      dev: false,
      replay: bundle,
      log: () => {},
    });
  });

  after(async () => {
    await server.close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  const fetchText = async (path: string, init?: RequestInit) => {
    const response = await fetch(`${server.url}${path}`, { redirect: 'manual', ...init });
    return {
      status: response.status,
      type: response.headers.get('content-type') ?? '',
      location: response.headers.get('location'),
      text: await response.text(),
    };
  };

  it('answers a recorded document with its URLs below /<major>/', async () => {
    const page = await fetchText('/14/typo3/module/web/layout?token=playground&id=1');
    assert.equal(page.status, 200);
    assert.equal(page.text, '<img src="/14/_assets/h/icon.svg"><a href="/14/typo3/record/edit">');
    const icon = await fetchText('/14/_assets/h/icon.svg');
    assert.deepEqual([icon.status, icon.type, icon.text], [200, 'image/svg+xml', '<svg/>']);
    const old = await fetchText('/14/typo3/module/old');
    assert.deepEqual([old.status, old.location], [303, '/14/typo3/module/web/layout?id=1']);
  });

  it('opens the recorded frame at the redirect module, by identifier or alias', async () => {
    const plain = await fetchText('/14/typo3/');
    assert.match(plain.text, /module="dashboard"\s+endpoint="\/14\/typo3\/module\/dashboard\?token=playground"/);
    const deep = await fetchText('/14/typo3/main?redirect=page&redirectParams=id%3D1');
    assert.match(
      deep.text,
      /module="web_layout"\s+endpoint="\/14\/typo3\/module\/web\/layout\?id=1&amp;token=playground"/,
    );
  });

  it('keeps placeholders for a major the bundle lacks, and refuses a bundle without any', async () => {
    const page = await fetchText('/13/typo3/module/web/layout');
    assert.equal(page.status, 200);
    assert.match(page.text, /available in the playground/);
    const empty = mkdtempSync(join(tmpdir(), 'tbp-replay-empty-'));
    dirs.push(empty);
    await assert.rejects(
      startServer(new Project(projectDir), { port: 0, host: '127.0.0.1', dev: false, replay: empty, log: () => {} }),
      /holds no recording of TYPO3 13 or 14/,
    );
  });

  it('answers a root-relative URL a recorded page builds itself for the major that asked', async () => {
    const page = await fetchText('/typo3/module/web/layout?id=1', {
      headers: { referer: `${server.url}/14/typo3/main` },
    });
    assert.equal(page.status, 200);
    const start = await fetchText('/14/');
    assert.deepEqual([start.status, start.location], [303, '/14/typo3/']);
  });

  it("puts the project's modules, JavaScript and site name into the recorded frame", async () => {
    const [own] = await new Project(projectDir).modules();
    assert.ok(own);
    const page = await fetchText('/14/typo3/main');
    // the recorded modules stay below /14/ with the token, snapshot-only ones included (they answer from the
    // recording); the prototype's joins its parent group
    assert.match(page.text, /href="\/14\/typo3\/module\/web\/layout\?token=playground"/);
    assert.match(page.text, /data-modulemenu-identifier="styleguide"/);
    const web = page.text.slice(page.text.indexOf('id="modulemenu-group-web"'));
    assert.match(
      web,
      new RegExp(`href="/14/typo3${own.path}\\?token=playground" data-moduleroute-identifier="${own.identifier}"`),
    );
    const map = JSON.parse(/<script type="importmap" nonce="abc">(.*?)<\/script>/s.exec(page.text)?.[1] ?? '{}') as {
      imports: Record<string, string>;
    };
    assert.equal(map.imports['@typo3/core/'], '/14/_assets/h/JavaScript/');
    assert.ok(
      Object.values(map.imports).some((url) => url.startsWith('/_ext/')),
      JSON.stringify(map.imports),
    );
    assert.doesNotMatch(page.text, /TYPO3 playground snapshot/);
    const tree = await fetchText('/14/typo3/ajax/page/tree/fetchData');
    const name = (JSON.parse(readFileSync(join(projectDir, 'playground.json'), 'utf8')) as { name: string }).name;
    assert.deepEqual(JSON.parse(tree.text), [{ identifier: '0', name }]);
    const deep = await fetchText(`/14/typo3/main?redirect=${own.identifier}`);
    assert.match(
      deep.text,
      new RegExp(`module="${own.identifier}"\\s+endpoint="/14/typo3${own.path}\\?token=playground"`),
    );
  });

  it('opens a redirect by alias with escaped parameters, and the recorded start for an unknown module', async () => {
    const alias = await fetchText(
      `/14/typo3/main?redirect=page&redirectParams=${encodeURIComponent('id=1&token=x&q=a b')}`,
    );
    assert.match(
      alias.text,
      /module="web_layout"\s+endpoint="\/14\/typo3\/module\/web\/layout\?id=1&amp;q=a\+b&amp;token=playground"/,
    );
    const unknown = await fetchText('/14/typo3/main?redirect=nope');
    assert.match(unknown.text, /module="dashboard"\s+endpoint="\/14\/typo3\/module\/dashboard\?token=playground"/);
  });

  it('sends a module opened as a document to the frame', async () => {
    const page = await fetchText('/14/typo3/module/web/layout?token=playground&id=1', {
      headers: { 'sec-fetch-dest': 'document' },
    });
    assert.deepEqual([page.status, page.location], [303, '/14/typo3/main?redirect=web_layout&redirectParams=id%3D1']);
  });

  it('says what the demo lacks: a screen not recorded, a write, an AJAX read', async () => {
    const screen = await fetchText('/14/typo3/module/web/list?id=1');
    assert.equal(screen.status, 404);
    assert.match(screen.text, /This screen is not in the demo/);
    const save = await fetchText('/14/typo3/record/edit', {
      method: 'POST',
      body: 'data=1',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(save.status, 501);
    assert.match(save.text, /Not saved in this demo/);
    const write = await fetchText('/14/typo3/ajax/record/process', {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json', 'sec-fetch-dest': 'empty' },
    });
    assert.deepEqual([write.status, JSON.parse(write.text)], [501, { error: 'Not saved in this demo' }]);
    const read = await fetchText('/14/typo3/ajax/record/tree/fetchData?id=9');
    assert.deepEqual([read.status, JSON.parse(read.text)], [404, { error: 'Not in this demo' }]);
  });

  it("answers the core routes the prototype's pages call on the playground (`_core/<id>`)", async () => {
    const icon = encodeURIComponent(JSON.stringify(['apps-pagetree-root', 'small', '', 'default', 'inline']));
    const answer = await fetchText(`/14/typo3/ajax/_core/icons?icon=${icon}`);
    assert.equal(answer.status, 200);
    assert.match(answer.text, /apps-pagetree-root/);
  });

  it("answers icons the recording lacks from the playground's icon registry", async () => {
    const icon = encodeURIComponent(JSON.stringify(['actions-close', 'small', null, 'default', 'inline']));
    const answer = await fetchText(`/14/typo3/ajax/icons?icon=${icon}`);
    assert.equal(answer.status, 200);
    assert.match(answer.text, /actions-close/);
  });
});
