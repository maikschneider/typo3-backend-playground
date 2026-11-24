import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Major } from '../../src/paths.ts';
import { Instance, repoRoot } from '../instance.ts';
import { servedRoot } from './normalize.ts';
import { pageTitles, replayPackages, volatile } from './profile.ts';

/**
 * The replay recording instance (PLAN.md 13.2): the catalog's `Instance` with the demo profile, styleguide's TCA
 * and frontend demo trees, an empty `sys_log`, and the walk plan's page uids.
 */
export interface ReplayState {
  url: string;
  /** Admin password of this instance only (the state file is 0600 and below `.cache/`) */
  password: string;
  tag: string;
  pages: number[];
}

export const stateFile = (major: Major) => join(repoRoot, '.cache', 'replay', `state-v${major}.json`);

export function pinnedTag(major: Major): string {
  const tag = (JSON.parse(readFileSync(join(repoRoot, 'typo3-versions.json'), 'utf8')) as Record<string, string>)[
    major
  ];
  if (!tag) throw new Error(`typo3-versions.json has no pin for ${major}`);
  return tag;
}

export function replayInstance(major: Major, docker: boolean, log: (line: string) => void): Instance {
  return new Instance({
    major,
    tag: pinnedTag(major),
    docker,
    port: 18300 + major,
    log,
    name: 'replay',
    containerDir: servedRoot,
    ...replayPackageOptions(major),
  });
}

/**
 * What the replay instance installs: the demo profile and no contract fixture (a visitor would take its module,
 * `web_tbpfixture`, for one of TYPO3's).
 */
export function replayPackageOptions(major: Major): {
  core: string[];
  packages: { repository: string; names: string[] };
} {
  return { core: replayPackages(major), packages: { repository: '', names: [] } };
}

/** Files of a recorded store that mention the contract fixture: a store recorded before the fixture was dropped. */
export function fixtureTraces(store: string): string[] {
  const bodies = join(store, 'bodies');
  if (!existsSync(bodies)) return [];
  return readdirSync(bodies)
    .filter((file) => /tbp_?fixture|tbp-fixture/.test(readFileSync(join(bodies, file), 'latin1')))
    .sort();
}

/** Installs the instance, generates the demo content and leaves it ready to record (not yet served). */
export function installReplayInstance(instance: Instance): number[] {
  instance.install();
  // styleguide's frontend generator: pages with content for the page modules
  instance.output(`${instance.typo3} styleguide:generate frontend --create`);
  // The curated site (D13-2): a website beside the test fixtures, so the homepage demo shows real content
  const demo = join(repoRoot, 'snapshot', 'replay', 'demo');
  instance.output(
    `${instance.php} ${join(repoRoot, 'snapshot', 'replay', 'demo.php')} ${join(demo, 'site.json')} ${join(demo, 'images')}`,
  );
  instance.output(`${instance.typo3} cache:flush`);
  clearLog(instance);
  return demoPages(instance);
}

/** The toolbar's system information badge counts `sys_log` entries: record with an empty log. */
export function clearLog(instance: Instance): void {
  sql(instance, 'DELETE FROM sys_log');
}

/** Uids of the walk plan's pages (see `pageTitles`). */
export function demoPages(instance: Instance): number[] {
  const root = sql(
    instance,
    `SELECT uid FROM pages WHERE pid = 0 AND deleted = 0 AND title = '${pageTitles.frontendRoot}'`,
  );
  const tca = sql(
    instance,
    `SELECT uid FROM pages WHERE deleted = 0 AND sys_language_uid = 0 AND title = '${pageTitles.tca}'`,
  );
  if (root.length !== 1 || tca.length !== 1) {
    throw new Error(
      `demo pages not found: '${pageTitles.frontendRoot}' ${root.length}×, '${pageTitles.tca}' ${tca.length}×`,
    );
  }
  const children = sql(
    instance,
    `SELECT uid FROM pages WHERE pid = ${root[0]} AND deleted = 0 AND sys_language_uid = 0 ORDER BY sorting LIMIT 5`,
  );
  const curated = [pageTitles.curatedRoot, ...pageTitles.curated].map((title) => {
    const uids = sql(
      instance,
      `SELECT uid FROM pages WHERE deleted = 0 AND sys_language_uid = 0 AND title = '${title.replaceAll("'", "''")}'`,
    );
    if (uids.length !== 1) throw new Error(`curated page '${title}' found ${uids.length}×`);
    return Number(uids[0]);
  });
  return [Number(root[0]), ...children.map(Number), Number(tca[0]), ...curated];
}

