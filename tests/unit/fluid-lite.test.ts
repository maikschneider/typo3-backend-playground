import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { FluidLiteError } from '../../src/fluid-lite/parser.ts';
import { createPageRendererState, type FluidEnvironment, FluidLite, type Value } from '../../src/fluid-lite/render.ts';
import type { Major } from '../../src/paths.ts';
import { readXlf } from '../../src/project/xlf.ts';

const goldenDir = new URL('../golden/fluid-lite/', import.meta.url).pathname;
const update = process.env.UPDATE_GOLDEN === '1';

const labels: Record<string, Record<string, string>> = {
  'EXT:demo/Resources/Private/Language/locallang.xlf': {
    hello: 'Hello',
    greeting: 'Hello %s, you have %d new items',
    quote: 'Tom & "Jerry"',
  },
  'demo.messages': { hello: 'Hello from the domain' },
};

function environment(major: Major, files: Record<string, string> = {}, extraLabels = labels): FluidEnvironment {
  return {
    major,
    label: (source, id) => extraLabels[source]?.[id] ?? null,
    icon: (identifier, size, overlay, state, title) =>
      `<icon ${identifier} ${size}${overlay ? ` overlay=${overlay}` : ''}${state !== 'default' ? ` ${state}` : ''}${title ? ` title=${title}` : ''}>`,
    publicUrl: (path) => path.replace(/^EXT:([a-z0-9_]+)\/Resources\/Public\//, '/_ext/$1/'),
    template: (kind, name) => {
      const file = `${kind}/${name}.html`;
      return files[file] === undefined ? null : { source: files[file], file };
    },
    moduleLayout: (render) => `<module>${render('Before')}|${render('Content')}|${render('After')}</module>`,
    pageRenderer: createPageRendererState(),
    unsupported: new Set(),
    warnings: [],
  };
}

function render(source: string, variables: Record<string, Value> = {}, major: Major = 14, env = environment(major)) {
  return new FluidLite(env).render(source, 'Test.html', variables);
}

function filesBelow(dir: string, base = dir): Record<string, string> {
  const files: Record<string, string> = {};
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[path.slice(base.length + 1)] = readFileSync(path, 'utf8');
  }
  return files;
}

describe('Fluid-lite golden files', () => {
  for (const name of readdirSync(goldenDir)) {
    const dir = join(goldenDir, name);
    const caseConfig = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as {
      template: string;
      variables?: string;
      labels?: Record<string, string>;
    };
    for (const major of [13, 14] as const) {
      it(`${name} (TYPO3 ${major})`, () => {
        const templateFile = join(dir, caseConfig.template);
        const caseLabels = { ...labels };
        for (const [source, file] of Object.entries(caseConfig.labels ?? {}))
          caseLabels[source] = readXlf(join(dir, file));
        const env = environment(major, filesBelow(join(dir, 'Private')), caseLabels);
        const variables = caseConfig.variables
          ? (JSON.parse(readFileSync(join(dir, caseConfig.variables), 'utf8')) as { variables?: Value }).variables
          : {};
        const html = new FluidLite(env).render(
          readFileSync(templateFile, 'utf8'),
          caseConfig.template,
          (variables ?? {}) as Record<string, Value>,
        );
        const output = `${html}\n<!-- pageRenderer: ${JSON.stringify(env.pageRenderer)} -->\n<!-- unsupported: ${[...env.unsupported].join(', ')} -->\n<!-- warnings: ${env.warnings.join(' | ')} -->\n`;
        const expectedFile = existsSync(join(dir, `expected.v${major}.html`))
          ? join(dir, `expected.v${major}.html`)
          : join(dir, 'expected.html');
        if (update && !existsSync(expectedFile)) writeFileSync(join(dir, 'expected.html'), output);
        else if (update) writeFileSync(expectedFile, output);
        assert.equal(output, readFileSync(expectedFile, 'utf8'));
      });
    }
  }
});

