import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Major } from '../paths.ts';

/**
 * Manifests of a replay recording (PLAN.md 13.3 step 10, 13.5): the store's `manifest.json` (what was recorded, from
 * what, a content hash over `index.json` and every body) and the public assets' `manifest.json` (tag, packages).
 * Read by `serve --replay`, `export --replay` and the recorder's check; written by `snapshot/replay/`.
 */
export interface Manifest {
  /** Store layout version: bump when `index.json` or the key function changes meaning */
  schema: 1;
  major: Major;
  /** TYPO3 tag of the recording instance, `v14.3.11` */
  tag: string;
  /** `typo3/cms-core` commit the instance installed */
  commit: string;
  /** typo3/cms-* packages of the demo profile */
  packages: readonly string[];
  /** Walk steps and how many opened */
  steps: { total: number; opened: number };
  entries: number;
  /** Bytes of all body files */
  bytes: number;
  /** SHA-256 over `index.json` and the bodies (name + content, sorted by name) */
  contentHash: string;
}

export const storeSchema = 1;

export function contentHash(storeDir: string): string {
  const hash = createHash('sha256').update(readFileSync(join(storeDir, 'index.json')));
  for (const file of readdirSync(join(storeDir, 'bodies')).sort()) {
    hash.update(`\n${file}\n`).update(readFileSync(join(storeDir, 'bodies', file)));
  }
  return hash.digest('hex');
}

/** Reads and checks a store's manifest: schema known, content unchanged since it was written. */
export function readManifest(storeDir: string): Manifest {
  const manifest = JSON.parse(readFileSync(join(storeDir, 'manifest.json'), 'utf8')) as Manifest;
  if (manifest.schema !== storeSchema) throw new Error(`store schema ${manifest.schema}, expected ${storeSchema}`);
  const actual = contentHash(storeDir);
  if (actual !== manifest.contentHash) throw new Error(`store content changed since recording (${storeDir})`);
  return manifest;
}

/** `manifest.json` of the public assets (`npm run sync:replay`). */
export interface AssetsManifest {
  schema: 1;
  major: Major;
  tag: string;
  /** Commit of the TYPO3 checkout */
  commit: string;
  /** `_assets/` directory → Composer package */
  packages: Record<string, string>;
  bytes: number;
}

/** The assets manifest in `dir`, refused when it was built from another tag than the store it serves. */
export function readAssetsManifest(dir: string, major: Major, tag: string): AssetsManifest {
  const file = join(dir, 'manifest.json');
  if (!existsSync(file)) {
    throw new Error(`no replay assets for TYPO3 ${major} in ${dir}: run \`npm run sync:replay -- ${major}\``);
  }
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as AssetsManifest;
  if (manifest.schema !== 1 || manifest.tag !== tag) {
    throw new Error(
      `replay assets of TYPO3 ${major} are ${manifest.tag}, the store is ${tag}: run \`npm run sync:replay -- ${major}\``,
    );
  }
  return manifest;
}
