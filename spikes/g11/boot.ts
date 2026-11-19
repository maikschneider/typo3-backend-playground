// G11 spike: boots a TYPO3 instance with (nearly) every core sysext, styleguide and its frontend demo site, and
// leaves it running; writes url + password (0600) to state-v<major>.json. `node spikes/g11/boot.ts <13|14> [stop]`
import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { corePackages, Instance, repoRoot } from '../../snapshot/instance.ts';

const major = Number(process.argv[2]) as 13 | 14;
const tag = (JSON.parse(readFileSync(join(repoRoot, 'typo3-versions.json'), 'utf8')) as Record<string, string>)[major];
if (!tag) throw new Error(`no pin for ${major}`);
const log = (line: string) => console.log(`[g11 ${major}] ${line}`);
// Sysexts a typical project installs; each one adds backend modules (or their content)
const extra = [
  'adminpanel',
  'belog',
  'beuser',
  'dashboard',
  'felogin',
  'fluid-styled-content',
  'form',
  'impexp',
  'indexed-search',
  'info',
  'linkvalidator',
  'reactions',
  'recycler',
  'redirects',
  'reports',
  'rte-ckeditor',
  'scheduler',
  'seo',
  'setup',
  'tstemplate',
  'webhooks',
  'workspaces',
  ...(major === 13 ? ['viewpage'] : []),
];
for (const name of extra) if (!corePackages.includes(name)) corePackages.push(name);
const instance = new Instance({ major, tag, docker: true, port: 18200 + major, log, name: 'g11' });
if (process.argv[3] === 'stop') {
  instance.stop();
  process.exit(0);
}
if (process.argv[3] === 'serve') {
  // Restart php -S in the stopped container (state file keeps the admin password of the first boot)
  spawnSync('docker', ['start', `probe-g11-${major}`], { stdio: 'inherit' });
  await instance.serve();
  log(`serving again: ${instance.url}`);
  process.exit(0);
}
instance.prepare();
instance.start();
instance.install();
// Demo pages with content for the page module (styleguide's frontend generator)
instance.output(`${instance.typo3} styleguide:generate frontend --create 2>&1 || true`);
instance.output(`${instance.typo3} cache:flush`);
await instance.serve();
const file = join(import.meta.dirname, `state-v${major}.json`);
writeFileSync(file, JSON.stringify({ url: instance.url, password: instance.adminPassword, tag }));
chmodSync(file, 0o600);
log(`ready: ${instance.url}`);
