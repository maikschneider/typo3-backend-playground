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

const indexes = new Map<string, Promise<Record<string, IndexEntry>>>();

/**
 * The index revalidates on every load (`no-cache`): a host caches files for minutes (GitHub Pages: 10), and after a
 * new export an old index would name bodies that are gone. Bodies are named by their content hash, so they never change.
 */
function loadIndex(site: Site): Promise<Record<string, IndexEntry>> {
  const url = `${site.base}${site.major}/_replay/index.json`;
  if (!indexes.has(url))
    indexes.set(
      url,
      site.networkFetch(url, { cache: 'no-cache' }).then((response) => response.json()),
    );
  return indexes.get(url) as Promise<Record<string, IndexEntry>>;
}

const routes = new Map<string, Promise<{ routes: Record<string, unknown> }>>();

function loadRoutes(site: Site): Promise<{ routes: Record<string, unknown> }> {
  const url = `${site.base}_playground/v${site.major}/core.json`;
  if (!routes.has(url))
    routes.set(
      url,
      site.networkFetch(url).then((response) => response.json()),
    );
  return routes.get(url) as Promise<{ routes: Record<string, unknown> }>;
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
  const index = await loadIndex(site);
  let key = requestKey(method, path, url.search, body, request.headers.get('content-type') ?? '');
  let entry = index[key];
  // Redirects are followed here: a shimmed fetch can't hand the browser a redirect to follow
  for (let hops = 0; entry?.[3] && hops < 5; hops++) {
    const next = new URL(entry[3], url);
    key = requestKey('GET', next.pathname.slice(prefix.length) || '/', next.search, '', '');
    entry = index[key];
  }
  if (entry && !entry[3]) {
    const [file, status, type] = entry;
    const content = file ? await (await site.networkFetch(`${prefix}/_replay/${file}`)).arrayBuffer() : null;
    return new Response(status === 204 || status === 304 ? null : content, {
      status,
      headers: { 'content-type': type },
    });
  }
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
