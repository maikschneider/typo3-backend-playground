// G12 spike: walks a built static site (build.ts) in Chromium, WebKit and Firefox, served by the playground's static
// server and by `python3 -m http.server`, as the top window and inside a cross-origin iframe, first visit included.
// node spikes/g12/check.ts <13|14> [--browsers chromium,webkit,firefox] [--modes dispatch,sw] [--servers node,python]
//   [--embeds top,cross] → .cache/g12/results-v<major>.json + shots/
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Browser, type BrowserContext, type Frame, firefox, type Page, webkit } from 'playwright-core';
import { launchChromium } from '../../src/cli/browser.ts';
import { readFileSync } from 'node:fs';
import { serveStatic } from '../../src/export/static-server.ts';
import { keyOf } from './key.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    browsers: { type: 'string', default: 'chromium,webkit,firefox' },
    modes: { type: 'string', default: 'dispatch,sw' },
    servers: { type: 'string', default: 'node,python' },
    embeds: { type: 'string', default: 'top,cross,same' },
    'block-sw': { type: 'boolean', default: false },
  },
});
const major = positionals[0] ?? '14';
const cache = join(import.meta.dirname, '..', '..', '.cache', 'g12');
const base = '/demo/';
const prefix = `${base}${major}/typo3`;
// Every mode builds the same index from the same store: take it from the first checked mode that was built
const indexFile = values.modes
  .split(',')
  .map((mode) => join(cache, mode, 'demo', major, '_replay', 'index.json'))
  .find((file) => existsSync(file));
if (!indexFile) throw new Error(`build first: node spikes/g12/build.ts ${major} <mode>`);
const index = JSON.parse(readFileSync(indexFile, 'utf8')) as Record<string, unknown>;

interface Step {
  run: string;
  key: string;
  opened: boolean;
  url: string;
  errors: string[];
  failed: string[];
  misses: string[];
  outside: string[];
  shot: string;
}

/** Tree pages per major: the ids G11 clicked (first four nodes after the root). */
const steps: { key: string; module: string; params: string; path: string }[] = [
  { key: 'web_layout', module: 'web_layout', params: '', path: '/module/web/layout' },
  { key: 'records@id=192', module: 'records', params: 'id=192', path: '/module/content/records' },
  { key: 'media_management', module: 'media_management', params: '', path: '/module/file/list' },
];
if (major === '13') {
  steps[1] = { key: 'web_list@id=192', module: 'web_list', params: 'id=192', path: '/module/web/list' };
  steps[2] = { key: 'media_management', module: 'media_management', params: '', path: '/module/file/list' };
}
const treeModules = major === '13' ? ['web_layout', 'web_list'] : ['web_layout', 'records'];
const deepLink = `${prefix}/module/web/layout?id=7`;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

async function startServer(kind: string, mode: string): Promise<{ url: string; close: () => Promise<void> }> {
  const dir = join(cache, mode);
  if (kind === 'node') {
    const server = await serveStatic(join(dir, 'demo'), base, { port: 0, host: '127.0.0.1' });
    return { url: server.url, close: server.close };
  }
  const port = await freePort();
  const child: ChildProcess = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', dir], {
    stdio: 'ignore',
  });
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await fetch(`${url}${base}`).then((response) => response.ok, () => false)) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  return { url, close: async () => void child.kill() };
}

