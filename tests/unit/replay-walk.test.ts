import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  actionKey,
  diverse,
  followable,
  idParam,
  type ModuleInfo,
  moduleTargets,
  opens,
} from '../../snapshot/replay/walk.ts';

const origin = 'http://127.0.0.1:18314';
const follow = (path: string) => followable(new URL(path, origin), origin);

describe('replay walk: links it follows (allow-list)', () => {
  it('follows module routes, file list folders and edit forms', () => {
    assert.ok(follow('/typo3/module/web/layout?token=x&id=7'));
    assert.ok(follow('/typo3/module/media/management?id=1:/user_upload/'));
    assert.ok(follow('/typo3/record/edit?edit[pages][7]=edit&returnUrl=/typo3/module/web/layout?cmd=delete'));
    assert.ok(follow('/typo3/record/edit?edit[tt_content][7]=new'));
  });

  it('refuses everything else: other routes, origins and actions', () => {
    assert.ok(!follow('/typo3/record/history?element=pages:7&revert=1'));
    assert.ok(!follow('/typo3/record/commit?data[pages][7][hidden]=1'));
    assert.ok(!follow('/typo3/logout'));
    assert.ok(!follow('https://docs.typo3.org/c/typo3/cms-core/main/en-us/'));
    assert.ok(!follow('/typo3/record/edit?edit[pages][7]=delete'));
    assert.ok(!follow('/typo3/module/web/list?id=7&cmd[pages][7][delete]=1'));
    assert.ok(!follow('/typo3/module/scheduler?action=execute&uid=1'));
    assert.ok(!follow('/typo3/module/system/dbint?SET[function]=refindex&update=1'));
    assert.ok(!follow('/typo3/module/tools/maintenance?clear-cache=1'));
    assert.ok(!follow('/typo3/module/content/records?id=0&searchBox=0'));
    assert.ok(!follow('/typo3/module/content/records?id=0&clipBoard=1'));
  });

  it('keeps read parameters that only look like actions in part', () => {
    assert.ok(follow('/typo3/module/content/records?id=0&table=pages&sortField=rowDescription&sortRev=1'));
    assert.ok(follow('/typo3/module/system/log?depth=1&users=-1'));
  });
});

describe('replay walk: did it open?', () => {
  it('compares path and the last id', () => {
    assert.ok(opens(`${origin}/typo3/module/web/layout/?token=t&id=0&id=7`, '/typo3/module/web/layout', '7'));
    assert.ok(!opens(`${origin}/typo3/module/web/layout?id=8`, '/typo3/module/web/layout', '7'));
    assert.ok(!opens(`${origin}/typo3/module/dashboard`, '/typo3/module/system/reports/status', null));
    assert.ok(!opens('about:blank', '/typo3/module/dashboard', null));
  });

  it('knows the Install Tool modules by their controller', () => {
    const url = `${origin}/?__typo3_install&install%5Bcontroller%5D=maintenance&install%5Bcontext%5D=backend`;
    assert.ok(opens(url, '/typo3/module/system/maintenance', null));
    assert.ok(!opens(url, '/typo3/module/system/settings', null));
    const v13 = `${origin}/typo3/install.php?install%5Bcontroller%5D=maintenance&install%5Bcontext%5D=backend`;
    assert.ok(opens(v13, '/typo3/module/tools/maintenance', null));
    assert.ok(!opens(v13, '/typo3/module/tools/upgrade', null));
    assert.ok(!opens(v13, '/typo3/module/web/maintenance', null));
    // a static host's folder for install.php, below the export's base
    const exported = `${origin}/demo/13/typo3/install.php/?install%5Bcontroller%5D=maintenance&install%5Bcontext%5D=backend`;
    assert.ok(opens(exported, '/typo3/module/tools/maintenance', null, '/demo/13'));
  });
});

describe('replay walk: link order', () => {
  it('takes one link per path before a second variant of any path', () => {
    assert.deepEqual(diverse(['/a?sort=1', '/a?sort=2', '/a?sort=3', '/b', '/c?x=1', '/c?x=2']), [
      '/a?sort=1',
      '/b',
      '/c?x=1',
      '/a?sort=2',
      '/c?x=2',
      '/a?sort=3',
    ]);
  });
});

describe('replay walk: targets', () => {
  const info: Record<string, ModuleInfo> = {
    web: { name: 'web', aliases: [], parent: '', link: '' },
    web_layout: { name: 'web_layout', aliases: [], parent: 'web', link: '/typo3/module/web/layout' },
    records: { name: 'records', aliases: ['web_list'], parent: 'web', link: '/typo3/module/content/records/' },
    web_info_overview: {
      name: 'web_info_overview',
      aliases: ['web_info'],
      parent: 'web',
      link: '/typo3/module/web/info/overview',
    },
    web_ts: { name: 'web_ts', aliases: [], parent: 'site', link: '/typo3/module/web/typoscript' },
  };
  const tree = '@typo3/backend/tree/page-tree-element';

  it('adds the site root for every other module beside the page tree', () => {
    const withTree: Record<string, ModuleInfo> = {
      ...info,
      web_layout: { ...(info.web_layout as ModuleInfo), navigationComponentId: tree },
      constants: {
        name: 'constants',
        aliases: [],
        parent: 'web_ts',
        link: '/typo3/module/web/typoscript/constant-editor',
        navigationComponentId: tree,
      },
      dashboard: { name: 'dashboard', aliases: [], parent: '', link: '/typo3/module/dashboard' },
    };
    const extra = moduleTargets(withTree, [192, 7])
      .map(actionKey)
      .filter((key) => !/^(web_layout|records|web_info_overview|web_ts)/.test(key));
    assert.deepEqual(extra, ['constants', 'dashboard', 'constants@id=192']);
  });

  it('opens every navigable module, then each page module per page, resolved through aliases', () => {
    const targets = moduleTargets(info, [192, 7]);
    assert.deepEqual(targets.map(actionKey), [
      'web_layout',
      'records',
      'web_info_overview',
      'web_ts',
      'web_layout@id=192',
      'web_layout@id=7',
      'records@id=192',
      'records@id=7',
      'web_info_overview@id=192',
      'web_info_overview@id=7',
      'web_ts@id=192',
      'web_ts@id=7',
    ]);
    assert.equal(targets[1]?.path, '/typo3/module/content/records');
  });

  it('fails when a page module is missing instead of walking less', () => {
    const { web_ts: _, ...without } = info;
    assert.throws(() => moduleTargets(without, [1]), /no page module for web_ts/);
  });

  it('reads the id like PHP', () => {
    assert.equal(idParam('id=0&id=192'), '192');
    assert.equal(idParam('table=pages'), null);
  });
});