describe('Fluid-lite output and escaping', () => {
  it('escapes variables like htmlspecialchars(ENT_QUOTES) and keeps f:format.raw raw', () => {
    const variables = { value: `<b class="x">'&'</b>` };
    assert.equal(render('{value}', variables), '&lt;b class=&quot;x&quot;&gt;&#039;&amp;&#039;&lt;/b&gt;');
    assert.equal(render('{value -> f:format.raw()}', variables), variables.value);
    assert.equal(render('<f:format.raw>{value}</f:format.raw>', variables), variables.value);
    assert.equal(render('<f:format.raw value="{value}" />', variables), variables.value);
  });

  it('escapes variables in f:if then/else and the infobox message like Fluid, and keeps literals and raw', () => {
    const variables = { value: '"><img src=x>', yes: true, no: false };
    const escaped = '&quot;&gt;&lt;img src=x&gt;';
    assert.equal(render('<f:if condition="{yes}" then="{value}" />', variables), escaped);
    assert.equal(render('<f:if condition="{no}" else="<b>{value}</b>" />', variables), `<b>${escaped}</b>`);
    assert.equal(render('{f:if(condition: yes, then: value)}', variables), escaped);
    assert.equal(render("{f:if(condition: yes, then: '<b>')}", variables), '<b>');
    assert.equal(render('<f:if condition="{yes}" then="{value -> f:format.raw()}" />', variables), variables.value);
    assert.match(
      render('<f:be.infobox title="{value}" message="{value}" disableIcon="1" />', variables),
      new RegExp(`callout-title">${escaped}</div><div class="callout-body">${escaped}</div>`),
    );
  });

  it('reads object paths, numeric indexes and casts like PHP', () => {
    const variables = { a: { b: ['x', 'y'] }, yes: true, no: false, nothing: null, list: [1] };
    assert.equal(render('{a.b.1}|{yes}|{no}|{nothing}|{missing.deep}', variables), 'y|1|||');
  });

  it('leaves CSS, JSON and other braces alone', () => {
    const source = '<style>.a { color: red; }</style><script type="application/json">{"a": 1}</script>{ spaced }';
    assert.equal(render(source), source);
  });

  it('drops the namespace-declaring html tag and keeps undeclared namespaces as markup', () => {
    const source =
      '<html xmlns:f="http://typo3.org/ns/TYPO3/CMS/Fluid/ViewHelpers" data-namespace-typo3-fluid="true"><x:tag a="1">{v}</x:tag></html>';
    assert.equal(render(source, { v: 'ok' }), '<x:tag a="1">ok</x:tag>');
  });
});

describe('Fluid-lite control flow', () => {
  it('f:for exposes key, iteration and reverse', () => {
    const source =
      '<f:for each="{items}" as="item" key="key" iteration="i" reverse="1">[{key}={item} {i.index}/{i.cycle}/{i.total}{f:if(condition: i.isLast, then: \' last\')}]</f:for>';
    assert.equal(render(source, { items: { a: 'A', b: 'B' } }), '[b=B 0/1/2][a=A 1/2/2 last]');
    assert.equal(render('<f:for each="{nothing}" as="x">{x}</f:for>', {}), '');
  });

  it('f:if supports truthiness, negation and comparisons with literals', () => {
    const variables = { empty: [], zero: '0', mode: 'edit', count: 3 };
    assert.equal(render('<f:if condition="{empty}">yes</f:if>', variables), '');
    assert.equal(render('<f:if condition="{zero}"><f:then>t</f:then><f:else>e</f:else></f:if>', variables), 'e');
    assert.equal(render('<f:if condition="!{empty}">negated</f:if>', variables), 'negated');
    assert.equal(render(`<f:if condition="{mode} == 'edit'">edit</f:if>`, variables), 'edit');
    assert.equal(render(`<f:if condition="{mode} != 'edit'">x</f:if>`, variables), '');
    assert.equal(render('<f:if condition="{count} == 3">three</f:if>', variables), 'three');
    assert.equal(
      render(
        `<f:if condition="{mode} == 'x'"><f:then>a</f:then><f:else if="{count}">b</f:else><f:else>c</f:else></f:if>`,
        variables,
      ),
      'b',
    );
    assert.equal(render(`{f:if(condition: mode, then: 'on', else: 'off')}`, variables), 'on');
  });

  it('f:if rejects conditions outside the whitelist', () => {
    assert.throws(() => render('<f:if condition="{a} > 1">x</f:if>', { a: 2 }), /not supported by Fluid-lite/);
    assert.throws(() => render('<f:if condition="{a} == {b}">x</f:if>', { a: 1, b: 1 }), /with a literal only/);
  });

  it('f:render passes only the given arguments to sections and partials', () => {
    const env = environment(14, { 'Partials/Card.html': '[{title}|{secret}|{settings.mode}]' });
    const source =
      '<f:section name="s">({title}|{secret})</f:section><f:render section="s" arguments="{title: title}" /><f:render partial="Card" arguments="{title: \'p\'}" /><f:render section="s" arguments="{_all}" />';
    assert.equal(render(source, { title: 'T', secret: 'S', settings: { mode: 'm' } }, 14, env), '(T|)[p||m](T|S)');
  });

  it('f:render throws on a missing section unless optional or a default is given', () => {
    assert.throws(() => render('<f:render section="nope" />'), /section "nope" not found/);
    assert.equal(render('<f:render section="nope" optional="true" />'), '');
    assert.equal(render('<f:render section="nope" default="fallback" />'), 'fallback');
  });

  it('a layout renders template sections with all template variables', () => {
    const env = environment(14, {
      'Layouts/Default.html': '<main><f:render section="Main" arguments="{ignored: 1}" /></main>',
    });
    const source = '<f:layout name="Default" />outside<f:section name="Main">{title}</f:section>';
    assert.equal(render(source, { title: 'T' }, 14, env), '<main>T</main>');
  });

  it('the Module layout is rendered by the environment (core shell)', () => {
    const source =
      '<f:layout name="Module" /><f:section name="Before">B</f:section><f:section name="Content">C{v}</f:section>';
    assert.equal(render(source, { v: 1 }), '<module>B|C1|</module>');
  });
});

