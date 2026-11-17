import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isMajor } from '../src/paths.ts';
import { crawl, type EditFormRecord } from './crawl.ts';
import { Instance, repoRoot } from './instance.ts';
import { normalizeUniqueIds, stringifyJson } from './normalize.ts';

/**
 * Snapshot job entry point (PLAN.md 5.1): boots the pinned TYPO3 instance, crawls it and writes
 * `catalog/vNN/`. `--verify` compares against the committed catalog instead and fails on any difference.
 *
 *   node snapshot/run.ts <13|14> [--docker] [--verify] [--port <n>]
 */

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    docker: { type: 'boolean', default: false },
    verify: { type: 'boolean', default: false },
    port: { type: 'string' },
  },
});
const major = Number(positionals[0]);
if (!isMajor(major)) {
  console.error('Usage: node snapshot/run.ts <13|14> [--docker] [--verify] [--port <n>]');
  process.exit(2);
}
const pins = JSON.parse(readFileSync(join(repoRoot, 'typo3-versions.json'), 'utf8')) as Record<string, string>;
const tag = pins[String(major)];
if (!tag) throw new Error(`No pin for TYPO3 ${major} in typo3-versions.json`);

const log = (line: string) => console.log(`[snapshot ${major}] ${line}`);
const seconds = (since: number) => `${Math.round((Date.now() - since) / 1000)} s`;
/**
 * Recorded edit forms (PLAN.md 5.3): the compose fixture (new and edit document, its record created here) and the
 * styleguide records with the field types compose doesn't build (catalog lookups).
 */
const editForms = [
  { name: 'fixture', table: 'tx_tbpfixture_item', create: true },
  { name: 'elements-basic', table: 'tx_styleguide_elements_basic', create: false },
  { name: 'elements-select', table: 'tx_styleguide_elements_select', create: false },
];
const instance = new Instance({
  major,
  tag,
  docker: values.docker,
  port: Number(values.port ?? 18000 + major),
  log,
});

const started = Date.now();
let exitCode = 0;
try {
  instance.prepare();
  instance.start();
  instance.install();
  log(`instance ready after ${seconds(started)}`);
  await instance.serve();
  const crawlStarted = Date.now();
  const { files, fragments } = await crawl({
    url: instance.url,
    password: instance.adminPassword,
    normalize: { major, assets: instance.assetDirectories(), ownExtensions: ['tbp_fixture'] },
    log,
    editForms: editForms.map(({ name, table, create }) => {
      const record = JSON.parse(
        instance.output(`${instance.typo3} tbp-fixture:record ${table}${create ? ' --create' : ''}`),
      ) as { uid: number | null; tca: EditFormRecord['tca'] };
      if (record.uid === null) throw new Error(`No ${table} record to record the edit form of`);
      return { name, table, uid: record.uid, tca: record.tca, documents: create };
    }),
  });
  log(`crawled ${fragments.length} fragments in ${seconds(crawlStarted)}`);
  for (const [file, content] of files) files.set(file, normalizeUniqueIds(content, new Date(started), new Date()));
  files.set(
    'index.json',
    stringifyJson({ typo3: tag.replace(/^v/, ''), fragments: fragments.sort((a, b) => a.id.localeCompare(b.id)) }),
  );

  const target = join(repoRoot, 'catalog', `v${major}`);
  if (values.verify) {
    const differences = compare(target, files);
    if (differences.length > 0) {
      log(`catalog/v${major} differs from this run:\n  ${differences.join('\n  ')}`);
      exitCode = 1;
    } else {
      log(`catalog/v${major} is identical to this run`);
    }
  } else {
    rmSync(target, { recursive: true, force: true });
    for (const [file, content] of files) {
      mkdirSync(dirname(join(target, file)), { recursive: true });
      writeFileSync(join(target, file), content);
    }
    log(`wrote ${files.size} files to catalog/v${major}`);
  }
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  exitCode = 1;
} finally {
  instance.stop();
  log(`total ${seconds(started)}`);
}
process.exit(exitCode);

/** Files that are new, missing or changed compared with the committed catalog. */
function compare(target: string, files: Map<string, string>): string[] {
  const existing = existsSync(target) ? listFiles(target).map((file) => relative(target, file)) : [];
  const differences: string[] = [];
  for (const file of existing) {
    if (!files.has(file)) differences.push(`missing in this run: ${file}`);
  }
  for (const [file, content] of files) {
    const path = join(target, file);
    if (!existsSync(path)) differences.push(`new: ${file}`);
    else if (readFileSync(path, 'utf8') !== content)
      differences.push(`changed: ${file}${firstDifference(readFileSync(path, 'utf8'), content)}`);
  }
  return differences.sort();
}

/** The first line that differs, so a flaky recording can be traced from a CI log. */
function firstDifference(committed: string, recorded: string): string {
  const a = committed.split('\n');
  const b = recorded.split('\n');
  const line = a.findIndex((text, index) => text !== b[index]);
  const at = line === -1 ? a.length : line;
  const short = (text: string | undefined) => (text ?? '(end of file)').trim().slice(0, 200);
  return ` (line ${at + 1}: committed ${short(a[at])} | recorded ${short(b[at])})`;
}

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}
