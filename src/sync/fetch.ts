import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { repositoryUrl, sparsePaths } from './config.ts';

/** Runs git without a shell or pipes, so a failing step can't hide behind a zero exit code. */
export function git(args: string[], cwd?: string): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed (exit ${result.status}):\n${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

function tagsAtHead(dir: string): string[] {
  return git(['tag', '--points-at', 'HEAD'], dir).split('\n').filter(Boolean);
}

/** Tags pointing at a checkout's HEAD plus its branch; empty for a detached HEAD without a tag. */
export function checkoutRef(dir: string): string[] {
  const refs = tagsAtHead(dir);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], dir);
  if (branch !== 'HEAD') refs.push(branch);
  return refs;
}

/**
 * Partial clone of one tag or branch (PLAN.md 2.1): no blobs outside the sparse set are downloaded.
 * Cached under `<cacheRoot>/typo3-<ref>`; an existing checkout of the same tag is reused, a branch is
 * always cloned fresh.
 */
export function fetchRef(ref: string, cacheRoot: string, extraPaths: readonly string[] = []): string {
  const dir = join(cacheRoot, `typo3-${ref}`);
  const paths = [...sparsePaths, ...extraPaths];
  if (existsSync(join(dir, '.git')) && tagsAtHead(dir).includes(ref)) {
    git(['sparse-checkout', 'set', ...paths], dir);
    return dir;
  }
  rmSync(dir, { recursive: true, force: true });
  git(['clone', '--depth', '1', '--filter=blob:none', '--sparse', '--branch', ref, repositoryUrl, dir]);
  git(['sparse-checkout', 'set', ...paths], dir);
  return dir;
}
