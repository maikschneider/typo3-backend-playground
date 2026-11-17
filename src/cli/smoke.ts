import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { adapterFor, catalogFile } from '../adapters/index.ts';
import { type Major, typo3Dir } from '../paths.ts';
import { Project } from '../project/project.ts';
import { type PlaygroundServer, startServer } from '../server/server.ts';
import { launchChromium } from './browser.ts';
import { createProject } from './new.ts';

/**
 * `smoke` (PLAN.md 2.4, steps 1, 2 and 4): proves that the bundled core assets of each TYPO3 major
 * work in the playground. Runs against throwaway copies of the module recipe, so it needs no project.
 */

/** Modules that fail to import outside their own page, with the reason. Anything else failing (or passing) is a regression. */
export const allowedImportFailures: Record<Major, Record<string, string>> = {
  13: { '@typo3/backend/close-current-window.js': 'needs window.opener' },
  14: { '@typo3/backend/close-current-window.js': 'needs window.opener' },
};

/**
 * Settings a FormEngine page adds to `TYPO3.settings`. FormEngine modules read them on import;
 * module pages don't have them in real TYPO3 either.
 */
const formEngineSettings = {
  FormEngine: { formName: 'editform', backPath: '' },
  DateTimePicker: { DateFormat: ['d-m-Y', 'H:i d-m-Y'] },
};

export interface SmokeCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface SmokeResult {
  major: Major;
  typo3: string;
  checks: SmokeCheck[];
}

/** Every non-Contrib ES module of the bundled sysexts, as a bare specifier (from the core import map). */
export function coreModules(major: Major): string[] {
  const { imports } = JSON.parse(readFileSync(join(typo3Dir(major), 'importmap.json'), 'utf8')) as {
    imports: Record<string, string>;
  };
  const publicPrefix = `/_t3/${major}/public/`;
  const modules: string[] = [];
  for (const [specifier, url] of Object.entries(imports)) {
    if (!specifier.endsWith('/') || !url.startsWith(publicPrefix) || url.includes('/Contrib/')) continue;
    const dir = join(typo3Dir(major), 'public', url.slice(publicPrefix.length));
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      const file = relative(dir, join(entry.parentPath, entry.name)).split('\\').join('/');
      if (entry.isFile() && file.endsWith('.js') && !file.startsWith('Contrib/')) modules.push(specifier + file);
    }
  }
  return modules.sort();
}

/**
 * Runs browser code given as source text: it is not part of the Node program (no DOM types) and
 * imports bare specifiers that only the page's import map resolves.
 */
function inPage<T>(page: Page, body: string, args: Record<string, unknown> = {}): Promise<T> {
  const parameters = Object.keys(args).join(', ');
  const values = Object.values(args)
    .map((value) => JSON.stringify(value))
    .join(', ');
  return page.evaluate(`(async (${parameters}) => { ${body} })(${values})`) as Promise<T>;
}

/** Import failures that aren't allowed, and allowed failures that no longer fail: both fail the smoke. */
export function importProblems(failures: Record<string, string>, allowed: Record<string, string>): string[] {
  const unexpected = Object.entries(failures).filter(([module]) => !(module in allowed));
  const fixed = Object.keys(allowed).filter((module) => !(module in failures));
  return [
    ...unexpected.map(([module, error]) => `${module}: ${error}`),
    ...fixed.map((module) => `${module} imports now; remove it from allowedImportFailures`),
  ];
}

async function importAll(page: Page, major: Major): Promise<SmokeCheck> {
  const modules = coreModules(major);
  const failures = await inPage<Record<string, string>>(
    page,
    `Object.assign(TYPO3.settings, settings);
    const failed = {};
    for (const module of modules) {
      try {
        await import(module);
      } catch (error) {
        failed[module] = String(error).slice(0, 200);
      }
    }
    return failed;`,
    { modules, settings: formEngineSettings },
  );
  const allowed = allowedImportFailures[major];
  const problems = importProblems(failures, allowed);
  const failed = Object.keys(failures).length;
  return {
    name: 'import-all',
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? `${modules.length - failed} of ${modules.length} modules, ${failed} allowed failure${failed === 1 ? '' : 's'}`
        : problems.join('\n'),
  };
}

