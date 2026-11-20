// G12 spike: quick probe of one built site. node spikes/g12/probe.ts <dispatch|sw> [path]
import { join } from 'node:path';
import { launchChromium } from '../../src/cli/browser.ts';
import { serveStatic } from '../../src/export/static-server.ts';

const mode = process.argv[2] ?? 'dispatch';
const path = process.argv[3] ?? '14/';
const server = await serveStatic(join(import.meta.dirname, '..', '..', '.cache', 'g12', mode, 'demo'), '/demo/', {
  port: 0,
  host: '127.0.0.1',
});
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('console', (message) => {
  if (['error', 'warning'].includes(message.type())) console.log(`console.${message.type()}: ${message.text().slice(0, 300)} @ ${message.location().url.slice(0, 160)}`);
});
page.on('pageerror', (error) => console.log(`pageerror: ${error.message.slice(0, 300)}`));
page.on('requestfailed', (request) => console.log(`failed: ${request.url().slice(0, 200)} ${request.failure()?.errorText}`));
page.on('response', (response) => {
  if (response.status() >= 400) console.log(`${response.status()}: ${response.url().slice(0, 200)}`);
});
await page.goto(`${server.url}/demo/${path}`);
await page.waitForTimeout(6000);
for (const frame of page.frames()) console.log(`frame: ${frame.url().slice(0, 200)}`);
console.log(
  'menu entries',
  await page.locator('[data-modulemenu-identifier]').count(),
  'tree items',
  await page.locator('[role="treeitem"]').count(),
);
await page.screenshot({ path: join(import.meta.dirname, '..', '..', '.cache', 'g12', `probe-${mode}.png`) });
await browser.close();
await server.close();
