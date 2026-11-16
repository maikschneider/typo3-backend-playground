import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composeImportMap, type ImportMapResolver, mergeImportMaps } from '../../src/project/importmap.ts';
import { evaluatePhpConfig, readPhpConfig } from '../../src/project/php-config.ts';

const fixtures = new URL('../fixtures/', import.meta.url).pathname;

const resolver = (major: number): ImportMapResolver => ({
  publicUrl: (ext) => (['core', 'backend'].includes(ext) ? `/_t3/${major}/public/${ext}/` : null),
  virtual: (name) => (name === 'labels/' ? `/_t3/${major}/labels/` : null),
});

async function coreMap(tag: string, major: number) {
  const sources = await Promise.all(
    ['core', 'backend'].map(async (ext) => {
      const file = `${fixtures}${tag}/${ext}/Configuration/JavaScriptModules.php`;
      return { extKey: ext, file, config: await readPhpConfig(file) };
    }),
  );
  return composeImportMap(sources, resolver(major));
}

describe('import map (ImportMap::composeImportMap)', () => {
  it('keeps prefix entries and resolves EXT: paths below Resources/Public', async () => {
    const map = await coreMap('v14.3.11', 14);
    assert.equal(map.imports['@typo3/backend/'], '/_t3/14/public/backend/JavaScript/');
    assert.equal(map.imports['@typo3/core/'], '/_t3/14/public/core/JavaScript/');
    assert.equal(map.imports.lit, '/_t3/14/public/core/JavaScript/Contrib/lit/index.js');
  });

  it('reads bootstrap from core @13 and from backend @14', async () => {
    assert.equal(
      (await coreMap('v13.4.39', 13)).imports.bootstrap,
      '/_t3/13/public/core/JavaScript/Contrib/bootstrap.js',
    );
    assert.equal(
      (await coreMap('v14.3.11', 14)).imports.bootstrap,
      '/_t3/14/public/backend/JavaScript/Contrib/bootstrap.js',
    );
  });

  it('maps VIRTUAL:labels/ only where it exists (14.2+) and drops unresolved virtual entries', async () => {
    assert.equal((await coreMap('v14.3.11', 14)).imports['~labels/'], '/_t3/14/labels/');
    assert.equal((await coreMap('v13.4.39', 13)).imports['~labels/'], undefined);
    const map = composeImportMap(
      [{ extKey: 'x', file: 'x.php', config: { imports: { '~other/': 'VIRTUAL:other/' } } }],
      resolver(14),
    );
    assert.deepEqual(map.imports, {});
  });

  it('lets a later package override an earlier one, keeping the first position', () => {
    const first = evaluatePhpConfig(
      "<?php return ['imports' => ['a' => 'EXT:core/Resources/Public/a.js', 'b' => 'EXT:core/Resources/Public/b.js']];",
      'first.php',
    );
    const second = evaluatePhpConfig(
      "<?php return ['imports' => ['a' => ['path' => 'EXT:backend/Resources/Public/a.js']]];",
      's.php',
    );
    const map = composeImportMap(
      [
        { extKey: 'core', file: 'first.php', config: first },
        { extKey: 'backend', file: 's.php', config: second },
      ],
      resolver(14),
    );
    assert.deepEqual(Object.entries(map.imports), [
      ['a', '/_t3/14/public/backend/a.js'],
      ['b', '/_t3/14/public/core/b.js'],
    ]);
  });

  it('rejects targets outside Resources/Public and unknown extensions', () => {
    const outside = { imports: { '@x/': 'EXT:core/Resources/Private/x/' } };
    assert.throws(
      () => composeImportMap([{ extKey: 'core', file: 'f.php', config: outside }], resolver(14)),
      /Resources\/Public/,
    );
    const unknown = { imports: { '@x/': 'EXT:nope/Resources/Public/JavaScript/' } };
    assert.throws(
      () => composeImportMap([{ extKey: 'core', file: 'f.php', config: unknown }], resolver(14)),
      /unknown extension "nope"/,
    );
  });

  it('merges the prototype map over the core map', () => {
    const merged = mergeImportMaps({ imports: { a: '/core/a.js', b: '/core/b.js' } }, { imports: { a: '/ext/a.js' } });
    assert.deepEqual(merged.imports, { a: '/ext/a.js', b: '/core/b.js' });
  });
});
