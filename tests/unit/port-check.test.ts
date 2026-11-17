import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createProject } from '../../src/cli/new.ts';
import { packageRoot } from '../../src/paths.ts';
import { type Finding, portCheck } from '../../src/port-check/index.ts';
import { scanJs } from '../../src/port-check/js-scan.ts';
import { Project } from '../../src/project/project.ts';

/** port-check on the recipes and on seeded violations, one per rule. Needs `npm run sync 13 14`. */

const scratch = mkdtempSync(join(tmpdir(), 'tbp-port-check-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const ext = 'packages/pc_demo';
const js = `${ext}/Resources/Public/JavaScript/imports.js`;
const template = `${ext}/Resources/Private/Templates/Imports/Index.html`;
const page = 'playground/pages/web_pcdemo.json';
const ajaxController = `${ext}/Classes/Controller/ImportAjaxController.php`;

let count = 0;
async function check(
  recipe: string,
  seed: (dir: string) => void = () => {},
  majors: (13 | 14)[] = [13, 14],
): Promise<Finding[]> {
  const dir = join(scratch, `${recipe}-${count++}`);
  createProject({ target: dir, recipe, extension: { vendor: 'acme', extKey: 'pc_demo' } });
  seed(dir);
  return portCheck(new Project(dir), majors);
}

const edit = (dir: string, file: string, change: (text: string) => string) =>
  writeFileSync(join(dir, file), change(readFileSync(join(dir, file), 'utf8')));
const prependJs = (line: string) => (dir: string) => edit(dir, js, (text) => `${line}\n${text}`);
const intoTemplate = (markup: string) => (dir: string) =>
  edit(dir, template, (text) => text.replace('<f:section name="Content">', `<f:section name="Content">\n${markup}`));

const renameTemplate = (dir: string) =>
  renameSync(join(dir, template), join(dir, template.replace(/\.html$/, '.fluid.html')));

const summary = (findings: Finding[]) =>
  findings.map(
    (finding) =>
      `${finding.level} ${finding.rule} ${finding.file}${finding.majors.length ? ` [${finding.majors.join(',')}]` : ''}: ${finding.message}`,
  );

describe('port-check', () => {
  for (const recipe of ['wizard', 'wizard-form', 'module', 'ajax-action', 'lit-element', 'formengine-element']) {
    it(`is clean on the ${recipe} recipe`, async () => {
      assert.deepEqual(summary(await check(recipe)), []);
    });
  }

  it('is clean on examples/showcase', async () => {
    assert.deepEqual(summary(await portCheck(new Project(join(packageRoot, 'examples/showcase')), [13, 14])), []);
  });

  it('renders a .fluid.html template for a 14-only extension', async () => {
    assert.deepEqual(summary(await check('module', renameTemplate, [14])), []);
  });

  const cases: {
    rule: string;
    level?: string;
    recipe?: string;
    seed: (dir: string) => void;
    match: RegExp;
    majors?: number[];
  }[] = [
    {
      rule: 'php-config',
      seed: (dir) =>
        edit(dir, `${ext}/Configuration/Backend/Modules.php`, (text) =>
          text.replace('return [', "defined('TYPO3') or die();\nreturn ["),
        ),
      match: /Modules\.php:5 .*keep config files literal/,
    },
    {
      rule: 'imports',
      seed: prependJs("import Foo from '@acme/unknown/foo.js';"),
      match: /"@acme\/unknown\/foo\.js" is not in the import map/,
    },
    {
      rule: 'imports',
      seed: prependJs("import '@typo3/backend/no-such-module.js';"),
      match: /EXT:backend\/Resources\/Public\/JavaScript\/no-such-module\.js, which does not exist/,
    },
    {
      rule: 'imports',
      seed: prependJs("import '@acme/pc-demo/missing.js';"),
      match: /resolves to EXT:pc_demo\/Resources\/Public\/JavaScript\/missing\.js, which does not exist/,
    },
    {
      rule: 'imports',
      seed: prependJs("import '@typo3/backend/java-script-module-import-event-handler.js';"),
      match: /frame loads it/,
    },
    {
      rule: 'imports',
      seed: prependJs("import labels from '~labels/core.wizard';"),
      match: /~labels\/ needs TYPO3 14/,
      majors: [13],
    },
    {
      rule: 'imports',
      seed: intoTemplate(`<f:be.pageRenderer includeJavaScriptModules="{0: '@acme/elsewhere/x.js'}" />`),
      match: /"@acme\/elsewhere\/x\.js" is not in the import map/,
    },
    {
      rule: 'routes-mocks',
      seed: (dir) => unlinkSync(join(dir, 'playground/mocks/pc_demo_delete.mjs')),
      match: /route "pc_demo_delete" has no mock/,
    },
    {
      rule: 'routes-mocks',
      seed: (dir) => {
        edit(dir, `${ext}/Configuration/Backend/AjaxRoutes.php`, (text) =>
          text.replace("'pc_demo_create'", "'pc_demo_ajax_create'"),
        );
        renameSync(
          join(dir, 'playground/mocks/pc_demo_create.mjs'),
          join(dir, 'playground/mocks/pc_demo_ajax_create.mjs'),
        );
      },
      match: /TYPO3 13 removes every "ajax_" .* as "pc_demo_create"/,
      majors: [13],
    },
    {
      rule: 'routes-mocks',
      seed: (dir) => writeFileSync(join(dir, 'playground/mocks/orphan.json'), '{}'),
      match: /mock "orphan" has no route/,
    },
    {
      rule: 'labels',
      seed: (dir) => edit(dir, template, (text) => text.replace('locallang.xlf:heading', 'locallang.xlf:no.such.key')),
      match: /label "no\.such\.key" not found/,
    },
    {
      rule: 'labels',
      seed: prependJs("const x = TYPO3.lang['pc_demo.nope'];"),
      match: /TYPO3\.lang\["pc_demo\.nope"\] is not in any label file/,
    },
    {
      rule: 'labels',
      level: 'warn',
      seed: (dir) => {
        const language = join(dir, ext, 'Resources/Private/Language');
        writeFileSync(
          join(language, 'locallang_extra.xlf'),
          readFileSync(join(language, 'locallang_mod.xlf'), 'utf8').replace('"mlang_tabs_tab"', '"pc_demo.extra"'),
        );
        prependJs('const x = TYPO3.lang.pc_demo;')(dir);
        prependJs("const y = TYPO3.lang['pc_demo.extra'];")(dir);
      },
      match:
        /TYPO3\.lang\["pc_demo\.extra"\] is in EXT:pc_demo\/Resources\/Private\/Language\/locallang_extra\.xlf, which no page lists/,
    },
    {
      rule: 'labels',
      level: 'warn',
      seed: prependJs("const label = (key) => TYPO3.lang['pc_demo.' + key];"),
      match: /computed TYPO3\.lang\[…\] key: port-check cannot check it/,
    },
    {
      rule: 'labels',
      seed: (dir) => edit(dir, page, (text) => text.replace('flash.failed.message', 'flash.missing')),
      match: /flashMessages\[1\]\.message: label .*flash\.missing not found/,
    },
    {
      rule: 'labels',
      seed: (dir) =>
        edit(dir, page, (text) =>
          text.replace(
            '"buttons": [',
            '"buttons": [{"type": "dropdown", "label": "x", "icon": "actions-menu", "items": [{"type": "item", "label": "LLL:EXT:pc_demo/Resources/Private/Language/locallang.xlf:item.missing"}]},',
          ),
        ),
      match: /docHeader\.buttons\[0\]\.items\[0\]\.label: label .*item\.missing not found/,
    },
    {
      rule: 'labels',
      seed: (dir) =>
        edit(dir, `${ext}/Configuration/Backend/Modules.php`, (text) =>
          text.replace('locallang_mod.xlf', 'locallang_gone.xlf'),
        ),
      match: /label file EXT:pc_demo\/Resources\/Private\/Language\/locallang_gone\.xlf not found/,
    },
    { rule: 'top-window', seed: prependJs('top.TYPO3.Notification.info("x");'), match: /`top\.`/ },
    {
      rule: 'top-window',
      seed: prependJs('window.parent.document.title = "x";'),
      match: /`window\.top`\/`window\.parent`/,
    },
    { rule: 'top-window', seed: prependJs('window.TYPO3 = {};'), match: /`window\.TYPO3 =`/ },
    {
      rule: 'hard-coded-url',
      seed: prependJs("fetch('/typo3/ajax/pc-demo/create');"),
      match: /hard-coded URL "\/typo3\/ajax/,
    },
    {
      rule: 'hard-coded-url',
      seed: intoTemplate('<a href="/_ext/pc_demo/Icons/x.svg">x</a>'),
      match: /hard-coded URL "\/_ext\/…"/,
    },
    { rule: 'inline-script', seed: intoTemplate('<script>console.log(1)</script>'), match: /inline <script>/ },
    {
      rule: 'fluid',
      seed: intoTemplate('<f:translate key="heading" />'),
      match: /outside Extbase needs a full LLL:EXT: reference or "extensionName" \(/,
      majors: [13],
    },
    {
      rule: 'fluid',
      seed: intoTemplate('<f:translate key="heading" />'),
      match: /outside Extbase needs a full LLL:EXT: reference or "extensionName"\/"domain"/,
      majors: [14],
    },
    {
      rule: 'fluid',
      seed: intoTemplate('<f:translate key="heading" domain="pc_demo.messages" />'),
      match: /has no argument "domain"/,
      majors: [13],
    },
    {
      rule: 'fluid',
      seed: intoTemplate(
        '<f:be.pageRenderer addInlineLanguageLabelFile="EXT:pc_demo/Resources/Private/Language/locallang.xlf" />',
      ),
      match: /has no argument "addInlineLanguageLabelFile"/,
    },
    {
      rule: 'fluid',
      seed: intoTemplate('<be:link.editRecord uid="1" table="pages">Edit</be:link.editRecord>'),
      match: /xmlns:be/,
    },
    {
      rule: 'render',
      seed: (dir) => edit(dir, page, (text) => text.replace('"icon": "actions-plus",', '')),
      match: /a link button needs "href", "title" and "icon"/,
    },
    {
      rule: 'template-name',
      level: 'warn',
      seed: renameTemplate,
      match: /TYPO3 13 only finds \.html templates/,
      majors: [13],
    },
    {
      rule: 'wizard-slide',
      level: 'warn',
      seed: (dir) => appendFileSync(join(dir, js), "\nMultiStepWizard.addSlide('a', 'A', 'some text', 0, 'Step');\n"),
      match: /content given as a string/,
    },
    {
      rule: 'classes',
      seed: (dir) =>
        edit(dir, ajaxController, (text) => text.replace('function deleteAction(', 'function removeAction(')),
      match: /route pc_demo_delete: Acme\\PcDemo\\Controller\\ImportAjaxController has no method deleteAction\(\)/,
    },
    {
      rule: 'classes',
      seed: (dir) => unlinkSync(join(dir, `${ext}/Classes/Controller/ImportController.php`)),
      match:
        /web_pcdemo route _default: .*ImportController needs packages\/pc_demo\/Classes\/Controller\/ImportController\.php/,
    },
    {
      rule: 'classes',
      seed: (dir) =>
        edit(dir, `${ext}/Configuration/Backend/AjaxRoutes.php`, (text) =>
          text.replace(
            "ImportAjaxController::class . '::createAction'",
            "'Vendor\\\\Elsewhere\\\\Thing::createAction'",
          ),
        ),
      match: /route pc_demo_create: Vendor\\Elsewhere\\Thing is not autoloaded/,
    },
    {
      rule: 'icons',
      level: 'warn',
      seed: intoTemplate('<core:icon identifier="actions-no-such-icon" />'),
      match: /icon "actions-no-such-icon" is neither a core icon nor in Configuration\/Icons\.php/,
    },
    {
      rule: 'icons',
      level: 'warn',
      seed: prependJs(
        'const icon = `<typo3-backend-icon identifier="actions-js-typo" size="small"></typo3-backend-icon>`;',
      ),
      match: /icon "actions-js-typo"/,
    },
    {
      rule: 'icons',
      level: 'warn',
      seed: (dir) => edit(dir, page, (text) => text.replace('"icon": "actions-plus"', '"icon": "actions-plus-typo"')),
      match: /icon "actions-plus-typo"/,
    },
    {
      rule: 'icons',
      level: 'warn',
      seed: (dir) =>
        edit(dir, `${ext}/Configuration/Backend/Modules.php`, (text) =>
          text.replace("'iconIdentifier' => 'module-pc-demo'", "'iconIdentifier' => 'module-unregistered'"),
        ),
      match: /icon "module-unregistered"/,
    },
    {
      rule: 'icons',
      seed: (dir) => unlinkSync(join(dir, `${ext}/Resources/Public/Icons/Extension.svg`)),
      match: /icon "module-pc-demo": EXT:pc_demo\/Resources\/Public\/Icons\/Extension\.svg does not exist/,
    },
    {
      rule: 'modal-trigger',
      seed: intoTemplate('<button class="btn t3js-modal-trigger" data-bs-content="Sure?">Go</button>'),
      match: /TYPO3 14 ignores data-bs-content/,
      majors: [14],
    },
    {
      rule: 'classes',
      recipe: 'formengine-element',
      seed: (dir) => unlinkSync(join(dir, `${ext}/Classes/Form/Element/StarRatingElement.php`)),
      match:
        /nodeRegistry "starRating": .*StarRatingElement needs packages\/pc_demo\/Classes\/Form\/Element\/StarRatingElement\.php/,
    },
    {
      rule: 'render',
      recipe: 'formengine-element',
      seed: (dir) => unlinkSync(join(dir, 'playground/elements/starRating.json')),
      match: /tx_pcdemo_product: No sample data for the FormEngine element "starRating"/,
    },
    {
      rule: 'labels',
      level: 'warn',
      recipe: 'formengine-element',
      seed: (dir) =>
        edit(dir, 'playground/elements/starRating.json', (text) => text.replace(/,\s*"labelFiles": \[[^\]]*\]/, '')),
      match: /TYPO3\.lang\["stars\.none"\] is in EXT:pc_demo\/Resources\/Private\/Language\/locallang\.xlf/,
    },
  ];

  for (const { rule, level = 'error', recipe = 'module', seed, match, majors = [] } of cases) {
    it(`${level} ${rule}: ${match.source}`, async () => {
      const findings = await check(recipe, seed);
      const hit = findings.find(
        (finding) => finding.rule === rule && finding.level === level && match.test(finding.message),
      );
      assert.ok(hit, `expected a ${level} "${rule}" finding matching ${match}, got:\n${summary(findings).join('\n')}`);
      assert.deepEqual(hit.majors, majors);
    });
  }
});

describe('scanJs', () => {
  it('blanks comments and strings, keeps template expressions as code', () => {
    const source = String.raw`// top.x
const a = 'top.y'; const b = ${'`'}t ${'${'}top.z} '${'${'}"q"}'${'`'}; /* parent.x */`;
    const { code, bare, strings } = scanJs(source);
    assert.ok(!code.includes('top.x') && code.includes("'top.y'") && !code.includes('parent.x'));
    assert.ok(!bare.includes('top.y') && bare.includes('top.z'));
    assert.deepEqual(
      strings.map((string) => string.value),
      ['top.y', 't ', " '", 'q', "'"],
    );
  });
});
