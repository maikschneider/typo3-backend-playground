import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isMajor } from '../../src/paths.ts';
import { readAssetsManifest, readManifest } from '../../src/replay/manifest.ts';
import { repoRoot } from '../instance.ts';
import { replayPublicDir } from './assets.ts';

/**
 * Puts a recording's store and the synced assets of its tag side by side, as `serve --replay` (and later the
 * archives, P13e) read them: `<out>/v<major>/store/` and `<out>/v<major>/public/`. Refuses a store whose content
 * changed or assets of another tag.
 *
 * `node snapshot/replay/bundle.ts <13|14>… [--out .cache/replay-bundle]` (`npm run replay:bundle -- 13 14`)
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string', default: join(repoRoot, '.cache', 'replay-bundle') } },
});
const majors = positionals.map(Number);
if (majors.length === 0 || !majors.every(isMajor)) {
  console.error('usage: node snapshot/replay/bundle.ts <13|14>… [--out dir]');
  process.exit(2);
}
for (const major of majors) {
  const store = join(repoRoot, '.cache', 'replay', `rec-v${major}`, 'store');
  const manifest = readManifest(store);
  readAssetsManifest(replayPublicDir(major), major, manifest.tag);
  const target = join(values.out, `v${major}`);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  cpSync(store, join(target, 'store'), { recursive: true });
  cpSync(replayPublicDir(major), join(target, 'public'), { recursive: true });
  console.log(`replay bundle TYPO3 ${manifest.tag}: ${manifest.entries} entries → ${relative(process.cwd(), target)}`);
}
