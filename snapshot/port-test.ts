import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import type { Frame, Page } from 'playwright-core';
import { launchChromium } from '../src/cli/browser.ts';
import { createProject, listRecipes } from '../src/cli/new.ts';
import { find, parseHtml, serializeHtml } from '../src/html-tree.ts';
import { isMajor, type Major } from '../src/paths.ts';
import { Project } from '../src/project/project.ts';
import { recordedSitename } from '../src/server/frame.ts';
import { pageContext, renderModulePage } from '../src/server/module-page.ts';
import { flows, type Recipe } from '../tests/e2e/recipes/flows.ts';
import { bodyHtml, get, login } from './crawl.ts';
import { Instance, repoRoot } from './instance.ts';
import { normalizeNodes, normalizeUniqueIds } from './normalize.ts';

/**
 * Automated port test (PLAN.md 7, gates G5 and G9): `tbp new` per recipe, install every `packages/<ext>` unchanged
 * into a real TYPO3 (Composer path repository), then per recipe
 *   1. the installed extension equals the prototype's `packages/<ext>` byte for byte,
 *   2. the module page body equals the playground render of the same page JSON (normalized like the catalog),
 *   3. the recipe's main flow (`tests/e2e/recipes/flows.ts`, the same steps as the recipe e2e) runs in the
 *      backend frame with no console error and no failed request.
 *
 *   node snapshot/port-test.ts <13|14> [--docker] [--recipes wizard,module] [--port <n>]
 *
 * Writes screenshots and, on a DOM difference, both normalized bodies to `.cache/port-test/v<major>-results/`.
 */

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    docker: { type: 'boolean', default: false },
    recipes: { type: 'string' },
    port: { type: 'string' },
  },
});
const major = Number(positionals[0]);
if (!isMajor(major)) {
  console.error('Usage: node snapshot/port-test.ts <13|14> [--docker] [--recipes wizard,module] [--port <n>]');
  process.exit(2);
}
const recipes = (values.recipes ? values.recipes.split(',') : listRecipes()) as Recipe[];
for (const recipe of recipes) {
  if (!(recipe in flows)) throw new Error(`No port test flow for recipe "${recipe}" (tests/e2e/recipes/flows.ts)`);
}
const pins = JSON.parse(readFileSync(join(repoRoot, 'typo3-versions.json'), 'utf8')) as Record<string, string>;
const tag = pins[String(major)];
if (!tag) throw new Error(`No pin for TYPO3 ${major} in typo3-versions.json`);

const log = (line: string) => console.log(`[port-test ${major}] ${line}`);
// Next to the instance directory (.cache/port-test/v<major>), which Instance.prepare() recreates
const projectsDir = join(repoRoot, '.cache', 'port-test', `v${major}-projects`);
const results = join(repoRoot, '.cache', 'port-test', `v${major}-results`);

interface Prototype {
  recipe: Recipe;
  extKey: string;
  /** Extension key with dashes, as `tbp new` writes it into ids and class names */
  key: string;
  composerName: string;
  project: Project;
  moduleId: string;
}

// Fresh prototypes, exactly as an agent would start them
rmSync(projectsDir, { recursive: true, force: true });
rmSync(results, { recursive: true, force: true });
mkdirSync(results, { recursive: true });
const prototypes: Prototype[] = recipes.map((recipe) => {
  // No "ajax_" in the key: TYPO3 13 would strip it from the AJAX route identifiers (port-check reports that)
  const extKey = `port_${recipe.replaceAll('-', '')}`;
  const moduleId = createProject({
    target: join(projectsDir, recipe),
    recipe,
    extension: { vendor: 'acme', extKey },
  });
  const key = extKey.replaceAll('_', '-');
  return {
    recipe,
    extKey,
    key,
    composerName: `acme/${key}`,
    project: new Project(join(projectsDir, recipe)),
    moduleId,
  };
});

const instance = new Instance({
  major,
  tag,
  docker: values.docker,
  port: Number(values.port ?? 18100 + major),
  log,
  name: 'port-test',
  packages: { repository: join(projectsDir, '*', 'packages', '*'), names: prototypes.map((p) => p.composerName) },
  styleguide: false,
});

const failures: string[] = [];
const report = (recipe: string, check: string, problem: string | null) => {
  log(`${problem === null ? 'ok  ' : 'FAIL'} ${recipe}: ${check}${problem === null ? '' : `\n       ${problem}`}`);
  if (problem !== null) failures.push(`${recipe}: ${check}`);
};
const started = Date.now();

