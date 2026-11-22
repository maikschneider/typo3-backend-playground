/**
 * Normalizer of the replay store (PLAN.md 13.3 step 7): makes a recording independent of the instance that made it,
 * without changing what it renders. Unlike the catalog normalizer (`snapshot/normalize.ts`) it keeps every document
 * servable: links stay links, tokens stay present (core's router needs one), and run-specific values keep their
 * format and their distinctness.
 *
 * - the recording origin goes (`http://127.0.0.1:18314/typo3/…` → `/typo3/…`), plain, JSON-escaped and URL-encoded;
 * - the instance directory becomes `/var/www/html` (system log, configuration module, file paths);
 * - `token`/`formToken` values become `playground` (keys drop `token` anyway, 13.3 step 8);
 * - HMACs (`hmac`, `…Hash` parameters) and PHP `uniqid()` values made during the walk are mapped **per value for the
 *   whole store** to a counter in the same format, so a link, the key it leads to and a POST body that repeats it
 *   still agree, and two different values stay different.
 *
 * Use: `learn()` every text in a fixed order (the store sorts its entries), then `apply()` them.
 */
export interface NormalizeOptions {
  /** Recording origin, `http://127.0.0.1:18314` */
  origin: string;
  /** Instance directory on the machine that recorded (`Instance.dir`) */
  root: string;
  /** The walk's start and end: `uniqid()` values outside are left alone */
  from: Date;
  to: Date;
}

export const servedRoot = '/var/www/html';
export const servedToken = 'playground';

const hmacPattern = /(?:hmac|Hash)[^\s<>"']{0,24}?(?<![0-9a-f])([0-9a-f]{40})(?![0-9a-f])/g;

export class StoreNormalizer {
  private readonly values = new Map<string, string>();
  private hmacs = 0;
  private uniqids = 0;
  private readonly uniqid: RegExp;
  private readonly first: number;
  private readonly last: number;
  private readonly replacements: [string, string][];

  constructor(options: NormalizeOptions) {
    this.first = Math.floor(options.from.getTime() / 1000);
    this.last = Math.ceil(options.to.getTime() / 1000);
    // uniqid(): 8 hex digits of seconds + 5 of microseconds (+ `more_entropy` digits, kept as they are)
    const prefixes = new Set<string>();
    for (let second = this.first; second <= this.last; second += 256) prefixes.add(second.toString(16).slice(0, 6));
    prefixes.add(this.last.toString(16).slice(0, 6));
    this.uniqid = new RegExp(
      `(?<![0-9a-f])(?:${[...prefixes].join('|')})[0-9a-f]{7}(?=(?:\\d\\.?\\d{8})?(?![0-9a-f]))`,
      'g',
    );
    const origin = options.origin.replace(/\/$/, '');
    const root = options.root.replace(/\/$/, '');
    this.replacements = [
      [origin, ''],
      [origin.replaceAll('/', '\\/'), ''],
      [encodeURIComponent(origin), ''],
      [encodeURIComponent(encodeURIComponent(origin)), ''],
      [root, servedRoot],
      [root.replaceAll('/', '\\/'), servedRoot.replaceAll('/', '\\/')],
      [encodeURIComponent(root), encodeURIComponent(servedRoot)],
    ];
  }

  /** Registers the HMACs and walk-time `uniqid()` values of `text`, numbered in the order they are first seen. */
  learn(text: string): void {
    for (const match of text.matchAll(hmacPattern)) {
      const value = match[1] ?? '';
      if (!this.values.has(value)) this.values.set(value, (++this.hmacs).toString(16).padStart(40, '0'));
    }
    for (const match of text.matchAll(this.uniqid)) {
      const value = match[0];
      const seconds = Number.parseInt(value.slice(0, 8), 16);
      if (seconds < this.first || seconds > this.last || this.values.has(value)) continue;
      // Leading `f`: no real uniqid() of this century starts with it, so a placeholder never meets a real value
      this.values.set(value, `f${(++this.uniqids).toString(16).padStart(12, '0')}`);
    }
  }

  apply(text: string): string {
    let result = text;
    for (const [from, to] of this.replacements) result = result.replaceAll(from, to);
    result = result
      .replace(/(token(?:=|%3D|%253D))[0-9a-f]{20,}(?![0-9a-f])/g, `$1${servedToken}`)
      .replace(/(formToken(?:"\s+value="|&quot;:&quot;|":"|\\":\\"))[0-9a-f]{40}(?![0-9a-f])/g, `$1${servedToken}`);
    if (this.values.size === 0) return result;
    // Whole values only, on the boundaries they were learned on: never a part of a longer hex run (asset hashes)
    const mapped = (match: string) => this.values.get(match) ?? match;
    return result
      .replace(/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g, mapped)
      .replace(/(?<![0-9a-f])[0-9a-f]{13}(?=(?:\d\.?\d{8})?(?![0-9a-f]))/g, mapped);
  }
}

/** A secret or host value that must never reach the store (PLAN.md 13.3 step 7). */
export interface Secret {
  name: string;
  value: string;
}

/** Host and credential patterns, independent of the instance. */
/** `[name, pattern, whether the place may be shown]`: a credential is reported by name only, a host value with context */
const leakPatterns: [string, RegExp, boolean][] = [
  // Case-sensitive: `/typo3/module/users/management/` is a route, `/Users/<name>/` a home directory
  ['home directory', /\/(?:Users|home)\/[A-Za-z0-9._-]+\//, true],
  ['password hash', /\$(?:argon2i?d?|2y)\$/, false],
  ['recording port', /127\.0\.0\.1:183\d\d/, true],
];

/**
 * What `text` leaks: secrets and credential patterns by name only (the error lands in terminal and CI logs), host
 * values with the place they were found (a path is no secret, and without it the leak can't be traced).
 */
export function findSecrets(text: string, secrets: readonly Secret[]): string[] {
  const found = secrets.filter((secret) => secret.value.length >= 8 && text.includes(secret.value)).map((s) => s.name);
  for (const [name, pattern, showPlace] of leakPatterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    if (!showPlace) {
      found.push(name);
      continue;
    }
    const context = text.slice(Math.max(0, match.index - 40), match.index + 80).replace(/\s+/g, ' ');
    found.push(`${name}: …${context}…`);
  }
  return found;
}
