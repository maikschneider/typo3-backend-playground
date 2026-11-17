// G3 spike: serve a recorded record_edit document through the playground (core assets, import map, settings of a
// module page) with the recorded JavaScriptModuleInstructions, and exercise FormEngine: tabs, required validation,
// change events, save. Usage: node g3-spike.ts <13|14> <table> [save]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChromium } from '../../src/cli/browser.ts';
import { createProject, parseExtensionArgument } from '../../src/cli/new.ts';
import { find, parseHtml, serializeHtml } from '../../src/html-tree.ts';
import { Project } from '../../src/project/project.ts';
import { startServer } from '../../src/server/server.ts';
import { Instance } from '../../snapshot/instance.ts';
import { normalizeNodes, normalizeString } from '../../snapshot/normalize.ts';

const major = Number(process.argv[2]) as 13 | 14;
const table = process.argv[3] ?? 'tx_styleguide_required';
const scratch = import.meta.dirname;
const out = join(scratch, `spike-v${major}`);
mkdirSync(out, { recursive: true });
const projectDir = join(scratch, '.cache', 'spike-project');
if (!existsSync(projectDir)) {
  createProject({ target: projectDir, recipe: 'module', extension: parseExtensionArgument('acme/spike_demo') });
}
const tag = major === 13 ? 'v13.4.39' : 'v14.3.11';
const assets = new Instance({ major, tag, docker: true, port: 0, log: () => {}, name: 'g3' }).assetDirectories();
const context = { major, assets, ownExtensions: [] as string[] };

const raw = readFileSync(join(scratch, `rec-v${major}`, `${table}.html`), 'utf8');
const nodes = parseHtml(raw);
const head = find(nodes, (node) => node.name === 'head');
const body = find(nodes, (node) => node.name === 'body');
if (!head || !body) throw new Error('no head/body');
const handler = find(head.children, (node) => node.name === 'script' && !!node.attributes.get('src')?.includes('java-script-item-handler'));
const handlerText = handler?.children[0]?.type === 'text' ? handler.children[0].value : '';
const instructions = normalizeString(handlerText, context).replace(/\?token=[0-9a-f]+/g, '');
const inline = /Object\.assign\(globalThis, (\{.*\})\);?\s*<\/script>/.exec(raw)?.[1];
if (!inline) throw new Error('no inline settings');
const recordedSettings = (JSON.parse(inline) as { TYPO3: { settings: Record<string, unknown>; lang: Record<string, string> } }).TYPO3;
console.log('recorded lang keys', Object.keys(recordedSettings.lang).length);
const extra = {
  FormEngine: { formName: 'editform' },
  DateConfiguration: recordedSettings.settings.DateConfiguration,
  DateTimePicker: recordedSettings.settings.DateTimePicker,
};
const bodyHtml = serializeHtml(normalizeNodes(body.children, context));

const server = await startServer(new Project(projectDir), { port: 18300 + major, host: '127.0.0.1', dev: false, log: () => {} });
const modulePage = await (await fetch(`${server.url}/${major}/typo3/module/web/spike-demo`)).text();
const page = modulePage
  .replace(/<body>[\s\S]*<\/body>/, () => `<body>\n${bodyHtml}\n<script src="/_t3/${major}/public/core/JavaScript/java-script-item-handler.js" async>${instructions}</script>\n</body>`)
  .replace('</head>', () => `<script>Object.assign(TYPO3.settings, ${JSON.stringify(extra)}); Object.assign(TYPO3.lang, ${JSON.stringify(recordedSettings.lang).replaceAll('<', '\\u003C')});</script>\n</head>`);
writeFileSync(join(out, `${table}.page.html`), page);

const events: string[] = [];
const browser = await launchChromium();
const browserPage = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
browserPage.on('console', (message) => events.push(`console ${message.type()}: ${message.text()}`));
browserPage.on('pageerror', (error) => events.push(`pageerror: ${error.message}`));
browserPage.on('response', (response) => {
  if (response.status() >= 400) events.push(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`);
});
const posted: string[] = [];
await browserPage.route((url) => url.pathname === `/${major}/typo3/record/edit`, async (route) => {
  if (route.request().method() === 'POST') {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<p id="posted">posted</p>' });
  } else {
    await route.fulfill({ status: 200, contentType: 'text/html', body: page });
  }
});
try {
  await browserPage.goto(`${server.url}/${major}/typo3/record/edit`, { waitUntil: 'load' });
  await browserPage.waitForTimeout(4000);
  events.push('--- loaded');
  await browserPage.screenshot({ path: join(out, `${table}-loaded.png`) });
  const result: Record<string, unknown> = {};
  result.formEngineReady = await browserPage.evaluate('typeof TYPO3.FormEngine');
  const tabs = browserPage.locator('[role="tab"]');
  result.tabs = await tabs.count();
  await tabs.nth(1).click();
  result.tab2Active = await browserPage.locator('[role="tabpanel"].active').first().getAttribute('id');
  if (table === 'tx_styleguide_required') {
    await browserPage.evaluate(`window.__changes = []; document.forms.editform.addEventListener('change', (e) => __changes.push('change ' + (e.target.name || e.target.dataset.formengineInputName))); document.addEventListener('t3-formengine-postfieldvalidation', (e) => __changes.push('postvalidation ' + e.detail.isValid))`);
    const input = browserPage.locator('input[data-formengine-input-name$="[input_1]"]').first();
    await input.fill('');
    await input.blur();
    await browserPage.waitForTimeout(300);
    await tabs.nth(0).click();
    result.fieldClasses = await input.evaluate((el) => el.className);
    result.tab2Item = await tabs.nth(1).evaluate((el) => `${el.className} | ${el.closest('.nav-item')?.className}`);
    result.hidden = await browserPage.locator('input[name$="[input_1]"][type="hidden"]').first().inputValue();
    result.changes = await browserPage.evaluate('window.__changes');
    await browserPage.screenshot({ path: join(out, `${table}-invalid.png`) });
    await browserPage.locator('button[name="_savedok"]').first().click();
    await browserPage.waitForTimeout(1500);
    result.modal = await browserPage.locator('.modal-body, typo3-backend-modal').first().textContent().catch(() => null);
    await browserPage.screenshot({ path: join(out, `${table}-save-invalid.png`) });
    // make it valid and save
    await browserPage.keyboard.press('Escape');
    await browserPage.waitForTimeout(500);
    await tabs.nth(1).click();
    await input.fill('valid value');
    await input.blur();
    result.afterFix = await tabs.nth(1).evaluate((el) => el.closest('.nav-item')?.className);
    await browserPage.locator('button[name="_savedok"]').first().click();
    await browserPage.waitForTimeout(2000);
    result.afterSave = await browserPage.locator('#posted').count();
    result.errorsLeft = await browserPage.evaluate(`[...document.querySelectorAll('.has-error')].map((el) => el.dataset.formengineInputName || el.name || el.className).slice(0, 10)`);
    result.modalsOpen = await browserPage.evaluate(`document.querySelectorAll('typo3-backend-modal').length`);
    await browserPage.screenshot({ path: join(out, `${table}-after-save.png`) });
  }
  result.posted = posted.map((body) => decodeURIComponent(body).split('&').filter((p) => p.includes('input_1') || p.startsWith('doSave') || p.startsWith('_save')).join(' '));
  writeFileSync(join(out, `${table}-result.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  writeFileSync(join(out, `${table}-events.log`), events.join('\n'));
  await browser.close();
  await server.close();
}
