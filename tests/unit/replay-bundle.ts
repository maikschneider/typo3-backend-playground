import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { typo3Dir } from '../../src/paths.ts';
import { requestKey } from '../../src/replay/key.ts';
import { contentHash } from '../../src/replay/manifest.ts';
import type { StoreEntry } from '../../src/replay/source.ts';

/**
 * A replay bundle of TYPO3 14 for unit tests (`npm run replay:bundle` layout): a recorded frame with dashboard,
 * styleguide and the page module, one module document, the page tree, a redirect, plus `extra` entries and bodies.
 */
export const get = (url: string) => {
  const parsed = new URL(url, 'http://x');
  return requestKey('GET', parsed.pathname, parsed.search, '', '');
};

export const information = {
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
export const frame = `<html><head><title>TYPO3 playground snapshot</title>
<script type="importmap" nonce="abc">{"imports":{"@typo3/core/":"/_assets/h/JavaScript/"}}</script>
<script nonce="abc">TYPO3.settings = {"ajaxUrls":{"usersettings_process":"\\/typo3\\/ajax\\/usersettings\\/process?token=playground"}};</script></head><body>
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

/** The tag of the installed core (`dist/typo3/v14`, read when used): a recording of another tag is refused */
export const installedTag = (): string =>
  (JSON.parse(readFileSync(join(typo3Dir(14), 'manifest.json'), 'utf8')) as { tag: string }).tag;

export function writeReplayBundle(
  bundle: string,
  extra: StoreEntry[] = [],
  bodies: Record<string, string | Buffer> = {},
  tag = installedTag(),
): void {
  const store = join(bundle, 'v14', 'store');
  mkdirSync(join(store, 'bodies'), { recursive: true });
  const get = (url: string) => {
    const parsed = new URL(url, 'http://x');
    return requestKey('GET', parsed.pathname, parsed.search, '', '');
  };
  const entries: StoreEntry[] = [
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
    ...extra,
  ];
  for (const [file, content] of Object.entries(bodies)) writeFileSync(join(store, 'bodies', file), content);
  writeFileSync(join(store, 'bodies', 'main.html'), frame);
  writeFileSync(join(store, 'bodies', 'layout.html'), '<img src="/_assets/h/icon.svg"><a href="/typo3/record/edit">');
  writeFileSync(join(store, 'bodies', 'tree.json'), '[{"identifier":"0","name":"TYPO3 playground snapshot"}]');
  writeFileSync(join(store, 'index.json'), JSON.stringify(entries));
  const manifest = {
    schema: 1,
    major: 14,
    tag,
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
    JSON.stringify({ schema: 1, major: 14, tag, commit: 'c', packages: {}, bytes: 6 }),
  );
}