/** The embedding homepage on another origin (`localhost` vs `127.0.0.1`). */
async function startHost(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const src = new URL(request.url ?? '/', 'http://host').searchParams.get('src') ?? '';
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(
      `<!doctype html><title>Homepage</title><style>body{margin:0}iframe{border:0;width:1400px;height:900px;display:block}</style><iframe name="demo" src="${src.replace(/"/g, '')}"></iframe>`,
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { url: `http://localhost:${port}`, close: () => new Promise((done) => server.close(() => done())) };
}

async function launch(name: string): Promise<Browser> {
  if (name === 'chromium') return launchChromium();
  return name === 'webkit' ? webkit.launch() : firefox.launch();
}

class Run {
  readonly steps: Step[] = [];
  private errors: string[] = [];
  private failed: string[] = [];
  private misses: string[] = [];
  private outside: string[] = [];
  readonly name: string;
  readonly page: Page;
  readonly embedded: boolean;
  readonly shots: string;
  constructor(name: string, page: Page, origin: string, embedded: boolean, shots: string) {
    this.name = name;
    this.page = page;
    this.embedded = embedded;
    this.shots = shots;
    const own = (url: string) => url.startsWith(`${origin}${base}`);
    page.on('console', (message) => {
      const text = message.text();
      if (text.startsWith('[g12] miss')) this.misses.push(text.slice(11));
      else if (message.type() === 'error' && /status of 404/.test(text) && new URL(message.location().url || origin).pathname.startsWith(prefix)) {
        // the console line of a store miss, counted above
      } else if (message.type() === 'error') {
        const at = message.location().url;
        (at && !own(at) ? this.outside : this.errors).push(`${text.slice(0, 200)} @ ${at.slice(0, 120)}`);
      }
    });
    page.on("pageerror", (error) => this.errors.push(`pageerror ${error.message.slice(0, 200)} @ ${(error.stack ?? "").split("\n").slice(0, 3).join(" < ").slice(0, 300)}`));
    page.on('requestfailed', (request) => {
      const line = `${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`;
      (own(request.url()) ? this.failed : this.outside).push(line);
    });
    page.on('response', (response) => {
      if (response.status() < 400) return;
      // 404 below the backend prefix = the store has no answer (a recording gap, not the host)
      (own(response.url()) ? this.failed : this.outside).push(`${response.request().method()} ${response.url()} ${response.status()}`);
    });
  }

  /** The backend's top document: the page, or the homepage's iframe. */
  app(): Frame | null {
    // the homepage's only iframe (core may rename the window, so not by name)
    return this.embedded ? (this.page.mainFrame().childFrames()[0] ?? null) : this.page.mainFrame();
  }

  module(): Frame | null {
    return this.app()?.childFrames().find((frame) => frame.name() === 'list_frame') ?? null;
  }

  async ready(): Promise<boolean> {
    for (let attempt = 0; attempt < 60; attempt++) {
      const app = this.app();
      const count = app ? await app.locator('[data-modulemenu-identifier]').count().catch(() => 0) : 0;
      if (count > 0) return true;
      await this.page.waitForTimeout(250);
    }
    return false;
  }

  /** Until the frame and the module iframe are loaded and their network is idle (a slow previous document must not be cut off by the next step). */
  async settle(): Promise<void> {
    await this.page.waitForTimeout(500);
    await this.page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    const frame = this.module();
    if (frame) {
      await frame.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
      await frame
        .waitForFunction(() => document.readyState === 'complete', undefined, { timeout: 15000 })
        .catch(() => {});
    }
    await this.page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await this.page.waitForTimeout(300);
  }

  reset(): void {
    this.errors = [];
    this.failed = [];
    this.misses = [];
    this.outside = [];
  }

  async finish(key: string, check: (url: URL) => boolean): Promise<void> {
    const url = this.module()?.url() ?? '';
    let opened = false;
    try {
      opened = url !== '' && check(new URL(url));
    } catch {
      opened = false;
    }
    const shot = `${this.name}__${key.replace(/[^a-z0-9_-]+/gi, '_')}.png`;
    const element = this.app()?.locator('iframe[name="list_frame"]').first();
    await element?.screenshot({ path: join(this.shots, shot), animations: 'disabled', timeout: 5000 }).catch(() => {});
    // A request the store has no answer for (a recording gap, not the host) counts as a miss, whatever the browser
    // made of it (404, aborted); the replay index decides, not the error text
    const gap = (line: string) => {
      const [method, href] = line.split(' ');
      if (!href?.startsWith('http')) return false;
      const url = new URL(href);
      if (!url.pathname.startsWith(prefix)) return false;
      return !(keyOf(/^\d+$/.test(method) ? 'GET' : method, url.pathname, url.search, `${base}${major}`) in index);
    };
    this.misses.push(...this.failed.filter(gap));
    this.failed = this.failed.filter((line) => !gap(line));
    this.steps.push({
      run: this.name,
      key,
      opened,
      url: url.replace(/token=[0-9a-f]+/, 'token=…').slice(0, 200),
      errors: this.errors,
      failed: this.failed,
      misses: [...new Set(this.misses)],
      outside: this.outside,
      shot,
    });
    this.reset();
  }

  async show(module: string, params: string): Promise<void> {
    await this.app()
      ?.evaluate(
        ([id, query]) => {
          // biome-ignore lint/suspicious/noExplicitAny: spike
          (globalThis as any).TYPO3.ModuleMenu.App.showModule(id, query);
        },
        [module, params],
      )
      .catch((error: Error) => this.errors.push(`showModule ${error.message.slice(0, 200)}`));
    await this.settle();
  }
}

const pathIs = (path: string, url: URL) => url.pathname.replace(/\/$/, '') === `${prefix}${path}`;
// PHP semantics: the last `id` wins (13's list link already carries `id=0`)
const idOf = (url: URL) => url.searchParams.getAll('id').at(-1) ?? '';

async function walk(run: Run, entry: string): Promise<void> {
  // First visit: nothing installed, the landing URL of the major
  await run.page.goto(entry).catch((error: Error) => run.steps.push({ ...empty(run.name, 'goto'), errors: [error.message] }));
  const ready = await run.ready();
  await run.settle();
  await run.finish('first visit', () => ready);
  if (!ready) return;
  for (const step of steps) {
    await run.show(step.module, step.params);
    await run.finish(step.key, (url) => pathIs(step.path, url) && (step.params === '' || step.params === `id=${idOf(url)}`));
  }
  for (const module of treeModules) {
    const step = steps.find((entry) => entry.module === module) ?? {
      path: module === 'web_layout' ? '/module/web/layout' : '/module/content/records',
    };
    await run.show(module, '');
    const app = run.app();
    if (!app) break;
    const nodes = app.locator('[role="treeitem"]:visible');
    for (let attempt = 0; attempt < 20 && (await nodes.count()) < 2; attempt++) await run.page.waitForTimeout(250);
    const total = await nodes.count();
    for (let index = 1; index <= Math.min(4, total - 1); index++) {
      const node = nodes.nth(index);
      const id = (await node.getAttribute('data-id').catch(() => null)) ?? '';
      const clicked = await node.click({ timeout: 5000 }).then(
        () => true,
        () => false,
      );
      await run.settle();
      await run.finish(`${module} → tree ${index} (${id})`, (url) => clicked && id !== '' && pathIs(step.path, url) && idOf(url) === id);
    }
    if (total < 2) await run.finish(`${module} → tree (no nodes)`, () => false);
  }
}

function empty(run: string, key: string): Step {
  return { run, key, opened: false, url: '', errors: [], failed: [], misses: [], outside: [], shot: '' };
}

const results: Step[] = [];
const shotSuffix = values.modes === 'dispatch,sw' && !values['block-sw'] ? '' : `-${values.modes.replace(/,/g, '+')}${values['block-sw'] ? '-no-sw' : ''}`;
const shots = join(cache, `shots-v${major}${shotSuffix}`);
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const host = await startHost();
for (const browserName of values.browsers.split(',')) {
  const browser = await launch(browserName);
  try {
    for (const mode of values.modes.split(',')) {
      for (const serverKind of values.servers.split(',')) {
        const server = await startServer(serverKind, mode);
        try {
          for (const embed of values.embeds.split(',')) {
            const name = `${browserName}-${mode}${values['block-sw'] ? '(no-sw)' : ''}-${serverKind}-${embed}`;
            const target = (path: string) =>
              embed === 'top'
                ? `${server.url}${path}`
                : embed === 'same'
                  ? `${server.url}${base}embed.html?src=${encodeURIComponent(path)}`
                  : `${host.url}/?src=${encodeURIComponent(`${server.url}${path}`)}`;
            // Walk in a fresh context: first visit, no worker, no cache
            let context: BrowserContext = await browser.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: values['block-sw'] ? 'block' : 'allow' });
            let run = new Run(name, await context.newPage(), server.url, embed !== 'top', shots);
            await walk(run, target(`${base}${major}/`));
            results.push(...run.steps);
            await context.close();
            // Cold deep link: another fresh context opens a module URL directly
            context = await browser.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: values['block-sw'] ? 'block' : 'allow' });
            run = new Run(name, await context.newPage(), server.url, embed !== 'top', shots);
            await run.page.goto(target(deepLink)).catch(() => {});
            const ready = await run.ready();
            await run.settle();
            await run.page.waitForTimeout(1500);
            await run.finish('cold deep link web_layout id=7', (url) => ready && pathIs('/module/web/layout', url) && idOf(url) === '7');
            results.push(...run.steps);
            await context.close();
            const own = results.filter((step) => step.run === name);
            const clean = own.filter((step) => step.opened && !step.errors.length && !step.failed.length && !step.misses.length);
            const hostClean = own.filter((step) => step.opened && !step.errors.length && !step.failed.length);
            const gaps = new Set(own.flatMap((step) => step.misses.map((miss) => miss.replace(/token=[0-9a-f]+&?/, '').split(' ')[1] ?? miss)));
            console.log(`${name}: ${clean.length}/${own.length} clean, ${hostClean.length}/${own.length} without host errors, ${gaps.size} recording gaps`);
            for (const step of own.filter((entry) => !clean.includes(entry))) {
              const issues = [...(step.opened ? [] : [`did not open (${step.url})`]), ...step.errors, ...step.failed, ...step.misses.map((miss) => `miss ${miss}`)];
              console.log(`  ${step.key}: ${issues.slice(0, 3).join(' | ').slice(0, 400)}`);
            }
          }
        } finally {
          await server.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
}
await host.close();
const suffix = values.modes === 'dispatch,sw' && !values['block-sw'] ? '' : `-${values.modes.replace(/,/g, '+')}${values['block-sw'] ? '-no-sw' : ''}`;
writeFileSync(join(cache, `results-v${major}${suffix}.json`), JSON.stringify(results, null, 2));
