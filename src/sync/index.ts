import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isMajor, type Major, packageRoot, typo3Dir } from '../paths.ts';
import { composeImportMap } from '../project/importmap.ts';
import { findLabelDomains, labelModule } from '../project/label-domains.ts';
import { readPhpConfig } from '../project/php-config.ts';
import { readXlf } from '../project/xlf.ts';
import { minimumTags, prune, sysexts } from './config.ts';
import { checkoutRef, fetchRef, git } from './fetch.ts';
import { thirdPartyNotices } from './notices.ts';

/**
 * Builds `dist/typo3/v<major>` from the pinned tag (PLAN.md section 2):
 * public assets, TS sources, import map, label modules, `TYPO3.lang` JSON, third-party notices and a manifest.
 */

export interface Manifest {
  /** Version without the `v` (`14.3.11`), or the branch name (`main`). */
  typo3: string;
  /** Tag or branch the assets were built from. */
  tag: string;
  sourceSha: string | null;
  sysexts: string[];
  /** What adapters and the smoke key on instead of the major (PLAN.md 3.2). */
  features: { virtualLabels: boolean; topWindowUtility: boolean; multiStepWizard: boolean };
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
/** `[major, minor, patch]` of a release tag (`v13.4.20`), null for a branch (`main`). */
function tagVersion(ref: string): [number, number, number] | null {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(ref);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Refuses a tag of another major or older than `minimumTags`; branches (`main`) pass, for the nightly early warning. */
export function assertSupportedRef(major: Major, ref: string): void {
  const version = tagVersion(ref);
  if (version === null) return;
  if (version[0] !== major) {
    throw new Error(`${ref} is not a TYPO3 ${major} tag`);
  }
  const minimum = minimumTags[major];
  const [, minMinor = 0, minPatch = 0] = tagVersion(minimum) ?? [];
  if (version[1] < minMinor || (version[1] === minMinor && version[2] < minPatch)) {
    throw new Error(
      `TYPO3 ${ref} is older than ${minimum}, the oldest supported tag of TYPO3 ${major} (see minimumTags in src/sync/config.ts)`,
    );
  }
}

/**
 * `ref` defaults to the pin. Another tag or a branch (`main` for the nightly early warning, PLAN.md 7)
 * builds the major's slot from that ref instead; the pin itself is never changed here.
 */
export async function sync(major: Major, source: string, ref: string = pinnedTag(major)): Promise<Manifest> {
  assertSupportedRef(major, ref);
  let sourceSha: string | null = null;
  if (existsSync(join(source, '.git'))) {
    const actual = checkoutRef(source);
    if (!actual.includes(ref)) {
      throw new Error(`${source} is at ${actual.join(', ') || 'a detached HEAD'}, but ${ref} was requested`);
    }
    sourceSha = git(['rev-parse', 'HEAD'], source);
  }
  // License gate G7 runs first, so a rejected library leaves the previous build in place.
  const notices = await thirdPartyNotices(source, ref);

  const out = typo3Dir(major);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  for (const ext of sysexts) {
    const from = join(sysextDir(source, ext), 'Resources/Public');
    const rules = prune.filter((rule) => rule.ext === ext);
    const skipped = rules.map((rule) => join(from, rule.path));
    const kept = rules.flatMap((rule) => (rule.keep ?? []).map((path) => join(from, path)));
    cpSync(from, join(out, 'public', ext), {
      recursive: true,
      filter: (path) =>
        kept.some((keep) => keep === path || keep.startsWith(`${path}/`)) ||
        !skipped.some((skip) => path === skip || path.startsWith(`${skip}/`)),
    });
  }
  cpSync(join(source, 'Build/Sources/TypeScript'), join(out, 'sources'), { recursive: true });
  cpSync(join(source, 'LICENSE.txt'), join(out, 'LICENSE.txt'));
  writeFileSync(join(out, 'THIRD-PARTY-NOTICES.md'), notices);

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
    typo3: ref.replace(/^v/, ''),
    tag: ref,
    sourceSha,
    sysexts: [...sysexts],
    features: {
      virtualLabels,
      topWindowUtility: existsSync(join(out, 'public/core/JavaScript/utility/top-window.js')),
      // Removed in 15.0 without a replacement (Breaking-109998-RemovedJQuery.rst)
      multiStepWizard: existsSync(join(out, 'public/backend/JavaScript/multi-step-wizard.js')),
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
    options: { source: { type: 'string' }, ref: { type: 'string' } },
  });
  const majorsToSync = positionals.map(Number);
  if (
    majorsToSync.length === 0 ||
    !majorsToSync.every(isMajor) ||
    ((values.source || values.ref) && majorsToSync.length > 1)
  ) {
    console.error(
      'Usage: node src/sync/index.ts <13|14>… [--ref <tag|branch>] [--source <typo3-checkout-at-that-ref>]',
    );
    process.exit(2);
  }
  for (const major of majorsToSync) {
    const ref = values.ref ?? pinnedTag(major);
    assertSupportedRef(major, ref);
    const source = values.source ?? fetchRef(ref, join(packageRoot, '.cache'));
    const manifest = await sync(major, source, ref);
    console.log(`synced TYPO3 ${manifest.typo3} from ${source} → ${relative(process.cwd(), typo3Dir(major))}`);
  }
}
