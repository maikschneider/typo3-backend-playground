import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allowedLicenses, contribPackages, licensesWithText, notShipped, sysexts } from './config.ts';

/**
 * Third-party notices and license gate G7 (PLAN.md 2.5): every library a synced sysext bundles, with
 * the version locked in `Build/package-lock.json` and the license the npm registry reports.
 */

export interface Library {
  name: string;
  version: string;
  license: string;
}

export interface Registry {
  /** The `license` field of `<name>@<version>` (anything npm returns, validated here). */
  license(name: string, version: string): Promise<unknown>;
  /** The license file shipped in `<name>@<version>`. */
  licenseText(name: string, version: string): Promise<string>;
}

async function get(url: string): Promise<Response | null> {
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GET ${url} failed: HTTP ${response.status}`);
  }
  return response;
}

export const npmRegistry: Registry = {
  async license(name, version) {
    const url = `https://registry.npmjs.org/${name.replace('/', '%2F')}/${version}`;
    const response = await get(url);
    if (response === null) throw new Error(`GET ${url} failed: HTTP 404`);
    return ((await response.json()) as { license?: unknown }).license;
  },
  async licenseText(name, version) {
    for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'OFL.txt']) {
      const response = await get(`https://cdn.jsdelivr.net/npm/${name}@${version}/${file}`);
      if (response !== null) return (await response.text()).replace(/\r\n/g, '\n').trim();
    }
    throw new Error(`${name}@${version} ships no LICENSE, LICENSE.md, LICENSE.txt or OFL.txt`);
  },
};

/** Whether an SPDX expression is allowed: `A OR B` needs one allowed side, `A AND B` both. */
export function isAllowedLicense(license: unknown): license is string {
  if (typeof license !== 'string') return false;
  const expression = license.trim().replace(/^\((.*)\)$/, '$1');
  if (/[()]/.test(expression)) return false;
  if (expression.includes(' OR ')) return expression.split(' OR ').some(isAllowedLicense);
  if (expression.includes(' AND ')) return expression.split(' AND ').every(isAllowedLicense);
  return allowedLicenses.includes(expression);
}

/**
 * `Contrib/jquery.js` → `jquery`, `Contrib/@lezer/css.js` → `@lezer/css`, `Contrib/lit/` → `lit`,
 * `Contrib/markjs.js` → `mark.js` (`contribPackages`). Other files (`README.txt`) are skipped.
 */
function contribNames(source: string): string[] {
  const names: string[] = [];
  for (const ext of sysexts) {
    const dir = join(source, 'typo3/sysext', ext, 'Resources/Public/JavaScript/Contrib');
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.name.endsWith('.js')) continue;
      const scoped = entry.name.startsWith('@')
        ? readdirSync(join(dir, entry.name)).map((sub) => `${entry.name}/${sub}`)
        : [entry.name];
      names.push(...scoped.map((name) => name.replace(/\.js$/, '')).map((name) => contribPackages[name] ?? name));
    }
  }
  return names;
}

/** `notShipped` names ending in `*` match by prefix. */
function matchesEntry(entry: string, name: string): boolean {
  return entry.endsWith('*') ? name.startsWith(entry.slice(0, -1)) : entry === name;
}

/**
 * The runtime dependencies of `Build/package.json`, plus every `Contrib/` entry (CodeMirror's `crelt`,
 * `style-mod`, `@lezer/css` … are vendored without being direct dependencies), minus `notShipped`.
 * A `Contrib/` entry that matches no locked package fails (G7): its license would go unchecked.
 */
export function bundledPackages(source: string): { name: string; version: string }[] {
  const build = join(source, 'Build');
  const { dependencies = {} } = JSON.parse(readFileSync(join(build, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  const { packages } = JSON.parse(readFileSync(join(build, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { version?: string }>;
  };
  const contrib = contribNames(source);
  const shipped = notShipped.filter((entry) => contrib.some((name) => matchesEntry(entry.name, name)));
  if (shipped.length > 0) {
    throw new Error(`notShipped lists ${shipped.map(({ name }) => name).join(', ')}, but Contrib/ bundles it`);
  }
  const unlocked = contrib.filter((name) => packages[`node_modules/${name}`] === undefined);
  if (unlocked.length > 0) {
    throw new Error(
      `G7 license gate: Contrib/ bundles ${unlocked.join(', ')}, which Build/package-lock.json doesn't lock, so its license can't be checked. Map it to its npm package in contribPackages (src/sync/config.ts).`,
    );
  }
  const names = new Set([...Object.keys(dependencies), ...contrib]);
  return [...names]
    .filter((name) => !notShipped.some((entry) => matchesEntry(entry.name, name)))
    .sort()
    .map((name) => {
      const version = packages[`node_modules/${name}`]?.version;
      if (version === undefined) {
        throw new Error(`Build/package-lock.json locks no version of ${name}`);
      }
      return { name, version };
    });
}

/** Looks up every license and fails (G7) on anything not in `allowedLicenses`, listing all offenders. */
export async function bundledLibraries(source: string, registry: Registry = npmRegistry): Promise<Library[]> {
  const libraries = await Promise.all(
    bundledPackages(source).map(async (pkg) => ({ ...pkg, license: await registry.license(pkg.name, pkg.version) })),
  );
  const rejected = libraries.filter((library) => !isAllowedLicense(library.license));
  if (rejected.length > 0) {
    throw new Error(
      [
        `G7 license gate: ${rejected.length} bundled ${rejected.length === 1 ? 'library has' : 'libraries have'} a license that is not allowed:`,
        ...rejected.map((library) => `  ${library.name}@${library.version}: ${JSON.stringify(library.license)}`),
        `Allowed: ${allowedLicenses.join(', ')}. Check that the license may ship with GPL-2.0-or-later code, then add it to`,
        'allowedLicenses in src/sync/config.ts, or list the package in notShipped if no synced sysext bundles it.',
      ].join('\n'),
    );
  }
  return libraries as Library[];
}

/** `THIRD-PARTY-NOTICES.md` of one synced tag; deterministic, so a re-sync of the same tag gives the same file. */
export async function thirdPartyNotices(
  source: string,
  tag: string,
  registry: Registry = npmRegistry,
): Promise<string> {
  const libraries = await bundledLibraries(source, registry);
  const lines = [
    `# Third-party notices: TYPO3 ${tag}`,
    '',
    `Generated by \`npm run sync\` from TYPO3 ${tag} (https://github.com/TYPO3/typo3). Don't edit.`,
    '',
    `The files in this directory are taken from TYPO3 CMS ${tag}, sysexts ${sysexts.join(', ')}:`,
    'GPL-2.0-or-later, see `LICENSE.txt`. TYPO3 bundles the libraries below; their compiled files keep',
    'their license headers. Versions come from `Build/package-lock.json`, licenses from the npm registry.',
    '',
    '| Package | Version | License |',
    '|---|---|---|',
    ...libraries.map(
      (library) =>
        `| [${library.name}](https://www.npmjs.com/package/${library.name}/v/${library.version}) | ${library.version} | ${library.license} |`,
    ),
  ];
  for (const library of libraries.filter((library) => licensesWithText.includes(library.license))) {
    lines.push('', `## ${library.name} ${library.version} (${library.license})`, '', '```');
    lines.push(await registry.licenseText(library.name, library.version), '```');
  }
  return `${lines.join('\n')}\n`;
}
