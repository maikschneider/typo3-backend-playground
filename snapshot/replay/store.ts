import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Response } from 'playwright-core';
import { requestKey } from '../../src/replay/key.ts';
import type { StoreEntry } from '../../src/replay/source.ts';
import type { StoreNormalizer } from './normalize.ts';

export type { StoreEntry };

/**
 * Response store of the replay recorder (PLAN.md 13.3, steps 4–5): every completed response of the recording
 * instance's origin (top frame, module iframe, AJAX), keyed by `requestKey`. Which response a key keeps
 * (`replaces()`): a step's own target document first, then the earliest. Later responses can carry state an earlier
 * step left behind (module settings in `be_users.uc`), the first is what a first visit shows; but an earlier step can
 * request a URL incidentally after its own clicks changed the module state (the TypoScript module's entry URL opening
 * the last used submodule), while the step that targets it restores the settings and starts cold. A step that has to
 * open again (sudo mode passed, unsaved-changes dialog, frame reload) calls `forget` first, so the sudo dialog never
 * stays in the store, and gets back what its own target had displaced. Cancelled requests are never stored. `/_assets/` is
 * skipped: assets come from the synced sysexts (13.5), which also covers lazy imports.
 */

/** The request behind an entry, kept for `save`: the key is computed again from its normalized form. */
interface RawRequest {
  method: string;
  url: URL;
  body: string;
  contentType: string;
}

/** Bodies of these types are text and get normalized; anything else (images, fonts) is stored as recorded. */
const textTypes = /html|json|javascript|css|svg|xml|text\//;

const extensions: [RegExp, string][] = [
  [/html/, 'html'],
  [/json/, 'json'],
  [/javascript/, 'js'],
  [/css/, 'css'],
  [/svg/, 'svg'],
  [/png/, 'png'],
  [/xml/, 'xml'],
  [/text\/plain/, 'txt'],
];

/**
 * Whether a response replaces the stored one of its key: a step's own target beats an incidental response, otherwise
 * the earlier arrival wins (bodies are read asynchronously, so arrival order, not completion order).
 */
export function replaces(
  incoming: { arrival: number; own: boolean },
  stored: { arrival: number; own: boolean } | null,
): boolean {
  if (stored === null) return true;
  if (incoming.own !== stored.own) return incoming.own;
  return incoming.arrival < stored.arrival;
}

