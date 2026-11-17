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
}

export interface Fragment {
  id: string;
  kind: 'frame' | 'settings' | 'module-menu' | 'page-tree' | 'module' | 'component';
  file: string;
  title?: string;
}

export const fixtureModule = 'web_tbpfixture';
const componentsModule = 'styleguide_components';
/**
 * Pages that can't be recorded reproducibly or have nothing to record: the overview (no sections), the
 * exception page, debug output (PHP object ids, absolute paths) and dates relative to the current time.
 */
const skippedComponents = ['componentsOverview', 'exception', 'developerTools', 'datetime'];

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
