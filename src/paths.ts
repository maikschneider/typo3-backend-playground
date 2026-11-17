import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Package root: `src/` (dev, run from TS) and `dist/` (built) sit at the same depth. */
export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const majors = [13, 14] as const;
export type Major = (typeof majors)[number];

export function isMajor(value: number): value is Major {
  return (majors as readonly number[]).includes(value);
}

/** Built core assets of one TYPO3 major (`npm run sync <major>`). */
export function typo3Dir(major: Major): string {
  return join(packageRoot, 'dist', 'typo3', `v${major}`);
}

export function parseMajors(value: string): Major[] {
  return value.split(',').map((part) => {
    const major = Number(part.trim());
    if (!isMajor(major)) {
      throw new Error(`Unsupported TYPO3 version "${part}", use ${majors.join(' or ')}`);
    }
    return major;
  });
}
