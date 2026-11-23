import { createReadStream, existsSync, statSync, watch } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import { adapterFor, catalogFile, coreAjaxPrefix } from '../adapters/index.ts';
import { escapeHtml } from '../html.ts';
import { isMajor, type Major, typo3Dir } from '../paths.ts';
import { findLabelDomains, labelModule } from '../project/label-domains.ts';
import type { Project } from '../project/project.ts';
import { readXlf } from '../project/xlf.ts';
import { type ReplayAnswer, ReplaySource } from '../replay/source.ts';
import { iconRequest } from '../shell/icon-registry.ts';
import { localUrl, parseEditRequest, type RecordValues, recordsOf, renderEditForm } from './edit-form.ts';
import {
  coreAjaxResponse,
  type FrameModel,
  frameModel,
  renderFrame,
  renderReplayFrame,
  replayFrameModel,
  startModule,
  systemInformationMenu,
  withSitename,
} from './frame.ts';
import { type DemoState, decodeBody, mockBody } from './mock-response.ts';
import { initialState, type MockRequest, runMock } from './mocks.ts';
import { pageContext, renderModulePage, renderPlaceholderPage } from './module-page.ts';

export const mimeTypes: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.html': 'text/html; charset=utf-8',
  '.map': 'application/json',
  // as GitHub Pages sends them (the replay's text bodies, notices)
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export interface ServerOptions {
  port: number;
  host: string;
  /** Inject the reload client and watch the project (serve). */
  dev: boolean;
  /**
   * A module URL opened as a document (address bar, reload) redirects to the backend frame with that module, like
   * core's `BackendModuleValidator` (it checks `Sec-Fetch-Dest`). Off: module URLs render standalone.
   */
  frame?: boolean;
  /**
   * A recorded backend (`<dir>/v<major>/{store,public}`, PLAN.md 13.6): core modules, frame and page tree answer
   * from the recording instead of placeholders. Implies `frame`.
   */
  replay?: string;
  log: (message: string) => void;
}

