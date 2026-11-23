import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
/** What an archive may hold: one major's store and public assets, nothing outside them */
const allowedEntry = /^(?:\.\/)?v\d+(?:\/(?:store|public)(?:\/.*)?)?\/?$/;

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
    for (const archive of archives) {
      const list = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      if (list.status !== 0) throw new Error(`${archive}: not a readable .tar.gz (${list.stderr.trim()})`);
      // Unpacked as is, so nothing may point outside the bundle layout
      const stray = list.stdout
        .split('\n')
        .filter((entry) => entry !== '')
        .find((entry) => !allowedEntry.test(entry) || entry.split('/').includes('..'));
      if (stray !== undefined)
        throw new Error(`${archive}: unexpected entry ${stray} (expected v<major>/store|public)`);
      const unpack = spawnSync('tar', ['-xzf', archive, '-C', dir], { encoding: 'utf8' });
      if (unpack.status !== 0) throw new Error(`${archive}: could not unpack (${unpack.stderr.trim()})`);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return { dir, archives, dispose };
}

/** Writes `replay-v<major>.tar.gz` of `<bundle>/v<major>` to `out` (the layout `openReplayBundle()` reads). */
export function writeReplayArchive(bundle: string, major: number, out: string): string {
  const file = join(out, `replay-v${major}.tar.gz`);
  // COPYFILE_DISABLE: macOS tar would add `._*` metadata files
  const result = spawnSync('tar', ['-czf', file, '-C', bundle, `v${major}`], {
    encoding: 'utf8',
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  if (result.status !== 0) throw new Error(`could not write ${file}: ${result.stderr.trim()}`);
  return file;
}
