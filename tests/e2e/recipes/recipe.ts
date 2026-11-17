import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launchChromium } from '../../../src/cli/browser.ts';
import { createProject } from '../../../src/cli/new.ts';
import { Project } from '../../../src/project/project.ts';
import { type PlaygroundServer, startServer } from '../../../src/server/server.ts';

/**
 * Recipe e2e setup (PLAN.md 7): `new` a recipe into a temp dir and serve it.
 * Needs `npm run sync 13 14` and a Chromium (see src/cli/browser.ts).
 */
export function serveRecipe(recipe: string, extKey: string, options: { frame?: boolean } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), `tbp-e2e-${recipe}-`));
  const state = {} as { server: PlaygroundServer; browser: Browser };

  before(async () => {
    createProject({ target: join(scratch, 'demo'), recipe, extension: { vendor: 'acme', extKey } });
    state.server = await startServer(new Project(join(scratch, 'demo')), {
      port: 0,
      host: '127.0.0.1',
      dev: false,
      frame: options.frame,
      log: () => {},
    });
    state.browser = await launchChromium();
  });

  after(async () => {
    await state.browser?.close();
    await state.server?.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  /** A fresh page that records console errors and uncaught exceptions. */
  async function open(path: string): Promise<{ page: Page; errors: string[]; close: () => Promise<void> }> {
    const context = await state.browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    const response = await page.goto(state.server.url + path, { waitUntil: 'networkidle' });
    if (response?.status() !== 200) throw new Error(`${path} answered ${response?.status()}`);
    return { page, errors, close: () => context.close() };
  }

  return { open };
}
