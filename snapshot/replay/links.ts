import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import type { StoreEntry } from '../../src/replay/source.ts';
import { repoRoot } from '../instance.ts';
import { linkClosure } from './closure.ts';

/**
 * The link closure report of a recording (PLAN.md 13.7): `node snapshot/replay/links.ts <13|14> [--dir
 * .cache/replay/rec-v<major>]` prints the totals, the modules with the most open links and the open routes, and
 * writes `link-closure.json` next to the store. A report, not a gate: open links answer "Not in this demo".
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { dir: { type: 'string' }, top: { type: 'string', default: '10' } },
});
const major = Number(positionals[0]);
if (major !== 13 && major !== 14) {
  console.error('usage: node snapshot/replay/links.ts <13|14> [--dir .cache/replay/rec-v<major>] [--top 10]');
  process.exit(2);
}
const dir = values.dir ?? join(repoRoot, '.cache', 'replay', `rec-v${major}`);
const store = join(dir, 'store');
const entries = JSON.parse(readFileSync(join(store, 'index.json'), 'utf8')) as StoreEntry[];
const report = linkClosure(entries, (entry) => readFileSync(join(store, 'bodies', entry.file ?? ''), 'utf8'));
const top = Number(values.top);
const share = (part: number, whole: number) => (whole === 0 ? '–' : `${((part / whole) * 100).toFixed(0)} %`);

console.log(
  `TYPO3 ${major}: ${report.closed}/${report.links} distinct backend URLs per document (${report.documents} documents) lead to a recorded answer (${share(report.closed, report.links)}); the export answers the other ${report.open} "Not in this demo" (or "Not saved" for writes like /record/commit)`,
);
const modules = Object.entries(report.modules)
  .filter(([, counts]) => counts.open > 0)
  .sort((a, b) => b[1].open - a[1].open || a[0].localeCompare(b[0]));
console.log(`  modules with open links (${modules.length}):`);
for (const [module, counts] of modules.slice(0, top)) {
  console.log(`    ${module}: ${counts.open} open of ${counts.links}`);
}
console.log(`  open routes (${report.routes.length}):`);
for (const [route, count] of report.routes.slice(0, top)) console.log(`    ${count}× ${route}`);
const file = join(dir, 'link-closure.json');
writeFileSync(file, `${JSON.stringify(report, null, 1)}\n`);
console.log(`  → ${relative(process.cwd(), file)}`);