describe('Fluid-lite f:translate', () => {
  const lll = 'LLL:EXT:demo/Resources/Private/Language/locallang.xlf';

  it('resolves full LLL:EXT references, escapes the label and applies arguments', () => {
    assert.equal(render(`<f:translate key="${lll}:quote" />`), 'Tom &amp; &quot;Jerry&quot;');
    assert.equal(
      render(`<f:translate key="${lll}:greeting" arguments="{0: 'Ann', 1: 4}" />`),
      'Hello Ann, you have 4 new items',
    );
    assert.equal(render(`{f:translate(key: '${lll}:hello')}`), 'Hello');
  });

  it('resolves short keys through extensionName (locallang.xlf in 13, the messages domain in 14)', () => {
    const env13 = environment(13);
    assert.equal(render('<f:translate key="hello" extensionName="Demo" />', {}, 13, env13), 'Hello');
    assert.equal(render('<f:translate key="hello" extensionName="demo" />', {}, 14), 'Hello from the domain');
  });

  it('throws on a short key without extensionName, like real Fluid outside Extbase', () => {
    assert.throws(() => render('<f:translate key="hello" />'), /outside Extbase needs/);
    assert.equal(render('<f:translate key="hello" default="Fallback" />'), 'Fallback');
  });

  it('accepts "domain" on 14 and rejects it on 13 (not a registered argument there)', () => {
    assert.equal(render('<f:translate key="hello" domain="demo.messages" />', {}, 14), 'Hello from the domain');
    assert.throws(
      () => render('<f:translate key="hello" domain="demo.messages" />', {}, 13),
      /no argument "domain" in TYPO3 13/,
    );
  });

  it('a missing label renders the default and records a warning', () => {
    const env = environment(14);
    assert.equal(render(`<f:translate key="${lll}:missing">Default</f:translate>`, {}, 14, env), 'Default');
    assert.match(env.warnings[0] ?? '', /label "missing" not found/);
  });
});

