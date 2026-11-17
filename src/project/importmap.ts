import type { PhpValue } from './php-config.ts';

/**
 * Builds an import map from `Configuration/JavaScriptModules.php` configs like core's
 * `ImportMap::composeImportMap()`: configs merge in package order, a later package overrides
 * an earlier one's specifier, and `VIRTUAL:` entries resolve through a callback or are dropped.
 *
 * Prefix entries stay prefix entries (`"@typo3/backend/": "…/JavaScript/"`): browsers resolve
 * them natively, so the per-file enumeration and `?bust=` of core are not needed. `exclude`
 * lists are ignored for the same reason.
 */

export interface ImportMapSource {
  /** Extension key the config belongs to, for error messages. */
  extKey: string;
  file: string;
  config: PhpValue;
}

export interface ImportMapResolver {
  /** Public URL prefix (trailing slash) of `EXT:<extKey>/Resources/Public/`, or null if unknown. */
  publicUrl(extKey: string): string | null;
  /** URL for a `VIRTUAL:<name>` target, or null to drop the entry (core drops unresolved ones too). */
  virtual(name: string): string | null;
}

export type ImportMap = { imports: Record<string, string> };

/** Longest-prefix lookup like the browser's import map resolution. */
export function resolveSpecifier(imports: Record<string, string>, specifier: string): string | null {
  if (imports[specifier] !== undefined) return imports[specifier];
  let best = '';
  for (const key of Object.keys(imports)) {
    if (key.endsWith('/') && specifier.startsWith(key) && key.length > best.length) best = key;
  }
  return best === '' ? null : `${imports[best]}${specifier.slice(best.length)}`;
}

export function resolveExtPath(target: string, resolver: ImportMapResolver, context: string): string {
  const match = /^EXT:([a-z0-9_]+)\/Resources\/Public\/(.*)$/.exec(target);
  if (!match) {
    throw new Error(`${context}: "${target}" must point to EXT:<ext_key>/Resources/Public/…`);
  }
  const [, extKey = '', rest = ''] = match;
  const base = resolver.publicUrl(extKey);
  if (base === null) {
    throw new Error(`${context}: "${target}" points to the unknown extension "${extKey}"`);
  }
  return base + rest;
}

export function composeImportMap(sources: ImportMapSource[], resolver: ImportMapResolver): ImportMap {
  const merged: Record<string, string> = {};
  for (const { file, config } of sources) {
    const imports = isMap(config) ? config.imports : undefined;
    if (imports === undefined) continue;
    if (!isMap(imports)) {
      throw new Error(`${file}: "imports" must be an array keyed by specifier`);
    }
    for (const [specifier, entry] of Object.entries(imports)) {
      const target = typeof entry === 'string' ? entry : isMap(entry) ? entry.path : undefined;
      if (typeof target !== 'string') {
        throw new Error(`${file}: import "${specifier}" needs a string target or ['path' => …]`);
      }
      merged[specifier] = target;
    }
  }
  const resolved: Record<string, string> = {};
  for (const [specifier, target] of Object.entries(merged)) {
    if (target.startsWith('VIRTUAL:')) {
      const url = resolver.virtual(target.slice('VIRTUAL:'.length));
      if (url !== null) resolved[specifier] = url;
      continue;
    }
    resolved[specifier] = resolveExtPath(target, resolver, `import "${specifier}"`);
  }
  return { imports: resolved };
}

/** Later maps override earlier ones, like a later package in core. */
export function mergeImportMaps(...maps: ImportMap[]): ImportMap {
  return { imports: Object.assign({}, ...maps.map((map) => map.imports)) };
}

function isMap(value: PhpValue | undefined): value is { [key: string]: PhpValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !('className' in value);
}
