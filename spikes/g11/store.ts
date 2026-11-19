// G11 spike: a request store instead of a HAR. Records every completed response (redirects included) with its
// request body, keeps the last completed answer per key (the state after sudo mode), and replays only from it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Request, Response } from 'playwright-core';

export interface StoreEntry {
  method: string;
  url: string;
  bodyHash: string;
  status: number;
  headers: Record<string, string>;
  file: string | null;
}

/** POSTs whose body holds client state, not the question: replay ignores the body (method + URL only). */
export const bodyInsensitive = [/\/clipboard\/process\?.*action=getClipboardData/];

export function keyOf(method: string, url: string, body: Buffer | null): string {
  const hash = body && body.length > 0 ? createHash('sha1').update(normalizeBody(body)).digest('hex').slice(0, 12) : '';
  return `${method} ${url} ${hash}`;
}

/** Multipart boundaries are random per request; take them out of the hash. */
function normalizeBody(body: Buffer): string {
  const text = body.toString('latin1');
  const boundary = /^--(\S+)\r?\n/.exec(text)?.[1];
  return boundary ? text.split(boundary).join('BOUNDARY') : text;
}

export class Recorder {
  readonly entries = new Map<string, StoreEntry>();
  private pending: Promise<void>[] = [];
  private readonly dir: string;
  private readonly host: RegExp;
  constructor(dir: string, host: RegExp) {
    this.dir = dir;
    this.host = host;
    mkdirSync(join(dir, 'bodies'), { recursive: true });
  }

  attach(context: BrowserContext): void {
    context.on('response', (response) => {
      if (this.host.test(response.url())) this.pending.push(this.capture(response));
    });
  }

  private async capture(response: Response): Promise<void> {
    const request: Request = response.request();
    const post = request.postDataBuffer();
    const status = response.status();
    const headers = await response.allHeaders();
    let body: Buffer | null = null;
    if (status < 300 || status >= 400) body = await response.body().catch(() => null);
    if (body === null && (status < 300 || status >= 400)) return; // not completed (cancelled): don't store
    // ReferrerEnforcer's refresh page (a request without same-origin referrer) must never replace the real document
    if (request.url().includes('referrer-refresh=') || body?.includes('referrer-refresh=')) return;
    const key = keyOf(request.method(), request.url(), post);
    const file = body ? `${createHash('sha1').update(key).digest('hex')}` : null;
    if (body && file) writeFileSync(join(this.dir, 'bodies', file), body);
    const keep = ['content-type', 'location'];
    this.entries.set(key, {
      method: request.method(),
      url: request.url(),
      bodyHash: key.split(' ')[2] ?? '',
      status,
      headers: Object.fromEntries(Object.entries(headers).filter(([name]) => keep.includes(name))),
      file,
    });
  }

  async save(): Promise<void> {
    await Promise.all(this.pending);
    writeFileSync(join(this.dir, 'index.json'), JSON.stringify([...this.entries.values()]));
  }
}

export interface ReplayLog {
  hits: number;
  bodyFallback: string[];
  misses: string[];
}

/** Answers every request to the recorded host from the store; anything else fails like a missing file. */
export async function replayFrom(context: BrowserContext, dir: string, host: RegExp): Promise<ReplayLog> {
  const entries = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as StoreEntry[];
  const exact = new Map(entries.map((entry) => [`${entry.method} ${entry.url} ${entry.bodyHash}`, entry]));
  const byUrl = new Map(entries.map((entry) => [`${entry.method} ${entry.url}`, entry]));
  const log: ReplayLog = { hits: 0, bodyFallback: [], misses: [] };
  await context.route(host, async (route) => {
    const request = route.request();
    let entry = exact.get(keyOf(request.method(), request.url(), request.postDataBuffer()));
    if (!entry && bodyInsensitive.some((pattern) => pattern.test(request.url()))) {
      entry = byUrl.get(`${request.method()} ${request.url()}`);
      if (entry) log.bodyFallback.push(`${request.method()} ${request.url()}`);
    }
    if (!entry) {
      log.misses.push(`${request.method()} ${request.url()}`);
      await route.abort('failed');
      return;
    }
    log.hits++;
    const body = entry.file && existsSync(join(dir, 'bodies', entry.file)) ? readFileSync(join(dir, 'bodies', entry.file)) : undefined;
    await route.fulfill({ status: entry.status, headers: entry.headers, body });
  });
  return log;
}