export class Store {
  readonly entries = new Map<string, StoreEntry>();
  /** GET keys answered with different bodies during the walk: state leaked between steps */
  readonly drifted = new Set<string>();
  /** Set by the walker: the step that the next responses belong to */
  step = 'login';
  /** Request key of the step's own target document (module URL, followed link), or null */
  target: string | null = null;
  private readonly bodies = new Map<string, Buffer>();
  /** Body without per-request values per key, to tell real drift from a fresh CSP nonce */
  private readonly stable = new Map<string, string>();
  /** Arrival order per key: bodies are read asynchronously, the earliest response must still win */
  private readonly order = new Map<string, number>();
  /** Keys whose entry is the target document of the step that stored it */
  private readonly owned = new Set<string>();
  /** What an own target replaced, per key: `forget` puts it back */
  private readonly displaced = new Map<
    string,
    { entry: StoreEntry; raw: RawRequest; arrival: number; document: boolean }
  >();
  /** Keys answered as a frame document (not AJAX: `/typo3/ajax/icons` is `text/html` too) */
  private readonly documents = new Set<string>();
  private readonly requests = new Map<string, RawRequest>();
  private arrived = 0;
  private pending: Promise<void>[] = [];
  private readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  attach(context: BrowserContext): void {
    context.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin !== this.origin || url.pathname.startsWith('/_assets/')) return;
      this.pending.push(this.capture(response, this.step, ++this.arrived, this.target));
    });
  }

  private async capture(response: Response, step: string, arrival: number, target: string | null): Promise<void> {
    const request = response.request();
    const url = new URL(response.url());
    const status = response.status();
    const redirect = status >= 300 && status < 400;
    const body = redirect ? null : await response.body().catch(() => null);
    // A response without a body that isn't a redirect was cancelled: never store it
    if (!redirect && body === null) return;
    // ReferrerEnforcer's refresh page (request without a same-origin referrer) must never replace the real document
    if (url.search.includes('referrer-refresh=') || body?.includes('referrer-refresh=')) return;
    const headers = await response.allHeaders();
    const raw: RawRequest = {
      method: request.method(),
      url,
      body: request.postDataBuffer()?.toString('utf8') ?? '',
      contentType: (await request.allHeaders())['content-type'] ?? '',
    };
    const key = requestKey(raw.method, url.pathname, url.search, raw.body, raw.contentType);
    const type = headers['content-type'] ?? '';
    let file: string | null = null;
    if (body && body.length > 0) {
      const extension = extensions.find(([pattern]) => pattern.test(type))?.[1] ?? 'bin';
      file = `${createHash('sha1').update(body).digest('hex')}.${extension}`;
      this.bodies.set(file, body);
    }
    const entry: StoreEntry = { key, url: relative(url, this.origin), status, type, file, step };
    if (redirect && headers.location) entry.location = relative(new URL(headers.location, url), this.origin);
    // Every document carries a fresh CSP nonce: only a difference beyond it is drift
    const stable = body ? createHash('sha1').update(withoutNonces(body)).digest('hex') : '';
    const before = this.stable.get(key);
    if (before !== undefined && request.method() === 'GET' && before !== stable) this.drifted.add(key);
    this.stable.set(key, stable);
    // An error answer is never the target's screen (a 4xx stays below what another step showed)
    const own = key === target && request.resourceType() === 'document' && status < 400;
    const earlier = this.order.get(key);
    if (!replaces({ arrival, own }, earlier === undefined ? null : { arrival: earlier, own: this.owned.has(key) })) {
      return;
    }
    const previous = this.entries.get(key);
    const previousRaw = this.requests.get(key);
    if (own && earlier !== undefined && previous && previousRaw && !this.owned.has(key)) {
      this.displaced.set(key, {
        entry: previous,
        raw: previousRaw,
        arrival: earlier,
        document: this.documents.has(key),
      });
    }
    this.order.set(key, arrival);
    if (own) this.owned.add(key);
    else this.owned.delete(key);
    this.entries.set(key, entry);
    this.requests.set(key, raw);
    if (request.resourceType() === 'document') this.documents.add(key);
    else this.documents.delete(key);
  }

  /**
   * Drops the frame documents `step` recorded so far (it opens again, e.g. after the sudo dialog). AJAX answers stay,
   * whatever their content type: they don't depend on the dialog, and the browser won't ask again for what it keeps
   * in its own storage (icons, in `localStorage`).
   */
  async forget(step: string): Promise<void> {
    await this.settle();
    for (const [key, entry] of this.entries) {
      if (entry.step !== step || !this.documents.has(key)) continue;
      this.documents.delete(key);
      this.entries.delete(key);
      this.order.delete(key);
      this.owned.delete(key);
      const back = this.displaced.get(key);
      if (!back) continue;
      this.displaced.delete(key);
      this.entries.set(key, back.entry);
      this.requests.set(key, back.raw);
      this.order.set(key, back.arrival);
      if (back.document) this.documents.add(key);
    }
  }

  /** Waits for every capture still reading its body. */
  async settle(): Promise<void> {
    await Promise.all(this.pending);
    this.pending = [];
  }

  /** Answers with status >= 400 (stored, but reported: PLAN.md 13.3 step 5). */
  errors(): StoreEntry[] {
    return [...this.entries.values()].filter((entry) => entry.status >= 400);
  }

  /**
   * Writes `index.json` (sorted by key) and the bodies into `dir` (emptied first), normalized by `normalizer`: URLs,
   * request bodies and text bodies, and every key computed again from the normalized request. Two entries that
   * normalize to the same key fail (better a miss than a wrong answer). Returns the written entries.
   */
  async save(dir: string, normalizer: StoreNormalizer): Promise<StoreEntry[]> {
    await this.settle();
    const raw = [...this.entries.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const text = (entry: StoreEntry) =>
      entry.file && textTypes.test(entry.type) ? (this.bodies.get(entry.file)?.toString('latin1') ?? null) : null;
    // Learn in a fixed order, so the same recording always gets the same placeholders
    for (const entry of raw) {
      const request = this.requests.get(entry.key);
      normalizer.learn(`${request?.url.href ?? ''}\n${request?.body ?? ''}\n${entry.location ?? ''}`);
      const body = text(entry);
      if (body) normalizer.learn(body);
    }
    const written = new Map<string, StoreEntry>();
    const files = new Map<string, Buffer>();
    for (const entry of raw) {
      const request = this.requests.get(entry.key);
      if (!request) throw new Error(`no request for ${entry.key}`);
      const url = new URL(normalizer.apply(request.url.href.replace(request.url.origin, '')), request.url.origin);
      const key = requestKey(
        request.method,
        url.pathname,
        url.search,
        normalizer.apply(request.body),
        request.contentType,
      );
      const before = written.get(key);
      if (before) throw new Error(`two requests normalize to the same key ${key}: ${before.url} and ${entry.url}`);
      let file = entry.file;
      const body = text(entry);
      const content =
        body !== null ? Buffer.from(normalizer.apply(body), 'latin1') : file ? this.bodies.get(file) : undefined;
      if (file && content) {
        file = `${createHash('sha1').update(content).digest('hex')}.${file.split('.').pop()}`;
        files.set(file, content);
      }
      const normalized: StoreEntry = { ...entry, key, url: normalizer.apply(entry.url), file };
      if (entry.location) normalized.location = normalizer.apply(entry.location);
      written.set(key, normalized);
    }
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, 'bodies'), { recursive: true });
    for (const [file, content] of files) writeFileSync(join(dir, 'bodies', file), content);
    const entries = [...written.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    writeFileSync(join(dir, 'index.json'), `${JSON.stringify(entries, null, 1)}\n`);
    return entries;
  }
}

/** The body without CSP nonces (`nonce="…"`, `'nonce-…'`, `"litNonce":"…"`), which change with every request. */
export function withoutNonces(body: Buffer): string {
  return body
    .toString('latin1')
    .replace(/nonce="[^"]*"/g, 'nonce=""')
    .replace(/'nonce-[^']*'/g, "'nonce-'")
    .replace(/"litNonce":"[^"]*"/g, '"litNonce":""');
}

/** URL without the recording origin (other origins stay absolute). */
function relative(url: URL, origin: string): string {
  return url.origin === origin ? `${url.pathname}${url.search}` : url.href;
}
