import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Major, packageRoot } from '../paths.ts';

/**
 * `tbp catalog`: search and print the recordings of real TYPO3 in `catalog/vNN/` (PLAN.md 5, 6.1).
 * Fragments are listed in each version's `index.json`, written by the snapshot job.
 */

export interface CatalogFragment {
  id: string;
  kind: string;
  file: string;
  title?: string;
}

export interface CatalogIndex {
  typo3: string;
  fragments: CatalogFragment[];
}

export function catalogIndex(major: Major): CatalogIndex {
  const file = join(packageRoot, 'catalog', `v${major}`, 'index.json');
  if (!existsSync(file)) throw new Error(`No catalog for TYPO3 ${major} (${file})`);
  return JSON.parse(readFileSync(file, 'utf8')) as CatalogIndex;
}

/** Fragments whose id, kind or title contains every word of the query (case-insensitive). */
export function searchCatalog(query: string, major: Major): CatalogFragment[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return catalogIndex(major).fragments.filter((fragment) => {
    const text = `${fragment.id} ${fragment.kind} ${fragment.title ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function showFragment(id: string, major: Major): { fragment: CatalogFragment; content: string } | null {
  const fragment = catalogIndex(major).fragments.find((candidate) => candidate.id === id);
  if (!fragment) return null;
  return { fragment, content: readFileSync(join(packageRoot, 'catalog', `v${major}`, fragment.file), 'utf8') };
}

export function reportCatalog(options: { query: string; show: string | null; majors: Major[] }): number {
  if (options.show !== null) {
    let found = false;
    for (const major of options.majors) {
      const result = showFragment(options.show, major);
      if (!result) continue;
      found = true;
      const { fragment } = result;
      console.log(
        `<!-- TYPO3 ${catalogIndex(major).typo3}: ${fragment.id} (${fragment.kind}${fragment.title ? `, "${fragment.title}"` : ''}) -->`,
      );
      console.log(result.content.trimEnd());
    }
    if (!found) {
      console.error(
        `No fragment "${options.show}" for TYPO3 ${options.majors.join(', ')}. Search with: tbp catalog <words>`,
      );
      return 1;
    }
    return 0;
  }
  for (const major of options.majors) {
    const fragments = searchCatalog(options.query, major);
    console.log(`TYPO3 ${catalogIndex(major).typo3}: ${fragments.length} fragment(s)`);
    for (const fragment of fragments) console.log(`  ${fragment.id}${fragment.title ? `  "${fragment.title}"` : ''}`);
  }
  return 0;
}
