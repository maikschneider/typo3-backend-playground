import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/**
 * A replay bundle as `--replay` takes it (PLAN.md 13.4): a directory in the bundle layout (`v<major>/{store,public}`),
 * one archive `replay-v<major>.tar.gz` (what the snapshot workflow uploads), or a directory holding such archives (the
 * downloaded artifacts side by side). Archives are unpacked with the system `tar` into a temporary directory that
 * `dispose()` removes.
 */
export interface ReplayBundle {
  dir: string;
  /** The archives it was unpacked from (empty for a bundle directory) */
  archives: string[];
  dispose: () => void;
}

const archiveName = /^replay-v\d+\.tar\.gz$/;
/** What `replay-v<major>.tar.gz` may hold: that major's store and public assets, nothing outside them */
const allowedEntry = (major: string) => new RegExp(`^(?:\\./)?v${major}(?:/(?:store|public)(?:/.*)?)?/?$`);

/** `tar` with its own error: a missing binary gives no stderr, and GNU tar reads `C:\…` as a remote host */
function tar(args: string[], archive: string): string {
  const result = spawnSync('tar', [...args, basename(archive)], {
    cwd: dirname(archive),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(`${archive}: could not run tar (${result.error.message})`);
  if (result.status !== 0) throw new Error(`${archive}: tar failed (${(result.stderr ?? '').trim()})`);
  return result.stdout;
}

/**
 * Names alone don't show a symlink or hardlink, and an unpacked link would let serve or export read any file of the
 * machine: after unpacking, everything must be a plain file or directory.
 */
function assertPlain(dir: string, archive: string): void {
  // Its own walk: `readdirSync({ recursive })` descends into a directory symlink (`store/root -> /`)
  const pending = [dir];
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      const stat = lstatSync(path);
      const relative = path.slice(dir.length + 1);
      if (stat.isDirectory()) pending.push(path);
      else if (!stat.isFile()) throw new Error(`${archive}: ${relative} is not a plain file (links are refused)`);
      else if (stat.nlink > 1) throw new Error(`${archive}: ${relative} is a hard link (links are refused)`);
    }
  }
}

export function openReplayBundle(path: string): ReplayBundle {
  if (!existsSync(path)) throw new Error(`--replay ${path}: not found`);
  let archives: string[] = [];
  if (statSync(path).isFile()) {
    if (!/\.(?:tar\.gz|tgz)$/.test(path))
      throw new Error(`--replay ${path}: expected a directory or a .tar.gz archive`);
    archives = [path];
  } else if (!readdirSync(path).some((name) => /^v\d+$/.test(name))) {
    archives = readdirSync(path)
      .filter((name) => archiveName.test(name))
      .sort()
      .map((name) => join(path, name));
  }
  if (archives.length === 0) return { dir: path, archives: [], dispose: () => {} };

  const dir = mkdtempSync(join(tmpdir(), 'tbp-replay-'));
  const dispose = () => rmSync(dir, { recursive: true, force: true });
  try {
    const seen = new Set<string>();
    for (const archive of archives) {
      const major = /replay-v(\d+)\.t(?:ar\.)?gz$/.exec(basename(archive))?.[1] ?? '\\d+';
      if (seen.has(major)) throw new Error(`two archives of TYPO3 ${major}: ${archives.join(', ')}`);
      seen.add(major);
      const allowed = allowedEntry(major);
      // Unpacked as is, so nothing may point outside the bundle layout
      const stray = tar(['-tzf'], archive)
        .split('\n')
        .filter((entry) => entry !== '')
        .find((entry) => !allowed.test(entry) || entry.split(/[\\/]/).includes('..'));
      if (stray !== undefined)
        throw new Error(`${archive}: unexpected entry ${stray} (expected v<major>/store|public)`);
      // Both tars open the archive (relative to cwd) before changing to -C
      tar(['-C', dir, '-xzf'], archive);
    }
    assertPlain(dir, archives.join(', '));
  } catch (error) {
    dispose();
    throw error;
  }
  return { dir, archives, dispose };
}

/** Writes `replay-v<major>.tar.gz` of `<bundle>/v<major>` to `out` (the layout `openReplayBundle()` reads). */
export function writeReplayArchive(bundle: string, major: number, out: string): string {
  const file = join(out, `replay-v${major}.tar.gz`);
  // macOS bsdtar: COPYFILE_DISABLE drops `._*` files, the flags its xattr headers (GNU tar warns on each)
  const mac = process.platform === 'darwin' ? ['--no-xattrs', '--no-mac-metadata'] : [];
  const result = spawnSync('tar', [...mac, '-czf', file, '-C', bundle, `v${major}`], {
    encoding: 'utf8',
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  if (result.error) throw new Error(`could not run tar: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`could not write ${file}: ${(result.stderr ?? '').trim()}`);
  return file;
}
