import { requestKey } from '../../src/replay/key.ts';
import type { StoreEntry } from '../../src/replay/source.ts';

/**
 * Link closure (PLAN.md 13.7): every root-relative `/typo3/` URL in an attribute of a stored HTML document, checked
 * against the store. The export answers an open one "Not in this demo" (a read) or "Not saved in this demo" (a write);
 * the report keeps the number visible per module and route, it doesn't fail on it.
 */

export interface ModuleClosure {
  links: number;
  closed: number;
  open: number;
}

export interface LinkClosure {
  documents: number;
  /** Distinct backend URLs per document, summed over the documents */
  links: number;
  closed: number;
  open: number;
  modules: Record<string, ModuleClosure>;
  /** Open links per route (path below `/typo3`), most first */
  routes: [string, number][];
}

/**
 * Double-quoted attribute values that are root-relative backend URLs (what core's Fluid writes), not `action` (a form
 * posts there) and not `/typo3/ajax/` (AJAX, not a link a visitor follows). URLs core puts into JSON or builds at
 * runtime aren't seen: the share is a rough measure, not a bound.
 */
const attribute = /\s(?!action=)[\w:-]+="(\/typo3\/[^"]*)"/g;

const decode = (value: string) =>
  value.replace(/&(amp|quot|#0?39|lt|gt);/g, (_match, name: string) =>
    name === 'amp' ? '&' : name === 'quot' ? '"' : name === 'lt' ? '<' : name === 'gt' ? '>' : "'",
  );

/** The module a step key belongs to: `web_layout@id=192`, `web_ts → /typo3/…` and `records` name their module first */
export const moduleOf = (step: string) => step.split(/[@\s]/)[0] ?? step;

export function linkClosure(entries: StoreEntry[], body: (entry: StoreEntry) => string): LinkClosure {
  const keys = new Set(entries.map((entry) => entry.key));
  const result: LinkClosure = { documents: 0, links: 0, closed: 0, open: 0, modules: {}, routes: [] };
  const routes = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.file || entry.status !== 200 || !entry.type.includes('html') || !entry.key.startsWith('GET ')) continue;
    if (entry.url.startsWith('/typo3/ajax/')) continue;
    result.documents++;
    const module = moduleOf(entry.step);
    const counts = result.modules[module] ?? { links: 0, closed: 0, open: 0 };
    result.modules[module] = counts;
    // One link once per document: a list repeats the same edit link per row
    const seen = new Set<string>();
    for (const match of body(entry).matchAll(attribute)) {
      const url = new URL(decode(match[1] ?? ''), 'http://recording');
      if (url.pathname.startsWith('/typo3/ajax/')) continue;
      const key = requestKey('GET', url.pathname, url.search, '', '');
      if (seen.has(key)) continue;
      seen.add(key);
      counts.links++;
      result.links++;
      if (keys.has(key)) {
        counts.closed++;
        result.closed++;
      } else {
        counts.open++;
        result.open++;
        const route = url.pathname.slice('/typo3'.length);
        routes.set(route, (routes.get(route) ?? 0) + 1);
      }
    }
  }
  result.routes = [...routes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return result;
}
