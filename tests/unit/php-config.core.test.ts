import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readPhpConfig } from '../../src/project/php-config.ts';
import { parseModules } from '../oracle/spike-regex.ts';

const fixtures = new URL('../fixtures/', import.meta.url).pathname;

function regexImports(file: string): Record<string, string> {
  const imports = parseModules(file);
  // The regex also matches the nested `'path' => 'EXT:…'` line of every prefix entry as a key of its own.
  delete imports.path;
  return imports;
}

/** Projects the evaluated config onto the spike's shape: import specifier → `EXT:` path. */
async function evaluatedImports(file: string): Promise<Record<string, string>> {
  const config = (await readPhpConfig(file)) as { imports: Record<string, string | { path: string }> };
  const imports: Record<string, string> = {};
  for (const [specifier, target] of Object.entries(config.imports)) {
    const path = typeof target === 'string' ? target : target.path;
    if (path.startsWith('EXT:')) {
      imports[specifier] = path;
    }
  }
  return imports;
}

describe('core JavaScriptModules.php: evaluator equals the spike regex', () => {
  // The regex misses a prefix entry whose `[` is followed by a comment line instead of `'path'`.
  const regexMisses: Record<string, string[]> = { 'v13.4.39/backend': ['@typo3/t3editor/'] };

  for (const tag of ['v13.4.39', 'v14.3.11']) {
    for (const sysext of ['core', 'backend']) {
      it(`${tag} ${sysext}`, async () => {
        const file = `${fixtures}${tag}/${sysext}/Configuration/JavaScriptModules.php`;
        const expected = regexImports(file);
        assert.ok(Object.keys(expected).length > 30, 'oracle found the imports');

        const evaluated = await evaluatedImports(file);
        for (const specifier of regexMisses[`${tag}/${sysext}`] ?? []) {
          assert.equal(expected[specifier], undefined, `regex still misses ${specifier}`);
          assert.match(evaluated[specifier] ?? '', /^EXT:/);
          delete evaluated[specifier];
        }
        assert.deepEqual(evaluated, expected);
      });
    }
  }
});

describe('core JavaScriptModules.php: what the regex cannot see', () => {
  it('reads the prefix excludes and dependencies @13', async () => {
    const config = (await readPhpConfig(`${fixtures}v13.4.39/backend/Configuration/JavaScriptModules.php`)) as {
      dependencies: string[];
      tags: string[];
      imports: Record<string, unknown>;
    };
    assert.deepEqual(config.dependencies, ['core']);
    assert.deepEqual(config.tags, ['backend.module', 'backend.form', 'backend.navigation-component']);
    assert.deepEqual(config.imports['@typo3/backend/'], {
      path: 'EXT:backend/Resources/Public/JavaScript/',
      exclude: ['EXT:backend/Resources/Public/JavaScript/Contrib/'],
    });
  });

  it('keeps the VIRTUAL labels entry @14 in source order', async () => {
    const config = await readPhpConfig(`${fixtures}v14.3.11/backend/Configuration/JavaScriptModules.php`);
    const specifiers = Object.keys((config as { imports: object }).imports);
    assert.equal(specifiers.at(-1), '~labels/');
    assert.equal((config as { imports: Record<string, string> }).imports['~labels/'], 'VIRTUAL:labels/');
    assert.equal(specifiers[0], '@typo3/backend/');
    assert.equal(specifiers[1], 'bootstrap');
  });
});

describe('core Backend/Modules.php and AjaxRoutes.php @14', () => {
  it('resolves imported class names in route targets', async () => {
    assert.deepEqual(await readPhpConfig(`${fixtures}v14.3.11/redirects/Configuration/Backend/AjaxRoutes.php`), {
      redirects_revert_correlation: {
        path: '/redirects/revert/correlation',
        methods: ['POST'],
        target: 'TYPO3\\CMS\\Redirects\\Controller\\RecordHistoryRollbackController::revertCorrelation',
      },
      short_url_generate: {
        path: '/short-url/generate',
        methods: ['POST'],
        target: 'TYPO3\\CMS\\Redirects\\Controller\\ShortUrlGeneratorController::generate',
      },
      short_url_validate: {
        path: '/short-url/validate',
        methods: ['POST'],
        target: 'TYPO3\\CMS\\Redirects\\Controller\\ShortUrlGeneratorController::validate',
      },
    });
  });

  it('keeps enum values symbolic', async () => {
    const modules = await readPhpConfig(`${fixtures}v14.3.11/filelist/Configuration/Backend/Modules.php`);
    assert.deepEqual(JSON.parse(JSON.stringify(modules)).media_management.moduleData, {
      displayThumbs: true,
      clipBoard: true,
      sortField: 'name',
      sortDirection: 'TYPO3\\CMS\\Filelist\\Type\\SortDirection::ASCENDING->value',
      viewMode: null,
    });
  });

  it('uses class names as keys and enum cases as values', async () => {
    const modules = JSON.parse(
      JSON.stringify(await readPhpConfig(`${fixtures}v14.3.11/extensionmanager/Configuration/Backend/Modules.php`)),
    );
    const module = modules.extensionmanager;
    assert.deepEqual(module.controllerActions['TYPO3\\CMS\\Extensionmanager\\Controller\\DistributionController'], [
      'show',
    ]);
    assert.equal(
      module.routeOptions.sudoMode.lifetime,
      'TYPO3\\CMS\\Backend\\Security\\SudoMode\\Access\\AccessLifetime::medium',
    );
    assert.deepEqual(module.position, { before: '*' });
  });
});
