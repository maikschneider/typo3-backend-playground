// G3 spike against a running instance (boot.ts): record raw record_edit documents and the requests/console of the
// edit form in the real frame while switching tabs, clearing a required field and saving.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChromium } from '../../src/cli/browser.ts';
import { get, login } from '../../snapshot/crawl.ts';

const major = Number(process.argv[2]);
const state = JSON.parse(readFileSync(join(import.meta.dirname, `state-v${major}.json`), 'utf8'));
const out = join(import.meta.dirname, `rec-v${major}`);
mkdirSync(out, { recursive: true });
const browser = await launchChromium();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await context.newPage();
await login(page, state);
const headers = { referer: `${state.url}/typo3/main`, 'sec-fetch-dest': 'iframe' };
const list = major === 13 ? 'web_list' : 'records';
const listLink = await page.evaluate(
  `JSON.parse(document.querySelector('[data-modules-information]').getAttribute('data-modules-information'))[${JSON.stringify(list)}].link`,
);
const listHtml = await (await context.request.get(`${state.url}${listLink}&id=172`, { headers })).text();
const token = /record\/edit\?token=([0-9a-f]+)/.exec(listHtml)?.[1];
if (!token) throw new Error('no record_edit token');
const editUrl = (table: string) =>
  `/typo3/record/edit?token=${token}&edit%5B${table}%5D%5B${state.records[table].uid}%5D=edit`;
for (const table of Object.keys(state.records)) {
  writeFileSync(join(out, `${table}.html`), await get(context.request, state.url, editUrl(table), 'iframe'));
}

const events: string[] = [];
page.on('request', (request) => {
  if (!/\.(js|css|svg|woff2?|png|gif|ico)(\?|$)/.test(request.url())) events.push(`${request.method()} ${request.url()}`);
});
page.on('console', (message) => events.push(`console ${message.type()}: ${message.text()}`));
page.on('pageerror', (error) => events.push(`pageerror: ${error.message}`));
await page.evaluate(`TYPO3.Backend.ContentContainer.setUrl(${JSON.stringify(state.url + editUrl('tx_styleguide_required'))})`);
const frame = page.frameLocator('iframe[name="list_frame"]');
await frame.locator('form[name="editform"]').waitFor({ state: 'attached', timeout: 30_000 });
await page.waitForLoadState('networkidle');
events.push('--- loaded');
await page.screenshot({ path: join(out, 'required-loaded.png') });
const tabs = frame.locator('[role="tab"]');
events.push(`tabs: ${await tabs.count()}`);
await tabs.nth(1).click();
events.push('--- tab 2');
const input = frame.locator('input[data-formengine-input-name$="[input_1]"]').first();
await input.fill('');
await input.blur();
await page.waitForTimeout(500);
events.push('--- cleared input_1');
await tabs.nth(0).click();
events.push(`tab 2 classes: ${await tabs.nth(1).getAttribute('class')}; field: ${await input.evaluate((el) => el.closest('.form-group, .formengine-field-item')?.className + ' | ' + el.className)}`);
await page.screenshot({ path: join(out, 'required-cleared.png') });
await frame.locator('button[name="_savedok"]').first().click();
await page.waitForTimeout(2000);
events.push('--- save clicked');
await page.screenshot({ path: join(out, 'required-save.png') });
writeFileSync(join(out, 'events.log'), events.join('\n'));
const editFrame = page.frames().find((f) => f.url().includes('record/edit'));
writeFileSync(
  join(out, 'settings.json'),
  JSON.stringify(await editFrame?.evaluate('JSON.parse(JSON.stringify({settings: TYPO3.settings, lang: TYPO3.lang}))'), null, 2),
);
await browser.close();
