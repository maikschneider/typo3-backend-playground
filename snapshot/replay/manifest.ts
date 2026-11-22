import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Major } from '../../src/paths.ts';
import type { Instance } from '../instance.ts';

/**
 * `manifest.json` of a replay store (PLAN.md 13.3 step 10): what was recorded, from what, and a content hash over
 * `index.json` and every body, so `export --replay` can refuse a store of another tag (13.4) and an archive can be
 * checked after download.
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

/** The `typo3/cms-core` source commit from the instance's `composer.lock`. */
export function coreCommit(instance: Instance): string {
  const lock = JSON.parse(readFileSync(join(instance.dir, 'composer.lock'), 'utf8')) as {
    packages: { name: string; source?: { reference?: string }; dist?: { reference?: string } }[];
  };
  const core = lock.packages.find((entry) => entry.name === 'typo3/cms-core');
  const commit = core?.source?.reference ?? core?.dist?.reference;
  if (!commit) throw new Error('composer.lock has no typo3/cms-core reference');
  return commit;
}

export function writeManifest(
  storeDir: string,
  manifest: Omit<Manifest, 'schema' | 'bytes' | 'contentHash'>,
): Manifest {
  const bytes = readdirSync(join(storeDir, 'bodies')).reduce(
    (sum, file) => sum + readFileSync(join(storeDir, 'bodies', file)).length,
    0,
  );
  const full: Manifest = { schema: storeSchema, ...manifest, bytes, contentHash: contentHash(storeDir) };
  writeFileSync(join(storeDir, 'manifest.json'), `${JSON.stringify(full, null, 2)}\n`);
  return full;
}

/** Reads and checks a store's manifest: schema known, content unchanged since it was written. */
export function readManifest(storeDir: string): Manifest {
  const manifest = JSON.parse(readFileSync(join(storeDir, 'manifest.json'), 'utf8')) as Manifest;
  if (manifest.schema !== storeSchema) throw new Error(`store schema ${manifest.schema}, expected ${storeSchema}`);
  const actual = contentHash(storeDir);
  if (actual !== manifest.contentHash) throw new Error(`store content changed since recording (${storeDir})`);
  return manifest;
}
