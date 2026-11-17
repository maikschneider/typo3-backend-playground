import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isMajor, packageRoot, typo3Dir } from '../src/paths.ts';
import { git } from '../src/sync/fetch.ts';
import { compareTags, parseTag } from './sync-bot.ts';

/**
 * Releases (`.github/workflows/release.yml` and the publish path of `sync.yml`, PLAN.md 1.1 and 1.3).
 * The version lives in the release tag `vX.Y.Z`, not in git: the release checkout sets `version` and
 * the `typo3` pin map in `package.json`, publishes with dist-tag `latest`, then pushes the tag.
 *
 *   npm run release -- gate                         D4: may the bot publish what's on HEAD?
 *   npm run release -- publish --bump minor --dry-run   next version, pins, `npm pack --dry-run`
 *   npm run release -- publish --bump patch --bot   the bot's patch release; fails unless D4 allows it
 */

export const botEmail = '41898282+github-actions[bot]@users.noreply.github.com';

export type Bump = 'patch' | 'minor' | 'major';

export interface Commit {
  sha: string;
  email: string;
  subject: string;
}

export interface Decision {
  publish: boolean;
  reason: string;
}

/** Newest `vX.Y.Z` release tag, or null before the first release. */
export function newestReleaseTag(tags: string[]): string | null {
  return (
    tags
      .filter((tag) => parseTag(tag) !== null)
      .sort(compareTags)
      .at(-1) ?? null
  );
}

export function nextVersion(lastTag: string | null, bump: Bump): string {
  const [major, minor, patch] = parseTag(lastTag ?? 'v0.0.0') as [number, number, number];
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * D4: the bot may publish a TYPO3 patch sync only when every commit since the last release tag is a bot
 * commit. Anything else (a human commit, a merge, no release yet) needs a manual release with approval.
 */
export function d4(lastTag: string | null, commits: Commit[]): Decision {
  if (lastTag === null) {
    return { publish: false, reason: 'No release tag yet: the first release is a manual release.yml run.' };
  }
  if (commits.length === 0) return { publish: false, reason: `Nothing to release since ${lastTag}.` };
  const human = commits.filter((commit) => commit.email !== botEmail);
  if (human.length > 0) {
    const list = human.map((commit) => `  ${commit.sha.slice(0, 7)} ${commit.subject} <${commit.email}>`).join('\n');
    return {
      publish: false,
      reason: `${human.length} of ${commits.length} commits since ${lastTag} are not bot commits, so this needs a manual release (release.yml):\n${list}`,
    };
  }
  return { publish: true, reason: `All ${commits.length} commits since ${lastTag} are bot commits.` };
}

/** Release tags reachable from HEAD. */
export function releaseTags(cwd = packageRoot): string[] {
  return git(['tag', '--merged', 'HEAD', '--list', 'v*'], cwd).split('\n').filter(Boolean);
}

export function commitsSince(lastTag: string | null, cwd = packageRoot): Commit[] {
  const range = lastTag === null ? 'HEAD' : `${lastTag}..HEAD`;
  return git(['log', '--format=%H%x1f%ae%x1f%s', range], cwd)
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha = '', email = '', subject = ''] = line.split('\x1f');
      return { sha, email, subject };
    });
}

export function gate(cwd = packageRoot): Decision {
  const lastTag = newestReleaseTag(releaseTags(cwd));
  return d4(lastTag, commitsSince(lastTag, cwd));
}

/** PLAN.md 1.3: a release ships the catalog recorded from the pinned versions only. */
export function catalogMismatches(pins: Record<string, string>, root = packageRoot): string[] {
  return Object.entries(pins).flatMap(([major, pin]) => {
    const file = join(root, 'catalog', `v${major}`, 'index.json');
    let recorded: string | null = null;
    try {
      recorded = (JSON.parse(readFileSync(file, 'utf8')) as { typo3?: string }).typo3 ?? null;
    } catch {
      // reported below
    }
    return recorded === pin.replace(/^v/, '')
      ? []
      : [`catalog/v${major} holds ${recorded ?? 'nothing'}, the pin is ${pin}: run \`npm run snapshot -- ${major}\``];
  });
}

