/**
 * The answer of a mock (PLAN.md 3.3): a bare JSON body or an envelope `{status, headers, body, delay}`.
 * Browser-safe: `tbp serve` and exported sites (PLAN.md 11.5) normalize the same way.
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

/** The demo state a `.mjs` mock may read and change (PLAN.md 11.7), from `playground/state.json`. */
export type DemoState = Record<string, unknown>;

/** `(request, state) => envelope or body`; the state argument is optional for the mock. */
export type MockFunction = (request: MockRequest, state: DemoState) => unknown;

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

export function normalizeMock(value: unknown): MockResponse {
  const envelope = isEnvelope(value) ? value : { body: value };
  return {
    status: envelope.status ?? 200,
    headers: envelope.headers ?? {},
    body: envelope.body ?? null,
    delay: envelope.delay ?? 0,
  };
}

/** The response body as sent: strings as they are, everything else as JSON. */
export function mockBody(response: MockResponse): string {
  return typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
}
