// G11 spike: shared walk for record.ts (real backend) and replay.ts (store only).
import { join } from 'node:path';
import type { Frame, Page } from 'playwright-core';

export interface Target {
  /** Key in the results, e.g. `records@id=192` */
  key: string;
  module: string;
  params: string;
  /** Path the module iframe must end on, e.g. `/typo3/module/content/records` */
  path: string;
}

export interface Step {
  key: string;
  /** Where the module iframe ended */
  url: string;
  /** The requested module/link/tree node actually opened */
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
}

/** Page modules of the level B matrix, by identifier or alias (identifiers differ per major). */
export const pageModules = ['web_layout', 'web_list', 'web_info', 'web_ts'];

/** Navigable modules (groups have no link) as walk targets, plus page module × page id targets. */
export function targets(info: Record<string, ModuleInfo>, pageIds: number[]): Target[] {
  const path = (link: string) => new URL(link, 'http://x').pathname;
  const list: Target[] = Object.entries(info)
    .filter(([, module]) => module.link !== '')
    .map(([id, module]) => ({ key: id, module: id, params: '', path: path(module.link) }));
  for (const wanted of pageModules) {
    const entry = Object.entries(info).find(
      ([id, module]) => module.link !== '' && (id === wanted || module.aliases.includes(wanted) || id === `${wanted}_overview`),
    );
    if (!entry) {
      console.log(`no page module for ${wanted}`);
      continue;
    }
    for (const id of pageIds) {
      list.push({ key: `${entry[0]}@id=${id}`, module: entry[0], params: `id=${id}`, path: path(entry[1].link) });
    }
  }
  return list;
}

export async function moduleInfo(page: Page): Promise<Record<string, ModuleInfo>> {
  return page.evaluate(() =>
    JSON.parse(document.querySelector('[data-modules-information]')?.getAttribute('data-modules-information') ?? '{}'),
  );
}

