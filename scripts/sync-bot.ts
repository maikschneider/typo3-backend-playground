import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isMajor, type Major, packageRoot } from '../src/paths.ts';
import { repositoryUrl } from '../src/sync/config.ts';
import { git } from '../src/sync/fetch.ts';

/**
 * The sync bot (`.github/workflows/sync.yml`, PLAN.md 1.3 and 8 phase 2): pins the newest patch tag
 * of every major in `typo3-versions.json` (or one given `--tag`), syncs it, builds and smoke-tests,
 * then commits the pin with `--commit`. `--snapshot` also records the new versions into `catalog/`
 * (snapshot/run.ts; `--docker` without PHP on the host), so pin and catalog land in one commit (PLAN.md 1.3).
 * On any failure the pin file and the catalog are restored. Never publishes.
 *
 *   npm run sync:bot                        newest tags; leaves the new pin uncommitted
 *   npm run sync:bot -- --tag v14.3.10 --dry-run   older tags only with --dry-run; restores the pin
 *   npm run sync:bot -- --snapshot --commit what the workflow runs
 */

const pinFile = join(packageRoot, 'typo3-versions.json');

type Version = [number, number, number];

export function parseTag(tag: string): Version | null {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function compareTags(a: string, b: string): number {
  const [left, right] = [parseTag(a), parseTag(b)];
  if (left === null || right === null) throw new Error(`Not a release tag: ${left === null ? a : b}`);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/** Newest `vX.Y.Z` tag of a major; pre-releases and other refs are ignored. */
export function newestTag(tags: string[], major: Major): string | null {
  const releases = tags.filter((tag) => parseTag(tag)?.[0] === major).sort(compareTags);
  return releases.at(-1) ?? null;
}

function remoteTags(): string[] {
  return git(['ls-remote', '--tags', '--refs', repositoryUrl])
    .split('\n')
    .map((line) => line.replace(/^.*\trefs\/tags\//, ''));
}

/** Majors whose pin changes, and to which tag. */
export function plan(
  pins: Record<string, string>,
  tags: string[],
  requested: string | undefined,
  dryRun: boolean,
): Map<Major, string> {
  const changes = new Map<Major, string>();
  if (requested) {
    const major = parseTag(requested)?.[0] ?? Number.NaN;
    if (!isMajor(major) || pins[major] === undefined) {
      throw new Error(`--tag ${requested}: expected vX.Y.Z of a pinned major (${Object.keys(pins).join(', ')})`);
    }
    if (!tags.includes(requested)) throw new Error(`--tag ${requested}: no such tag in ${repositoryUrl}`);
    const pin = pins[major] as string;
    if (compareTags(requested, pin) < 0 && !dryRun) {
      throw new Error(`--tag ${requested} is older than the pin ${pin}; only a --dry-run may test an older tag`);
    }
    if (requested !== pin) changes.set(major, requested);
    return changes;
  }
  for (const [key, pin] of Object.entries(pins)) {
    const major = Number(key);
    if (!isMajor(major)) throw new Error(`typo3-versions.json: unsupported major ${key}`);
    const newest = newestTag(tags, major);
    if (newest !== null && compareTags(newest, pin) > 0) changes.set(major, newest);
  }
  return changes;
}

function run(command: string, args: string[]): void {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: packageRoot, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status})`);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      'dry-run': { type: 'boolean' },
      commit: { type: 'boolean' },
      snapshot: { type: 'boolean' },
      docker: { type: 'boolean' },
    },
  });
  const dryRun = values['dry-run'] ?? false;
  if (dryRun && values.commit) {
    console.error('--dry-run and --commit exclude each other');
    process.exit(2);
  }

  const original = readFileSync(pinFile, 'utf8');
  const pins = JSON.parse(original) as Record<string, string>;
  const changes = plan(pins, remoteTags(), values.tag || undefined, dryRun);
  if (changes.size === 0) {
    console.log(`Nothing to sync, pins are current: ${JSON.stringify(pins)}`);
    process.exit(0);
  }

  const majors = [...changes.keys()];
  const summary = majors.map((major) => `${pins[major]} → ${changes.get(major)}`).join(', ');
  console.log(`Pinning ${summary}`);
  for (const [major, tag] of changes) pins[major] = tag;
  writeFileSync(pinFile, `${JSON.stringify(pins, null, 2)}\n`);

  const restore = () => {
    writeFileSync(pinFile, original);
    if (values.snapshot) {
      run('git', ['reset', '--quiet', '--', 'catalog']);
      run('git', ['checkout', 'HEAD', '--', 'catalog']);
      run('git', ['clean', '-d', '--force', '--quiet', '--', 'catalog']);
    }
  };
  try {
    run('npm', ['run', 'sync', ...majors.map(String)]);
    run('npm', ['run', 'smoke', '--', '--typo3', majors.join(',')]);
    if (values.snapshot) {
      for (const major of majors)
        run('npm', ['run', 'snapshot', '--', String(major), ...(values.docker ? ['--docker'] : [])]);
    }
  } catch (error) {
    restore();
    console.error(`\nSync failed, pin and catalog restored: ${(error as Error).message}`);
    process.exit(1);
  }

  run('git', ['--no-pager', 'diff', '--', 'typo3-versions.json']);
  if (values.snapshot) {
    run('git', ['add', '--intent-to-add', '--', 'catalog']);
    run('git', ['--no-pager', 'diff', '--stat', '--', 'catalog']);
  }
  if (dryRun) {
    restore();
    const tags = majors.map((major) => changes.get(major)).join(', ');
    console.log(`\nDry run: pin restored. dist/typo3 still holds ${tags}; \`npm run sync\` rebuilds the pinned tags.`);
  } else if (values.commit) {
    const versions = majors.map((major) => changes.get(major)?.replace(/^v/, '')).join(', ');
    const paths = ['typo3-versions.json', ...(values.snapshot ? ['catalog'] : [])];
    run('git', ['add', '--all', '--', ...paths]);
    run('git', ['commit', '--message', `chore(sync): pin TYPO3 ${versions}`, '--', ...paths]);
  }
}