describe('Fluid-lite ViewHelper whitelist', () => {
  it('throws on arguments a ViewHelper does not register', () => {
    assert.throws(() => render('<f:be.pageRenderer addInlineLanguageLabelFile="{0: \'x\'}" />'), FluidLiteError);
    assert.throws(() => render('<core:icon identifier="x" color="red" />'), /no argument "color"/);
    assert.throws(() => render('<core:icon />'), /needs the argument "identifier"/);
  });

  it('renders unsupported ViewHelpers as a visible badge and records them', () => {
    const env = environment(14);
    const html = render('<f:link.action action="x">go</f:link.action>', {}, 14, env);
    assert.match(html, /\[unsupported: f:link\.action\]/);
    assert.deepEqual([...env.unsupported], ['f:link.action']);
  });

  it('collects f:be.pageRenderer and f:asset.module calls', () => {
    const env = environment(14);
    render(
      `<f:be.pageRenderer pageTitle="T" includeJavaScriptModules="{0: '@demo/a.js'}" includeCssFiles="{0: 'EXT:demo/Resources/Public/Css/a.css'}" addJsInlineLabels="{greeting: 'LLL:EXT:demo/Resources/Private/Language/locallang.xlf:hello'}" addInlineSettings="{demo: {on: 1}}" /><f:asset.module identifier="@demo/b.js" />`,
      {},
      14,
      env,
    );
    assert.deepEqual(env.pageRenderer, {
      pageTitle: 'T',
      javaScriptModules: ['@demo/a.js', '@demo/b.js'],
      cssFiles: ['/_ext/demo/Css/a.css'],
      jsFiles: [],
      inlineLabels: { greeting: 'Hello' },
      inlineSettings: { demo: { on: 1 } },
    });
  });

  it('needs xmlns:be for be: ViewHelpers; record links point to the record/edit route', () => {
    assert.equal(
      render('<be:link.editRecord uid="1" table="pages">x</be:link.editRecord>'),
      '<be:link.editRecord uid="1" table="pages">x</be:link.editRecord>',
    );
    const declared =
      '<html xmlns:be="http://typo3.org/ns/TYPO3/CMS/Backend/ViewHelpers" data-namespace-typo3-fluid="true"><be:link.editRecord uid="1" table="pages" class="btn" contextual="1">x</be:link.editRecord></html>';
    assert.equal(
      render(declared, {}, 14),
      '<a href="/14/typo3/record/edit?edit%5Bpages%5D%5B1%5D=edit&amp;module=&amp;returnUrl=" class="btn">x</a>',
    );
    // `contextual` and `module` are registered in 14 only; on 13 contextual is an ordinary tag attribute.
    assert.equal(
      render(declared, {}, 13),
      '<a href="/13/typo3/record/edit?edit%5Bpages%5D%5B1%5D=edit&amp;returnUrl=" class="btn" contextual="1">x</a>',
    );
  });

  it('builds be:link.newRecord URLs like core, returning to the current request', () => {
    const template =
      '<html xmlns:be="http://typo3.org/ns/TYPO3/CMS/Backend/ViewHelpers" data-namespace-typo3-fluid="true"><be:link.newRecord table="tx_demo_item" pid="7" defaultValues="{tx_demo_item: {title: \'A b\'}}">New</be:link.newRecord></html>';
    const request = { uri: '/typo3/module/web/demo?id=7', module: 'web_demo' };
    assert.equal(
      render(template, {}, 14, { ...environment(14), request }),
      '<a href="/14/typo3/record/edit?edit%5Btx_demo_item%5D%5B7%5D=new&amp;module=web_demo&amp;returnUrl=/typo3/module/web/demo?id%3D7&amp;defVals%5Btx_demo_item%5D%5Btitle%5D=A%20b">New</a>',
    );
    assert.throws(
      () =>
        render(
          '<html xmlns:be="http://typo3.org/ns/TYPO3/CMS/Backend/ViewHelpers" data-namespace-typo3-fluid="true"><be:link.newRecord pid="1">x</be:link.newRecord></html>',
        ),
      /table/,
    );
  });

  it('resolves f:uri.resource to the extension URL', () => {
    assert.equal(render('<f:uri.resource path="EXT:demo/Resources/Public/Css/a.css" />'), '/_ext/demo/Css/a.css');
    assert.equal(render('<f:uri.resource path="Css/a.css" extensionName="Demo" />'), '/_ext/demo/Css/a.css');
  });

  it('reports unbalanced tags with file and line', () => {
    assert.throws(
      () => render('<f:if condition="1">\n<f:for each="{a}" as="b"></f:if>'),
      /Test\.html:2: closing <\/f:if>/,
    );
    assert.throws(() => render('\n<f:if condition="1">'), /Test\.html:2: <f:if> is never closed/);
  });

  it('counts source lines across a removed <html> wrapper', () => {
    const wrapped =
      '<html\n    xmlns:f="http://typo3.org/ns/TYPO3/CMS/Fluid/ViewHelpers"\n    data-namespace-typo3-fluid="true"\n>\n\n<f:if condition="1">';
    assert.throws(() => render(wrapped), /Test\.html:6: <f:if> is never closed/);
  });
});