/**
 * SHA-1 per table without volatile tables and columns; compare before and after a walk. Take the first one after
 * the recorder has logged in: the first backend login creates the default dashboard (`be_dashboards`).
 */
export function checksum(instance: Instance, keep = false): Record<string, string> {
  return JSON.parse(instance.output(checksumCommand(instance, keep ? 'keep' : ''))) as Record<string, string>;
}

/** Changed rows and columns of `tables` since the last `checksum(instance, true)`, for the report. */
export function describeChanges(instance: Instance, tables: readonly string[]): string {
  return instance.output(checksumCommand(instance, `diff ${tables.join(' ')}`)).trim();
}

function checksumCommand(instance: Instance, args: string): string {
  const script = join(repoRoot, 'snapshot/replay/checksum.php');
  const json = JSON.stringify(volatile).replace(/'/g, `'\\''`);
  return `${instance.php} ${script} '${json}' ${args}`.trimEnd();
}

/**
 * The admin's stored settings (`be_users.uc`, and `user_settings` where the column exists): core keeps module state
 * there (search box, sorting, chosen function), so a later step would change what an earlier document looks like.
 * `boot.ts` saves them before the first login (`var/replay-user-settings.json`); the recorder writes them back
 * before every step, so each document is recorded as on a first visit.
 */
export function saveUserSettings(instance: Instance): void {
  // base64: serialized `uc` isn't always valid UTF-8 for json_encode
  instance.output(
    `${instance.php} -r '$p=new PDO("sqlite:".glob("var/sqlite/*.sqlite")[0]);` +
      `$u=$p->query("SELECT * FROM be_users WHERE admin = 1 ORDER BY uid LIMIT 1")->fetch(PDO::FETCH_ASSOC);` +
      `if(!$u){fwrite(STDERR,"no admin");exit(1);}` +
      `file_put_contents("var/replay-user-settings.json",json_encode(array_map(fn($v)=>$v===null?null:base64_encode((string)$v),$u)));'`,
  );
}

export function restoreUserSettings(instance: Instance): void {
  instance.output(
    `${instance.php} -r '$p=new PDO("sqlite:".glob("var/sqlite/*.sqlite")[0]);` +
      `$u=array_map(fn($v)=>$v===null?null:base64_decode($v),json_decode(file_get_contents("var/replay-user-settings.json"),true));` +
      `foreach(["uc","user_settings"] as $c){if(array_key_exists($c,$u)){$s=$p->prepare("UPDATE be_users SET $c = ? WHERE uid = ?");$s->execute([$u[$c],$u["uid"]]);}}'`,
  );
}

/** Tables whose checksum changed. */
export function changedTables(before: Record<string, string>, after: Record<string, string>): string[] {
  const tables = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...tables].filter((table) => before[table] !== after[table]).sort();
}

export function writeState(major: Major, state: ReplayState): void {
  const file = stateFile(major);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
  chmodSync(file, 0o600);
}

export function readState(major: Major): ReplayState {
  return JSON.parse(readFileSync(stateFile(major), 'utf8')) as ReplayState;
}

/** One column of a query against the instance's SQLite database (values as strings). */
function sql(instance: Instance, query: string): string[] {
  const php = `$p=new PDO("sqlite:".glob("var/sqlite/*.sqlite")[0]);echo json_encode($p->query(getenv("Q"))->fetchAll(PDO::FETCH_COLUMN));`;
  const quoted = query.replace(/'/g, `'\\''`);
  const out = instance.output(`Q='${quoted}' ${instance.php} -r '${php}'`);
  return (JSON.parse(out) as unknown[]).map(String);
}
