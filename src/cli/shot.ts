import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { exportSite } from '../export/export.ts';
import { scenarioNames } from '../export/scenario.ts';
import { serveStatic } from '../export/static-server.ts';
import type { Major } from '../paths.ts';
import { type ColorScheme, type Module, Project, ProjectError } from '../project/project.ts';
import { parseEditRequest } from '../server/edit-form.ts';
import { startServer } from '../server/server.ts';
import { launchChromium } from './browser.ts';

/** A step before the screenshot, in command-line order; `fill` also selects an option of a `<select>`. */
export type ShotAction = { click: string } | { fill: string; value: string } | { check: string } | { wait: string };

export interface ShotOptions {
  target: string;
  majors: Major[];
  actions: ShotAction[];
  viewport: { width: number; height: number };
  out: string;
  /** Pause after the last step so animations (modal fade, carousel) settle. */
  settleMs: number;
  /** Open the module inside the backend frame (menu, page tree) instead of standalone. */
  frame?: boolean;
  /** Overrides `colorScheme` of playground.json and adds it to the file names. */
  colorScheme?: ColorScheme;
}

/** `--fill '<selector>=<value>'`: splits at the first `=` outside brackets and quotes (`[name="x"]=y`). */
export function parseFill(argument: string): { fill: string; value: string } {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < argument.length; i++) {
    const char = argument[i];
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '[' || char === '(') {
      depth++;
    } else if (char === ']' || char === ')') {
      depth--;
    } else if (char === '=' && depth === 0 && i > 0) {
      return { fill: argument.slice(0, i), value: argument.slice(i + 1) };
    }
  }
  throw new Error(`--fill needs <selector>=<value>, got "${argument}"`);
}

/** `--click`, `--fill`, `--check` and `--wait` of `parseArgs()` tokens, in command-line order. */
export function shotActions(tokens: { kind: string; name?: string; value?: string }[]): ShotAction[] {
  return tokens.flatMap((token): ShotAction[] => {
    if (token.kind !== 'option' || token.value === undefined) return [];
    if (token.name === 'click') return [{ click: token.value }];
    if (token.name === 'check') return [{ check: token.value }];
    if (token.name === 'wait') return [{ wait: token.value }];
    if (token.name === 'fill') return [parseFill(token.value)];
    return [];
  });
}

/** File name part of an optional color scheme: `-dark` */
function schemeSuffix(scheme: ColorScheme | undefined): string {
  return scheme === undefined ? '' : `-${scheme}`;
}

/** Playwright's `prefers-color-scheme`; `auto` keeps the browser default (light). */
function contextScheme(scheme: ColorScheme | undefined): 'light' | 'dark' | undefined {
  return scheme === 'light' || scheme === 'dark' ? scheme : undefined;
}

export interface ConsoleEntry {
  type: string;
  text: string;
}

export interface ShotResult {
  major: Major;
  file: string;
  console: ConsoleEntry[];
  errors: string[];
}

export async function findModule(project: Project, target: string): Promise<Module> {
  const modules = await project.modules();
  const module = modules.find(
    (candidate) => candidate.identifier === target || candidate.path === target || `/typo3${candidate.path}` === target,
  );
  if (!module) {
    throw new Error(
      `Unknown module "${target}". Modules: ${modules.map((candidate) => candidate.identifier).join(', ')}`,
    );
  }
  return module;
}

/**
 * What `shot` opens: a module (identifier or path) or an edit form (`/record/edit?edit[<table>][<uid>]=edit`), and the
 * file name its screenshots get.
 */
async function shotTarget(
  project: Project,
  target: string,
): Promise<{ name: string; path: string; module: Module | null }> {
  const record = /^(?:\/typo3)?(\/record\/edit\?.+)$/.exec(target);
  if (record?.[1]) {
    const { table, uid, command } = parseEditRequest(new URL(record[1], 'http://playground').searchParams);
    return { name: `record-${command}-${table}-${uid}`, path: record[1], module: null };
  }
  const module = await findModule(project, target);
  return { name: module.identifier, path: module.path, module };
}

