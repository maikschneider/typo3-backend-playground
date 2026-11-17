import type { APIRequestContext, Page } from 'playwright-core';
import { launchChromium } from '../src/cli/browser.ts';
import {
  type ElementNode,
  find,
  findAll,
  type HtmlNode,
  hasClass,
  parseHtml,
  serializeHtml,
} from '../src/html-tree.ts';
import {
  type NormalizeContext,
  normalizeJson,
  normalizeNodes,
  normalizeSettings,
  normalizeString,
  normalizeSystemInformation,
  stringifyJson,
} from './normalize.ts';

/**
 * Crawler of the snapshot job (PLAN.md 5.1 step 5): logs in to the snapshot instance and records the backend
 * frame, its settings and page tree, the contract fixture module and the styleguide components into catalog
 * files (path relative to `catalog/vNN/` → content).
 */

export interface CrawlOptions {
  url: string;
  password: string;
  normalize: NormalizeContext;
  log: (line: string) => void;
  /** Edit forms to record (`formengine/`): the compose fixture first, then styleguide tables */
  editForms: EditFormRecord[];
}

/** A table whose edit form is recorded, with its processed TCA and the uid of the recorded record. */
export interface EditFormRecord {
  /** Directory below `formengine/`, e.g. `fixture` or `elements-basic` */
  name: string;
  table: string;
  uid: number;
  tca: { columns?: Record<string, { label?: string; config?: Record<string, unknown> }> };
  /** Also record the form of a new record and the edit form's document (compose wrapper) */
  documents: boolean;
}

export interface Fragment {
  id: string;
  kind:
    | 'frame'
    | 'settings'
    | 'module-menu'
    | 'page-tree'
    | 'module'
    | 'component'
    | 'formengine-document'
    | 'formengine-field';
  file: string;
  title?: string;
  /** JSON next to the fragment: origin, TCA and JavaScript instructions */
  meta?: string;
}

export const fixtureModule = 'web_tbpfixture';
const componentsModule = 'styleguide_components';
/**
 * Pages that can't be recorded reproducibly or have nothing to record: the overview (no sections), the
 * exception page, debug output (PHP object ids, absolute paths) and dates relative to the current time.
 */
const skippedComponents = ['componentsOverview', 'exception', 'developerTools', 'datetime'];
/** Field fragments above this size aren't recorded (a styleguide country select lists every country). */
const maxFieldBytes = 64 * 1024;

