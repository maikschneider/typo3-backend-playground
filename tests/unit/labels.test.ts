import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { domainsFromFiles, labelModule, mapFileToDomain } from '../../src/project/label-domains.ts';
import { parseXlf } from '../../src/project/xlf.ts';

const fixtures = new URL('../data/labels-v14.3.11/', import.meta.url).pathname;
const lines = (file: string) =>
  readFileSync(fixtures + file, 'utf8')
    .trim()
    .split('\n');

describe('translation domain mapper (TranslationDomainResolver @14)', () => {
  it('maps files like the examples in core', () => {
    // TranslationDomainMapper::mapDomainToFileName() docblock @14
    assert.equal(mapFileToDomain('core', 'Resources/Private/Language/locallang.xlf'), 'core.messages');
    assert.equal(mapFileToDomain('backend', 'Resources/Private/Language/locallang_toolbar.xlf'), 'backend.toolbar');
    assert.equal(mapFileToDomain('core', 'Resources/Private/Language/Form/locallang_tabs.xlf'), 'core.form.tabs');
    assert.equal(mapFileToDomain('felogin', 'Configuration/Sets/Felogin/labels.xlf'), 'felogin.sets.felogin');
    assert.equal(
      mapFileToDomain('backend', 'Resources/Private/Language/Modules/content-security-policy.xlf'),
      'backend.modules.content_security_policy',
    );
    assert.equal(mapFileToDomain('my_ext', 'Resources/Private/Language/de.locallang_db.xlf'), 'my_ext.db');
    assert.equal(
      mapFileToDomain('my_ext', 'Resources/Private/Language/SubDir/MyLabels.xlf'),
      'my_ext.sub_dir.my_labels',
    );
  });

  it('prefers files without "locallang", then locallang_*, then plain locallang.xlf', () => {
    const domains = domainsFromFiles('demo', [
      'Resources/Private/Language/locallang.xlf',
      'Resources/Private/Language/messages.xlf',
      'Resources/Private/Language/locallang_tabs.xlf',
      'Resources/Private/Language/tabs.xlf',
      'Resources/Private/Language/de.messages.xlf',
    ]);
    assert.equal(domains.get('demo.messages'), 'Resources/Private/Language/messages.xlf');
    assert.equal(domains.get('demo.tabs'), 'Resources/Private/Language/tabs.xlf');
    assert.equal(domains.size, 2);
  });

  it('resolves every core/backend/filelist domain that the 14.3.11 JavaScript imports from ~labels/', () => {
    const available = new Map<string, string>();
    for (const ext of ['core', 'backend', 'filelist']) {
      for (const [domain, file] of domainsFromFiles(ext, lines(`${ext}.txt`))) available.set(domain, file);
    }
    const imported = lines('imported-domains.txt').filter((domain) => /^(core|backend|filelist)\./.test(domain));
    assert.equal(imported.length, 25);
    const missing = imported.filter((domain) => !available.has(domain));
    assert.deepEqual(missing, []);
    assert.equal(available.get('core.wizard'), 'Resources/Private/Language/wizard.xlf');
    assert.equal(available.get('core.mod_web_list'), 'Resources/Private/Language/locallang_mod_web_list.xlf');
  });

  it('renders the label module like JavaScriptLanguageDomainProvider', () => {
    assert.equal(
      labelModule({ a: 'A' }),
      'import { LabelProvider } from "@typo3/backend/localization/label-provider.js";\n\nexport default new LabelProvider(\n    {"a":"A"}\n);',
    );
  });
});

describe('xlf parser', () => {
  it('reads sources with entities and CDATA, ignoring targets', () => {
    const xml = `<?xml version="1.0"?><xliff version="1.2"><file><body>
      <trans-unit id="a" resname="a"><source>Tom &amp; &quot;Jerry&quot; &#228;</source><target>x</target></trans-unit>
      <trans-unit id='b'><source><![CDATA[<b>bold</b> &amp;]]></source></trans-unit>
      <trans-unit id="c.d"><source>multi
line</source></trans-unit>
    </body></file></xliff>`;
    assert.deepEqual(parseXlf(xml), { a: 'Tom & "Jerry" ä', b: '<b>bold</b> &amp;', 'c.d': 'multi\nline' });
  });

  it('rejects files that are not XLIFF', () => {
    assert.throws(() => parseXlf('<html></html>', 'x.xlf'), /x\.xlf is not an XLIFF file/);
  });
});
