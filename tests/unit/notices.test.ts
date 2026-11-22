import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { replayScope } from '../../src/sync/config.ts';
import {
  bundledLibraries,
  bundledPackages,
  isAllowedLicense,
  type Registry,
  thirdPartyNotices,
} from '../../src/sync/notices.ts';

/** A TYPO3 checkout reduced to what the notices read. */
function checkout(dependencies: Record<string, string>, locked: Record<string, string>, contrib: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'tbp-notices-'));
  mkdirSync(join(dir, 'Build'));
  writeFileSync(join(dir, 'Build/package.json'), JSON.stringify({ dependencies }));
  const packages = Object.fromEntries(
    Object.entries(locked).map(([name, version]) => [`node_modules/${name}`, { version }]),
  );
  writeFileSync(join(dir, 'Build/package-lock.json'), JSON.stringify({ packages: { '': {}, ...packages } }));
  const contribDir = join(dir, 'typo3/sysext/backend/Resources/Public/JavaScript/Contrib');
  for (const file of contrib) {
    mkdirSync(join(contribDir, file, '..'), { recursive: true });
    writeFileSync(join(contribDir, file), '');
  }
  return dir;
}

function registry(licenses: Record<string, unknown>): Registry {
  return {
    license: async (name) => licenses[name],
    licenseText: async (name, version) => `License text of ${name}@${version}`,
  };
}