export async function crawl(options: CrawlOptions): Promise<{ files: Map<string, string>; fragments: Fragment[] }> {
  const files = new Map<string, string>();
  const fragments: Fragment[] = [];
  const add = (fragment: Fragment, content: string) => {
    files.set(fragment.file, content);
    fragments.push(fragment);
  };
  const json = (value: unknown) => stringifyJson(normalizeJson(value, options.normalize));

  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => options.log(`page error: ${error.message}`));

    const pageTreeConfiguration = page.waitForResponse((response) =>
      response.url().includes('/page/tree/fetchConfiguration'),
    );
    const pageTreeData = page.waitForResponse((response) => response.url().includes('/page/tree/fetchData'));
    await login(page, options);

    // Frame: scaffold, settings, module menu and the page tree requests of the start module
    const main = await get(context.request, options.url, '/typo3/main', 'document');
    const mainNodes = parseHtml(main);
    const menu = find(mainNodes, (node) => node.attributes.has('data-modules-information'));
    if (!menu) throw new Error('No [data-modules-information] in /typo3/main');
    const modules = JSON.parse(menu.attributes.get('data-modules-information') ?? '{}') as Record<
      string,
      { link?: string }
    >;
    const moduleLink = (identifier: string) => {
      const link = modules[identifier]?.link;
      if (!link) throw new Error(`Module ${identifier} has no link in the module menu`);
      return link;
    };
    add({ id: 'frame/module-menu', kind: 'module-menu', file: 'frame/module-menu.json' }, json(modules));
    add({ id: 'frame/main', kind: 'frame', file: 'frame/main.html' }, documentHtml(mainNodes, options.normalize));
    add({ id: 'frame/settings', kind: 'settings', file: 'frame/settings.json' }, json(await settings(page)));
    add(
      { id: 'frame/page-tree-configuration', kind: 'page-tree', file: 'frame/page-tree-configuration.json' },
      json(await (await pageTreeConfiguration).json()),
    );
    add(
      { id: 'frame/page-tree-data', kind: 'page-tree', file: 'frame/page-tree-data.json' },
      json(await (await pageTreeData).json()),
    );

    // Module: the contract fixture as the iframe gets it, and the module frame's settings
    const fixtureUrl = moduleLink(fixtureModule);
    const fixture = parseHtml(await get(context.request, options.url, fixtureUrl, 'iframe'));
    add({ id: 'module/fixture', kind: 'module', file: 'module/fixture.html' }, bodyHtml(fixture, options.normalize));
    add({ id: 'module/fixture-head', kind: 'module', file: 'module/fixture-head.json' }, json(headInfo(fixture)));
    await page.locator(`[data-modulemenu-identifier="${fixtureModule}"]`).first().click();
    const moduleFrame = page.frameLocator('typo3-iframe-module iframe, iframe[name="list_frame"]').first();
    await moduleFrame.locator('#fixture-icons').waitFor({ timeout: 30_000 });
    const frame = page.frames().find((candidate) => candidate.url().includes('/module/web/tbp-fixture'));
    if (!frame) throw new Error('Fixture module frame not found');
    add({ id: 'module/settings', kind: 'settings', file: 'module/settings.json' }, json(await settings(frame)));

    // Components: one fragment per <h2> section of every styleguide components page
    const componentsUrl = moduleLink(componentsModule);
    const overview = parseHtml(await get(context.request, options.url, componentsUrl, 'iframe'));
    const actions = findAll(overview, (node) => node.name === 'a' && hasClass(node, 'list-group-item'))
      .map((link) => link.attributes.get('href') ?? '')
      .filter((href) => /[?&]action=/.test(href));
    for (const href of actions) {
      const action = new URL(href, options.url).searchParams.get('action') ?? '';
      if (skippedComponents.includes(action)) continue;
      const nodes = parseHtml(await get(context.request, options.url, href, 'iframe'));
      const content = find(nodes, (node) => hasClass(node, 'styleguide-content'));
      if (!content) {
        options.log(`components: no .styleguide-content in ${action}, skipped`);
        continue;
      }
      for (const section of sections(content)) {
        const id = `components/${kebab(action)}/${section.slug}`;
        add(
          { id, kind: 'component', file: `${id}.html`, title: section.title },
          serializeHtml(normalizeNodes(section.nodes, options.normalize)),
        );
      }
    }

    // FormEngine: record_edit documents (compose wrappers) and one fragment per field (PLAN.md 5.2, 5.3)
    const token = await recordEditToken(context.request, options.url, modules);
    const editUrl = (table: string, uid: number | string, command: 'edit' | 'new') =>
      `/typo3/record/edit?token=${token}&edit%5B${table}%5D%5B${uid}%5D=${command}`;
    for (const record of options.editForms) {
      const commands: ('edit' | 'new')[] = record.documents ? ['edit', 'new'] : ['edit'];
      for (const command of commands) {
        const raw = await get(
          context.request,
          options.url,
          editUrl(record.table, command === 'new' ? 0 : record.uid, command),
          'iframe',
        );
        if (record.documents) {
          const id = `formengine/${record.name}/${command}`;
          add(
            {
              id,
              kind: 'formengine-document',
              file: `${id}.html`,
              title: `${record.table} (${command})`,
              meta: `${id}.json`,
            },
            bodyHtml(parseHtml(raw), options.normalize),
          );
          files.set(`${id}.json`, json(editFormHead(parseHtml(raw))));
        }
        if (command !== 'edit') continue;
        const { instructions } = editFormHead(parseHtml(raw));
        for (const row of fieldRows(parseHtml(raw), record.table, record.uid)) {
          const column = record.tca.columns?.[row.field] ?? {};
          const config = column.config ?? {};
          const type = [config.type, config.renderType].filter((part) => typeof part === 'string').join('/');
          const id = `formengine/${record.name}/${kebab(row.field)}`;
          const html = serializeHtml(normalizeNodes([row.node], options.normalize));
          // Flex forms are containers of fields, and country lists hold every country: too big for the package
          if (config.type === 'flex' || html.length > maxFieldBytes) {
            options.log(`formengine: ${id} (${type}, ${html.length} bytes) skipped`);
            continue;
          }
          const marker = `data[${record.table}][${record.uid}][${row.field}]`;
          add(
            { id, kind: 'formengine-field', file: `${id}.html`, title: `${row.label} (${type})`, meta: `${id}.json` },
            html,
          );
          files.set(
            `${id}.json`,
            json({
              table: record.table,
              uid: record.uid,
              field: row.field,
              tca: column,
              instructions: instructions.filter((instruction) => {
                const text = JSON.stringify(instruction);
                return (
                  text.includes(marker) ||
                  row.ids.some((elementId) => text.includes(`"${elementId}"`) || text.includes(`"#${elementId}"`))
                );
              }),
            }),
          );
        }
      }
    }
    await context.close();
  } finally {
    await browser.close();
  }
  return { files, fragments };
}

