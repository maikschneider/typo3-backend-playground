import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ProjectError } from '../project/project.ts';
import {
  type DemoState,
  type MockFunction,
  type MockRequest,
  type MockResponse,
  normalizeMock,
} from './mock-response.ts';

/**
 * Mock answers for the prototype's AJAX routes (PLAN.md 3.3): `playground/mocks/<route>.json`
 * (a bare JSON body or `{status, headers, body, delay}`) or `<route>.mjs` exporting
 * `(request, state) => ({status, headers, body, delay})`; `state` is the demo state (PLAN.md 11.7).
 */

export type { MockRequest, MockResponse };

export function mockFile(root: string, routeId: string): string | null {
  for (const extension of ['.mjs', '.json']) {
    const file = join(root, 'playground/mocks', routeId + extension);
    if (existsSync(file)) return file;
  }
  return null;
}

/** `playground/state.json`, the start of the demo state; `{}` without one. */
export function initialState(root: string): DemoState {
  const file = join(root, 'playground/state.json');
  if (!existsSync(file)) return {};
  const state = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (typeof state !== 'object' || state === null || Array.isArray(state)) {
    throw new ProjectError('playground/state.json must be a JSON object');
  }
  return state as DemoState;
}

/** null = the route has no mock (the server answers 501, PLAN.md 3.3). */
export async function runMock(
  root: string,
  routeId: string,
  request: MockRequest,
  state: DemoState,
): Promise<MockResponse | null> {
  const file = mockFile(root, routeId);
  if (file === null) return null;
  if (file.endsWith('.json')) {
    return normalizeMock(JSON.parse(readFileSync(file, 'utf8')));
  }
  // The mtime in the URL reloads an edited module without restarting the server.
  const module = (await import(`${pathToFileURL(file).href}?v=${statSync(file).mtimeMs}`)) as {
    default?: MockFunction;
  };
  if (typeof module.default !== 'function') {
    throw new Error(`${file} must export a default function (request, state) => ({status, body})`);
  }
  return normalizeMock(await module.default(request, state));
}