/** Runs `step`; a thrown error or a falsy result fails the check. */
async function check(name: string, step: () => Promise<string>): Promise<SmokeCheck> {
  try {
    return { name, ok: true, detail: await step() };
  } catch (error) {
    return { name, ok: false, detail: (error as Error).message ?? String(error) };
  }
}

const timeout = { timeout: 10_000 };

async function runtimeChecks(page: Page, major: Major): Promise<SmokeCheck[]> {
  const checks: SmokeCheck[] = [];
  const { typo3, features } = adapterFor(major).manifest;
  const { virtualLabels } = features;

  checks.push(
    await check('Modal.confirm', async () => {
      await inPage(
        page,
        `const { default: Modal } = await import('@typo3/backend/modal.js');
        const { SeverityEnum } = await import('@typo3/backend/enum/severity.js');
        const modal = Modal.confirm('Smoke confirm', 'Body', SeverityEnum.warning, [
          { text: 'OK', name: 'ok', trigger: (event, modal) => modal.hideModal() },
        ]);
        // 13 ignores hideModal() while Bootstrap's show transition runs
        await new Promise((resolve) => modal.addEventListener('typo3-modal-shown', resolve, { once: true }));`,
      );
      const modal = page.locator('typo3-backend-modal').filter({ hasText: 'Smoke confirm' });
      await modal.locator('button[name="ok"]').click(timeout);
      await modal.waitFor({ state: 'detached', ...timeout });
      return 'opened and closed';
    }),
  );

  checks.push(
    await check('Notification.success', async () => {
      await inPage(
        page,
        `const { default: Notification } = await import('@typo3/backend/notification.js');
        Notification.success('Smoke notification', 'It works');`,
      );
      await page.locator('.alert-success').filter({ hasText: 'Smoke notification' }).waitFor(timeout);
      return 'shown';
    }),
  );

  checks.push(
    await check('<typo3-backend-icon>', async () => {
      await inPage(
        page,
        `await import('@typo3/backend/element/icon-element.js');
        const icon = document.createElement('typo3-backend-icon');
        icon.setAttribute('identifier', 'actions-check');
        icon.setAttribute('size', 'small');
        icon.id = 'tbp-smoke-icon';
        document.body.append(icon);`,
      );
      await page.locator('#tbp-smoke-icon .icon-markup svg').waitFor(timeout);
      return 'rendered through the icons route';
    }),
  );

  checks.push(
    await check('MultiStepWizard', async () => {
      if (!features.multiStepWizard) return `skipped: TYPO3 ${typo3} has no MultiStepWizard`;
      await inPage(
        page,
        `const { default: MultiStepWizard } = await import('@typo3/backend/multi-step-wizard.js');
        const { SeverityEnum } = await import('@typo3/backend/enum/severity.js');
        MultiStepWizard.setup.forceSelection = false;
        for (const step of ['one', 'two', 'three']) {
          const content = document.createElement('p');
          content.textContent = 'Slide ' + step;
          MultiStepWizard.addSlide(step, 'Smoke ' + step, content, SeverityEnum.info, 'Step ' + step);
        }
        MultiStepWizard.show();`,
      );
      const wizard = page.locator('.modal-multi-step-wizard');
      const active = (slide: string) => wizard.locator(`.carousel-item.active[data-bs-slide="${slide}"]`);
      await active('one').waitFor(timeout);
      await wizard.locator('typo3-backend-progress-tracker').waitFor(timeout);
      const next = wizard.locator('button[name="next"]');
      const nextLabel = (await next.textContent())?.trim() ?? '';
      await next.click(timeout);
      await active('two').waitFor(timeout);
      await wizard.locator('button[name="prev"]').click(timeout);
      await active('one').waitFor(timeout);
      await next.click(timeout);
      await active('two').waitFor(timeout);
      await next.click(timeout);
      await active('three').waitFor(timeout);
      await inPage(
        page,
        `const { default: MultiStepWizard } = await import('@typo3/backend/multi-step-wizard.js');
        MultiStepWizard.dismiss();`,
      );
      await wizard.waitFor({ state: 'detached', ...timeout });
      // 13 and 14.0/14.1 read the button labels from TYPO3.lang (top frame label files), later 14 from ~labels/core.wizard
      const expected = await inPage<string>(
        page,
        virtualLabels
          ? `const { default: labels } = await import('~labels/core.wizard');
            return labels.get('wizard.button.next');`
          : `return TYPO3.lang['wizard.button.next'] ?? '';`,
      );
      if (expected === '' || nextLabel !== expected) {
        throw new Error(`"Next" button says "${nextLabel}", expected the label "${expected}"`);
      }
      return `3 slides, Next/Prev, progress tracker, "${nextLabel}" from ${virtualLabels ? '~labels/core.wizard' : 'TYPO3.lang'}`;
    }),
  );

  return checks;
}