export async function login(page: Page, options: Pick<CrawlOptions, 'url' | 'password'>): Promise<void> {
  await page.goto(`${options.url}/typo3/`, { waitUntil: 'networkidle' });
  await page.fill('#t3-username', 'admin');
  await page.fill('#t3-password', options.password);
  await page.click('#t3-login-submit');
  await page.locator('[data-modulemenu-identifier]').first().waitFor({ timeout: 30_000 });
  await page.waitForLoadState('networkidle');
}

/**
 * Raw HTML of a backend URL as the browser requests it: `ReferrerEnforcer` wants a same-origin referrer,
 * and `BackendModuleValidator` serves a module as the full frame unless the request comes from an iframe.
 */
export async function get(
  request: APIRequestContext,
  base: string,
  path: string,
  dest: 'document' | 'iframe',
): Promise<string> {
  const response = await request.get(new URL(path, base).toString(), {
    headers: { referer: `${base}/typo3/main`, 'sec-fetch-dest': dest },
  });
  if (!response.ok()) throw new Error(`${path}: HTTP ${response.status()}`);
  return response.text();
}

async function settings(target: Pick<Page, 'evaluate'>): Promise<unknown> {
  return normalizeSettings(await target.evaluate('JSON.parse(JSON.stringify(TYPO3.settings))'));
}

/**
 * The document without what the playground generates itself: the import map and the inline
 * `TYPO3.settings`/`TYPO3.lang` script (recorded as `settings.json`, labels come from the xlf files).
 */
function documentHtml(nodes: HtmlNode[], context: NormalizeContext): string {
  for (const script of findAll(nodes, (node) => node.name === 'script' && !node.attributes.has('src'))) {
    const text = script.children[0];
    if (script.attributes.get('type') === 'importmap') script.children = [{ type: 'text', value: '{}' }];
    else if (text?.type === 'text' && text.value.includes('"settings"')) {
      script.children = [{ type: 'text', value: '/* TYPO3.settings: frame/settings.json */' }];
    }
  }
  const html = find(nodes, (node) => node.name === 'html');
  if (!html) throw new Error('No <html> element');
  for (const script of findAll([html], (node) => node.name === 'script')) {
    const text = script.children[0];
    if (text?.type === 'text') text.value = normalizeString(text.value, context);
  }
  return serializeHtml(normalizeNodes(normalizeSystemInformation([html]), context));
}

export function bodyHtml(nodes: HtmlNode[], context: NormalizeContext): string {
  const body = find(nodes, (node) => node.name === 'body');
  if (!body) throw new Error('No <body> element');
  return serializeHtml(normalizeNodes(body.children, context));
}

/** What the module page head loads: `<html>` attributes, stylesheets, module scripts and JS instructions. */
function headInfo(nodes: HtmlNode[]) {
  const html = find(nodes, (node) => node.name === 'html');
  const head = find(nodes, (node) => node.name === 'head');
  if (!html || !head) throw new Error('No <html>/<head> element');
  const scripts = findAll(head.children, (node) => node.name === 'script');
  const instructions = scripts.flatMap((script) => {
    const text = script.children[0];
    const payload = text?.type === 'text' ? /\/\*\s*(\[[\s\S]*\])\s*\*\//.exec(text.value) : null;
    if (!payload?.[1]) return [];
    return (JSON.parse(payload[1]) as { type: string; payload?: { name?: string } }[])
      .filter((item) => item.type === 'javaScriptModuleInstruction')
      .map((item) => item.payload?.name ?? '');
  });
  return {
    htmlAttributes: Object.fromEntries(html.attributes),
    stylesheets: findAll(
      head.children,
      (node) => node.name === 'link' && node.attributes.get('rel') === 'stylesheet',
    ).map((link) => link.attributes.get('href') ?? ''),
    moduleScripts: scripts
      .filter((script) => script.attributes.get('type') === 'module' && script.attributes.has('src'))
      .map((script) => script.attributes.get('src') ?? ''),
    javaScriptModuleInstructions: instructions,
  };
}

/**
 * The token of `record_edit` (the route redirects to the login without one), read from an edit link of the list
 * module on the root page, where the fixture record lives.
 */
async function recordEditToken(
  request: APIRequestContext,
  base: string,
  modules: Record<string, { link?: string }>,
): Promise<string> {
  const link = (modules.records ?? modules.web_list)?.link;
  if (!link) throw new Error('No list module (records/web_list) in the module menu');
  const html = await get(request, base, `${link}&id=0`, 'iframe');
  const token = /record\/edit\?token=([0-9a-f]+)/.exec(html)?.[1];
  if (!token) throw new Error('No record_edit link in the list module of the root page');
  return token;
}

