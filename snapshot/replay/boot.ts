import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import type { Major } from '../../src/paths.ts';
import {
  checksum,
  installReplayInstance,
  pinnedTag,
  readState,
  replayInstance,
  saveUserSettings,
  writeState,
} from './instance.ts';

/**
 * Boots the replay recording instance (PLAN.md 13.2) and leaves it running for the recorder:
 * `node snapshot/replay/boot.ts <13|14> [--docker]`; `… serve --docker` restarts a stopped local container, `… stop
 * --docker` removes it. The state (URL, admin password, page uids) goes to `.cache/replay/state-v<major>.json` (0600).
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { docker: { type: 'boolean', default: false } },
});
const major = Number(positionals[0]) as Major;
if (major !== 13 && major !== 14) throw new Error('usage: boot.ts <13|14> [serve|stop] [--docker]');
const log = (line: string) => console.log(`[replay ${major}] ${line}`);
const instance = replayInstance(major, values.docker, log);
// Without Docker (CI) `php -S` runs detached on the host and ends with the runner; nothing to stop or restart here
if ((positionals[1] === 'stop' || positionals[1] === 'serve') && !values.docker) {
  throw new Error(`'${positionals[1]}' manages the local container: add --docker`);
}

if (positionals[1] === 'stop') {
  instance.stop();
} else if (positionals[1] === 'serve') {
  spawnSync('docker', ['start', `probe-replay-${major}`], { stdio: 'inherit' });
  await instance.serve();
  log(`serving again: ${readState(major).url}`);
} else {
  instance.prepare();
  instance.start();
  const pages = installReplayInstance(instance);
  // The admin's settings before anyone logged in: the recorder restores them before every step
  saveUserSettings(instance);
  await instance.serve();
  writeState(major, { url: instance.url, password: instance.adminPassword, tag: pinnedTag(major), pages });
  log(
    `ready: ${instance.url}, pages ${pages.join(', ')}, ${Object.keys(checksum(instance)).length} tables checksummed`,
  );
}