export function parseViewport(value: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/.exec(value);
  if (!match) throw new Error(`--viewport must look like 1400x900, got "${value}"`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

/** One PNG per TYPO3 version plus `<module>.console.json`; errors = console errors, page errors, failed steps. */
export async function shot(project: Project, options: ShotOptions): Promise<ShotResult[]> {
  const target = await shotTarget(project, options.target);
  if (options.frame && target.module === null) {
    throw new Error('--frame opens modules; open the edit form from a module with --click instead');
  }
  const name = `${target.name}${options.frame ? '-frame' : ''}${schemeSuffix(options.colorScheme)}`;
  const scheme = options.colorScheme;
  const server = await startServer(scheme ? new Project(project.root, { colorScheme: scheme }) : project, {
    port: 0,
    host: '127.0.0.1',
    dev: false,
    frame: options.frame === true,
    log: () => {},
  });
  const browser = await launchChromium().catch(async (error: unknown) => {
    await server.close();
    throw error;
  });
  const results: ShotResult[] = [];
  try {
    mkdirSync(options.out, { recursive: true });
    for (const major of options.majors) {
      const context = await browser.newContext({ viewport: options.viewport, colorScheme: contextScheme(scheme) });
      const page = await context.newPage();
      const consoleEntries: ConsoleEntry[] = [];
      const errors: string[] = [];
      page.on('console', (message) => {
        consoleEntries.push({ type: message.type(), text: message.text() });
        if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
      });
      page.on('pageerror', (error) => {
        consoleEntries.push({ type: 'pageerror', text: error.message });
        errors.push(`uncaught: ${error.message}`);
      });
      // The console only says "Failed to load resource"; log which one.
      page.on('response', (response) => {
        if (response.status() >= 400) {
          consoleEntries.push({ type: 'http', text: `${response.status()} ${response.url()}` });
        }
      });
      const url = `${server.url}/${major}/typo3${target.path}`;
      try {
        const response = await page.goto(url, { waitUntil: 'networkidle' });
        if (!response?.ok()) {
          errors.push(`${url} answered ${response?.status()}: ${(await response?.text())?.slice(0, 500)}`);
        }
        if (options.frame && target.module) await frameReady(page, target.module.identifier);
        for (const action of options.actions) await runAction(page, action, options.frame === true);
        await page.waitForTimeout(options.settleMs);
      } catch (error) {
        errors.push((error as Error).message.split('\n')[0] ?? String(error));
      }
      const file = join(options.out, `${name}-v${major}.png`);
      await page.screenshot({ path: file });
      await context.close();
      results.push({ major, file, console: consoleEntries, errors });
    }
  } finally {
    await browser.close();
    await server.close();
  }
  const log = Object.fromEntries(results.map((result) => [`v${result.major}`, result.console]));
  writeFileSync(join(options.out, `${name}.console.json`), `${JSON.stringify(log, null, 2)}\n`);
  return results;
}

async function runAction(page: Page, action: ShotAction, frame: boolean): Promise<void> {
  if ('wait' in action) {
    await visible(page, action.wait, frame, 15_000);
  } else if ('click' in action) {
    await (await visible(page, action.click, frame, 10_000)).click();
  } else if ('check' in action) {
    await (await visible(page, action.check, frame, 10_000)).check();
  } else {
    const field = await visible(page, action.fill, frame, 10_000);
    if ((await field.evaluate((element) => element.tagName)) === 'SELECT') await field.selectOption(action.value);
    else await field.fill(action.value);
  }
}

/** The module page in the frame's iframe has loaded and the navigation component (if any) shows its nodes. */
async function frameReady(page: Page, identifier: string): Promise<void> {
  await moduleFrame(page).locator(`.module[data-module-name="${identifier}"]`).waitFor({ timeout: 15_000 });
  const navigation = page.locator('typo3-backend-navigation-component-pagetree, #typo3-pagetree');
  if ((await navigation.count()) > 0) await page.locator('[role="treeitem"]').first().waitFor({ timeout: 15_000 });
}

function moduleFrame(page: Page) {
  return page.frameLocator('iframe[name="list_frame"]');
}

/**
 * The first visible match of `selector`. In the frame it's looked up in the module first, then in the top
 * frame, where core renders modals and notifications opened by the module.
 */
async function visible(page: Page, selector: string, frame: boolean, timeout: number): Promise<Locator> {
  const candidates = frame ? [moduleFrame(page).locator(selector), page.locator(selector)] : [page.locator(selector)];
  const deadline = Date.now() + timeout;
  for (;;) {
    for (const candidate of candidates) {
      if (await candidate.first().isVisible()) return candidate.first();
    }
    if (Date.now() > deadline) throw new Error(`${selector} is not visible after ${timeout} ms`);
    await page.waitForTimeout(100);
  }
}

export interface ScenarioShotOptions {
  scenario: string;
  majors: Major[];
  viewport: { width: number; height: number };
  out: string;
  /** Overrides `colorScheme` of playground.json and adds it to the file names. */
  colorScheme?: ColorScheme;
}

/**
 * `shot --scenario` (PLAN.md 11.8): exports the project to a temp folder, serves it and steps through the tour with
 * the presenter, one PNG per step (`<scenario>-v<major>-<nn>.png`), overlay included. A step stops the run when it
 * fails or doesn't get ready within 60 s (the presenter replays earlier steps after a reload).
 */
export async function shotScenario(project: Project, options: ScenarioShotOptions): Promise<ShotResult[]> {
  const names = scenarioNames(project.root);
  if (!names.includes(options.scenario)) {
    throw new ProjectError(`No scenario "${options.scenario}" in playground/scenarios (${names.join(', ') || 'none'})`);
  }
  const site = mkdtempSync(join(tmpdir(), 'tbp-scenario-'));
  const results: ShotResult[] = [];
  try {
    const scheme = options.colorScheme;
    await exportSite(scheme ? new Project(project.root, { colorScheme: scheme }) : project, {
      out: site,
      base: '/',
      majors: options.majors,
    });
    const steps = (
      JSON.parse(readFileSync(join(site, '_playground/scenarios', `${options.scenario}.json`), 'utf8')) as {
        steps: unknown[];
      }
    ).steps.length;
    const server = await serveStatic(site, '/', { port: 0, host: '127.0.0.1' });
    const browser = await launchChromium().catch(async (error: unknown) => {
      await server.close();
      throw error;
    });
    try {
      mkdirSync(options.out, { recursive: true });
      for (const major of options.majors) {
        const context = await browser.newContext({ viewport: options.viewport, colorScheme: contextScheme(scheme) });
        const page = await context.newPage();
        const consoleEntries: ConsoleEntry[] = [];
        const errors: string[] = [];
        page.on('console', (message) => {
          consoleEntries.push({ type: message.type(), text: message.text() });
          if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
        });
        page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
        page.on('response', (response) => {
          if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
        });
        const presenter = page.locator('tbp-presenter');
        await page.goto(`${server.url}/${major}/typo3/?tour=${encodeURIComponent(options.scenario)}`);
        for (let step = 1; step <= steps; step++) {
          const file = join(
            options.out,
            `${options.scenario}${schemeSuffix(scheme)}-v${major}-${String(step).padStart(2, '0')}.png`,
          );
          try {
            if (step > 1) await presenter.locator('button[data-action="next"]').click({ timeout: 10_000 });
            await page
              .locator(`tbp-presenter[data-step="${step}"]:is([data-status="ready"], [data-status="failed"])`)
              .waitFor({ state: 'attached', timeout: 60_000 });
            if ((await presenter.getAttribute('data-status')) === 'failed') {
              errors.push(`step ${step} failed`);
            }
          } catch (error) {
            errors.push(`step ${step}: ${(error as Error).message.split('\n')[0]}`);
          }
          await page.screenshot({ path: file });
          results.push({ major, file, console: consoleEntries, errors: [...errors] });
          if (errors.length > 0) break;
        }
        await context.close();
      }
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
  return results;
}

export function reportShot(results: ShotResult[], cwd: string): boolean {
  let clean = true;
  for (const result of results) {
    const status = result.errors.length === 0 ? 'ok   ' : 'FAIL ';
    console.log(`${status} TYPO3 ${result.major}: ${relative(cwd, result.file)}`);
    for (const error of result.errors) console.log(`        ${error}`);
    if (result.errors.length > 0) clean = false;
  }
  return clean;
}
