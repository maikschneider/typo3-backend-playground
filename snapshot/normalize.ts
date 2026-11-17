import {
  type ElementNode,
  find,
  findAll,
  type HtmlNode,
  hasClass,
  parseHtml,
  serializeHtml,
} from '../src/html-tree.ts';
import type { Major } from '../src/paths.ts';

/**
 * Normalizer of the snapshot job (PLAN.md 5.1 step 6): makes recordings independent of the run (tokens,
 * nonces, host and port, cache busters, asset hashes) and rewrites URLs to playground routes.
 */

export interface NormalizeContext {
  major: Major;
  /** `/_assets/<hash>` → extension key (see `Instance.assetDirectories()`) */
  assets: Record<string, string>;
  /** Extension keys the playground serves from `/_ext/<key>/` instead of `/_t3/<major>/public/<key>/` */
  ownExtensions: string[];
}

/** Rewrites one URL-ish string; also handles the JSON-escaped form (`\/`, `\u0026`). */
export function normalizeString(value: string, context: NormalizeContext): string {
  return (
    value
      .replace(/https?:(\\?\/){2}127\.0\.0\.1:\d+/g, '')
      .replace(/(\\?\/)_assets\1([0-9a-f]{32})\1/g, (match, slash: string, hash: string) => {
        const extKey = context.assets[hash];
        if (extKey === undefined) return match;
        const path = context.ownExtensions.includes(extKey)
          ? ['', '_ext', extKey, '']
          : ['', '_t3', String(context.major), 'public', extKey, ''];
        return path.join(slash);
      })
      .replace(/([?&]|\\u0026|&amp;)(token|bust)=[0-9a-f]+(?=$|[&"'\\#\s])/g, '$1')
      // The same parameters inside URL-encoded return URLs, and HMACs of the instance's encryption key
      .replace(/token(?:%3D|%253D)[0-9a-f]{20,}(?:%26|%2526)?/g, '')
      .replace(/((?:hmac|Hash)(?:%5D|\])=)[0-9a-f]{40}/g, '$1{hmac}')
      // md5 hashes over a NEW record id or a URL with token: tab ids of edit forms, window names
      .replace(/DTM-[0-9a-f]{32}/g, 'DTM-{md5}')
      .replace(/(,true,&quot;)[0-9a-f]{32}(?=&quot;)/g, '$1{md5}')
      .replace(/(\.[a-z0-9]+)\?\d{10}(?=$|["'\\#\s&])/g, '$1')
      .replace(/([?&]|\\u0026|&amp;)(?:&amp;|&|\\u0026)/g, '$1')
      .replace(/(?:[?&]|\\u0026|&amp;)(?=$|["'\\#\s])/g, '')
      .replace(/(^|["'(\s]|\\")((?:\\?\/)typo3(?:\\?\/))/g, (_match, before: string, path: string) => {
        const slash = path.startsWith('\\') ? '\\/' : '/';
        return `${before}${slash}${context.major}${path}`;
      })
  );
}

/** Deep copy of a JSON value with every string normalized. */
export function normalizeJson(value: unknown, context: NormalizeContext): unknown {
  if (typeof value === 'string') return normalizeString(value, context);
  if (Array.isArray(value)) return value.map((item) => normalizeJson(item, context));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeJson(item, context)]));
  }
  return value;
}

export function stringifyJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Normalizes a parsed tree in place: text, attribute values, and JSON attributes as JSON. */
export function normalizeNodes(nodes: HtmlNode[], context: NormalizeContext): HtmlNode[] {
  for (const node of nodes) {
    if (node.type === 'text') node.value = normalizeString(node.value, context);
    else normalizeElement(node, context);
  }
  return nodes;
}

function normalizeElement(node: ElementNode, context: NormalizeContext): void {
  node.attributes.delete('nonce');
  for (const [name, value] of node.attributes) {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && isJson(trimmed)) {
      node.attributes.set(name, JSON.stringify(normalizeJson(JSON.parse(trimmed), context)));
    } else {
      node.attributes.set(name, normalizeString(value, context));
    }
  }
  normalizeNodes(node.children, context);
}

function isJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Replaces PHP `uniqid()` values (8 hex digits of seconds + 5 of microseconds, optionally `more_entropy`
 * digits) created between `from` and `to` with numbered placeholders; equal values get equal placeholders.
 */
export function normalizeUniqueIds(text: string, from: Date, to: Date): string {
  const first = Math.floor(from.getTime() / 1000);
  const last = Math.ceil(to.getTime() / 1000);
  const prefixes = new Set<string>();
  for (let second = first; second <= last; second += 256) prefixes.add(second.toString(16).slice(0, 6));
  prefixes.add(last.toString(16).slice(0, 6));
  const pattern = new RegExp(`(?:${[...prefixes].join('|')})[0-9a-f]{7}(?:\\d\\.?\\d{8})?`, 'g');
  const seen = new Map<string, string>();
  return text.replace(pattern, (match) => {
    const seconds = Number.parseInt(match.slice(0, 8), 16);
    if (seconds < first || seconds > last) return match;
    const key = match.slice(0, 13);
    if (!seen.has(key)) seen.set(key, `uniqid${String(seen.size + 1).padStart(4, '0')}`);
    return seen.get(key) ?? match;
  });
}

/** Parse, normalize and serialize an HTML fragment in canonical form. */
export function normalizeHtml(html: string, context: NormalizeContext): string {
  return serializeHtml(normalizeNodes(parseHtml(html), context));
}

/** Placeholder for values that depend on the machine running the instance, not on the TYPO3 version. */
export const hostValue = '{host}';

const hostInformation = /^icon-information-(?:webserver|php-version|database|os-)/;

/** Web server, PHP, database and OS of the system information toolbar item. */
export function normalizeSystemInformation(nodes: HtmlNode[]): HtmlNode[] {
  for (const row of findAll(nodes, (node) => node.name === 'tr')) {
    const title = find(row.children, (node) => node.attributes.get('data-type') === 'title');
    const icon = title && find(title.children, (node) => hasClass(node, 't3js-icon'));
    if (!icon || !(icon.attributes.get('class') ?? '').split(' ').some((name) => hostInformation.test(name))) continue;
    const value = find(row.children, (node) => node.attributes.get('data-type') === 'value');
    if (value) value.children = [{ type: 'text', value: hostValue }];
  }
  return nodes;
}

/** `cache.iconCacheIdentifier` hashes the project path (`PackageDependentCacheIdentifier`). */
export function normalizeSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const cache = settings.cache as Record<string, unknown> | undefined;
  if (cache?.iconCacheIdentifier !== undefined) cache.iconCacheIdentifier = hostValue;
  return settings;
}
