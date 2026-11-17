/// <reference lib="dom" />
import { coreAjaxJson, type PageTreeNode } from '../server/core-ajax.ts';
import { type DemoState, type MockFunction, mockBody, normalizeMock } from '../server/mock-response.ts';
import { IconRegistry, type IconRegistryData, iconRequest } from '../shell/icon-registry.ts';

/**
 * The server of an exported site (PLAN.md 11.5): `runtime.js` hands every request below `<base><major>/typo3/ajax/`
 * to `answer()`. Prototype routes run the project's mocks with the demo state (sessionStorage); core routes get the
 * answers `tbp serve` gives, from `_playground/v<major>/core.json`.
 */

export interface Site {
  base: string;
  major: number;
  networkFetch: typeof fetch;
}

interface CoreData {
  icons: IconRegistryData;
  pageTree: PageTreeNode[];
  pageTreeConfiguration: Record<string, unknown>;
  bookmarks: { bookmarks: unknown; groups: unknown };
  systemInformation: string;
  framePaths: Record<string, string>;
  coreRoutes: string[];
  routes: Record<string, { identifier: string; mock: string | null }>;
}

const coreData = new Map<string, Promise<CoreData>>();
let mockQueue: Promise<unknown> = Promise.resolve();

function loadCore(site: Site): Promise<CoreData> {
  const url = `${site.base}_playground/v${site.major}/core.json`;
  if (!coreData.has(url))
    coreData.set(
      url,
      site.networkFetch(url).then((response) => response.json()),
    );
  return coreData.get(url) as Promise<CoreData>;
}

export function stateKey(base: string, major: number): string {
  return `tbp-state:${base}:${major}`;
}

/** The demo state: sessionStorage (shared by the frame and the module iframe), else `_playground/state.json`. */
async function loadState(site: Site): Promise<DemoState> {
  const stored = sessionStorage.getItem(stateKey(site.base, site.major));
  if (stored !== null) return JSON.parse(stored) as DemoState;
  return (await site.networkFetch(`${site.base}_playground/state.json`)).json();
}

/** Starts the demo over: the next mock call reads `_playground/state.json` again. */
export function resetState(base: string, major: number): void {
  sessionStorage.removeItem(stateKey(base, major));
}

async function requestBody(request: Request): Promise<unknown> {
  const type = request.headers.get('content-type') ?? '';
  const raw = await request.clone().text();
  if (raw === '') return null;
  if (type.includes('application/json')) return JSON.parse(raw);
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    const form = await request.formData();
    return Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
  }
  return raw;
}

const respond = (status: number, type: string, body: string) =>
  new Response(body, { status, headers: { 'content-type': type } });
const json = (status: number, value: unknown) =>
  respond(status, 'application/json; charset=utf-8', JSON.stringify(value));

export async function answer(request: Request, site: Site): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.slice(`${site.base}${site.major}/typo3/ajax`.length);
  const core = await loadCore(site);
  const body = await requestBody(request);

  const route = core.routes[path];
  if (route) {
    if (route.mock === null) {
      console.warn(`no mock for ${route.identifier}: create playground/mocks/${route.identifier}.json`);
      return json(501, { error: `no mock for ${route.identifier}` });
    }
    const mockUrl = `${site.base}_playground/mocks/${route.mock}`;
    let value: unknown;
    if (route.mock.endsWith('.json')) {
      value = await (await site.networkFetch(mockUrl)).json();
    } else {
      const module = (await import(mockUrl)) as { default: MockFunction };
      const call = async () => {
        const state = await loadState(site);
        const result = await module.default(
          {
            method: request.method,
            url: `/${url.pathname.slice(site.base.length)}${url.search}`,
            query: Object.fromEntries(url.searchParams),
            body,
          },
          state,
        );
        sessionStorage.setItem(stateKey(site.base, site.major), JSON.stringify(state));
        return result;
      };
      // One mock at a time, so overlapping requests don't overwrite each other's state
      const next = mockQueue.then(call);
      mockQueue = next.catch(() => undefined);
      value = await next;
    }
    const mock = normalizeMock(value);
    if (mock.delay > 0) await new Promise((done) => setTimeout(done, mock.delay));
    return new Response(mockBody(mock), {
      status: mock.status,
      headers: { 'content-type': 'application/json; charset=utf-8', ...mock.headers },
    });
  }

  const identifier = path.startsWith('/_core/') ? path.slice('/_core/'.length) : core.framePaths[path];
  if (identifier === undefined) return respond(404, 'text/plain', `No AJAX route with path ${path}`);
  if (identifier === 'icons') {
    const raw = url.searchParams.get('icon') ?? (body as { icon?: string } | null)?.icon;
    const [icon, size, overlay, state] = iconRequest(raw);
    return respond(
      200,
      'text/html; charset=utf-8',
      new IconRegistry(core.icons).markup(icon, size, overlay, state, null),
    );
  }
  if (identifier === 'usersettings_process') return json(200, {});
  if (identifier === 'systeminformation_render')
    return respond(200, 'text/html; charset=utf-8', core.systemInformation);
  const result = coreAjaxJson(identifier, url.searchParams, {
    pageTree: () => core.pageTree,
    pageTreeConfiguration: () => core.pageTreeConfiguration,
    bookmarks: () => core.bookmarks,
  });
  if (result !== undefined) return json(200, result);
  if (!core.coreRoutes.includes(identifier)) return respond(404, 'text/plain', `TYPO3 has no AJAX route ${identifier}`);
  console.warn(`the core AJAX route ${identifier} is not available in the playground`);
  return json(501, { error: `${identifier} is not available in the playground` });
}
