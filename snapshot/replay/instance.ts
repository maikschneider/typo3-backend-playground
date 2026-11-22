import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Major } from '../../src/paths.ts';
import { Instance, repoRoot } from '../instance.ts';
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
    core: replayPackages(major),
  });
}

/** Installs the instance, generates the demo content and leaves it ready to record (not yet served). */
export function installReplayInstance(instance: Instance): number[] {
  instance.install();
  // styleguide's frontend generator: pages with content for the page modules
  instance.output(`${instance.typo3} styleguide:generate frontend --create`);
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
  return [Number(root[0]), ...children.map(Number), Number(tca[0])];
}

/**
 * SHA-1 per table without volatile tables and columns; compare before and after a walk. Take the first one after
 * the recorder has logged in: the first backend login creates the default dashboard (`be_dashboards`).
 */
export function checksum(instance: Instance): Record<string, string> {
  const script = join(repoRoot, 'snapshot/replay/checksum.php');
  const json = JSON.stringify(volatile).replace(/'/g, `'\\''`);
  return JSON.parse(instance.output(`${instance.php} ${script} '${json}'`)) as Record<string, string>;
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
