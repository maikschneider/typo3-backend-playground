import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createProject } from '../../src/cli/new.ts';
import { typo3Dir } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import {
  coreAjaxResponse,
  frameModel,
  type PageTreeNode,
  startModule,
  systemInformationMenu,
  withToken,
} from '../../src/server/frame.ts';
import { pageContext } from '../../src/server/module-page.ts';
import { startServer } from '../../src/server/server.ts';

const scratch = mkdtempSync(join(tmpdir(), 'tbp-frame-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

function project(name: string, recipe = 'module', modules?: (source: string) => string): Project {
  const target = join(scratch, name);
  createProject({ target, recipe, extension: { vendor: 'acme', extKey: name } });
  if (modules) {
    const file = join(target, `packages/${name}/Configuration/Backend/Modules.php`);
    writeFileSync(file, modules(readFileSync(file, 'utf8')));
  }
  return new Project(target);
}

describe('frame: module model', () => {
  const demo = project('demo');

  for (const major of [13, 14] as const) {
    it(`TYPO3 ${major}: recorded core modules without the snapshot-only ones, plus the prototype`, async () => {
      const model = await frameModel(await pageContext(demo, major));
      const ids = Object.keys(model.information);
      assert.ok(ids.includes('web_layout'));
      assert.ok(!ids.some((id) => id === 'web_tbpfixture' || id.startsWith('styleguide')));
      // `web` is the parent in Modules.php; 14 resolves the alias to `content`
      const parent = major === 13 ? 'web' : 'content';
      assert.deepEqual(model.information.web_demo, {
        name: 'web_demo',
        aliases: [],
        component: '@typo3/backend/module/iframe',
        navigationComponentId: '@typo3/backend/tree/page-tree-element',
        parent,
        link: `/${major}/typo3/module/web/demo`,
      });
      const group = model.menu.find((module) => module.identifier === parent);
      assert.equal(group?.subModules.at(-1)?.identifier, 'web_demo');
      assert.equal(group?.subModules.at(-1)?.title, 'Imports');
      const placeholder = model.modules.find((module) => module.identifier === 'web_layout');
      assert.equal(placeholder?.path, '/module/web/layout');
      assert.equal(placeholder?.prototype, null);
      assert.equal(model.modules.find((module) => module.identifier === 'web_demo')?.prototype?.identifier, 'web_demo');
    });
  }

  it('honors inheritNavigationComponentFromMainModule, position and aliases of the start module', async () => {
    const custom = project('custom', 'wizard', (source) =>
      source.replace(
        "'parent' => 'web',",
        "'parent' => 'web',\n        'position' => ['before' => 'web_layout'],\n        'aliases' => ['web_custom_old'],",
      ),
    );
    const model = await frameModel(await pageContext(custom, 14));
    assert.equal(model.information.web_custom?.navigationComponentId, '');
    const group = model.menu.find((module) => module.identifier === 'content');
    assert.deepEqual(
      group?.subModules.slice(0, 2).map((module) => module.identifier),
      ['web_custom', 'web_layout'],
    );
    assert.equal(startModule(model, custom, 'web_custom_old').identifier, 'web_custom');
    assert.equal(startModule(model, custom, 'web_list').identifier, 'records');
    assert.equal(startModule(model, custom, null).identifier, 'web_custom');
  });
});

describe('frame: core AJAX answers', () => {
  const demo = project('ajax');
  const query = (value: string) => new URLSearchParams(value);

  it('serves the recorded page tree: children, rootline, filter', () => {
    const all = coreAjaxResponse('page_tree_data', query(''), demo, 14) as PageTreeNode[];
    assert.equal(all[0]?.name, 'ajax');
    assert.ok(all.length > 30);
    const children = coreAjaxResponse('page_tree_data', query('parent=1&depth=1'), demo, 14) as PageTreeNode[];
    assert.ok(children.length > 0 && children.every((node) => node.parentIdentifier === '1'));
    assert.deepEqual(coreAjaxResponse('page_tree_rootline', query('identifier=22'), demo, 14), {
      rootline: ['0', '1', '22'],
    });
    const filtered = coreAjaxResponse('page_tree_filter', query('q=BASIC'), demo, 14) as PageTreeNode[];
    assert.deepEqual(
      filtered.map((node) => node.name),
      ['ajax', 'styleguide TCA demo', 'elements basic'],
    );
  });

  it('turns drag and drop off and gives the tree URLs a token', () => {
    const configuration = coreAjaxResponse('page_tree_configuration', query(''), demo, 13) as Record<string, unknown>;
    assert.equal(configuration.allowDragMove, false);
    assert.equal(configuration.dataUrl, '/13/typo3/ajax/page/tree/fetchData?token=playground');
  });

  it('prefers playground/page-tree.json', () => {
    const own = project('own');
    const nodes = [{ identifier: '0', parentIdentifier: '', name: 'Root', depth: 0 }];
    writeFileSync(join(own.root, 'playground/page-tree.json'), JSON.stringify(nodes));
    assert.deepEqual(coreAjaxResponse('page_tree_data', query(''), own, 14), nodes);
  });

  it('answers bookmarks and context menu from the recording, nothing else', () => {
    const bookmarks = coreAjaxResponse('bookmark_list', query(''), demo, 14) as { success: boolean; groups: unknown[] };
    assert.equal(bookmarks.success, true);
    assert.ok(bookmarks.groups.length > 0);
    assert.deepEqual(coreAjaxResponse('contextmenu', query(''), demo, 14), {});
    assert.equal(coreAjaxResponse('record_process', query(''), demo, 14), undefined);
  });

  it('renders the recorded system information without host values', () => {
    for (const major of [13, 14] as const) {
      const html = systemInformationMenu(major);
      assert.match(html, /data-systeminformation-data/);
      assert.doesNotMatch(html, /\{host\}/);
    }
  });

  it('adds a token like core does', () => {
    assert.equal(withToken('/14/typo3/module/web/x'), '/14/typo3/module/web/x?token=playground');
    assert.equal(withToken('/14/typo3/ajax/a?b=1'), '/14/typo3/ajax/a?b=1&token=playground');
  });
});

describe('frame: server routes', () => {
  it('redirects a module URL opened as a document into the frame, like BackendModuleValidator', async () => {
    const demo = project('routes');
    const server = await startServer(demo, { port: 0, host: '127.0.0.1', dev: false, frame: true, log: () => {} });
    const standalone = await startServer(demo, { port: 0, host: '127.0.0.1', dev: false, log: () => {} });
    try {
      const document = { 'sec-fetch-dest': 'document' };
      const deepLink = await fetch(`${server.url}/14/typo3/module/web/routes?id=1&token=x`, {
        headers: document,
        redirect: 'manual',
      });
      assert.equal(deepLink.status, 303);
      assert.equal(deepLink.headers.get('location'), '/14/typo3/main?redirect=web_routes&redirectParams=id%3D1');
      const inFrame = await fetch(`${server.url}/14/typo3/module/web/routes?id=1`, {
        headers: { 'sec-fetch-dest': 'iframe' },
      });
      assert.equal(inFrame.status, 200);
      const alone = await fetch(`${standalone.url}/14/typo3/module/web/routes`, { headers: document });
      assert.equal(alone.status, 200);

      const frame = await (await fetch(`${server.url}/14/typo3/main?redirect=web_routes&redirectParams=id%3D1`)).text();
      assert.match(
        frame,
        /<typo3-backend-module-router[^>]* endpoint="\/14\/typo3\/module\/web\/routes\?id=1&amp;token=playground"/,
      );
      assert.match(frame, /<typo3-backend-module-router[^>]* module="web_routes"/);
      assert.doesNotMatch(frame, /login-refresh/);
      assert.doesNotMatch(frame, /TYPO3 playground snapshot/);

      const placeholder = await (await fetch(`${server.url}/13/typo3/module/web/layout`)).text();
      assert.match(placeholder, /Page isn&#039;t available in the playground/);
      assert.equal((await fetch(`${server.url}/14/typo3/state-tracker?state=x`)).status, 200);
      assert.equal((await fetch(`${server.url}/14/typo3/logout`)).status, 501);
      assert.equal((await fetch(`${server.url}/14/typo3/ajax/page/tree/fetchConfiguration?token=x`)).status, 200);
    } finally {
      await server.close();
      await standalone.close();
    }
  });
});

describe('frame: color scheme', () => {
  it('puts a light or dark colorScheme on the <html> of the frame and the module page, like PageRenderer', async () => {
    const demo = project('scheme');
    const dark = new Project(demo.root, { colorScheme: 'dark' });
    const servers = await Promise.all(
      [demo, dark].map((target) => startServer(target, { port: 0, host: '127.0.0.1', dev: false, log: () => {} })),
    );
    try {
      const [auto, darkServer] = servers.map((server) => server.url);
      for (const major of [13, 14] as const) {
        const page = (url: string | undefined, path: string) =>
          fetch(`${url}/${major}/typo3/${path}`).then((r) => r.text());
        assert.match(await page(darkServer, 'module/web/scheme'), /<html[^>]* data-color-scheme="dark"/);
        assert.match(await page(darkServer, 'main?redirect=web_scheme'), /<html[^>]* data-color-scheme="dark"/);
        assert.doesNotMatch(await page(auto, 'module/web/scheme'), /data-color-scheme/);
        assert.doesNotMatch(await page(auto, 'main?redirect=web_scheme'), /data-color-scheme/);
      }
    } finally {
      await Promise.all(servers.map((server) => server.close()));
    }
    writeFileSync(
      join(demo.root, 'playground.json'),
      JSON.stringify({ extensions: ['packages/scheme'], colorScheme: 'dim' }),
    );
    assert.throws(() => demo.config(), /"colorScheme" must be one of auto, light, dark/);
  });
});

describe('sync: pruned icons', () => {
  it('keeps the default avatar of the user toolbar item, no other single SVG icon', () => {
    for (const major of [13, 14] as const) {
      const dir = join(typo3Dir(major), 'public/core/Icons/T3Icons/svgs');
      assert.deepEqual(readdirSync(dir, { recursive: true }).sort(), ['avatar', 'avatar/avatar-default.svg']);
    }
  });
});
