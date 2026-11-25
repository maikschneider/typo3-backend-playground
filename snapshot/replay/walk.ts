import { join } from 'node:path';
import type { Frame, Page } from 'playwright-core';

/**
 * The walk of the replay recorder (PLAN.md 13.3, steps 2–3), shared by the recorder (real backend) and the replay
 * check (store only): every action is replayable from `walk.json`, and every step asserts that it opened what it
 * asked for (module iframe path and `id`).
 */
export type Action =
  /** A module through `TYPO3.ModuleMenu.App.showModule(module, params)` */
  | { kind: 'module'; module: string; params: string; path: string }
  /** An in-module link: open `root`, then load `href` (origin-relative) in the module iframe */
  | { kind: 'link'; root: Extract<Action, { kind: 'module' }>; href: string; path: string; id: string | null }
  /** The `index`-th page tree node (top frame) with `root` open; must load the node's `id` */
  | { kind: 'tree'; root: Extract<Action, { kind: 'module' }>; index: number; id: string };

export interface Step {
  key: string;
  action: Action;
  /** Where the module iframe ended (origin-relative, tokens shortened) */
  url: string;
  opened: boolean;
  errors: string[];
  failed: string[];
  /** Visible spinners in the module iframe after settling (pending requests) */
  spinners: number;
  shot: string;
}

export interface ModuleInfo {
  name: string;
  aliases: string[];
  parent: string;
  link: string;
  /** `@typo3/backend/tree/page-tree-element` for modules beside the page tree */
  navigationComponentId?: string;
}

/** Page modules of the level B matrix, by identifier or alias (identifiers differ per major). */
export const pageModules = ['web_layout', 'web_list', 'web_info', 'web_ts'];

/** Modules whose page tree is clicked (level B): the page module and the list module. */
export const treeModules = /^(web_layout|records|web_list)$/;

/**
 * Read routes an in-module link may follow (an allow-list, not a deny list: the first spike walk on 13 followed a
 * `record/history` rollback link). Module routes cover file list folders and info/TypoScript submodules.
 */