/** In-module links that don't write. */
const writing =
  /delete|logout|cmd\[|tce_db|record\/process|clear|flush|download|export|rollback|history|undo|redirect=|sudo|install/i;

export class Walker {
  private errors: string[] = [];
  private failed: string[] = [];
  readonly steps: Step[] = [];
  /** Targets that needed a frame reload before they opened */
  readonly retries: string[] = [];
  /** The recorded `/typo3/main` URL to reload the frame with */
  mainUrl = '';
  private readonly page: Page;
  private readonly shots: string;
  private readonly password: string | undefined;

  constructor(page: Page, shots: string, password?: string) {
    this.page = page;
    this.shots = shots;
    this.password = password;
    page.on('pageerror', (error) => this.errors.push(`pageerror ${error.message.slice(0, 200)}`));
    page.on('console', (message) => {
      if (message.type() === 'error') this.errors.push(`console ${message.text().slice(0, 200)}`);
    });
    page.on('requestfailed', (request) =>
      this.failed.push(`${request.method()} ${short(request.url())} ${request.failure()?.errorText ?? ''}`),
    );
    page.on('response', (response) => {
      if (response.status() >= 400) {
        this.failed.push(`${response.status()} ${response.request().method()} ${short(response.url())}`);
      }
    });
  }

  /** Opens a target, checks it opened, then follows up to `probes` read-only in-module links (level B). */
  async walk(target: Target, probes = 3): Promise<void> {
    await this.open(target);
    let frame = this.frame();
    let url = frame?.url() ?? '';
    const isOpen = (current: string) =>
      current !== '' && new URL(current).pathname === target.path && (target.params === '' || current.includes(target.params));
    let opened = isOpen(url);
    if (!opened && this.mainUrl) {
      // Core's module router sometimes stops reacting (seen once on 13): reload the frame and retry once
      this.retries.push(target.key);
      await this.page.goto(this.mainUrl, { waitUntil: 'networkidle', referer: this.mainUrl }).catch(() => {});
      await this.open(target);
      frame = this.frame();
      url = frame?.url() ?? '';
      opened = isOpen(url);
    }
    const hrefs = opened
      ? await (frame as Frame)
          .$$eval('a[href*="/typo3/"]', (links) => links.map((link) => link.getAttribute('href') ?? ''))
          .catch(() => [] as string[])
      : [];
    await this.finish(target.key, opened);
    // Same origin only: `/typo3/` also matches docs.typo3.org links, which refuse framing and strand the iframe
    const base = url;
    const readOnly = [...new Set(hrefs)].filter(
      (href) => href !== '' && !writing.test(href) && opened && new URL(href, base).origin === new URL(base).origin,
    );
    for (const [index, relative] of readOnly.slice(0, probes).entries()) {
      // Every probe starts from the module: a probe that failed leaves an error page that would resolve the next href
      if (!(this.frame()?.url() ?? '').startsWith(new URL(base).origin)) await this.open(target);
      const current = this.frame();
      if (!current) break;
      const href = new URL(relative, base).href;
      const wanted = new URL(href).pathname;
      await current
        .evaluate((link) => {
          location.href = link;
        }, href)
        .catch(() => {});
      await this.settle();
      const now = this.frame()?.url() ?? '';
      await this.finish(`${target.key} → link ${index + 1}`, now !== '' && new URL(now).pathname === wanted);
    }
  }

  /** Level B: click page tree nodes in the top frame with a page module open; each must load it with that `id=`. */
  async treeClicks(target: Target, count = 3): Promise<void> {
    await this.open(target);
    await this.finish(`${target.key} (tree)`, true);
    const nodes = this.page.locator('[role="treeitem"]');
    const total = await nodes.count();
    for (let index = 1; index <= Math.min(count, total - 1); index++) {
      const node = nodes.nth(index);
      const id = (await node.getAttribute('data-id').catch(() => null)) ?? '';
      // A failed or no-op click must not pass because the frame still shows the previous page
      const clicked = await node.click().then(
        () => true,
        (error: Error) => {
          this.errors.push(`tree click ${id}: ${error.message}`);
          return false;
        },
      );
      await this.settle();
      const url = this.frame()?.url() ?? '';
      const ok =
        clicked &&
        id !== '' &&
        url !== '' &&
        new URL(url).pathname === target.path &&
        new URL(url).searchParams.get('id') === id;
      await this.finish(`${target.key} → tree ${index} (${id})`, ok);
    }
  }

  private async open(target: Target): Promise<void> {
    const show = () =>
      this.page.evaluate(
        ([id, query]) => {
          // biome-ignore lint/suspicious/noExplicitAny: spike
          (globalThis as any).TYPO3.ModuleMenu.App.showModule(id, query);
        },
        [target.module, target.params],
      );
    // A previous step left the backend (error page): Chromium loads from there without the replay routes
    const current = this.frame()?.url() ?? '';
    if (this.mainUrl && current !== '' && !current.startsWith(new URL(this.mainUrl).origin)) {
      await this.page.goto(this.mainUrl, { waitUntil: 'networkidle', referer: this.mainUrl }).catch(() => {});
    }
    this.reset();
    await show().catch((error: Error) => this.errors.push(`showModule ${error.message}`));
    await this.settle();
    // Unsaved-changes dialog of the previous screen: discard, then open the target again
    const discard = this.page.locator('typo3-backend-modal button[name="yes"], .modal button[name="yes"]').first();
    if (await discard.isVisible().catch(() => false)) {
      await discard.click();
      await this.settle();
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
      this.reset();
      await show();
      await this.settle();
    }
  }

  private async finish(key: string, opened: boolean): Promise<void> {
    const frame = this.frame();
    const spinners = frame
      ? await frame
          .locator('typo3-backend-spinner:visible, .spinner:visible')
          .count()
          .catch(() => 0)
      : 0;
    const shot = `${key.replace(/[^a-z0-9_-]+/gi, '_')}.png`;
    // The module iframe only: the top frame's toolbar has live counters
    const iframe = this.page.locator('iframe[name="list_frame"]').first();
    await iframe
      .screenshot({ path: join(this.shots, shot), animations: 'disabled' })
      .catch(() => this.page.screenshot({ path: join(this.shots, shot) }));
    const step: Step = {
      key,
      url: short(frame?.url() ?? ''),
      opened,
      errors: this.errors,
      failed: this.failed,
      spinners,
      shot,
    };
    this.steps.push(step);
    console.log(`${opened ? 'ok ' : 'NOT'} ${key}: ${step.errors.length} err, ${step.failed.length} failed, ${spinners} spin`);
    this.reset();
  }

  private frame(): Frame | undefined {
    return this.page.frames().find((candidate) => candidate.name() === 'list_frame');
  }

  private reset(): void {
    this.errors = [];
    this.failed = [];
  }

  private async settle(): Promise<void> {
    await this.page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    await this.page.waitForTimeout(800);
  }
}

export function short(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, '').replace(/token=[0-9a-f]+/g, 'token=…');
}