async function smokeMajor(browser: Browser, server: PlaygroundServer, major: Major): Promise<SmokeResult> {
  const url = `${server.url}/${major}/typo3/module/web/smoke`;
  const checks: SmokeCheck[] = [];

  // Modules run their side effects for pages they don't belong to, so only import failures count here.
  const importContext = await browser.newContext();
  const importPage = await importContext.newPage();
  await importPage.goto(url, { waitUntil: 'networkidle' });
  checks.push(await importAll(importPage, major));
  await importContext.close();

  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  const response = await page.goto(url, { waitUntil: 'networkidle' });
  if (!response?.ok()) errors.push(`${url} answered ${response?.status()}`);
  checks.push(...(await runtimeChecks(page, major)));
  await page.waitForTimeout(300);
  checks.push({
    name: 'console',
    ok: errors.length === 0,
    detail: errors.length === 0 ? 'clean' : errors.join('\n'),
  });
  await context.close();
  const { typo3 } = adapterFor(major).manifest;
  // The frame and settings come from the catalog; a recording of another tag can explain a red frame check
  const recorded = (JSON.parse(catalogFile(major, 'index.json')) as { typo3: string }).typo3;
  return { major, typo3: recorded === typo3 ? typo3 : `${typo3} (catalog recorded from ${recorded})`, checks };
}

async function frameCheck(browser: Browser, server: PlaygroundServer, major: Major): Promise<SmokeCheck> {
  return check('frame', async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('response', (response) => {
        if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
      });
      await page.goto(`${server.url}/${major}/typo3/module/web/frame`, { waitUntil: 'networkidle' });
      const module = page.frameLocator('iframe[name="list_frame"]');
      try {
        await module.locator('.module[data-module-name="web_frame"]').waitFor(timeout);
        await page.locator('[role="treeitem"]').nth(1).click(timeout);
        await page.waitForURL(`**/${major}/typo3/module/web/frame?id=1`, timeout);
        await page.waitForLoadState('networkidle');
        await module.locator('.module[data-module-name="web_frame"]').waitFor(timeout);
        await module.locator('a.t3js-frame-new').click(timeout);
        await page.locator('typo3-backend-modal .modal-body').waitFor(timeout);
      } catch (error) {
        // The page's own errors usually explain a timeout
        throw new Error([(error as Error).message.split('\n')[0], ...errors].join('; '));
      }
      if (errors.length) throw new Error(errors.join('; '));
      return 'menu, page tree, id routing, module iframe and top-frame modal; console clean';
    } finally {
      await context.close();
    }
  });
}

export async function smoke(majors: Major[]): Promise<SmokeResult[]> {
  const scratch = mkdtempSync(join(tmpdir(), 'tbp-smoke-'));
  try {
    createProject({ target: scratch, recipe: 'module', extension: { vendor: 'tbp', extKey: 'smoke' } });
    const server = await startServer(new Project(scratch), { port: 0, host: '127.0.0.1', dev: false, log: () => {} });
    try {
      const browser = await launchChromium();
      try {
        const results: SmokeResult[] = [];
        for (const major of majors) results.push(await smokeMajor(browser, server, major));
        const frameProject = join(scratch, 'frame');
        createProject({ target: frameProject, recipe: 'module', extension: { vendor: 'tbp', extKey: 'frame' } });
        const framed = await startServer(new Project(frameProject), {
          port: 0,
          host: '127.0.0.1',
          dev: false,
          frame: true,
          log: () => {},
        });
        try {
          for (const result of results) result.checks.push(await frameCheck(browser, framed, result.major));
        } finally {
          await framed.close();
        }
        return results;
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function reportSmoke(results: SmokeResult[]): boolean {
  let green = true;
  for (const result of results) {
    console.log(`TYPO3 ${result.typo3}`);
    for (const { name, ok, detail } of result.checks) {
      if (!ok) green = false;
      const [first, ...rest] = detail.split('\n');
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}: ${first}`);
      for (const line of rest) console.log(`       ${line}`);
    }
  }
  return green;
}