export const readRoutes = [/^\/typo3\/module\//, /^\/typo3\/record\/edit$/];

/**
 * A parameter name or value that asks for an action, even on a read route. The database checksum is the backstop.
 * View toggles (`searchBox`, `clipBoard`, collapse/expand) count as actions: they save the view in the user's
 * settings and then load the module again, so the store would keep the toggled screen for the plain URL.
 */
const actionParameter =
  /(^|[^a-z])(cmd|delete|execute|clear|flush|run|toggle|lock|unlock|undo|rollback|download|export|import|upload|remove|hide|unhide|copy|cut|move|paste|logout|sudo|install|save|update|refresh|reset|activate|deactivate|enable|disable|restore|purge|truncate|searchbox|clipboard|collapse|expand)([^a-z]|$)/i;

/** True when `href` (resolved against the recording origin) is a read route without an action parameter. */
export function followable(href: URL, origin: string): boolean {
  if (href.origin !== origin) return false;
  const path = href.pathname.replace(/\/$/, '');
  if (!readRoutes.some((route) => route.test(path))) return false;
  if (
    path === '/typo3/record/edit' &&
    ![...href.searchParams].some(([name, value]) => /^edit\[/.test(name) && /^(edit|new)$/.test(value))
  ) {
    return false;
  }
  for (const [name, value] of href.searchParams) {
    if (name === 'returnUrl' || name === 'token') continue;
    // A value with a slash is a path (a file list folder such as `1:/user_upload/`), not an action
    if (actionParameter.test(name) || (!value.includes('/') && actionParameter.test(value))) return false;
  }
  return true;
}

/**
 * Links round-robin by path, so a module's budget reaches different screens before variants of one (sort links of a
 * list differ only in `sortField` and `sortRev`). The order inside a path is kept.
 */
export function diverse(hrefs: readonly string[]): string[] {
  const groups = new Map<string, string[]>();
  for (const href of hrefs) {
    const path = new URL(href, 'http://x').pathname;
    groups.set(path, [...(groups.get(path) ?? []), href]);
  }
  const result: string[] = [];
  for (let round = 0; result.length < hrefs.length; round++) {
    for (const group of groups.values()) if (group[round] !== undefined) result.push(group[round] as string);
  }
  return result;
}

/** Navigable modules (groups have no link), then page module × page id targets. */
export function moduleTargets(
  info: Record<string, ModuleInfo>,
  pageIds: number[],
): Extract<Action, { kind: 'module' }>[] {
  const path = (link: string) => trim(new URL(link, 'http://x').pathname);
  const list: Extract<Action, { kind: 'module' }>[] = Object.entries(info)
    .filter(([, module]) => module.link !== '')
    .map(([id, module]) => ({ kind: 'module', module: id, params: '', path: path(module.link) }));
  for (const wanted of pageModules) {
    const entry = Object.entries(info).find(
      ([id, module]) =>
        module.link !== '' && (id === wanted || module.aliases.includes(wanted) || id === `${wanted}_overview`),
    );
    if (!entry) throw new Error(`no page module for ${wanted}`);
    for (const id of pageIds)
      list.push({ kind: 'module', module: entry[0], params: `id=${id}`, path: path(entry[1].link) });
  }
  // Every other module beside the page tree with the site root (it holds the TypoScript template): without a page
  // some of them only redirect (13's TypoScript submodules land on the records overview)
  const covered = new Set(list.filter((target) => target.params !== '').map((target) => target.module));
  const [siteRoot] = pageIds;
  for (const [id, module] of Object.entries(info)) {
    if (module.link === '' || covered.has(id) || !module.navigationComponentId?.includes('page-tree')) continue;
    list.push({ kind: 'module', module: id, params: `id=${siteRoot}`, path: path(module.link) });
  }
  return list;
}

export async function moduleInfo(page: Page): Promise<Record<string, ModuleInfo>> {
  return page.evaluate(() =>
    JSON.parse(document.querySelector('[data-modules-information]')?.getAttribute('data-modules-information') ?? '{}'),
  );
}

export function actionKey(action: Action): string {
  const module = (root: Extract<Action, { kind: 'module' }>) =>
    `${root.module}${root.params === '' ? '' : `@${root.params}`}`;
  if (action.kind === 'module') return module(action);
  if (action.kind === 'tree') return `${module(action.root)} → tree ${action.index} (${action.id})`;
  return `${module(action.root)} → ${short(action.href)}`;
}

export class Walker {
  readonly steps: Step[] = [];
  /** Actions that opened only after a frame reload */
  readonly retries: string[] = [];
  /** Called with the key of each step before it starts (the store files responses under it) */
  onStep: (key: string, action: Action) => void = () => {};
  /** Called when the current step opens its target again: what it recorded so far isn't the answer */
  onReopen: () => Promise<void> = async () => {};
  private errors: string[] = [];
  private failed: string[] = [];
  private readonly page: Page;
  private readonly mainUrl: string;
  private readonly shots: string;
  private readonly password: string | undefined;

  /** `password` passes sudo mode (recording only); `mainUrl` is the recorded `/typo3/main` document. */
  /** Prefix of the screenshot names, so walkers running side by side don't overwrite each other's shots */
  private readonly shotPrefix: string;

  /** URL path the backend lives below (`/14` in `serve --replay`), empty for the recording instance */
  private readonly base: string;

  constructor(page: Page, mainUrl: string, shots: string, password?: string, shotPrefix = '', base = '') {
    this.page = page;
    this.mainUrl = mainUrl;
    this.shots = shots;
    this.password = password;
    this.shotPrefix = shotPrefix;
    this.base = base;
    page.on('pageerror', (error) => this.errors.push(`pageerror ${error.message.slice(0, 200)}`));
    page.on('console', (message) => {
      if (message.type() === 'error') this.errors.push(`console ${message.text().slice(0, 200)}`);
    });
    page.on('requestfailed', (request) =>
      this.failed.push(`${request.method()} ${short(request.url())} ${request.failure()?.errorText ?? ''}`),
    );
    page.on('response', (response) => {
      if (response.status() >= 400)
        this.failed.push(`${response.status()} ${response.request().method()} ${short(response.url())}`);
    });
  }

  /** Runs one action and records its step; a module that doesn't open gets one frame reload and a retry. */
  async run(action: Action): Promise<Step> {
    const key = actionKey(action);
    this.onStep(key, action);
    if (action.kind === 'module') await this.coldStart();
    let opened = await this.perform(action);
    if (!opened) {
      // Core's module router sometimes stops reacting (seen on 13): reload the frame and retry once
      this.retries.push(key);
      await this.onReopen();
      await this.reload();
      opened = await this.perform(action);
    }
    return this.finish(key, action, opened);
  }

  /** Same-origin hrefs in the module iframe now, origin-relative. */
  async links(origin: string): Promise<string[]> {
    const frame = this.frame();
    if (!frame) return [];
    const hrefs = await frame
      .$$eval('a[href]', (links) =>
        links
          .filter((link) => link.getAttribute('target') !== '_blank')
          .map((link) => new URL(link.getAttribute('href') ?? '', document.baseURI).href),
      )
      .catch(() => [] as string[]);
    return [...new Set(hrefs)]
      .map((href) => new URL(href))
      .filter((url) => followable(url, origin))
      .map((url) => `${url.pathname}${url.search}`);
  }

  private async perform(action: Action): Promise<boolean> {
    if (action.kind === 'module') {
      await this.open(action);
      return this.at(action.path, idParam(action.params));
    }
    await this.open(action.root);
    if (action.kind === 'link') {
      const frame = this.frame();
      if (!frame) return false;
      const href = new URL(`${this.base}${action.href}`, new URL(this.mainUrl).origin).href;
      await frame
        .evaluate((link) => {
          location.href = link;
        }, href)
        .catch(() => {});
      await this.settle();
      return this.at(action.path, action.id);
    }
    const node = this.page.locator('[role="treeitem"]').nth(action.index);
    const id = await node.getAttribute('data-id', { timeout: 5000 }).catch(() => null);
    if (id !== action.id) {
      this.errors.push(`tree node ${action.index} is ${id ?? 'missing'}, expected ${action.id}`);
      return false;
    }
    // A failed or no-op click must not pass because the frame still shows the previous page
    const clicked = await node.click({ timeout: 5000 }).then(
      () => true,
      (error: Error) => {
        this.errors.push(`tree click ${action.id}: ${error.message.slice(0, 200)}`);
        return false;
      },
    );
    await this.settle();
    return clicked && this.at(action.root.path, action.id);
  }

  /** Tree node ids in display order (the first is the root, which isn't clicked). */
  async treeIds(): Promise<string[]> {
    const nodes = this.page.locator('[role="treeitem"]');
    for (let attempt = 0; attempt < 20 && (await nodes.count()) < 2; attempt++) await this.page.waitForTimeout(250);
    return nodes.evaluateAll((items) => items.map((item) => item.getAttribute('data-id') ?? ''));
  }

  private at(path: string, id: string | null): boolean {
    return opens(this.frame()?.url() ?? '', path, id, this.base);
  }

  private async open(target: Extract<Action, { kind: 'module' }>): Promise<void> {
    const show = () =>
      this.page.evaluate(
        ([id, query]) => {
          // biome-ignore lint/suspicious/noExplicitAny: TYPO3's global
          (globalThis as any).TYPO3.ModuleMenu.App.showModule(id, query);
        },
        [target.module, target.params],
      );
    // A previous step left the backend (error page): reload the frame first
    const current = this.frame()?.url() ?? '';
    if (current !== '' && !current.startsWith(new URL(this.mainUrl).origin)) await this.reload();
    this.reset();
    await show().catch((error: Error) => this.errors.push(`showModule ${error.message.slice(0, 200)}`));
    await this.settle();
    // Unsaved-changes dialog of the previous screen: discard, then open the target again
    const discard = this.page.locator('typo3-backend-modal button[name="yes"], .modal button[name="yes"]').first();
    if (await discard.isVisible().catch(() => false)) {
      await discard.click();
      await this.settle();
      await this.onReopen();
      this.reset();
      await show();
      await this.settle();
    }
    // Sudo mode (v14): verify once while recording, then open the target again
    const sudo = this.page.locator('input[type="password"]:visible').first();
    if (this.password && (await sudo.count()) > 0) {
      await sudo.fill(this.password);
      await sudo.press('Enter');
      await this.settle();
      await this.onReopen();
      this.reset();
      await show();
      await this.settle();
    }
  }

  /**
   * Every module step starts like a visitor's first click: browser storage empty (the menu appends the last page from
   * it, core caches icons in it under a key that merges variants), the backend loaded again; the login cookie stays.
   * So a module step records and replays the same requests whatever ran before it, which a visitor of the static demo
   * needs, and which lets the check replay in parallel slices.
   */
  private async coldStart(): Promise<void> {
    await this.page
      .evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
      })
      .catch(() => {});
    await this.reload();
    this.reset();
  }

  private async reload(): Promise<void> {
    // With a same-origin referrer, or ReferrerEnforcer answers a refresh page
    await this.page.goto(this.mainUrl, { waitUntil: 'networkidle', referer: this.mainUrl }).catch(() => {});
  }

  private async finish(key: string, action: Action, opened: boolean): Promise<Step> {
    const frame = this.frame();
    const spinners = frame
      ? await frame
          .locator('typo3-backend-spinner:visible, .spinner:visible')
          .count()
          .catch(() => 0)
      : 0;
    const shot = `${this.shotPrefix}${String(this.steps.length + 1).padStart(3, '0')}.png`;
    // The module iframe only: the top frame's toolbar has live counters
    await this.page
      .locator('iframe[name="list_frame"]')
      .first()
      .screenshot({ path: join(this.shots, shot), animations: 'disabled', timeout: 10_000 })
      .catch(() => this.page.screenshot({ path: join(this.shots, shot) }));
    const step: Step = {
      key,
      action,
      url: short(frame?.url() ?? ''),
      opened,
      errors: this.errors,
      failed: this.failed,
      spinners,
      shot,
    };
    this.steps.push(step);
    console.log(
      `${opened ? 'ok ' : 'NOT'} ${key}: ${step.errors.length} err, ${step.failed.length} failed, ${spinners} spin`,
    );
    this.reset();
    return step;
  }

  private frame(): Frame | undefined {
    return this.page.frames().find((candidate) => candidate.name() === 'list_frame');
  }

  private reset(): void {
    this.errors = [];
    this.failed = [];
  }

  /**
   * Waits until the step is done: network idle and a fixed 800 ms (the navigation reaches the module iframe after the
   * network went quiet once), then the iframe's own load event (`page`'s network idle is the top frame's, long reached:
   * a module document that was committed but not loaded yet gave a blank shot on a slow runner), then the iframe's DOM
   * unchanged for 500 ms (at most 5 s: components that load more,
   * such as CodeMirror replacing textareas, finish later), then network idle again for what that started. The DOM
   * check alone is not enough: it can watch the previous document and finish before the new one loads.
   */
  private async settle(): Promise<void> {
    await this.page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    await this.page.waitForTimeout(800);
    await this.frame()
      ?.waitForLoadState('load', { timeout: 15_000 })
      .catch(() => {});
    await (this.frame() ?? this.page.mainFrame())
      .evaluate(
        () =>
          new Promise<void>((done) => {
            const finish = () => {
              observer.disconnect();
              clearTimeout(limit);
              clearTimeout(quiet);
              done();
            };
            let quiet = setTimeout(finish, 500);
            const limit = setTimeout(finish, 5000);
            const observer = new MutationObserver(() => {
              clearTimeout(quiet);
              quiet = setTimeout(finish, 500);
            });
            observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          }),
      )
      .catch(() => {});
    await this.page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  }
}