try {
  instance.prepare();
  instance.start();
  instance.install();
  await instance.serve();
  const assets = instance.assetDirectories();

  for (const prototype of prototypes) {
    const source = join(prototype.project.root, 'packages', prototype.extKey);
    const installed = join(instance.dir, 'vendor', prototype.composerName);
    report(prototype.recipe, 'installed unchanged', compareTrees(source, installed));
  }

  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const problems: string[] = [];
    // Everything the browser did, written next to the screenshot when a flow fails
    const trace: string[] = [];
    page.on('console', (message) => {
      trace.push(`console.${message.type()}: ${message.text()}`);
      if (message.type() === 'error') problems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => {
      trace.push(`uncaught: ${error.stack ?? error.message}`);
      problems.push(`uncaught: ${error.message}`);
    });
    page.on('response', (response) => {
      trace.push(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`);
      if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${response.url()}`);
    });
    await login(page, { url: instance.url, password: instance.adminPassword });

    const menu = parseHtml(await get(context.request, instance.url, '/typo3/main', 'document'));
    const information = find(menu, (node) => node.attributes.has('data-modules-information'));
    const modules = JSON.parse(information?.attributes.get('data-modules-information') ?? '{}') as Record<
      string,
      { link?: string }
    >;

    for (const prototype of prototypes) {
      const link = modules[prototype.moduleId]?.link;
      if (!link) {
        report(prototype.recipe, 'module in the menu', `${prototype.moduleId} is not in the module menu`);
        continue;
      }
      const real = bodyHtml(parseHtml(await get(context.request, instance.url, link, 'iframe')), {
        major,
        assets,
        ownExtensions: prototypes.map((p) => p.extKey),
      });
      const playground = await playgroundBody(prototype);
      // The playground shows the project name where TYPO3 shows its site name (page tree root, breadcrumb)
      const sitename = prototype.project.config().name;
      const a = normalizeUniqueIds(real.replaceAll(recordedSitename, sitename), new Date(started), new Date());
      // Record links return to the module; the playground's URLs carry the TYPO3 version
      const b = normalizeUniqueIds(
        playground.replaceAll(`returnUrl=/${major}/typo3/`, 'returnUrl=/typo3/'),
        new Date(started),
        new Date(),
      );
      if (a === b) {
        report(prototype.recipe, 'module body equals the playground render', null);
      } else {
        writeFileSync(join(results, `${prototype.recipe}-real.html`), a);
        writeFileSync(join(results, `${prototype.recipe}-playground.html`), b);
        report(prototype.recipe, 'module body equals the playground render', firstDifference(a, b));
      }

      problems.length = 0;
      trace.length = 0;
      try {
        await page.goto(`${instance.url}/typo3/main`, { waitUntil: 'networkidle' });
        await page.locator(`[data-modulemenu-identifier="${prototype.moduleId}"]`).first().click();
        // Act once the module's JavaScript has loaded, like a person would, not as soon as the markup is there.
        const frame = await moduleFrame(page, await modulePath(prototype));
        await frame.waitForLoadState('networkidle');
        const content = page.frameLocator('typo3-iframe-module iframe, iframe[name="list_frame"]').first();
        await flows[prototype.recipe]({ page, content, key: prototype.key, delayedMocks: false });
        await page.waitForTimeout(500);
        await page.screenshot({ path: join(results, `${prototype.recipe}-v${major}.png`) });
        report(prototype.recipe, 'flow', null);
      } catch (error) {
        await page.screenshot({ path: join(results, `${prototype.recipe}-v${major}-failed.png`) });
        writeFileSync(join(results, `${prototype.recipe}-v${major}-trace.log`), `${trace.join('\n')}\n`);
        report(prototype.recipe, 'flow', (error as Error).message.split('\n')[0] ?? String(error));
      }
      report(prototype.recipe, 'clean console', problems.length === 0 ? null : problems.join('\n       '));
    }
    await context.close();
  } finally {
    await browser.close();
  }
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  failures.push('setup');
} finally {
  instance.stop();
}

log(
  `${failures.length === 0 ? 'passed' : `FAILED (${failures.join(', ')})`}: ${recipes.join(', ')} on TYPO3 ${tag.replace(/^v/, '')} in ${Math.round((Date.now() - started) / 1000)} s; results in ${relative(repoRoot, results)}`,
);
process.exit(failures.length === 0 ? 0 : 1);

async function modulePath(prototype: Prototype): Promise<string> {
  const module = (await prototype.project.modules()).find((candidate) => candidate.identifier === prototype.moduleId);
  if (!module) throw new Error(`${prototype.moduleId} is not in the prototype's Modules.php`);
  return module.path;
}

async function moduleFrame(page: Page, path: string): Promise<Frame> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const frame = page.frames().find((candidate) => new URL(candidate.url(), 'http://x').pathname.endsWith(path));
    if (frame) return frame;
    await page.waitForTimeout(100);
  }
  throw new Error(`No module frame for ${path} after 30 s`);
}

async function playgroundBody(prototype: Prototype): Promise<string> {
  const context = await pageContext(prototype.project, major as Major);
  const module = (await prototype.project.modules()).find((candidate) => candidate.identifier === prototype.moduleId);
  if (!module) throw new Error(`${prototype.moduleId} is not in the prototype's Modules.php`);
  const body = find(
    parseHtml((await renderModulePage(context, module, { dev: false })).html),
    (n) => n.name === 'body',
  );
  if (!body) throw new Error('The playground render has no <body>');
  return serializeHtml(normalizeNodes(body.children, { major: major as Major, assets: {}, ownExtensions: [] }));
}

/** null if both directories hold the same files with the same bytes. */
function compareTrees(expected: string, actual: string): string | null {
  const list = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? list(path).map((file) => join(name, file)) : [name];
    });
  let actualFiles: string[];
  try {
    actualFiles = list(actual).sort();
  } catch {
    return `${relative(repoRoot, actual)} does not exist`;
  }
  const expectedFiles = list(expected).sort();
  const missing = expectedFiles.filter((file) => !actualFiles.includes(file));
  const extra = actualFiles.filter((file) => !expectedFiles.includes(file));
  const changed = expectedFiles.filter(
    (file) =>
      actualFiles.includes(file) && !readFileSync(join(expected, file)).equals(readFileSync(join(actual, file))),
  );
  const problems = [
    ...missing.map((file) => `missing ${file}`),
    ...extra.map((file) => `extra ${file}`),
    ...changed.map((file) => `changed ${file}`),
  ];
  return problems.length === 0 ? null : problems.join(', ');
}

function firstDifference(a: string, b: string): string {
  const left = a.split('\n');
  const right = b.split('\n');
  const line = left.findIndex((text, index) => text !== right[index]);
  const at = line === -1 ? left.length : line;
  return `line ${at + 1}: real ${JSON.stringify(left[at] ?? '')} vs playground ${JSON.stringify(right[at] ?? '')}`;
}
