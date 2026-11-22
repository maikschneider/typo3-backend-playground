import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Response } from 'playwright-core';
import { requestKey } from '../../src/replay/key.ts';

/**
 * Response store of the replay recorder (PLAN.md 13.3, steps 4–5): every completed response of the recording
 * instance's origin (top frame, module iframe, AJAX), keyed by `requestKey`. The first completed response per key
 * wins: later ones can carry state an earlier step left behind (module settings in `be_users.uc`), the first is what a
 * first visit shows. A step that has to open again (sudo mode passed, unsaved-changes dialog, frame reload) calls
 * `forget` first, so the sudo dialog never stays in the store. Cancelled requests are never stored. `/_assets/` is
 * skipped: assets come from the synced sysexts (13.5), which also covers lazy imports.
 */
export interface StoreEntry {
  key: string;
  /** Origin-relative URL of the last request with this key (tokens included, for reports only) */
  url: string;
  status: number;
  type: string;
  /** Origin-relative redirect target */
  location?: string;
  /** Body file below `bodies/` (shared by identical bodies), null for redirects and empty answers */
  file: string | null;
  /** Walk step that requested it last */
  step: string;
}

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

export class Store {
  readonly entries = new Map<string, StoreEntry>();
  /** GET keys answered with different bodies during the walk: state leaked between steps */
  readonly drifted = new Set<string>();
  /** Set by the walker: the step that the next responses belong to */
  step = 'login';
  private readonly bodies = new Map<string, Buffer>();
  /** Body without per-request values per key, to tell real drift from a fresh CSP nonce */
  private readonly stable = new Map<string, string>();
  /** Arrival order per key: bodies are read asynchronously, the earliest response must still win */
  private readonly order = new Map<string, number>();
  /** Keys answered as a frame document (not AJAX: `/typo3/ajax/icons` is `text/html` too) */
  private readonly documents = new Set<string>();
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
      this.pending.push(this.capture(response, this.step, ++this.arrived));
    });
  }

  private async capture(response: Response, step: string, arrival: number): Promise<void> {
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
    const key = requestKey(
      request.method(),
      url.pathname,
      url.search,
      request.postDataBuffer()?.toString('utf8') ?? '',
      (await request.allHeaders())['content-type'] ?? '',
    );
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
    const earlier = this.order.get(key);
    if (earlier !== undefined && earlier < arrival) return;
    this.order.set(key, arrival);
    this.entries.set(key, entry);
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

  /** Writes `index.json` (sorted by key) and the bodies still referenced by an entry into `dir` (emptied first). */
  async save(dir: string): Promise<void> {
    await this.settle();
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, 'bodies'), { recursive: true });
    const entries = [...this.entries.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const file of new Set(entries.map((entry) => entry.file))) {
      const body = file ? this.bodies.get(file) : undefined;
      if (file && body) writeFileSync(join(dir, 'bodies', file), body);
    }
    writeFileSync(join(dir, 'index.json'), `${JSON.stringify(entries, null, 1)}\n`);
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