/**
 * Whether the module iframe at `url` shows the module at `path` (with `id`). The Install Tool modules (Admin Tools →
 * Maintenance, Settings, Upgrade, Environment) render in the Install Tool's own URL space:
 * `/?__typo3_install&install[controller]=maintenance&install[context]=backend` for `/typo3/module/system/maintenance`
 * on 14, `/typo3/install.php?install[controller]=maintenance&…` for `/typo3/module/tools/maintenance` on 13.
 */
export function opens(url: string, path: string, id: string | null, base = ''): boolean {
  if (url === '' || !url.startsWith('http')) return false;
  const parsed = new URL(url);
  if (base !== '') {
    if (!parsed.pathname.startsWith(`${base}/`)) return false;
    parsed.pathname = parsed.pathname.slice(base.length);
  }
  // 14: `/?__typo3_install&install[controller]=…`, 13: `/typo3/install.php?install[controller]=…`; the module lives in
  // `system` on 14 and in `tools` on 13
  // (a static host serves `install.php/` with a trailing slash)
  if (parsed.searchParams.has('__typo3_install') || trim(parsed.pathname).endsWith('/install.php')) {
    const controller = parsed.searchParams.get('install[controller]');
    return (
      controller !== null && /^\/typo3\/module\/(?:system|tools)\/[a-z]+$/.test(path) && path.endsWith(`/${controller}`)
    );
  }
  return trim(parsed.pathname) === path && (id === null || parsed.searchParams.getAll('id').at(-1) === id);
}

/** `id=7` → `7`, no `id` → null */
export function idParam(params: string): string | null {
  return new URLSearchParams(params).getAll('id').at(-1) ?? null;
}

function trim(path: string): string {
  return path.length > 1 ? path.replace(/\/$/, '') : path;
}

export function short(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, '').replace(/token=[0-9a-f]+/g, 'token=…');
}