export interface EditFormHead {
  /** What `FormResultCompiler`/`FormResultHandler` add to `TYPO3.settings` */
  settings: Record<string, unknown>;
  /** Inline `TYPO3.lang` of the edit form */
  lang: Record<string, string>;
  /** Items of the page's `java-script-item-handler.js` script (`JavaScriptModuleInstruction`s and more) */
  instructions: unknown[];
}

const editFormSettings = ['FormEngine', 'FormEngineInline', 'DateConfiguration', 'DateTimePicker'];

/** Settings, labels and JavaScript instructions of a raw `record_edit` document. */
export function editFormHead(nodes: HtmlNode[]): EditFormHead {
  const head = find(nodes, (node) => node.name === 'head');
  if (!head) throw new Error('No <head> element');
  const texts = findAll(head.children, (node) => node.name === 'script').map((script) => ({
    src: script.attributes.get('src') ?? '',
    text: script.children[0]?.type === 'text' ? script.children[0].value : '',
  }));
  const inline = texts.find((script) => script.text.startsWith('Object.assign(globalThis, '))?.text;
  if (!inline) throw new Error('No inline TYPO3 settings script');
  const globals = JSON.parse(inline.slice('Object.assign(globalThis, '.length, inline.lastIndexOf(')'))) as {
    TYPO3?: { settings?: Record<string, unknown>; lang?: Record<string, string> };
  };
  const settings = globals.TYPO3?.settings ?? {};
  const handler = texts.find((script) => /\/java-script-item-handler\.js(\?|$)/.test(script.src))?.text ?? '';
  const payload = /\/\*\s*(\[[\s\S]*\])\s*\*\//.exec(handler)?.[1];
  return {
    settings: Object.fromEntries(editFormSettings.filter((key) => key in settings).map((key) => [key, settings[key]])),
    lang: globals.TYPO3?.lang ?? {},
    instructions: payload ? (JSON.parse(payload) as unknown[]) : [],
  };
}

/**
 * One row per top-level field of a record: the `.form-group` FormEngine renders around label and element (inside
 * a `fieldset.form-section`, or a palette row), with the ids of its elements.
 */
export function fieldRows(
  nodes: HtmlNode[],
  table: string,
  uid: number,
): { field: string; label: string; node: ElementNode; ids: string[] }[] {
  const prefix = `data[${table}][${uid}][`;
  const rows: { field: string; label: string; node: ElementNode; ids: string[] }[] = [];
  const fieldOf = (row: ElementNode): string | null => {
    const input = find(row.children, (node) =>
      (node.attributes.get('data-formengine-input-name') ?? node.attributes.get('name') ?? '').startsWith(prefix),
    );
    const name = input?.attributes.get('data-formengine-input-name') ?? input?.attributes.get('name') ?? '';
    return name === '' ? null : name.slice(prefix.length, name.indexOf(']', prefix.length));
  };
  const visit = (list: HtmlNode[]) => {
    for (const node of list) {
      if (node.type !== 'element') continue;
      const field =
        hasClass(node, 'form-group') && hasClass(node, 't3js-formengine-palette-field') ? fieldOf(node) : null;
      if (field === null) {
        visit(node.children);
        continue;
      }
      const label = find(node.children, (child) => child.name === 'label' && hasClass(child, 'form-label'));
      rows.push({
        field,
        label: label ? textOf(label) : field,
        node,
        ids: findAll([node], (child) => child.attributes.has('id')).map((child) => child.attributes.get('id') ?? ''),
      });
    }
  };
  visit(nodes);
  return rows;
}

/** Children of `.styleguide-content` grouped by `<h2>`; content before the first one is the page intro. */
function sections(content: ElementNode): { slug: string; title: string; nodes: HtmlNode[] }[] {
  const result: { slug: string; title: string; nodes: HtmlNode[] }[] = [];
  const slugs = new Map<string, number>();
  for (const node of content.children) {
    if (node.type === 'element' && node.name === 'h2') {
      const title = textOf(node);
      const base = kebab(title) || 'section';
      const count = (slugs.get(base) ?? 0) + 1;
      slugs.set(base, count);
      result.push({ slug: count > 1 ? `${base}-${count}` : base, title, nodes: [node] });
    } else {
      result.at(-1)?.nodes.push(node);
    }
  }
  return result;
}

function textOf(node: HtmlNode): string {
  if (node.type === 'text') return node.value;
  return node.children.map(textOf).join('').replace(/\s+/g, ' ').trim();
}

export function kebab(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