export interface PlaygroundServer {
  url: string;
  close(): Promise<void>;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The decoded URL path; a malformed escape (`%E0`) is a bad request, not a server error. */
export function requestPath(url: URL): string | null {
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
}

/** Serves a file below `root`; requests escaping `root` are not found. */
function sendFile(response: ServerResponse, root: string, relativePath: string): void {
  const file = resolve(root, `.${sep}${relativePath}`);
  if (!file.startsWith(resolve(root) + sep) || !existsSync(file) || !statSync(file).isFile()) {
    throw new HttpError(404, `Not found: ${relativePath}`);
  }
  response.writeHead(200, { 'content-type': mimeTypes[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(response);
}

function sendAnswer(response: ServerResponse, answer: ReplayAnswer): void {
  const headers: Record<string, string> = { 'content-type': answer.type, 'cache-control': 'no-store' };
  if (answer.location) headers.location = answer.location;
  response.writeHead(answer.status, headers);
  response.end(answer.body);
}

function send(response: ServerResponse, status: number, type: string, body: string): void {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  response.end(body);
}

/** The raw request body, read once: the replay keys on it, mocks get it decoded. */
const rawBodies = new WeakMap<IncomingMessage, Buffer>();

async function rawBody(request: IncomingMessage): Promise<Buffer> {
  const read = rawBodies.get(request);
  if (read) return read;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  rawBodies.set(request, body);
  return body;
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  return decodeBody(request.headers['content-type'] ?? '', new Uint8Array(await rawBody(request)));
}

const reloadClient = `new EventSource('/_playground/events').addEventListener('reload', () => location.reload());\n`;

export async function startServer(project: Project, options: ServerOptions): Promise<PlaygroundServer> {
  if (options.replay) options = { ...options, frame: true };
  const replays = new Map<Major, ReplaySource>();
  if (options.replay) {
    // A bundle may hold some of the project's majors; the others keep their placeholders, none at all is an error
    for (const major of project.config().typo3) {
      if (!ReplaySource.exists(options.replay, major)) continue;
      replays.set(major, new ReplaySource(options.replay, major));
    }
    if (replays.size === 0) {
      throw new Error(
        `${options.replay} holds no recording of TYPO3 ${project.config().typo3.join(' or ')} (expected v<major>/store/manifest.json)`,
      );
    }
    const missing = project.config().typo3.filter((major) => !replays.has(major));
    if (missing.length > 0) options.log(`replay: no recording of TYPO3 ${missing.join(', ')} in ${options.replay}`);
  }
  const clients = new Set<ServerResponse>();
  // The demo state of each TYPO3 version lives until the server stops (PLAN.md 11.7)
  const states = new Map<Major, DemoState>();
  const state = (major: Major) => {
    if (!states.has(major)) states.set(major, initialState(project.root));
    return states.get(major) as DemoState;
  };
  const watcher = options.dev
    ? watch(project.root, { recursive: true }, (_event, file) => {
        if (file && /(^|[/\\])(node_modules|shots|\.git)([/\\]|$)/.test(file)) return;
        for (const client of clients) client.write('event: reload\ndata: {}\n\n');
      })
    : null;

  async function moduleRoute(
    major: Major,
    path: string,
    request: IncomingMessage,
    response: ServerResponse,
    /** The replay frame's model: a prototype module may sit below a recorded module the catalog frame drops */
    frame?: FrameModel,
  ) {
    const context = await pageContext(project, major);
    const model = frame ?? (await frameModel(context));
    const module = model.modules.find((candidate) => candidate.path.replace(/\/$/, '') === path.replace(/\/$/, ''));
    if (!module) throw new HttpError(404, `No module with path ${path} in Configuration/Backend/Modules.php`);
    if (options.frame && request.headers['sec-fetch-dest'] === 'document') {
      // UriBuilder::buildUriWithRedirect('main', [], RouteRedirect::createFromRoute(...)): no token in the parameters
      const query = new URL(request.url ?? '/', 'http://playground').searchParams;
      query.delete('token');
      const target = new URLSearchParams({ redirect: module.identifier });
      if (query.size > 0) target.set('redirectParams', query.toString());
      response.writeHead(303, { location: `/${major}/typo3/main?${target}` });
      response.end();
      return;
    }
    const page = module.prototype
      ? await renderModulePage(context, module.prototype, { dev: options.dev })
      : await renderPlaceholderPage(context, module, { dev: options.dev });
    for (const warning of page.warnings) options.log(`warning (TYPO3 ${major}): ${warning}`);
    if (page.unsupported.length > 0) {
      options.log(`info (TYPO3 ${major}): Fluid-lite doesn't render ${page.unsupported.join(', ')}`);
    }
    send(response, 200, 'text/html; charset=utf-8', page.html);
  }

  /** Last save per record (`<major>:<table>:<uid>`), shown once in the edit form's playground panel */
  const lastSaves = new Map<string, RecordValues>();

  /**
   * `record_edit` (PLAN.md 5.3): GET composes the edit form, POST stores `data[<table>][<uid>][<field>]` in the demo
   * state (`records.<table>.<uid>`) and redirects like `EditDocumentController`: back to the form, or to the
   * return URL when the document is closed.
   */
  async function recordEditRoute(major: Major, request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://playground');
    const editRequest = parseEditRequest(url.searchParams);
    const records = recordsOf(state(major));
    if (request.method === 'POST') {
      const body = ((await readBody(request)) ?? {}) as Record<string, string>;
      let target = { table: editRequest.table, uid: editRequest.uid };
      const posted = new Map<string, RecordValues>();
      for (const [name, value] of Object.entries(body)) {
        const match = /^data\[([a-z0-9_]+)\]\[([^\]]+)\]\[([^\]]+)\]$/.exec(name);
        if (!match) continue;
        const key = `${match[1]}:${match[2]}`;
        posted.set(key, { ...posted.get(key), [match[3] ?? '']: value });
      }
      for (const [key, values] of posted) {
        const [table = '', postedUid = ''] = key.split(':');
        const rows = records[table] ?? {};
        records[table] = rows;
        // DataHandler gives a NEW record the next uid
        const uid = postedUid.startsWith('NEW')
          ? String(Math.max(0, ...Object.keys(rows).map(Number).filter(Number.isFinite)) + 1)
          : postedUid;
        rows[uid] = { ...rows[uid], ...values };
        lastSaves.set(
          `${major}:${table}:${uid}`,
          Object.fromEntries(
            Object.entries(values).map(([field, value]) => [`data[${table}][${postedUid}][${field}]`, value]),
          ),
        );
        if (table === editRequest.table) target = { table, uid };
      }
      const returnUrl = localUrl(body.returnUrl) ?? editRequest.returnUrl ?? `/${major}/typo3/main`;
      const close = body.closeDoc === '1' || '_saveandclosedok' in body;
      const query = new URLSearchParams({ [`edit[${target.table}][${target.uid}]`]: 'edit' });
      if (editRequest.returnUrl !== null) query.set('returnUrl', editRequest.returnUrl);
      response.writeHead(303, { location: close ? returnUrl : `/${major}/typo3/record/edit?${query}` });
      response.end();
      return;
    }
    const values = editRequest.command === 'edit' ? records[editRequest.table]?.[editRequest.uid] : null;
    if (values === undefined) {
      throw new HttpError(
        404,
        `No record ${editRequest.table}:${editRequest.uid} in the demo state: add it to playground/state.json (records.${editRequest.table}.${editRequest.uid})`,
      );
    }
    const key = `${major}:${editRequest.table}:${editRequest.uid}`;
    const posted = lastSaves.get(key) ?? null;
    lastSaves.delete(key);
    const form = await renderEditForm(await pageContext(project, major), {
      request: editRequest,
      values,
      posted,
      dev: options.dev,
    });
    for (const warning of form.warnings) options.log(`warning (TYPO3 ${major}): ${warning}`);
    send(response, 200, 'text/html; charset=utf-8', form.html);
  }

  async function frameRoute(major: Major, request: IncomingMessage, response: ServerResponse) {
    const context = await pageContext(project, major);
    const model = await frameModel(context);
    const query = new URL(request.url ?? '/', 'http://playground').searchParams;
    const module = startModule(model, project, query.get('redirect'));
    const parameters = new URLSearchParams(query.get('redirectParams') ?? '');
    parameters.delete('token');
    const endpoint = `/${major}/typo3${module.path}${parameters.size > 0 ? `?${parameters}` : ''}`;
    send(response, 200, 'text/html; charset=utf-8', await renderFrame(context, model, module, endpoint, options));
  }

  /** Core AJAX routes by their recorded path (frame settings, page tree configuration) or `_core/<id>`. */
  function coreAjaxIdentifier(major: Major, path: string): string | null {
    if (path.startsWith(coreAjaxPrefix)) return path.slice(coreAjaxPrefix.length);
    const recorded = (JSON.parse(catalogFile(major, 'frame/settings.json')) as { ajaxUrls: Record<string, string> })
      .ajaxUrls;
    const ajaxPath = `/${major}/typo3/ajax${path}`;
    return Object.entries(recorded).find(([, url]) => url.split('?')[0] === ajaxPath)?.[0] ?? null;
  }

  async function ajaxRoute(major: Major, path: string, request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://playground');
    const body = await readBody(request);
    const route = (await project.ajaxRoutes()).find((candidate) => candidate.path === path);
    const core = route ? null : coreAjaxIdentifier(major, path);
    if (core !== null) return coreAjaxRoute(major, core, url, body, response);
    if (!route) throw new HttpError(404, `No AJAX route with path ${path} in Configuration/Backend/AjaxRoutes.php`);
    const mockRequest: MockRequest = {
      method: request.method ?? 'GET',
      url: url.pathname + url.search,
      query: Object.fromEntries(url.searchParams),
      body,
    };
    const mock = await runMock(project.root, route.identifier, mockRequest, state(major));
    if (mock === null) {
      options.log(`warning: no mock for ${route.identifier}: create playground/mocks/${route.identifier}.json`);
      send(response, 501, 'application/json', JSON.stringify({ error: `no mock for ${route.identifier}` }));
      return;
    }
    if (mock.delay > 0) await new Promise((done) => setTimeout(done, mock.delay));
    response.writeHead(mock.status, { 'content-type': 'application/json; charset=utf-8', ...mock.headers });
    response.end(mockBody(mock));
  }

  async function coreAjaxRoute(major: Major, identifier: string, url: URL, body: unknown, response: ServerResponse) {
    if (identifier === 'icons') {
      const [icon, size, overlay, state] = iconRequest(
        url.searchParams.get('icon') ?? (body as { icon?: string } | null)?.icon,
      );
      const context = await pageContext(project, major);
      send(response, 200, 'text/html; charset=utf-8', context.icons.markup(icon, size, overlay, state, null));
      return;
    }
    if (identifier === 'usersettings_process') {
      send(response, 200, 'application/json', '{}');
      return;
    }
    if (identifier === 'systeminformation_render') {
      send(response, 200, 'text/html; charset=utf-8', systemInformationMenu(major));
      return;
    }
    const answer = coreAjaxResponse(identifier, url.searchParams, project, major);
    if (answer !== undefined) {
      send(response, 200, 'application/json; charset=utf-8', JSON.stringify(answer));
      return;
    }
    const settings = adapterFor(major).settings({}) as { ajaxUrls: Record<string, string> };
    if (!(identifier in settings.ajaxUrls)) throw new HttpError(404, `TYPO3 ${major} has no AJAX route ${identifier}`);
    options.log(`warning: the core AJAX route ${identifier} is not available in the playground`);
    send(
      response,
      501,
      'application/json',
      JSON.stringify({ error: `${identifier} is not available in the playground` }),
    );
  }

  async function labelsRoute(major: Major, domain: string, response: ServerResponse) {
    const extKey = domain.split('.')[0] ?? '';
    const extension = (await project.extensions()).find((candidate) => candidate.extKey === extKey);
    if (extension) {
      const file = findLabelDomains(extension.dir, extKey).get(domain);
      if (!file) throw new HttpError(404, `No label file for domain ${domain} in ${extension.dir}`);
      send(response, 200, 'text/javascript; charset=utf-8', labelModule(readXlf(join(extension.dir, file))));
      return;
    }
    sendFile(response, join(typo3Dir(major), 'labels'), `${domain}.js`);
  }

  /**
   * Replay mode, everything below `/<major>/` (PLAN.md 13.6, "who answers what"): (1) the prototype's modules and
   * AJAX routes, (2) the recording, (3) the playground's icons, (4) writes → "not saved in this demo", (5) a miss →
   * "not in this demo".
   */
  async function replayRoute(
    major: Major,
    source: ReplaySource,
    path: string,
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    const url = new URL(request.url ?? '/', 'http://playground');
    const prefix = `/${major}/`;
    const method = request.method ?? 'GET';
    if (path.startsWith('/_assets/')) {
      const file = source.assetFile(path);
      if (!file) throw new HttpError(404, `Not in the synced assets: ${path}`);
      response.writeHead(200, { 'content-type': mimeTypes[extname(file)] ?? 'application/octet-stream' });
      createReadStream(file).pipe(response);
      return;
    }
    const route = path.replace(/^\/typo3(?=\/|$)/, '');
    if (path.startsWith('/typo3/ajax/')) {
      const ajaxPath = route.slice('/ajax'.length);
      // The prototype's own routes, and the core routes its rendered pages call on the playground (`_core/<id>`)
      if (
        ajaxPath.startsWith(coreAjaxPrefix) ||
        (await project.ajaxRoutes()).some((candidate) => candidate.path === ajaxPath)
      ) {
        return ajaxRoute(major, ajaxPath, request, response);
      }
    }
    if (path.startsWith('/typo3/module/')) {
      const own = (await project.modules()).find(
        (module) => module.path.replace(/\/$/, '') === route.replace(/\/$/, ''),
      );
      if (own) {
        const recorded = source.frame(prefix);
        const model = recorded
          ? await replayFrameModel(await pageContext(project, major), recorded.body.toString('utf8'))
          : undefined;
        return moduleRoute(major, route, request, response, model);
      }
    }
    if (path === '/' && url.search === '') {
      response.writeHead(303, { location: `${prefix}typo3/` });
      response.end();
      return;
    }
    if (path === '/typo3' || path === '/typo3/' || path === '/typo3/main') {
      const frame = source.frame(prefix);
      if (!frame) throw new HttpError(404, `The TYPO3 ${major} recording has no backend frame`);
      const html = await renderReplayFrame(
        await pageContext(project, major),
        frame.body.toString('utf8'),
        url.searchParams.get('redirect'),
        url.searchParams.get('redirectParams'),
        { dev: options.dev },
      );
      return send(response, 200, 'text/html; charset=utf-8', html);
    }
    const body = method === 'GET' || method === 'HEAD' ? '' : (await rawBody(request)).toString('utf8');
    const contentType = request.headers['content-type'] ?? '';
    const answer = source.answer(method, path, url.search, body, contentType, prefix);
    if (answer) {
      // A module opened as a document (address bar, reload) goes to the frame, as core's `BackendModuleValidator` does
      const module =
        request.headers['sec-fetch-dest'] === 'document' ? source.moduleAt(prefix, `${prefix}${path.slice(1)}`) : null;
      if (module) {
        const query = new URLSearchParams(url.search);
        query.delete('token');
        const target = new URLSearchParams({ redirect: module });
        if (query.size > 0) target.set('redirectParams', query.toString());
        response.writeHead(303, { location: `${prefix}typo3/main?${target}` });
        response.end();
        return;
      }
      if (/html|json/.test(answer.type)) {
        const text = withSitename(answer.body.toString('utf8'), answer.type, project.config().name);
        return sendAnswer(response, { ...answer, body: Buffer.from(text, 'utf8') });
      }
      return sendAnswer(response, answer);
    }
    if (route === '/ajax/icons') {
      return coreAjaxRoute(major, 'icons', url, method === 'GET' ? null : await readBody(request), response);
    }
    const ajax = path.startsWith('/typo3/ajax/');
    const write = method !== 'GET' && method !== 'HEAD';
    options.log(`replay (TYPO3 ${major}): ${write ? 'not saved' : 'not recorded'}: ${method} ${path}${url.search}`);
    if (ajax || request.headers['sec-fetch-dest'] === 'empty') {
      const message = write ? 'Not saved in this demo' : 'Not in this demo';
      send(response, write ? 501 : 404, 'application/json; charset=utf-8', JSON.stringify({ error: message }));
      return;
    }
    const context = await pageContext(project, major);
    const title = write ? 'Not saved' : 'Not in this demo';
    const page = await renderPlaceholderPage(
      context,
      { identifier: 'replay_miss', title, iconIdentifier: null, path: route },
      { dev: options.dev },
      write
        ? { heading: 'Not saved in this demo', text: 'This backend is a recording: nothing you change is saved.' }
        : {
            heading: 'This screen is not in the demo',
            text: 'The demo shows a recording of a real TYPO3 backend. This screen was not recorded.',
          },
    );
    send(response, write ? 501 : 404, 'text/html; charset=utf-8', page.html);
  }

  async function indexPage(response: ServerResponse) {
    const config = project.config();
    const modules = await project.modules();
    const links = config.typo3
      .map(
        (major) =>
          `<h2>TYPO3 ${adapterFor(major).manifest.typo3}</h2><ul>${
            options.frame ? `<li><a href="/${major}/typo3/">Backend</a></li>` : ''
          }${modules
            .map(
              (module) =>
                `<li><a href="${escapeHtml(`/${major}/typo3${module.path}`)}">${escapeHtml(module.identifier)}</a></li>`,
            )
            .join('')}</ul>`,
      )
      .join('');
    send(response, 200, 'text/html; charset=utf-8', `<!DOCTYPE html><title>${escapeHtml(config.name)}</title>${links}`);
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://playground');
    const path = requestPath(url);
    if (path === null) throw new HttpError(400, `Malformed URL: ${url.pathname}`);
    if (path === '/') return indexPage(response);
    if (path === '/_playground/reload.js') return send(response, 200, 'text/javascript', reloadClient);
    if (path === '/_playground/events') {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      response.write(': connected\n\n');
      clients.add(response);
      request.on('close', () => clients.delete(response));
      return;
    }
    const asset = /^\/_t3\/(\d+)\/(public|labels)\/(.+)$/.exec(path);
    if (asset) {
      const major = Number(asset[1]);
      if (!isMajor(major)) throw new HttpError(404, `TYPO3 ${asset[1]} is not bundled`);
      if (asset[2] === 'labels') return labelsRoute(major, (asset[3] ?? '').replace(/\.js$/, ''), response);
      return sendFile(response, join(typo3Dir(major), 'public'), asset[3] ?? '');
    }
    const ext = /^\/_ext\/([a-z0-9_]+)\/(.+)$/.exec(path);
    if (ext) {
      const extension = (await project.extensions()).find((candidate) => candidate.extKey === ext[1]);
      if (!extension) throw new HttpError(404, `Unknown extension ${ext[1]}`);
      return sendFile(response, join(extension.dir, 'Resources/Public'), ext[2] ?? '');
    }
    const replayed = /^\/(\d+)(\/.*)?$/.exec(path);
    const source = replayed ? replays.get(Number(replayed[1]) as Major) : undefined;
    if (replayed && source) return replayRoute(source.major, source, replayed[2] ?? '/', request, response);
    // A root-relative URL a recorded page builds itself (the page preview's frontend link): the major of the page
    // that asked
    const referer = replays.size > 0 ? /^\/(\d+)\//.exec(new URL(request.headers.referer ?? '/', url).pathname) : null;
    const asking = referer ? replays.get(Number(referer[1]) as Major) : undefined;
    if (asking && !path.startsWith('/_playground/')) return replayRoute(asking.major, asking, path, request, response);
    const backend = /^\/(\d+)\/typo3(\/.*)$/.exec(path);
    if (backend) {
      const major = Number(backend[1]);
      if (!isMajor(major) || !project.config().typo3.includes(major)) {
        throw new HttpError(404, `TYPO3 ${backend[1]} is not in playground.json "typo3"`);
      }
      const route = backend[2] ?? '/';
      if (route.startsWith('/ajax/')) return ajaxRoute(major, route.slice('/ajax'.length), request, response);
      if (route.startsWith('/module/')) return moduleRoute(major, route, request, response);
      if (route === '/record/edit') return recordEditRoute(major, request, response);
      if (route === '/' || route === '/main') return frameRoute(major, request, response);
      // StateTrackerController: an empty page the router loads to track browser history
      if (route === '/state-tracker') return send(response, 200, 'text/html; charset=utf-8', '');
      throw new HttpError(501, `${route} isn't available in the playground (no PHP behind the backend)`);
    }
    throw new HttpError(404, `Not found: ${path}`);
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof Error ? error.message : String(error);
      if (status >= 500) options.log(`error: ${message}`);
      if (!response.headersSent) {
        send(
          response,
          status,
          'text/html; charset=utf-8',
          `<!DOCTYPE html><title>${status}</title><pre>${escapeHtml(message)}</pre>`,
        );
      } else {
        response.end();
      }
    });
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port, options.host, () => done());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://${options.host}:${port}`,
    close: () =>
      new Promise((done) => {
        watcher?.close();
        for (const client of clients) client.end();
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
