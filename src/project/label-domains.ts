import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Translation domains (TYPO3 14.0+), mirroring core's `TranslationDomainResolver` and
 * `TranslationDomainMapper::findLabelResourcesInPackage()`:
 * `EXT:backend/Resources/Private/Language/locallang_layout.xlf` → `backend.layout`.
 */

const LABEL_DIRECTORIES = ['Resources/Private/Language/', 'Configuration/Sets/'];

export function upperCamelCaseToSnakeCase(input: string): string {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replaceAll('-', '_');
}

function localeOf(fileName: string): string | null {
  return (fileName.split('.').length > 2 && /^[a-z]{2}([_-][A-z]{2,3})?\./.exec(fileName)?.[0].slice(0, -1)) || null;
}

function withoutExtension(fileName: string): string {
  return fileName.replace(/\.[a-z0-9]+$/i, '');
}

/** `relativePath` is relative to the extension root, e.g. `Resources/Private/Language/locallang.xlf`. */
export function mapFileToDomain(extKey: string, relativePath: string): string {
  let path = relativePath;
  const segments = path.split('/');
  const fileName = segments.pop() ?? '';
  const locale = localeOf(fileName);
  if (locale !== null) {
    path = [...segments, fileName.slice(locale.length + 1)].join('/');
  }
  const set = /Configuration\/Sets\/([^/]+)\/labels\.xlf$/.exec(path);
  if (set?.[1]) {
    return `${extKey}.sets.${upperCamelCaseToSnakeCase(set[1])}`;
  }
  if (path.startsWith('Resources/Private/Language/')) {
    path = path.slice('Resources/Private/Language/'.length);
  }
  const parts = path.split('/');
  const name = withoutExtension(parts.pop() ?? '');
  const resource = parts.map(upperCamelCaseToSnakeCase);
  if (name === 'locallang') {
    resource.push('messages');
  } else if (name.startsWith('locallang_')) {
    resource.push(upperCamelCaseToSnakeCase(name.slice('locallang_'.length)));
  } else {
    resource.push(upperCamelCaseToSnakeCase(name));
  }
  return `${extKey}.${resource.join('.')}`;
}

function filePriority(fileName: string): number {
  let name = withoutExtension(fileName);
  const locale = localeOf(fileName);
  if (locale !== null) {
    name = name.slice(locale.length + 1);
  }
  if (!name.includes('locallang')) return 3;
  if (name.startsWith('locallang_')) return 2;
  return 1;
}

/** Same order as `GeneralUtility::getAllFilesAndFoldersInPath()`: sorted files first, then sorted subdirectories. */
function walk(dir: string, prefix: string, out: string[], fileExtension: string): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(fileExtension)) out.push(prefix + entry.name);
  }
  for (const entry of entries) {
    if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`, out, fileExtension);
  }
}

/**
 * Domain → extension-relative label file for a list of extension-relative files in
 * `getAllFilesAndFoldersInPath()` order; on equal priority the later file wins, like core.
 */
export function domainsFromFiles(extKey: string, files: string[]): Map<string, string> {
  const domains = new Map<string, string>();
  const priorities = new Map<string, number>();
  for (const file of files) {
    const fileName = file.split('/').pop() ?? '';
    if (localeOf(fileName) !== null) continue;
    const domain = mapFileToDomain(extKey, file);
    const priority = filePriority(fileName);
    if (!domains.has(domain) || priority >= (priorities.get(domain) ?? 0)) {
      domains.set(domain, file);
      priorities.set(domain, priority);
    }
  }
  return domains;
}

/**
 * Domain → extension-relative label file, default language only.
 * `directories` maps a folder on disk to its place in the extension (the sync's JSON copies differ).
 */
export function findLabelDomains(
  extDir: string,
  extKey: string,
  directories: [string, string][] = LABEL_DIRECTORIES.map((base) => [join(extDir, base), base]),
  fileExtension = '.xlf',
): Map<string, string> {
  return domainsFromFiles(extKey, labelFiles(directories, fileExtension));
}

export function labelFiles(directories: [string, string][], fileExtension = '.xlf'): string[] {
  const files: string[] = [];
  for (const [dir, base] of directories) {
    if (existsSync(dir)) walk(dir, base, files, fileExtension);
  }
  return files;
}

/** Body of a `~labels/<domain>` module, as `JavaScriptLanguageDomainProvider` renders it. */
export function labelModule(labels: Record<string, string>): string {
  return [
    'import { LabelProvider } from "@typo3/backend/localization/label-provider.js";',
    '',
    'export default new LabelProvider(',
    `    ${JSON.stringify(labels)}`,
    ');',
  ].join('\n');
}
