import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createProject, parseExtensionArgument, renamer } from '../../src/cli/new.ts';
import { packageRoot } from '../../src/paths.ts';
import { Project } from '../../src/project/project.ts';
import { startServer } from '../../src/server/server.ts';

const scratch = mkdtempSync(join(tmpdir(), 'tbp-unit-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

describe('new: renaming the recipe extension', () => {
  const rename = renamer({ vendor: 'acme', extKey: 'wizard_demo' }, { vendor: 'my-vendor', extKey: 'shop_tools' });

  it('replaces every spelling once', () => {
    assert.equal(rename('"Acme\\\\WizardDemo\\\\": "Classes/"'), '"MyVendor\\\\ShopTools\\\\": "Classes/"');
    assert.equal(rename('namespace Acme\\WizardDemo\\Controller;'), 'namespace MyVendor\\ShopTools\\Controller;');
    assert.equal(
      rename("import x from '@acme/wizard-demo/wizard.js';"),
      "import x from '@my-vendor/shop-tools/wizard.js';",
    );
    assert.equal(rename('"name": "acme/wizard-demo"'), '"name": "my-vendor/shop-tools"');
    assert.equal(rename('EXT:wizard_demo/Resources'), 'EXT:shop_tools/Resources');
    assert.equal(
      rename("'web_wizarddemo' => ['path' => '/module/web/wizard-demo']"),
      "'web_shoptools' => ['path' => '/module/web/shop-tools']",
    );
    assert.equal(rename("TYPO3.lang['wizard_demo.' + key]"), "TYPO3.lang['shop_tools.' + key]");
  });

  it('validates --ext', () => {
    assert.deepEqual(parseExtensionArgument('acme/my-ext'), { vendor: 'acme', extKey: 'my_ext' });
    assert.throws(() => parseExtensionArgument('Acme/Ext'), /vendor\/ext_key/);
    assert.throws(() => parseExtensionArgument('acme/tx_foo'), /not a valid TYPO3 extension key/);
  });

  it('creates a project without leftovers of the recipe identity', () => {
    const target = join(scratch, 'demo');
    const start = createProject({
      target,
      recipe: 'wizard',
      extension: { vendor: 'acme', extKey: 'demo' },
      typo3: [14],
    });
    assert.equal(start, 'web_demo');
    const config = JSON.parse(readFileSync(join(target, 'playground.json'), 'utf8'));
    assert.deepEqual(config, { name: 'demo', typo3: [14], extensions: ['packages/demo'], startModule: 'web_demo' });
    const js = readFileSync(join(target, 'packages/demo/Resources/Public/JavaScript/wizard.js'), 'utf8');
    assert.doesNotMatch(js, /wizard_demo|wizard-demo|WizardDemo/);
    assert.match(readFileSync(join(target, 'AGENTS.md'), 'utf8'), /Wizard gotchas/);
    assert.throws(
      () => createProject({ target, recipe: 'wizard', extension: { vendor: 'a', extKey: 'b' } }),
      /exists and is not empty/,
    );
  });
});

describe('project: backend modules', () => {
  it('derives a missing path from the identifier like ModuleFactory', async () => {
    const target = join(scratch, 'no-path');
    createProject({ target, recipe: 'wizard', extension: { vendor: 'acme', extKey: 'shop_tools' } });
    const modulesFile = join(target, 'packages/shop_tools/Configuration/Backend/Modules.php');
    writeFileSync(modulesFile, readFileSync(modulesFile, 'utf8').replace(/^\s*'path' => .*\n/m, ''));
    const [module] = await new Project(target).modules();
    assert.equal(module?.identifier, 'web_shoptools');
    assert.equal(module?.path, '/module/web/shoptools');
  });
});

describe('server: AJAX routes and mocks', () => {
  it('answers a route from its mock, 501 without one, 404 for unknown paths', async () => {
    const target = join(scratch, 'ajax');
    createProject({ target, recipe: 'wizard', extension: { vendor: 'acme', extKey: 'ajax' } });
    const logs: string[] = [];
    const server = await startServer(new Project(target), {
      port: 0,
      host: '127.0.0.1',
      dev: false,
      log: (message) => logs.push(message),
    });
    try {
      const body = new FormData();
      body.set('title', ' Autumn ');
      body.set('notify', '1');
      const saved = await fetch(`${server.url}/14/typo3/ajax/ajax/save`, { method: 'POST', body });
      assert.equal(saved.status, 200);
      assert.deepEqual(await saved.json(), { success: true, title: 'Autumn', notify: true });

      rmSync(join(target, 'playground/mocks/ajax_save.mjs'));
      const missing = await fetch(`${server.url}/14/typo3/ajax/ajax/save`, { method: 'POST' });
      assert.equal(missing.status, 501);
      assert.match(logs.join('\n'), /no mock for ajax_save/);

      assert.equal((await fetch(`${server.url}/14/typo3/ajax/nope`)).status, 404);
      assert.equal((await fetch(`${server.url}/12/typo3/module/web/ajax`)).status, 404);

      // core routes from the recorded settings: the playground answers a few, the rest is 501
      assert.equal((await fetch(`${server.url}/13/typo3/ajax/_core/usersettings_process`)).status, 200);
      assert.equal((await fetch(`${server.url}/14/typo3/ajax/_core/record_process`)).status, 501);
      assert.match(logs.join('\n'), /core AJAX route record_process is not available/);
      assert.equal((await fetch(`${server.url}/14/typo3/ajax/_core/nope`)).status, 404);
    } finally {
      await server.close();
    }
  });

  it('answers a malformed URL with 400 and escapes the project name on the index page', async () => {
    const target = join(scratch, 'malformed');
    createProject({ target, recipe: 'wizard', extension: { vendor: 'acme', extKey: 'malformed' } });
    const configFile = join(target, 'playground.json');
    const config = JSON.parse(readFileSync(configFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(configFile, JSON.stringify({ ...config, name: '</title><script>x</script>' }));
    const server = await startServer(new Project(target), { port: 0, host: '127.0.0.1', dev: false, log: () => {} });
    try {
      assert.equal((await fetch(`${server.url}/14/typo3/module/%E0%A4%A`)).status, 400);
      const index = await (await fetch(`${server.url}/`)).text();
      assert.match(index, /<title>&lt;\/title&gt;&lt;script&gt;x&lt;\/script&gt;<\/title>/);
    } finally {
      await server.close();
    }
  });

  it('keeps the demo state of playground/state.json per TYPO3 version while the server runs', async () => {
    const server = await startServer(new Project(join(packageRoot, 'examples/showcase')), {
      port: 0,
      host: '127.0.0.1',
      dev: false,
      log: () => {},
    });
    const titles = async (major: number) => {
      const response = await fetch(`${server.url}/${major}/typo3/ajax/event-planner/list?id=2`);
      return ((await response.json()) as { events: { title: string }[] }).events.map((event) => event.title);
    };
    try {
      assert.equal((await titles(14)).length, 3);
      const body = new URLSearchParams({ pid: '2', title: 'Summer barbecue', category: 'meetup', published: '1' });
      const created = await fetch(`${server.url}/14/typo3/ajax/event-planner/create`, { method: 'POST', body });
      assert.equal(((await created.json()) as { event: { uid: number } }).event.uid, 10);
      assert.equal((await titles(14)).at(-1), 'Summer barbecue');
      assert.equal((await titles(13)).length, 3);
    } finally {
      await server.close();
    }
  });
});
