import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeHtml } from '../html.ts';
import type { Major } from '../paths.ts';
import type { Project } from '../project/project.ts';
import { keyScript } from '../replay/key.ts';
import { ReplaySource, readStoreIndex, type StoreEntry } from '../replay/source.ts';
import { type FrameModule, renderReplayFrame, replayFrameModel, withSitename } from '../server/frame.ts';
import { type PageContext, scriptJson } from '../server/module-page.ts';
import { rebase } from './rebase.ts';

/**
 * `tbp export --replay <bundle>` (PLAN.md 13.6, the G12 bootstrap dispatcher): a recorded TYPO3 backend as static
 * files below `<base><major>/`. A static host can't pick a file by query string, so every recorded document path gets
 * a stub (`index.html`, and `404.html` for the rest) that computes the request key from `location` (`requestKey`,
 * the recorder's own function as source) and writes the stored document; `runtime.js` answers fetches the same way.
 *
 * Layout per major: `_assets/` (the synced public files, the Install Tool's too), `_replay/index.json` (key → [body file, status, type, redirect]), `_replay/bodies/`, `_replay/labels/` (label
 * modules: an import needs a file with an extension), `_replay/modules.json` (module link → identifier, for deep
 * links), `_replay/LICENSE.txt` and the notices of the assets.
 */

/** `_replay/index.json`: request key → [body file below `_replay/`, status, content type, redirect target]. */
export type ReplayIndex = Record<string, [string | null, number, string, string?]>;

export interface ReplayExportContext {
  project: Project;
  context: PageContext;
  bundle: string;
  base: string;
  write: (path: string, content: string | Buffer) => void;
  copy: (from: string, to: string) => void;
  /** The prototype's label modules (`~labels/<domain>` → URL): its scripts in the recorded frame import them too */
  ownLabels?: Record<string, string>;
  /** The `<script>` of `runtime.js` for the recorded frame or a recorded document of this major */
  runtimeTag: (kind: 'frame' | 'document') => string;
}

/** Text answers carry backend URLs (moved below the prefix) and the site name. */
const text = /html|json/;
const extensions: [RegExp, string][] = [
  [/html/, '.html'],
  [/json/, '.json'],
  [/javascript/, '.js'],
  [/css/, '.css'],
  [/svg/, '.svg'],
  [/plain/, '.txt'],
];

/** A label module's domain and kind: 14's backend (`/typo3/language/domain/…/<domain>`) or Install Tool labels. */
function labelOf(url: URL): { kind: 'backend' | 'install'; domain: string } | null {
  const backend = /^\/typo3\/language\/domain\/[^/]+\/[^/]+\/([^/]+)$/.exec(url.pathname);
  if (backend?.[1]) return { kind: 'backend', domain: backend[1] };
  if (url.searchParams.has('__typo3_install') && url.searchParams.get('install[action]') === 'labels') {
    const domain = url.searchParams.get('install[domain]');
    if (domain) return { kind: 'install', domain };
  }
  return null;
}

export interface ReplayExportResult {
  /** The prototype's modules as the recorded frame places them (the caller renders their pages) */
  prototypes: FrameModule[];
  entries: number;
  documents: number;
  bytes: number;
}

