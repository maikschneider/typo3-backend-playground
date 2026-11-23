import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { browserModules } from '../../src/export/browser-modules.ts';
import { exportSite } from '../../src/export/export.ts';
import { normalizeBase, rebase } from '../../src/export/rebase.ts';
import { readScenario } from '../../src/export/scenario.ts';
import { serveStatic } from '../../src/export/static-server.ts';
import { packageRoot } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import { decodeBody } from '../../src/server/mock-response.ts';

/** `tbp export` (PLAN.md 11) without a browser: URLs, file list, scenario validation. Needs `npm run sync 13 14`. */

const scratch = mkdtempSync(join(tmpdir(), 'tbp-export-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const showcase = join(packageRoot, 'examples/showcase');

describe('export: rebase', () => {
  it('moves every playground URL below the base and gives page routes a trailing slash', () => {
    const html = [
      '<link href="/_t3/14/public/backend/Css/backend.css">',
      '<script src="/_ext/demo/JavaScript/a.js"></script>',
      '<a href="/14/typo3/module/web/demo?token=playground&id=1">',
      '<x endpoint="/13/typo3/module/web/layout" entry-point="/13/typo3/" install-tool-path="/13/typo3/install.php">',
      'data-modules-information="{&quot;link&quot;:&quot;/14/typo3/module/web/demo?token=playground&quot;}"',
      '{"dataUrl":"/14/typo3/ajax/page/tree/fetchData?token=playground","state":"/14/typo3/state-tracker"}',
      'url(/_playground/x.svg) /14/typo3x /15/typo3/module/a https://example.org/14/typo3/module/a',
    ].join('\n');
    assert.equal(
      rebase(html, '/repo/'),
      [
        '<link href="/repo/_t3/14/public/backend/Css/backend.css">',
        '<script src="/repo/_ext/demo/JavaScript/a.js"></script>',
        '<a href="/repo/14/typo3/module/web/demo/?token=playground&id=1">',
        '<x endpoint="/repo/13/typo3/module/web/layout/" entry-point="/repo/13/typo3/" install-tool-path="/repo/13/typo3/install.php">',
        'data-modules-information="{&quot;link&quot;:&quot;/repo/14/typo3/module/web/demo/?token=playground&quot;}"',
        '{"dataUrl":"/repo/14/typo3/ajax/page/tree/fetchData?token=playground","state":"/repo/14/typo3/state-tracker/"}',
        'url(/repo/_playground/x.svg) /14/typo3x /15/typo3/module/a https://example.org/14/typo3/module/a',
      ].join('\n'),
    );
  });

  it('accepts a base path with or without the trailing slash', () => {
    assert.equal(normalizeBase('/'), '/');
    assert.equal(normalizeBase('/typo3-backend-playground'), '/typo3-backend-playground/');
    assert.throws(() => normalizeBase('repo/'), /must start with "\/"/);
  });
});

describe('export: scenarios', () => {
  const modules = ['web_eventplanner', 'web_layout'];
  const write = (name: string, value: unknown) => {
    const dir = join(scratch, 'scenario-project');
    mkdirSync(join(dir, 'playground/scenarios'), { recursive: true });
    writeFileSync(join(dir, `playground/scenarios/${name}.json`), JSON.stringify(value));
    return dir;
  };
  const step = { text: 'Hello', module: 'web_eventplanner' };

  it('reads the showcase scenario', () => {
    const scenario = readScenario(showcase, 'plan-an-event', modules);
    assert.equal(scenario.title, 'Plan an event');
    assert.equal(scenario.steps.length, 7);
  });

  for (const [label, value, message] of [
    ['a title', { steps: [step] }, /"title" is required/],
    ['steps', { title: 'T', steps: [] }, /"steps" must list at least one step/],
    ['a text per step', { title: 'T', steps: [{ module: 'web_layout' }] }, /steps\[0\]: "text" is required/],
    ['a module on the first step', { title: 'T', steps: [{ text: 'x' }] }, /first step needs a "module"/],
    ['known modules', { title: 'T', steps: [{ text: 'x', module: 'web_nope' }] }, /module "web_nope" is not/],
    ['params with a module', { title: 'T', steps: [step, { text: 'x', params: 'id=1' }] }, /"params" needs "module"/],
    [
      'valid actions',
      { title: 'T', steps: [{ ...step, actions: [{ click: '#a', value: 'x' }] }] },
      /actions\[0\]: must be/,
    ],
    ['string selectors', { title: 'T', steps: [{ ...step, actions: [{ wait: 1 }] }] }, /must be strings/],
  ] as const) {
    it(`requires ${label}`, () => {
      assert.throws(() => readScenario(write('bad', value), 'bad', modules), message);
    });
  }

  it('names the scenarios there are when one is missing', () => {
    assert.throws(() => readScenario(showcase, 'nope', modules), /No scenario "nope".*Scenarios: plan-an-event/);
  });
});

describe('export: site', () => {
  const site = join(scratch, 'site');
  const files: string[] = [];
  before(async () => {
    await exportSite(new Project(showcase), { out: site, base: '/sub/', majors: [13, 14] });
    files.push(
      ...readdirSync(site, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(site.length + 1)),
    );
  });
  const read = (file: string) => readFileSync(join(site, file), 'utf8');

  it('ships the same-origin embed: a homepage forwards its TYPO3 global to the demo frame', () => {
    const page = read('embed.html');
    assert.ok(page.indexOf('<script src="/sub/_playground/embed.js">') < page.indexOf('<iframe data-tbp-demo'));
    assert.match(page, /const majors = \["13","14"\];/);
    assert.match(read('index.html'), /href="\/sub\/embed\.html"/);

    const run = (own: boolean) => {
      const demo = { TYPO3: { version: 13 } } as { TYPO3: unknown };
      const window: Record<string, unknown> = own ? { TYPO3: 'homepage' } : {};
      const document = { querySelector: () => ({ contentWindow: demo }) };
      new Function('window', 'document', 'console', read('_playground/embed.js'))(window, document, { warn() {} });
      return { window, demo };
    };
    const { window, demo } = run(false);
    assert.deepEqual(window.TYPO3, { version: 13 });
    window.TYPO3 = { version: 'set' };
    assert.deepEqual(demo.TYPO3, { version: 'set' });
    assert.equal(run(true).window.TYPO3, 'homepage');
  });

  it('writes the frame, every module page and the playground runtime', () => {
    for (const file of [
      'index.html',
      '13/typo3/index.html',
      '14/typo3/main/index.html',
      '14/typo3/state-tracker/index.html',
      '13/typo3/module/web/event-planner/index.html',
      '14/typo3/module/web/layout/index.html',
      '_playground/runtime.js',
      '_playground/lib/client/presenter.js',
      '_playground/lib/shell/icon.js',
      '_playground/mocks/event_planner_create.js',
      '_playground/scenarios/plan-an-event.json',
      '_ext/event_planner/JavaScript/event-list.js',
      '_t3/14/labels/event_planner.messages.js',
      '_t3/13/LICENSE.txt',
      'embed.html',
      '_playground/embed.js',
    ]) {
      assert.ok(files.includes(file), `${file} is missing`);
    }
    assert.deepEqual(
      JSON.parse(read('_playground/state.json')),
      JSON.parse(readFileSync(join(showcase, 'playground/state.json'), 'utf8')),
    );
    assert.deepEqual(JSON.parse(read('_playground/site.json')).scenarios, { 'plan-an-event': 'Plan an event' });
  });

  it('ships no project file that only PHP or the playground server reads', () => {
    const private_ = files.filter(
      (file) =>
        /\.(php|xlf|ts|mjs)$/.test(file) || /(^|\/)(Classes|Private|pages)\//.test(file) || file.endsWith('PORTING.md'),
    );
    assert.deepEqual(private_, []);
  });

  it('puts the runtime first in every page and every URL below the base', () => {
    for (const file of files.filter((name) => /^1[34]\/typo3\/.*\.html$/.test(name) && read(name) !== '')) {
      const html = read(file);
      assert.match(
        html,
        /<head[^>]*>\n<script src="\/sub\/_playground\/runtime\.js" data-base="\/sub\/" data-major="1[34]"/,
        file,
      );
      assert.doesNotMatch(html, /["'(=;]\/(_t3|_ext|_playground|1[34]\/typo3)\//, file);
    }
    assert.match(read('13/typo3/module/web/event-planner/index.html'), /data-module="web_eventplanner"/);
    assert.match(
      read('14/typo3/index.html'),
      /endpoint="\/sub\/14\/typo3\/module\/web\/event-planner\/\?token=playground"/,
    );
  });

  it('maps every ~labels/ domain to its file, which a static host can serve as JavaScript', () => {
    const map = JSON.parse(
      /<script type="importmap">([\s\S]*?)<\/script>/.exec(read('14/typo3/index.html'))?.[1] ?? '{}',
    );
    assert.equal(map.imports['~labels/core.core'], '/sub/_t3/14/labels/core.core.js');
    assert.equal(map.imports['~labels/event_planner.messages'], '/sub/_t3/14/labels/event_planner.messages.js');
  });

  it('answers the synchronous user settings request with a file', () => {
    assert.equal(read('13/typo3/ajax/usersettings/process'), '{}');
    assert.equal(read('14/typo3/ajax/_core/usersettings_process'), '{}');
  });

  it('refuses to empty a folder that is not an earlier export', async () => {
    const other = join(scratch, 'other');
    mkdirSync(other);
    writeFileSync(join(other, 'notes.txt'), 'keep me');
    await assert.rejects(
      exportSite(new Project(showcase), { out: other, base: '/', majors: [14] }),
      /is not empty and is not an earlier export/,
    );
    const project = join(scratch, 'project-copy');
    cpSync(showcase, project, { recursive: true });
    await assert.rejects(
      exportSite(new Project(project), { out: scratch, base: '/', majors: [14] }),
      /contains the project/,
    );
    assert.equal(readFileSync(join(other, 'notes.txt'), 'utf8'), 'keep me');
  });
});

describe('export: static server', () => {
  it('answers a malformed URL with 400 and keeps serving', async () => {
    const dir = join(scratch, 'static');
    mkdirSync(dir);
    writeFileSync(join(dir, 'index.html'), 'ok');
    const server = await serveStatic(dir, '/', { port: 0, host: '127.0.0.1' });
    try {
      assert.equal((await fetch(`${server.url}/%E0%A4%A`)).status, 400);
      assert.equal(await (await fetch(`${server.url}/`)).text(), 'ok');
    } finally {
      await server.close();
    }
  });
});

describe('export: browser modules', () => {
  it('collects the presenter and the mock layer with their relative imports as JavaScript', () => {
    const modules = browserModules(['client/presenter.js']);
    assert.deepEqual([...modules.keys()].sort(), [
      'client/mock-layer.js',
      'client/presenter.js',
      'html.js',
      'server/core-ajax.js',
      'server/mock-response.js',
      'shell/icon-registry.js',
      'shell/icon.js',
    ]);
    for (const [path, code] of modules) {
      assert.doesNotMatch(code, /from\s*'[^.][^']*'/, `${path} imports a bare specifier`);
      assert.doesNotMatch(code, /\.ts'/, `${path} still imports .ts`);
      assert.doesNotMatch(code, /:\s*(string|number|boolean)\b[,)]/, `${path} still has type annotations`);
    }
  });
});

describe('mocks: request bodies (serve and exports)', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it('decodes JSON, form fields and text, and keeps a malformed form as text', async () => {
    assert.equal(await decodeBody('application/json', bytes('')), null);
    assert.deepEqual(await decodeBody('application/json', bytes('{"a":1}')), { a: 1 });
    assert.deepEqual(await decodeBody('application/x-www-form-urlencoded', bytes('a=1&b=x+y')), { a: '1', b: 'x y' });
    const multipart = new Request('http://x/', {
      method: 'POST',
      body: (() => {
        const form = new FormData();
        form.set('title', 'Autumn');
        return form;
      })(),
    });
    const type = multipart.headers.get('content-type') ?? '';
    assert.deepEqual(await decodeBody(type, new Uint8Array(await multipart.arrayBuffer())), { title: 'Autumn' });
    assert.equal(await decodeBody('multipart/form-data; boundary=x', bytes('not a form')), 'not a form');
  });
});