describe('third-party notices', () => {
  const dirs: string[] = [];
  const make = (...args: Parameters<typeof checkout>) => {
    const dir = checkout(...args);
    dirs.push(dir);
    return dir;
  };
  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('allows listed licenses and SPDX expressions with an allowed side', () => {
    for (const license of ['MIT', 'BSD-3-Clause', 'OFL-1.1', '(MPL-2.0 OR Apache-2.0)', 'MIT AND ISC']) {
      assert.equal(isAllowedLicense(license), true, license);
    }
    for (const license of [
      'WTFPL',
      'SEE LICENSE IN LICENSE.md',
      'MIT AND GPL-3.0-only',
      '',
      undefined,
      { type: 'MIT' },
    ]) {
      assert.equal(isAllowedLicense(license), false, String(license));
    }
  });

  it('lists direct dependencies and vendored Contrib packages with their locked versions', () => {
    const dir = make(
      { jquery: '^3.7.0', ckeditor5: '^49.0.0' },
      {
        jquery: '3.7.1',
        ckeditor5: '49.1.0',
        crelt: '1.0.6',
        '@lezer/css': '1.1.9',
        'mark.js': '8.11.1',
        'dev-only': '1.0.0',
      },
      ['jquery.js', 'crelt.js', '@lezer/css.js', 'markjs.js', 'README.txt'],
    );
    assert.deepEqual(bundledPackages(dir), [
      { name: '@lezer/css', version: '1.1.9' },
      { name: 'crelt', version: '1.0.6' },
      { name: 'jquery', version: '3.7.1' },
      { name: 'mark.js', version: '8.11.1' },
    ]);
  });

  it('maps the Contrib names of older tags and skips every @ckeditor/* dependency', () => {
    const dir = make(
      { '@ckeditor/ckeditor5-core': '^47.0.0', interactjs: '^1' },
      { '@ckeditor/ckeditor5-core': '47.0.0', interactjs: '1.10.27', tablesort: '5.3.0', 'mark.js': '8.11.1' },
      ['interact.js', 'tablesort.dotsep.js', 'tablesort.number.js', 'mark.js'],
    );
    assert.deepEqual(bundledPackages(dir), [
      { name: 'interactjs', version: '1.10.27' },
      { name: 'mark.js', version: '8.11.1' },
      { name: 'tablesort', version: '5.3.0' },
    ]);
  });

  it('G7: fails on a Contrib file that matches no locked package', () => {
    const dir = make({ jquery: '^3.7.0' }, { jquery: '3.7.1' }, ['jquery.js', 'vendored-by-hand.js']);
    assert.throws(() => bundledPackages(dir), /Contrib\/ bundles vendored-by-hand, which Build\/package-lock\.json/);
  });

  it('fails when a dependency has no locked version', () => {
    const dir = make({ jquery: '^3.7.0' }, {}, []);
    assert.throws(() => bundledPackages(dir), /locks no version of jquery/);
  });

  it('fails when a notShipped package is vendored after all', () => {
    const dir = make({}, { 'chart.js': '4.4.2' }, ['chart.js.js']);
    assert.throws(() => bundledPackages(dir), /notShipped lists chart\.js, but Contrib\/ bundles it/);
  });

  it('writes the table and embeds OFL texts', async () => {
    const dir = make({ jquery: '^3', 'source-sans': '^3' }, { jquery: '3.7.1', 'source-sans': '3.46.0' }, []);
    const notices = await thirdPartyNotices(dir, 'v13.4.39', registry({ jquery: 'MIT', 'source-sans': 'OFL-1.1' }));
    assert.match(notices, /^# Third-party notices: TYPO3 v13\.4\.39\n/);
    assert.match(
      notices,
      /\| \[jquery\]\(https:\/\/www\.npmjs\.com\/package\/jquery\/v\/3\.7\.1\) \| 3\.7\.1 \| MIT \|/,
    );
    assert.match(notices, /## source-sans 3\.46\.0 \(OFL-1\.1\)\n\n```\nLicense text of source-sans@3\.46\.0\n```/);
    assert.doesNotMatch(notices, /License text of jquery/);
  });

  it('G7: fails on every library with an unknown license', async () => {
    const dir = make(
      { jquery: '^3', 'left-pad': '^1', mystery: '^1' },
      { jquery: '3.7.1', 'left-pad': '1.3.0', mystery: '1.0.0' },
      [],
    );
    await assert.rejects(
      thirdPartyNotices(dir, 'v14.3.11', registry({ jquery: 'MIT', 'left-pad': 'WTFPL' })),
      (error: Error) => {
        assert.match(error.message, /^G7 license gate: 2 bundled libraries have a license that is not allowed:/);
        assert.match(error.message, /\n {2}left-pad@1\.3\.0: "WTFPL"\n {2}mystery@1\.0\.0: undefined\n/);
        assert.match(error.message, /allowedLicenses in src\/sync\/config\.ts/);
        return true;
      },
    );
  });

  describe('replay scope', () => {
    /** rte_ckeditor vendors CKEditor 5 in `Resources/Public/Contrib/`, dashboard Chart.js as `chartjs.js` */
    const replayCheckout = () => {
      const dir = make(
        { ckeditor5: '^49', 'chart.js': '^4', jquery: '^3' },
        { ckeditor5: '49.1.0', '@ckeditor/ckeditor5-core': '49.1.0', 'chart.js': '4.4.2', jquery: '3.7.1' },
        ['jquery.js'],
      );
      const files = [
        'rte_ckeditor/Resources/Public/Contrib/@ckeditor/ckeditor5-core.js',
        'rte_ckeditor/Resources/Public/Contrib/translations/de.js',
        'dashboard/Resources/Public/JavaScript/Contrib/chartjs.js',
      ];
      for (const file of files) {
        mkdirSync(join(dir, 'typo3/sysext', file, '..'), { recursive: true });
        writeFileSync(join(dir, 'typo3/sysext', file), '');
      }
      return dir;
    };
    const scope = replayScope(['backend', 'rte_ckeditor', 'dashboard']);
    const licenses = { jquery: 'MIT', 'chart.js': 'MIT' };
    const ckeditor = 'SEE LICENSE IN LICENSE.md';

    it('ships CKEditor 5 and Chart.js, found in both Contrib directories', () => {
      assert.deepEqual(
        bundledPackages(replayCheckout(), scope).map((pkg) => pkg.name),
        ['@ckeditor/ckeditor5-core', 'chart.js', 'ckeditor5', 'jquery'],
      );
    });

    it("allows GPL-2.0-or-later only there, and CKEditor's license only while npm still states it as checked", async () => {
      const dir = replayCheckout();
      const checked = registry({ ...licenses, ckeditor5: ckeditor, '@ckeditor/ckeditor5-core': ckeditor });
      const libraries = await bundledLibraries(dir, checked, scope);
      assert.deepEqual(
        libraries.filter((library) => library.name.includes('ckeditor')).map((library) => library.license),
        ['GPL-2.0-or-later', 'GPL-2.0-or-later'],
      );
      const changed = registry({
        ...licenses,
        ckeditor5: 'SEE LICENSE IN EULA.md',
        '@ckeditor/ckeditor5-core': ckeditor,
      });
      await assert.rejects(bundledLibraries(dir, changed, scope), /ckeditor5@49\.1\.0: "SEE LICENSE IN EULA\.md"/);
      assert.equal(isAllowedLicense('GPL-2.0-or-later'), false);
      assert.equal(isAllowedLicense('GPL-2.0-or-later', scope.licenses), true);
    });
  });
});
