import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { packageRoot } from '../src/paths.ts';

/**
 * `npm run docs:shots`: the README and website screenshots in `docs/assets/`, taken with the built CLI from fresh
 * recipe projects and `examples/showcase`. Run it after a TYPO3 sync to refresh them.
 *
 *   npm run docs:shots                 playground screenshots; copies the real TYPO3 one if a port test left it
 *   npm run docs:shots -- --port-test  also runs the port test for TYPO3 14 (`--docker`) for the real screenshot
 */

const { values } = parseArgs({ options: { 'port-test': { type: 'boolean', default: false } } });
const cli = join(packageRoot, 'dist/cli/index.js');
const assets = join(packageRoot, 'docs/assets');
const work = join(packageRoot, '.cache/docs-shots');

function run(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed in ${cwd} (exit ${result.status})`);
  }
}

interface Shot {
  recipe: string;
  extKey: string;
  module: string;
  clicks?: string[];
  wait?: string;
  /** `docs/assets/<name>-v<major>.png` per major */
  assets: Record<number, string>;
}

const shots: Shot[] = [
  {
    recipe: 'wizard',
    extKey: 'wizard_demo',
    module: 'web_wizarddemo',
    clicks: ['#open-wizard'],
    wait: '.modal-multi-step-wizard .carousel-item.active[data-bs-slide="name"]',
    assets: { 13: 'hero-wizard-v13.png', 14: 'hero-wizard-v14.png' },
  },
  {
    recipe: 'module',
    extKey: 'module_demo',
    module: 'web_moduledemo',
    assets: { 14: 'module-v14.png' },
  },
  {
    recipe: 'module',
    extKey: 'module_demo',
    module: 'web_moduledemo',
    clicks: ['a.t3js-module-demo-new'],
    wait: 'typo3-backend-modal .modal-body input[type="text"]',
    assets: { 13: 'modal-v13.png' },
  },
  {
    recipe: 'ajax-action',
    extKey: 'warmup_demo',
    module: 'web_warmupdemo',
    clicks: ['tr[data-site="main"] button'],
    wait: 'typo3-notification-message',
    assets: { 14: 'ajax-action-v14.png' },
  },
  {
    recipe: 'lit-element',
    extKey: 'lit_element_demo',
    module: 'web_litelementdemo',
    clicks: ['#lit-element-demo-item-2'],
    wait: 'lit-element-demo-checklist typo3-backend-progress-bar[value="2"]',
    assets: { 13: 'lit-element-v13.png' },
  },
  {
    recipe: 'formengine-element',
    extKey: 'rating_demo',
    module: 'web_ratingdemo',
    clicks: ['#rating-demo-new', 'rating-demo-stars button[data-value="4"]'],
    wait: 'rating-demo-stars button.btn-primary[data-value="4"]',
    assets: { 14: 'formengine-element-v14.png' },
  },
];

rmSync(work, { recursive: true, force: true });
mkdirSync(assets, { recursive: true });

for (const [index, shot] of shots.entries()) {
  const project = join(work, `${index}-${shot.recipe}`);
  run('node', [cli, 'new', project, '--recipe', shot.recipe, '--ext', `acme/${shot.extKey}`], packageRoot);
  const majors = Object.keys(shot.assets);
  const args = [cli, 'shot', shot.module, '--frame', '--typo3', majors.join(','), '--out', 'shots'];
  for (const click of shot.clicks ?? []) args.push('--click', click);
  if (shot.wait) args.push('--wait', shot.wait);
  run('node', args, project);
  for (const [major, name] of Object.entries(shot.assets)) {
    copyFileSync(join(project, 'shots', `${shot.module}-frame-v${major}.png`), join(assets, name));
  }
}

const showcase = join(work, 'showcase');
run(
  'node',
  [cli, 'shot', '--scenario', 'plan-an-event', '--typo3', '14', '--out', showcase],
  join(packageRoot, 'examples/showcase'),
);
copyFileSync(join(showcase, 'plan-an-event-v14-02.png'), join(assets, 'tour-v14.png'));

if (values['port-test']) run('npm', ['run', 'port-test', '--', '14', '--docker', '--recipes', 'module'], packageRoot);
const real = join(packageRoot, '.cache/port-test/v14-results/module-v14.png');
if (existsSync(real)) {
  copyFileSync(real, join(assets, 'port-test-real-v14.png'));
} else {
  console.warn(`No ${real}: kept docs/assets/port-test-real-v14.png (run with --port-test to refresh it).`);
}
console.log(`Screenshots in ${assets}`);