export async function exportReplay(major: Major, options: ReplayExportContext): Promise<ReplayExportResult> {
  const { project, context, base, write } = options;
  const source = new ReplaySource(options.bundle, major);
  const prefix = `${base}${major}/`;
  const name = project.config().name;
  const storeDir = join(options.bundle, `v${major}`, 'store');
  const publicDir = join(options.bundle, `v${major}`, 'public');

  options.copy(join(publicDir, '_assets'), `${major}/_assets`);
  for (const file of ['LICENSE.txt', 'THIRD-PARTY-NOTICES.md', 'SOURCE.md']) {
    if (existsSync(join(publicDir, file))) options.copy(join(publicDir, file), `${major}/_replay/${file}`);
  }

  const index = readStoreIndex(storeDir);
  const raw = (entry: StoreEntry) =>
    entry.file ? readFileSync(join(storeDir, 'bodies', entry.file)) : Buffer.alloc(0);

  // Label modules: a static host serves `~labels/<domain>` only as a file with an extension, so each recorded domain
  // gets one and an exact import map entry (it beats the `~labels/` prefix)
  const labels: Record<'backend' | 'install', Record<string, string>> = { backend: {}, install: {} };
  for (const entry of index) {
    const label = labelOf(new URL(entry.url, 'http://recording'));
    if (!label || entry.status !== 200 || !entry.file) continue;
    const file = `_replay/labels/${label.kind}/${label.domain}.js`;
    write(`${major}/${file}`, raw(entry));
    labels[label.kind][`~labels/${label.domain}`] = `${prefix}${file}`;
  }
  const withLabels = (html: string, own: Record<string, string> = {}) =>
    html.replace(
      /(<script\b[^>]*\btype="importmap"[^>]*>)([\s\S]*?)(<\/script>)/,
      (match, open: string, json: string, close: string) => {
        const map = JSON.parse(json) as { imports: Record<string, string> } & Record<string, unknown>;
        const imports = { ...map.imports, ...own };
        const kind = (url: string) => (url.includes('__typo3_install') ? labels.install : labels.backend);
        for (const [specifier, url] of Object.entries(map.imports)) {
          if (!specifier.startsWith('~labels/')) continue;
          // 14's backend maps the `~labels/` prefix, the Install Tool each domain to a URL with a query
          if (specifier === '~labels/') Object.assign(imports, kind(url));
          else imports[specifier] = kind(url)[specifier] ?? url;
        }
        if (JSON.stringify(imports) === JSON.stringify(map.imports)) return match;
        return open + scriptJson({ ...map, imports }) + close;
      },
    );
  const withRuntime = (html: string, kind: 'frame' | 'document' = 'document') =>
    html.replace(/<head\b[^>]*>/i, (head) => `${head}\n${options.runtimeTag(kind)}`);

  // The frame: the recorded `/typo3/main` with the prototype in menu and import map (as `serve --replay` renders
  // it); `runtime.js` opens `redirect` before core's router renders
  const recordedFrame = source.frame(prefix);
  if (!recordedFrame) throw new Error(`The TYPO3 ${major} recording has no backend frame`);
  const frameHtml = recordedFrame.body.toString('utf8');
  const frame = withRuntime(
    withLabels(
      rebase(await renderReplayFrame(context, frameHtml, null, null, { dev: false }), base),
      options.ownLabels,
    ),
    'frame',
  );
  write(`${major}/typo3/index.html`, frame);
  write(`${major}/typo3/main/index.html`, frame);
  // Core's Persistent storage loads the user settings with a synchronous XMLHttpRequest (`?action=getAll`), which
  // runtime.js can't answer; a file answers it with no settings, as the placeholder export and `tbp serve` do. When it
  // fires depends on timing (a cold start on a slow runner), so the recording rarely has it.
  const userSettings = /"usersettings_process":"([^"?]+)/.exec(frameHtml)?.[1]?.replaceAll('\\/', '/');
  const below = `${base}${major}`;
  if (userSettings?.startsWith(`${below}/typo3/ajax/`)) write(`${major}${userSettings.slice(below.length)}`, '{}');
  const model = await replayFrameModel(context, frameHtml);
  const prototypes = model.modules.filter((module) => module.prototype);
  const ownPaths = new Set(
    model.modules.filter((module) => module.prototype).map((module) => `/typo3${module.path}`.replace(/\/$/, '')),
  );
  // Deep links: a module document opened as the top window goes to the frame (core's `BackendModuleValidator`)
  const modules: Record<string, string> = {};
  for (const [identifier, entry] of Object.entries(model.information)) {
    if (entry.link === '') continue;
    // Recorded links sit below the prefix, the prototype's below `/<major>/`: the key path starts at `/typo3`
    const pathname = entry.link.split('?')[0] ?? '';
    const at = pathname.search(/\/typo3(?:\/|$)/);
    if (at >= 0) modules[pathname.slice(at).replace(/\/$/, '')] = identifier;
  }
  write(`${major}/_replay/modules.json`, JSON.stringify(modules));

  const out: ReplayIndex = {};
  const written = new Map<string, string>();
  const documents = new Set<string>();
  let bytes = 0;
  for (const entry of index) {
    const url = new URL(entry.url, 'http://recording');
    // Install Tool files: `servedText()` points them to the same files in `_assets/`
    if (url.pathname.startsWith('/_assets_install/')) continue;
    let body = raw(entry);
    if (text.test(entry.type) && entry.file) {
      let value = withSitename(source.served(entry, prefix).body.toString('utf8'), entry.type, name);
      if (entry.type.includes('html')) value = withRuntime(withLabels(value));
      body = Buffer.from(value, 'utf8');
    }
    let file: string | null = null;
    if (entry.file) {
      const extension = extensions.find(([pattern]) => pattern.test(entry.type))?.[1] ?? '.bin';
      const hash = createHash('sha1').update(body).digest('hex').slice(0, 20);
      file = `bodies/${hash}${extension}`;
      if (!written.has(file)) {
        write(`${major}/_replay/${file}`, body);
        written.set(file, entry.key);
        bytes += body.length;
      }
    }
    const location = entry.location ? source.served(entry, prefix).location : undefined;
    out[entry.key] = location ? [file, entry.status, entry.type, location] : [file, entry.status, entry.type];
    // A stub at every recorded document path: the frame and the prototype's pages are real files
    const path = url.pathname.replace(/\/$/, '');
    const frontend = source.frontend.some((root) => path === `/${root}` || path.startsWith(`/${root}/`));
    if (
      entry.key.startsWith('GET ') &&
      entry.type.includes('html') &&
      !path.startsWith('/typo3/ajax/') &&
      (path === '' || path.startsWith('/typo3') || frontend) &&
      path !== '/typo3' &&
      path !== '/typo3/main' &&
      !ownPaths.has(path)
    ) {
      documents.add(path);
    }
  }
  write(`${major}/_replay/index.json`, JSON.stringify(out));
  for (const path of documents) write(`${major}${path}/index.html`, stubPage(base, [major]));
  if (!documents.has('')) write(`${major}/index.html`, stubPage(base, [major]));
  return { prototypes, entries: Object.keys(out).length, documents: documents.size, bytes };
}

