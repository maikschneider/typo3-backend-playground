/**
 * Request keys of the core module replay store (PLAN.md 13.3, step 6). One definition for the recorder, `serve
 * --replay`, the export and the tests: the export's browser dispatcher gets these same functions as source
 * (`keyScript`), so a key computed while recording is the key the browser looks up.
 *
 * Rules: every function here is self-contained (no imports, no module state, only the other functions of this file),
 * because `keyScript` ships them with `Function.prototype.toString()`.
 */

/** Query parameters that never select an answer: CSRF tokens, cache busters, the frame's deep link and return URLs. */
export const droppedParameters: readonly string[] = ['token', 'bust', 'returnUrl', 'deeplink'];

/**
 * POSTs whose body carries client state, not the question (PLAN.md 13.3): matched by method + path + query only.
 * `clipboard/process?action=getClipboardData` sends the current clipboard tab with every call.
 */
export const bodyInsensitive: readonly { path: string; action: string }[] = [
  { path: '/clipboard/process', action: 'getClipboardData' },
];

/**
 * Query string with PHP semantics, sorted by name: a repeated parameter keeps its last value (`id=0&id=192` is
 * `id=192`), `name[]` appends and keeps every value in order. Only bare parameter names are dropped
 * (`edit[tt_content][5]` stays whatever it contains).
 */
export function canonicalQuery(search: string, dropped: readonly string[]): string {
  const values = new Map<string, string[]>();
  for (const [name, value] of new URLSearchParams(search)) {
    if (dropped.includes(name)) continue;
    if (name.endsWith('[]')) values.set(name, [...(values.get(name) ?? []), value]);
    else values.set(name, [value]);
  }
  const names = [...values.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pairs: [string, string][] = [];
  for (const name of names) for (const value of values.get(name) ?? []) pairs.push([name, value]);
  return new URLSearchParams(pairs).toString();
}

/**
 * A POST body that only differs in what doesn't matter maps to the same text: the random multipart boundary goes,
 * form and multipart fields are sorted (PHP semantics as in the query), JSON keys are sorted. Other bodies stay as
 * they are.
 */
export function canonicalBody(body: string, contentType: string): string {
  const type = contentType.toLowerCase();
  if (type.includes('application/x-www-form-urlencoded')) return canonicalQuery(body, []);
  if (type.includes('application/json')) {
    try {
      const sort = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(sort);
        if (value === null || typeof value !== 'object') return value;
        const sorted: Record<string, unknown> = {};
        for (const name of Object.keys(value).sort()) sorted[name] = sort((value as Record<string, unknown>)[name]);
        return sorted;
      };
      return JSON.stringify(sort(JSON.parse(body)));
    } catch {
      return body;
    }
  }
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  if (type.includes('multipart/form-data') && boundary) {
    const fields: [string, string][] = [];
    for (const part of body.split(`--${boundary}`)) {
      const split = part.indexOf('\r\n\r\n');
      if (split < 0) continue;
      const head = part.slice(0, split);
      const name = /name="([^"]*)"/i.exec(head)?.[1];
      if (name === undefined) continue;
      const file = /filename="([^"]*)"/i.exec(head)?.[1];
      const value = part.slice(split + 4).replace(/\r\n$/, '');
      fields.push([name, file === undefined ? value : `${file}\n${value}`]);
    }
    const last = new Map<string, string[]>();
    for (const [name, value] of fields) {
      last.set(name, name.endsWith('[]') ? [...(last.get(name) ?? []), value] : [value]);
    }
    const names = [...last.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return JSON.stringify(names.map((name) => [name, last.get(name)]));
  }
  return body;
}

/** FNV-1a over the UTF-16 code units, twice with different offsets: 16 hex digits, the same in Node and browsers. */
export function bodyHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * `<METHOD> <path>[?<query>][ #<body hash>]`. `pathname` is cut at `/typo3` (`/demo/14/typo3/module/web/layout/`
 * and `/typo3/module/web/layout` give the same key), so recorder origin, `serve` prefix and export base don't matter;
 * a path without `/typo3` (`/_assets_install/…`) keeps its full path. The trailing slash goes.
 */
export function requestKey(
  method: string,
  pathname: string,
  search: string,
  body: string,
  contentType: string,
): string {
  const at = pathname.search(/\/typo3(?:\/|$)/);
  let path = at < 0 ? pathname : pathname.slice(at);
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  const verb = method.toUpperCase();
  const query = canonicalQuery(search, droppedParameters);
  let hash = '';
  if (verb !== 'GET' && verb !== 'HEAD' && body !== '') {
    const route = path.replace(/^\/typo3/, '');
    const action = new URLSearchParams(search).get('action');
    const insensitive = bodyInsensitive.some((entry) => entry.path === route && entry.action === action);
    if (!insensitive) hash = ` #${bodyHash(canonicalBody(body, contentType))}`;
  }
  return `${verb} ${path}${query === '' ? '' : `?${query}`}${hash}`;
}

/**
 * Browser source of the functions above: defines `requestKey` (and its helpers) as globals of a classic script.
 * Prepend it to the export's dispatcher script.
 */
export function keyScript(): string {
  return [
    `const droppedParameters = ${JSON.stringify(droppedParameters)};`,
    `const bodyInsensitive = ${JSON.stringify(bodyInsensitive)};`,
    canonicalQuery.toString(),
    canonicalBody.toString(),
    bodyHash.toString(),
    requestKey.toString(),
  ].join('\n');
}
