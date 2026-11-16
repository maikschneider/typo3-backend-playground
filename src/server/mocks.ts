import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Mock answers for the prototype's AJAX routes (PLAN.md 3.3): `playground/mocks/<route>.json`
 * (a bare JSON body or `{status, headers, body, delay}`) or `<route>.mjs` exporting
 * `(request) => ({status, headers, body, delay})`.
 */

export interface MockRequest {
  method: string;
  url: string;
  query: Record<string, string>;
  body: unknown;
}

export interface MockResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  delay: number;
}

const envelopeKeys = new Set(['status', 'headers', 'body', 'delay']);

function isEnvelope(value: unknown): value is Partial<MockResponse> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'body' in value &&
    Object.keys(value).every((key) => envelopeKeys.has(key))
  );
}

function normalize(value: unknown): MockResponse {
  const envelope = isEnvelope(value) ? value : { body: value };
  return {
    status: envelope.status ?? 200,
    headers: envelope.headers ?? {},
    body: envelope.body ?? null,
    delay: envelope.delay ?? 0,
  };
}

export function mockFile(root: string, routeId: string): string | null {
  for (const extension of ['.mjs', '.json']) {
    const file = join(root, 'playground/mocks', routeId + extension);
    if (existsSync(file)) return file;
  }
  return null;
}

/** null = the route has no mock (the server answers 501, PLAN.md 3.3). */
export async function runMock(root: string, routeId: string, request: MockRequest): Promise<MockResponse | null> {
  const file = mockFile(root, routeId);
  if (file === null) return null;
  if (file.endsWith('.json')) {
    return normalize(JSON.parse(readFileSync(file, 'utf8')));
  }
  // The mtime in the URL reloads an edited module without restarting the server.
  const module = (await import(`${pathToFileURL(file).href}?v=${statSync(file).mtimeMs}`)) as {
    default?: (request: MockRequest) => unknown;
  };
  if (typeof module.default !== 'function') {
    throw new Error(`${file} must export a default function (request) => ({status, body})`);
  }
  return normalize(await module.default(request));
}