/** The file at every recorded document path and `404.html`: `_playground/replay-stub.js` does the rest. */
export function stubPage(base: string, majors: readonly Major[]): string {
  const src = escapeHtml(`${base}_playground/replay-stub.js`);
  return `<!DOCTYPE html>\n<meta charset="utf-8">\n<title>TYPO3</title>\n<script src="${src}" data-base="${escapeHtml(base)}" data-majors="${majors.join(',')}"></script>\n`;
}

/**
 * `_playground/replay-stub.js`, a classic script (only those may `document.write`): `requestKey` as source, then the
 * dispatcher. Order: `<base><major>/` alone → the backend; a module document outside the frame → the frame with
 * `redirect`; else the stored document for the key of `location`, or "Not in this demo".
 */
export function replayStubScript(): string {
  return `${keyScript()}
(() => {
  const { base, majors } = document.currentScript.dataset;
  // location.pathname is percent-encoded, a base with a space isn't
  const scope = new RegExp(
    '^' + encodeURI(base).replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&') + '(' + majors.split(',').join('|') + ')(/.*|$)',
  ).exec(location.pathname);
  const page = (title, text) => {
    document.open();
    document.write('<!DOCTYPE html><meta charset="utf-8"><title>' + title + '</title><body style="font:14px/1.5 system-ui,sans-serif;padding:2rem"><h1 style="font-size:1.25rem">' + title + '</h1><p>' + text + '</p>');
    document.close();
  };
  if (!scope) return page('Not in this demo', 'This address is outside the demo.');
  const major = scope[1];
  const prefix = base + major;
  const path = scope[2] || '/';
  if ((path === '/' || path === '') && location.search === '') return location.replace(prefix + '/typo3/');
  const framed = () => {
    try {
      for (let win = window; win !== win.parent; win = win.parent) {
        if (win.parent.document.querySelector('typo3-backend-module-router')) return true;
      }
    } catch {
      // a cross-origin ancestor: not the backend frame
    }
    return false;
  };
  // index.json and modules.json revalidate (a new export replaces them), the hash-named bodies never change
  const json = (file) => fetch(prefix + '/_replay/' + file, { cache: 'no-cache' }).then((response) => {
    if (!response.ok) throw new Error(file + ': ' + response.status);
    return response.json();
  });
  (async () => {
    if (window.top === window || !framed()) {
      const modules = await json('modules.json');
      const module = modules[path.replace(/\\/$/, '')];
      if (module) {
        const params = new URLSearchParams(location.search);
        params.delete('token');
        const target = new URLSearchParams({ redirect: module });
        if (params.size > 0) target.set('redirectParams', params.toString());
        return location.replace(prefix + '/typo3/main/?' + target);
      }
    }
    const index = await json('index.json');
    const key = requestKey('GET', path, location.search, '', '');
    const entry = index[key];
    if (!entry) {
      console.warn('[tbp replay] not recorded: ' + key);
      return page('Not in this demo', 'This page wasn\\u2019t recorded. The demo shows a recorded TYPO3 backend; not every link leads somewhere.');
    }
    const [file, , type, target] = entry;
    if (target) return location.replace(target);
    // Neither HTML nor text (an image, a download): the browser shows the file itself
    if (file && !/html|text|json|javascript|xml/.test(type)) return location.replace(prefix + '/_replay/' + file);
    // A missing body (a half-uploaded redeploy) is the host's 404.html, which loads this stub again: never write it
    const body = file
      ? await fetch(prefix + '/_replay/' + file).then((response) => {
          if (!response.ok) throw new Error(file + ': ' + response.status);
          return response.text();
        })
      : '';
    document.open();
    // A text answer (TSconfig sources) as Chromium shows text/plain: standards mode, and a newline for the one the parser drops after <pre>
    document.write(
      type.includes('html')
        ? body
        : '<!DOCTYPE html><html><head><meta name="color-scheme" content="light dark"></head><body><pre style="word-wrap: break-word; white-space: pre-wrap;">\\n' +
            body.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]) +
            '</pre></body></html>',
    );
    document.close();
  })().catch((error) => page('The demo could not load', String(error.message).replace(/[<>&]/g, '')));
})();
`;
}
