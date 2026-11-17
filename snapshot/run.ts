import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isMajor } from '../src/paths.ts';
import { crawl } from './crawl.ts';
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
    else if (readFileSync(path, 'utf8') !== content) differences.push(`changed: ${file}`);
  }
  return differences.sort();
}

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}
