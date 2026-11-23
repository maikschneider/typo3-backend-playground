/// <reference lib="dom" />
import { requestKey } from '../replay/key.ts';
import { answer as mockAnswer, type Site } from './mock-layer.ts';

/**
 * The recorded backend's answers in an exported site (PLAN.md 13.6, `tbp export --replay`): `runtime.js` hands every
 * request below `<base><major>/` to `answer()`. Same order as `tbp serve --replay`: the prototype's AJAX routes and
 * the playground's core routes (`_core/<id>`) go to the mock layer, then the recording (`_replay/index.json`), then
 * the playground's icons; a write the recording lacks answers "Not saved in this demo" (and says so in a core
 * notification), a read "Not in this demo".
 */

type IndexEntry = [string | null, number, string, string?];

/** A file once per document; a failed load is forgotten, so the next request tries again. */
function cached<T>(cache: Map<string, Promise<T>>, url: string, load: () => Promise<T>): Promise<T> {
  let promise = cache.get(url);
  if (!promise) {
    promise = load();
    cache.set(url, promise);
    promise.catch(() => cache.delete(url));
  }
  return promise;
}

async function fetchOk(site: Site, url: string, init?: RequestInit): Promise<Response> {
  const response = await site.networkFetch(url, init);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response;
}

const indexes = new Map<string, Promise<Record<string, IndexEntry>>>();

/**
 * The index revalidates (`no-cache`), bodies are named by their content hash. A frame opened before a redeploy keeps
 * its index; when a body it names is gone, the index loads again once (see `answer()`).
 */
function loadIndex(site: Site, fresh = false): Promise<Record<string, IndexEntry>> {
  const url = `${site.base}${site.major}/_replay/index.json`;
  if (fresh) indexes.delete(url);
  return cached(indexes, url, () =>
    fetchOk(site, url, { cache: 'no-cache' }).then(
      (response) => response.json() as Promise<Record<string, IndexEntry>>,
    ),
  );
}

const routes = new Map<string, Promise<{ routes: Record<string, unknown> }>>();

function loadRoutes(site: Site): Promise<{ routes: Record<string, unknown> }> {
  const url = `${site.base}_playground/v${site.major}/core.json`;
  return cached(routes, url, () =>
    fetchOk(site, url).then((response) => response.json() as Promise<{ routes: Record<string, unknown> }>),
  );
}

const json = (status: number, value: unknown) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

/** Core's notification in the backend frame (the top window, or the homepage that forwards `TYPO3`). */
export function notify(title: string, message: string): void {
  try {
    const typo3 = (
      window.top as (Window & { TYPO3?: { Notification?: { info: (...args: unknown[]) => void } } }) | null
    )?.TYPO3;
    typo3?.Notification?.info(title, message, 5);
  } catch {
    // a cross-origin top window: the answer itself still says it
  }
}

export async function answer(request: Request, site: Site): Promise<Response> {
  const url = new URL(request.url);
  const prefix = `${site.base}${site.major}`;
  const path = url.pathname.slice(prefix.length) || '/';
  const method = request.method.toUpperCase();
  if (path.startsWith('/typo3/ajax/')) {
    const ajaxPath = path.slice('/typo3/ajax'.length);
    if (ajaxPath.startsWith('/_core/') || ajaxPath in (await loadRoutes(site)).routes) return mockAnswer(request, site);
  }
  const body = method === 'GET' || method === 'HEAD' ? '' : await request.clone().text();
  const recorded = await fromRecording(
    site,
    prefix,
    url,
    method,
    path,
    body,
    request.headers.get('content-type') ?? '',
  );
  if (recorded instanceof Response) return recorded;
  const key = recorded;
  if (path === '/typo3/ajax/icons') return mockAnswer(request, site);
  // Core's CSP violation reports: nothing to report in a recording
  if (/^\/typo3\/(?:ajax\/security\/csp\/control|@http-reporting)/.test(path) && method === 'POST') {
    return new Response(null, { status: 204 });
  }
  if (method !== 'GET' && method !== 'HEAD') {
    console.warn(`[tbp replay] not saved: ${key}`);
    notify('Not saved in this demo', 'This is a recorded TYPO3 backend: changes are not saved.');
    return json(501, { error: 'Not saved in this demo' });
  }
  console.warn(`[tbp replay] not recorded: ${key}`);
  return json(404, { error: 'Not in this demo' });
}

/** Status codes after which a client follows with GET (307/308 keep the method and body) */
const followAsGet = new Set([301, 302, 303]);

/** The recorded answer, or the key the recording lacks. Redirects are followed: a shimmed fetch can't hand one back. */
async function fromRecording(
  site: Site,
  prefix: string,
  url: URL,
  method: string,
  path: string,
  body: string,
  type: string,
): Promise<Response | string> {
  for (let attempt = 0; ; attempt++) {
    const index = await loadIndex(site, attempt > 0);
    let key = requestKey(method, path, url.search, body, type);
    let entry = index[key];
    for (let hops = 0; entry?.[3] && hops < 5; hops++) {
      const next = new URL(entry[3], url);
      const get = followAsGet.has(entry[1]);
      key = requestKey(
        get ? 'GET' : method,
        next.pathname.slice(prefix.length) || '/',
        next.search,
        get ? '' : body,
        get ? '' : type,
      );
      entry = index[key];
    }
    if (!entry || entry[3]) return key;
    const [file, status, contentType] = entry;
    if (file === null || status === 204 || status === 304) {
      return new Response(null, { status, headers: { 'content-type': contentType } });
    }
    try {
      const content = await (await fetchOk(site, `${prefix}/_replay/${file}`)).arrayBuffer();
      return new Response(content, { status, headers: { 'content-type': contentType } });
    } catch (error) {
      // A body the index names is gone: the site was exported again since this page loaded
      if (attempt === 0) continue;
      console.warn(`[tbp replay] ${(error as Error).message}`);
      notify('The demo was updated', 'Reload the page to see the new version.');
      return json(503, { error: 'The demo was updated, reload the page' });
    }
  }
}
