import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Browser } from 'playwright-core';
import { launchChromium } from '../../../src/cli/browser.ts';
import { exportSite } from '../../../src/export/export.ts';
import { serveStatic } from '../../../src/export/static-server.ts';
import { type Major, packageRoot, typo3Dir } from '../../../src/paths.ts';
import { Project } from '../../../src/project/project.ts';
import { openReplayBundle, type ReplayBundle } from '../../../src/replay/bundle.ts';
import { ReplaySource } from '../../../src/replay/source.ts';
import type { PlaygroundServer } from '../../../src/server/server.ts';

/**
 * A project's own tour in `tbp export --replay` (PLAN.md 13.6): the recorded frame opens its recorded start module
 * and rewrites the URL while the presenter starts, so the tour has to keep its `?tour=` and wait for that first
 * module before it navigates. Needs `TBP_REPLAY=<bundle or folder of replay-v<major>.tar.gz>`; skipped without.
 * Steps 6–7 of the showcase tour click its mocked page tree, which a recorded frame doesn't have: 1–5 are checked.
 */
const base = '/typo3-backend-playground/';
const steps = 5;
const replay = process.env.TBP_REPLAY;
const synced = ([13, 14] as Major[]).filter((major) => existsSync(join(typo3Dir(major), 'manifest.json')));
const state = {} as { server: PlaygroundServer; browser: Browser; site: string; bundle: ReplayBundle; majors: Major[] };

before(async () => {
  if (!replay) return;
  state.bundle = openReplayBundle(resolve(replay));
  state.majors = synced.filter((major) => ReplaySource.exists(state.bundle.dir, major));
  state.site = mkdtempSync(join(tmpdir(), 'tbp-e2e-replay-tour-'));
  await exportSite(new Project(join(packageRoot, 'examples/showcase')), {
    out: state.site,
    base,
    majors: state.majors,
    replay: state.bundle.dir,
  });
  state.server = await serveStatic(state.site, base, { port: 0, host: '127.0.0.1' });
  state.browser = await launchChromium();
});

after(async () => {
  await state.browser?.close();
  await state.server?.close();
  state.bundle?.dispose();
  if (state.site) rmSync(state.site, { recursive: true, force: true });
});

describe('tour in a replay export', () => {
  for (const major of synced) {
    it(`TYPO3 ${major}: export: a project's tour starts in the recorded frame`, {
      skip: replay ? false : 'TBP_REPLAY not set',
    }, async (t) => {
      if (!state.majors.includes(major)) return t.skip(`${replay} has no recording of TYPO3 ${major}`);
      const context = await state.browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${state.server.url}${base}${major}/typo3/?tour=plan-an-event`);
      const presenter = page.locator('tbp-presenter');
      for (let step = 1; step <= steps; step++) {
        if (step > 1) await presenter.locator('button[data-action="next"]').click();
        await page
          .locator(`tbp-presenter[data-step="${step}"]:is([data-status="ready"], [data-status="failed"])`)
          .waitFor({ state: 'attached', timeout: 60_000 });
        assert.equal(await presenter.getAttribute('data-status'), 'ready', `step ${step}: ${errors.join(' | ')}`);
      }
      assert.ok(new URL(page.url()).pathname.startsWith(`${base}${major}/typo3/module/web/event-planner`));
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
});
