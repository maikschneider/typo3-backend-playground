import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isMajor, type Major, packageRoot, typo3Dir } from '../paths.ts';
import { composeImportMap } from '../project/importmap.ts';
import { findLabelDomains, labelModule } from '../project/label-domains.ts';
import { readPhpConfig } from '../project/php-config.ts';
import { readXlf } from '../project/xlf.ts';
import { prune, sysexts } from './config.ts';
import { checkoutTag, fetchTag, git } from './fetch.ts';

/**
 * Builds `dist/typo3/v<major>` from the pinned tag (PLAN.md section 2):
 * public assets, TS sources, import map, label modules, `TYPO3.lang` JSON and a manifest.
 */

export interface Manifest {
  typo3: string;
  tag: string;
  sourceSha: string | null;
  sysexts: string[];
  features: { virtualLabels: boolean; topWindowUtility: boolean };
  /** Label files the real backend's top frame puts into `TYPO3.lang` (`BackendController`). */
  topFrameLabelFiles: string[];
}

export function pinnedTag(major: Major): string {
  const pins = JSON.parse(readFileSync(join(packageRoot, 'typo3-versions.json'), 'utf8')) as Record<string, string>;
  const tag = pins[String(major)];
  if (tag === undefined) {
    throw new Error(`typo3-versions.json has no pin for TYPO3 ${major}`);
  }
  return tag;
}

function sysextDir(source: string, ext: string): string {
  return join(source, 'typo3', 'sysext', ext);
}

function topFrameLabelFiles(source: string): string[] {
  const controller = readFileSync(
    join(sysextDir(source, 'backend'), 'Classes/Controller/BackendController.php'),
    'utf8',
  );
  const files = [...controller.matchAll(/addInlineLanguageLabelFile\(\s*'(EXT:[^']+)'/g)].map(
    (match) => match[1] ?? '',
  );
  if (files.length === 0) {
    throw new Error('BackendController.php: no addInlineLanguageLabelFile() calls found');
  }
  return files;
}

/** Default-language `.xlf` files below `dir` (translations like `de.locallang.xlf` are skipped). */
function xlfFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.xlf') && !/^[a-z]{2}([_-][A-Za-z]{2,3})?\./.test(entry.name),
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}
export async function sync(major: Major, source: string): Promise<Manifest> {
  const tag = pinnedTag(major);
  let sourceSha: string | null = null;
  if (existsSync(join(source, '.git'))) {
    const actual = checkoutTag(source);
    if (actual !== tag) {
      throw new Error(`${source} is at ${actual ?? 'no tag'}, but typo3-versions.json pins ${tag}`);
    }
    sourceSha = git(['rev-parse', 'HEAD'], source);
  }

  const out = typo3Dir(major);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  for (const ext of sysexts) {
    const from = join(sysextDir(source, ext), 'Resources/Public');
    const skipped = prune.filter((rule) => rule.ext === ext).map((rule) => join(from, rule.path));
    cpSync(from, join(out, 'public', ext), {
      recursive: true,
      filter: (path) => !skipped.some((skip) => path === skip || path.startsWith(`${skip}/`)),
    });
  }
  cpSync(join(source, 'Build/Sources/TypeScript'), join(out, 'sources'), { recursive: true });
  cpSync(join(source, 'LICENSE.txt'), join(out, 'LICENSE.txt'));

  const prefix = `/_t3/${major}/`;
  let virtualLabels = false;
  const importMap = composeImportMap(
    await Promise.all(
      sysexts.map(async (ext) => {
        const file = join(sysextDir(source, ext), 'Configuration/JavaScriptModules.php');
        return { extKey: ext, file, config: await readPhpConfig(file) };
      }),
    ),
    {
      publicUrl: (ext) => ((sysexts as readonly string[]).includes(ext) ? `${prefix}public/${ext}/` : null),
      virtual: (name) => {
        if (name !== 'labels/') return null;
        virtualLabels = true;
        return `${prefix}labels/`;
      },
    },
  );
  writeFileSync(join(out, 'importmap.json'), `${JSON.stringify(importMap, null, 2)}\n`);

  for (const ext of sysexts) {
    const extDir = sysextDir(source, ext);
    if (virtualLabels) {
      for (const [domain, file] of findLabelDomains(extDir, ext)) {
        writeOut(join(out, 'labels', `${domain}.js`), `${labelModule(readXlf(join(extDir, file)))}\n`);
      }
    }
    const languageDir = join(extDir, 'Resources/Private/Language');
    for (const file of xlfFiles(languageDir)) {
      const target = join(out, 'lang', ext, relative(languageDir, file).replace(/\.xlf$/, '.json'));
      writeOut(target, `${JSON.stringify(readXlf(file))}\n`);
    }
  }

  const manifest: Manifest = {
    typo3: tag.replace(/^v/, ''),
    tag,
    sourceSha,
    sysexts: [...sysexts],
    features: {
      virtualLabels,
      topWindowUtility: existsSync(join(out, 'public/core/JavaScript/utility/top-window.js')),
    },
    topFrameLabelFiles: topFrameLabelFiles(source),
  };
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function writeOut(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { source: { type: 'string' } },
  });
  const majorsToSync = positionals.map(Number);
  if (majorsToSync.length === 0 || !majorsToSync.every(isMajor) || (values.source && majorsToSync.length > 1)) {
    console.error('Usage: node src/sync/index.ts <13|14>… [--source <typo3-checkout-at-the-pinned-tag>]');
    process.exit(2);
  }
  for (const major of majorsToSync) {
    const source = values.source ?? fetchTag(pinnedTag(major), join(packageRoot, '.cache'));
    const manifest = await sync(major, source);
    console.log(`synced TYPO3 ${manifest.typo3} from ${source} → ${relative(process.cwd(), typo3Dir(major))}`);
  }
}
