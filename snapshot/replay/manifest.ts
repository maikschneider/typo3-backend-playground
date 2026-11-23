import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contentHash, type Manifest, storeSchema } from '../../src/replay/manifest.ts';
import type { Instance } from '../instance.ts';

/** Writing a store's manifest (`src/replay/manifest.ts` reads it). */
export { type Manifest, readManifest } from '../../src/replay/manifest.ts';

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
