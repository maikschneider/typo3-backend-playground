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

/** Tag of a TYPO3 checkout's HEAD, or null if HEAD is not exactly a tag. */
export function checkoutTag(dir: string): string | null {
  try {
    return git(['describe', '--tags', '--exact-match', 'HEAD'], dir);
  } catch {
    return null;
  }
}

/**
 * Partial clone of one tag (PLAN.md 2.1): no blobs outside the sparse set are downloaded.
 * Cached under `<cacheRoot>/typo3-<tag>`; an existing checkout of the same tag is reused.
 */
export function fetchTag(tag: string, cacheRoot: string): string {
  const dir = join(cacheRoot, `typo3-${tag}`);
  if (existsSync(join(dir, '.git')) && checkoutTag(dir) === tag) {
    git(['sparse-checkout', 'set', ...sparsePaths], dir);
    return dir;
  }
  rmSync(dir, { recursive: true, force: true });
  git(['clone', '--depth', '1', '--filter=blob:none', '--sparse', '--branch', tag, repositoryUrl, dir]);
  git(['sparse-checkout', 'set', ...sparsePaths], dir);
  return dir;
}