/** `package.json#typo3`: the TYPO3 version per major, read from the synced assets that get packed. */
function typo3Versions(): Record<string, string> {
  const pins = JSON.parse(readFileSync(join(packageRoot, 'typo3-versions.json'), 'utf8')) as Record<string, string>;
  const mismatches = catalogMismatches(pins);
  if (mismatches.length > 0) throw new Error(mismatches.join('\n'));
  const versions: Record<string, string> = {};
  for (const [key, pin] of Object.entries(pins)) {
    const major = Number(key);
    if (!isMajor(major)) throw new Error(`typo3-versions.json: unsupported major ${key}`);
    const manifestFile = join(typo3Dir(major), 'manifest.json');
    let manifest: { typo3: string; tag: string };
    try {
      manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    } catch {
      throw new Error(`${manifestFile} is missing: run \`npm run sync ${Object.keys(pins).join(' ')}\` first`);
    }
    if (manifest.tag !== pin) {
      throw new Error(`dist/typo3/v${major} holds ${manifest.tag}, the pin is ${pin}: run \`npm run sync ${major}\``);
    }
    versions[key] = manifest.typo3;
  }
  return versions;
}

function run(command: string, args: string[]): void {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: packageRoot, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status})`);
}

function publish(bump: Bump, bot: boolean, dryRun: boolean): void {
  const lastTag = newestReleaseTag(releaseTags());
  if (bot) {
    const decision = d4(lastTag, commitsSince(lastTag));
    console.log(decision.reason);
    if (!decision.publish) throw new Error('D4: the bot may not publish this.');
  }

  const packageFile = join(packageRoot, 'package.json');
  const original = readFileSync(packageFile, 'utf8');
  const pkg = JSON.parse(original) as Record<string, unknown>;
  if (!dryRun) {
    if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Publishing runs in GitHub Actions only.');
    if (pkg.private === true) {
      throw new Error('package.json is "private": true. Removing it is the first-release PR, after Maik OKs it.');
    }
  }

  const version = nextVersion(lastTag, bump);
  const typo3 = typo3Versions();
  console.log(`Release ${version} (last: ${lastTag ?? 'none'}), TYPO3 ${Object.values(typo3).join(', ')}`);
  writeFileSync(packageFile, `${JSON.stringify({ ...pkg, version, typo3 }, null, 2)}\n`);

  if (dryRun) {
    try {
      run('npm', ['pack', '--dry-run']);
    } finally {
      writeFileSync(packageFile, original);
    }
    console.log(`\nDry run: nothing published or tagged, package.json restored.`);
    return;
  }

  const tag = `v${version}`;
  run('npm', ['publish', '--tag', 'latest']);
  run('git', ['tag', '--annotate', tag, '--message', `Release ${version}`]);
  run('git', ['push', 'origin', `refs/tags/${tag}`]);
  const pins = Object.values(typo3).join(', ');
  run('gh', ['release', 'create', tag, '--verify-tag', '--generate-notes', '--notes', `TYPO3 ${pins}`]);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { bump: { type: 'string' }, bot: { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
  });
  const [command] = positionals;
  try {
    if (command === 'gate') {
      const decision = gate();
      console.log(decision.reason);
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `publish=${decision.publish}\n`);
    } else if (command === 'publish') {
      const bump = values.bump;
      if (bump !== 'patch' && bump !== 'minor' && bump !== 'major') throw new Error('--bump patch|minor|major');
      if (values.bot && bump !== 'patch') throw new Error('The bot only publishes patch releases.');
      publish(bump, values.bot ?? false, values['dry-run'] ?? false);
    } else {
      throw new Error('Usage: npm run release -- gate | publish --bump patch|minor|major [--bot] [--dry-run]');
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
