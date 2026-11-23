import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createProject } from '../../src/cli/new.ts';
import { exportSite } from '../../src/export/export.ts';
import { replayStubScript } from '../../src/export/replay.ts';
import { serveStatic } from '../../src/export/static-server.ts';
import { Project } from '../../src/project/project.ts';
import { requestKey } from '../../src/replay/key.ts';
import { get, writeReplayBundle } from './replay-bundle.ts';

describe('replay: export --replay', () => {
  const dirs: string[] = [];
  let site = '';
  let name = '';
  let own: { identifier: string; path: string } | undefined;
  let projectDir = '';
  let bundleDir = '';

  before(async () => {
    const bundle = mkdtempSync(join(tmpdir(), 'tbp-export-bundle-'));
    const scratch = mkdtempSync(join(tmpdir(), 'tbp-export-project-'));
    dirs.push(bundle, scratch);
    writeReplayBundle(
      bundle,
      [
        {
          key: get('/typo3/language/domain/en/abc/core.common'),
          url: '/typo3/language/domain/en/abc/core.common',
          status: 200,
          type: 'text/javascript',
          file: 'labels.js',
          step: 'a',
        },
        {
          key: get('/?__typo3_install&install[action]=labels&install[domain]=core.core&install[bust]=1'),
          url: '/?__typo3_install&install[action]=labels&install[domain]=core.core&install[bust]=1',
          status: 200,
          type: 'text/javascript',
          file: 'install-labels.js',
          step: 'a',
        },
        {
          key: get('/?__typo3_install&install[controller]=maintenance&install[context]=backend'),
          url: '/?__typo3_install&install[controller]=maintenance&install[context]=backend',
          status: 200,
          type: 'text/html',
          file: 'install.html',
          step: 'a',
        },
        {
          key: get('/_assets_install/x/app.css'),
          url: '/_assets_install/x/app.css',
          status: 200,
          type: 'text/css',
          file: 'app.css',
          step: 'a',
        },
      ],
      {
        'labels.js': 'export default {"a":"b"};',
        'install-labels.js': 'export default {"c":"d"};',
        'app.css': 'body{}',
        'install.html':
          '<html><head><script type="importmap">{"imports":{"@typo3/install/":"/_assets_install/i/JavaScript/","~labels/core.core":"/?__typo3_install&install[action]=labels&install[domain]=core.core&install[bust]=1","~labels/core.misc":"/?__typo3_install&install[action]=labels&install[domain]=core.misc"}}</script></head></html>',
      },
    );
    const project = join(scratch, 'project');
    projectDir = project;
    bundleDir = bundle;
    createProject({ target: project, recipe: 'module', extension: { vendor: 'tbp', extKey: 'export_test' } });
    [own] = await new Project(project).modules();
    name = new Project(project).config().name;
    site = join(scratch, 'site');
    await exportSite(new Project(project), { out: site, base: '/demo/', majors: [14], replay: bundle });
  });

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  const read = (path: string) => readFileSync(join(site, path), 'utf8');
  const index = () =>
    JSON.parse(read('14/_replay/index.json')) as Record<string, [string | null, number, string, string?]>;

  it('writes the recorded frame with the prototype, the runtime and the replay badge', () => {
    const frame = read('14/typo3/main/index.html');
    assert.equal(frame, read('14/typo3/index.html'));
    assert.match(
      frame,
      /<script src="\/demo\/_playground\/runtime\.js" data-base="\/demo\/" data-major="14" data-replay="frame">/,
    );
    assert.match(frame, /href="\/demo\/14\/typo3\/module\/web\/layout\?token=playground"/);
    assert.match(frame, new RegExp(`href="/demo/14/typo3${own?.path}/\\?token=playground"`));
    assert.doesNotMatch(frame, /TYPO3 playground snapshot/);
    // the prototype's scripts run in the recorded frame too: its label domains resolve to their files
    assert.match(frame, /"~labels\/export_test\.[\w.]+":"\/demo\/_t3\/14\/labels\/export_test\.[\w.]+\.js"/);
    const settings = JSON.parse(read('_playground/site.json')) as { badge: string };
    assert.equal(settings.badge, 'Recorded TYPO3 backend · sample data');
    // the prototype's page is rendered, the core module's comes from the recording
    assert.ok(existsSync(join(site, `14/typo3${own?.path}/index.html`)));
    assert.match(read(`14/typo3${own?.path}/index.html`), /data-module="[^"]+" data-replay="document"/);
  });

  it('stores every answer with its URLs below the base and a stub at every document path', () => {
    const entries = index();
    const [file, status, type] = entries[get('/typo3/module/web/layout?id=1')] ?? [];
    assert.deepEqual([status, type], [200, 'text/html; charset=utf-8']);
    assert.match(file ?? '', /^bodies\/[0-9a-f]{20}\.html$/);
    assert.equal(
      read(`14/_replay/${file}`),
      '<img src="/demo/14/_assets/h/icon.svg"><a href="/demo/14/typo3/record/edit">',
    );
    const [tree] = entries[get('/typo3/ajax/page/tree/fetchData')] ?? [];
    assert.deepEqual(JSON.parse(read(`14/_replay/${tree}`)), [{ identifier: '0', name }]);
    assert.deepEqual(entries[get('/typo3/module/old')]?.slice(1), [
      303,
      'text/html',
      '/demo/14/typo3/module/web/layout?id=1',
    ]);
    assert.match(read('14/typo3/module/web/layout/index.html'), /src="\/demo\/_playground\/replay-stub\.js"/);
    assert.equal(read('404.html'), read('14/typo3/module/web/layout/index.html'));
    assert.equal(read('14/_assets/h/icon.svg'), '<svg/>');
    assert.ok(!existsSync(join(site, '14/_assets_install')), 'Install Tool files come from _assets');
    const modules = JSON.parse(read('14/_replay/modules.json')) as Record<string, string>;
    assert.equal(modules['/typo3/module/web/layout'], 'web_layout');
    assert.equal(modules[`/typo3${own?.path}`.replace(/\/$/, '')], own?.identifier);
  });

  it('gives each label domain a file and an import map entry', () => {
    assert.equal(read('14/_replay/labels/backend/core.common.js'), 'export default {"a":"b"};');
    const frame = read('14/typo3/main/index.html');
    const map = JSON.parse(/<script type="importmap"[^>]*>(.*?)<\/script>/s.exec(frame)?.[1] ?? '{}') as {
      imports: Record<string, string>;
    };
    assert.equal(map.imports['@typo3/core/'], '/demo/14/_assets/h/JavaScript/');
    assert.ok(
      Object.values(map.imports).some((url) => url.startsWith('/demo/_ext/')),
      JSON.stringify(map.imports),
    );
  });

  it('ships a dispatcher that computes the recorder’s keys', () => {
    const written: string[] = [];
    let replaced = '';
    const index: Record<string, [string, number, string]> = {
      [requestKey('GET', '/typo3/module/web/layout', '?id=1', '', '')]: ['bodies/x.html', 200, 'text/html'],
      [requestKey('GET', '/typo3/module/pagetsconfig/includes/source', '?id=1', '', '')]: [
        'bodies/t.txt',
        200,
        'text/plain; charset=utf-8',
      ],
      [requestKey('GET', '/typo3/module/file/show', '?id=1', '', '')]: ['bodies/i.bin', 200, 'image/png'],
      [requestKey('GET', '/typo3/module/web/gone', '?id=1', '', '')]: ['bodies/gone.html', 200, 'text/html'],
    };
    const run = (pathname: string, search: string, top = true) =>
      new Promise<void>((done) => {
        const window: Record<string, unknown> = {};
        window.top = top ? window : {};
        window.parent = top ? window : { document: { querySelector: () => ({}) } };
        runInNewContext(replayStubScript(), {
          URLSearchParams,
          console: { warn: (line: string) => written.push(line) },
          window,
          document: {
            currentScript: { dataset: { base: '/demo/', majors: '13,14' } },
            open: () => {},
            write: (html: string) => written.push(html),
            close: () => done(),
          },
          location: {
            pathname,
            search,
            replace: (url: string) => {
              replaced = url;
              done();
            },
          },
          fetch: async (url: string, init?: RequestInit) => {
            fetched.push([url.replace(/^.*\/_replay\//, ''), init?.cache ?? 'default']);
            return {
              // a body the host lacks: its 404.html, which would load this stub again
              ok: !url.endsWith('gone.html'),
              status: url.endsWith('gone.html') ? 404 : 200,
              json: async () => (url.endsWith('modules.json') ? { '/typo3/module/web/layout': 'web_layout' } : index),
              text: async () => (url.endsWith('.txt') ? 'a = <b> & c\n' : `<html>${url}</html>`),
            };
          },
        });
      });
    const fetched: [string, string][] = [];
    return (async () => {
      await run('/demo/14/typo3/module/web/layout/', '?token=abc&id=1');
      assert.equal(replaced, '/demo/14/typo3/main/?redirect=web_layout&redirectParams=id%3D1');
      await run('/demo/14/typo3/module/web/layout/', '?token=abc&id=1', false);
      assert.deepEqual(written.at(-1), '<html>/demo/14/_replay/bodies/x.html</html>');
      await run('/demo/14/typo3/module/web/layout/', '?id=2', false);
      assert.match(written.at(-2) ?? '', /^\[tbp replay\] not recorded: GET \/typo3\/module\/web\/layout\?id=2$/);
      assert.match(written.at(-1) ?? '', /Not in this demo/);
      await run('/demo/14/', '');
      assert.equal(replaced, '/demo/14/typo3/');
      // text/plain as Chromium shows it, escaped, with the newline the parser drops after <pre>
      await run('/demo/14/typo3/module/pagetsconfig/includes/source/', '?id=1', false);
      assert.match(written.at(-1) ?? '', /^<!DOCTYPE html>.*<pre [^>]*>\na = &lt;b&gt; &amp; c\n<\/pre>/s);
      // an image opens as the file itself
      await run('/demo/14/typo3/module/file/show/', '?id=1', false);
      assert.equal(replaced, '/demo/14/_replay/bodies/i.bin');
      // a missing body never writes the host's 404 page (it would load this stub again, forever)
      await run('/demo/14/typo3/module/web/gone/', '?id=1', false);
      assert.match(written.at(-1) ?? '', /could not load.*gone\.html: 404/s);
      // only the exported majors
      await run('/demo/15/typo3/', '');
      assert.match(written.at(-1) ?? '', /outside the demo/);
      // after a new export: the index revalidates, the hash-named bodies may come from the cache
      assert.deepEqual(Object.fromEntries(fetched), {
        'modules.json': 'no-cache',
        'index.json': 'no-cache',
        'bodies/x.html': 'default',
        'bodies/t.txt': 'default',
        'bodies/gone.html': 'default',
      });
    })();
  });

  it('exports the majors a bundle holds, keeps placeholders for the rest and checks before emptying --out', async () => {
    const project = new Project(projectDir);
    const out = join(dirs[1] ?? '', 'partial');
    // the bundle holds 14 only (as serve --replay, 13 keeps its placeholder modules)
    const result = await exportSite(project, { out, base: '/demo/', majors: [13, 14], replay: bundleDir });
    assert.ok(
      result.warnings.some((warning) => /TYPO3 13: .* has no recording of it/.test(warning)),
      result.warnings.join('\n'),
    );
    assert.ok(existsSync(join(out, '14/_replay/index.json')));
    assert.ok(!existsSync(join(out, '13/_replay')));
    assert.doesNotMatch(readFileSync(join(out, '13/typo3/index.html'), 'utf8'), /data-replay/);
    assert.match(readFileSync(join(out, '404.html'), 'utf8'), /data-majors="14"/);
    assert.ok(existsSync(join(out, '.nojekyll')), 'GitHub Pages keeps the _ folders');

    // no recording at all: an error before the earlier export is touched
    const empty = mkdtempSync(join(tmpdir(), 'tbp-export-empty-'));
    dirs.push(empty);
    await assert.rejects(
      exportSite(project, { out, base: '/demo/', majors: [13, 14], replay: empty }),
      /holds no recording of TYPO3 13 or 14/,
    );
    assert.ok(existsSync(join(out, '14/_replay/index.json')), 'the earlier export is still there');
  });

  it('answers a missing file below the base with 404.html, as GitHub Pages does', async () => {
    const server = await serveStatic(site, '/demo/', { port: 0, host: '127.0.0.1' });
    try {
      // core's synchronous user settings request, which runtime.js can't answer: a file with no settings
      const settings = await fetch(`${server.url}/demo/14/typo3/ajax/usersettings/process?action=getAll`);
      assert.equal(settings.status, 200);
      assert.deepEqual(await settings.json(), {});
      const missing = await fetch(`${server.url}/demo/14/typo3/module/nowhere/`);
      assert.equal(missing.status, 404);
      assert.match(missing.headers.get('content-type') ?? '', /text\/html/);
      assert.match(await missing.text(), /replay-stub\.js/);
      const outside = await fetch(`${server.url}/elsewhere`);
      assert.equal(outside.status, 404);
      assert.match(outside.headers.get('content-type') ?? '', /text\/plain/);
    } finally {
      await server.close();
    }
  });
});
