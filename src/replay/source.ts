import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Major } from '../paths.ts';
import { requestKey } from './key.ts';
import { type AssetsManifest, type Manifest, readAssetsManifest, readManifest } from './manifest.ts';

/**
 * A recorded TYPO3 backend for `serve --replay` (PLAN.md 13.6): the store (`store/index.json` + bodies) and the
 * public assets (`public/_assets/…`) of one major, laid out as `<dir>/v<major>/{store,public}` (`npm run
 * replay:bundle`). Answers below a URL prefix (`/14/`): the stored documents ask for root-relative URLs
 * (`/typo3/…`, `/_assets/…`), which `served()` moves below the prefix, so two majors share one origin.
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

export interface ReplayAnswer {
  status: number;
  type: string;
  body: Buffer;
  /** Redirect target below the prefix */
  location?: string;
}

/** Text answers whose URLs move below the prefix (scripts and styles come from the assets, not the store). */
const rewritten = /html|json/;

/**
 * Root-relative backend URLs → below `prefix` (`/14/`), plain, HTML-escaped (`&quot;`) and JSON-escaped (`\/`), as
 * the G12 spike proved for the whole walk: `/typo3…`, `/_assets/`, `/_assets_install/`, `/fileadmin/`, `/typo3temp/`
 * and 14's Install Tool at `/?__typo3_install`. Only after a delimiter, so a path inside another path stays.
 */
export function servedText(text: string, prefix: string): string {
  const escaped = prefix.replaceAll('/', '\\/');
  return text
    .replace(
      /(?<=^|["'(=\s,;]|\\u0022|&quot;)\/(?=typo3(?:[/?"'\s#&]|$)|(?:_assets(?:_install)?|fileadmin|typo3temp)\/|\?__typo3_install)/g,
      prefix,
    )
    .replace(
      /(?<="|&quot;|\\u0022)\\\/(?=typo3(?:\\\/|["?])|(?:_assets(?:_install)?|fileadmin|typo3temp)\\\/|\?__typo3_install)/g,
      escaped,
    );
}

interface ModuleLink {
  name: string;
  aliases: string[];
  link: string;
}

/** `data-modules-information` of a frame document (HTML-escaped JSON). */
function modulesInformation(html: string): Record<string, ModuleLink> {
  const attribute = /data-modules-information="([^"]*)"/.exec(html)?.[1];
  if (!attribute) return {};
  const json = attribute.replace(/&(quot|#0?39|lt|gt|amp);/g, (_match, name: string) =>
    name === 'quot' ? '"' : name === 'lt' ? '<' : name === 'gt' ? '>' : name === 'amp' ? '&' : "'",
  );
  return JSON.parse(json) as Record<string, ModuleLink>;
}

export class ReplaySource {
  readonly major: Major;
  readonly manifest: Manifest;
  readonly assets: AssetsManifest;
  private readonly storeDir: string;
  private readonly publicDir: string;
  private readonly entries: Map<string, StoreEntry>;

  /** Whether `dir` has a store for `major` (`v<major>/store/manifest.json`). */
  static exists(dir: string, major: Major): boolean {
    return existsSync(join(dir, `v${major}`, 'store', 'manifest.json'));
  }

  constructor(dir: string, major: Major) {
    this.major = major;
    this.storeDir = join(dir, `v${major}`, 'store');
    this.publicDir = join(dir, `v${major}`, 'public');
    if (!existsSync(join(this.storeDir, 'manifest.json'))) {
      throw new Error(`no replay store for TYPO3 ${major} in ${dir} (expected v${major}/store/manifest.json)`);
    }
    this.manifest = readManifest(this.storeDir);
    if (this.manifest.major !== major) {
      throw new Error(`${this.storeDir} holds TYPO3 ${this.manifest.major}, not ${major}`);
    }
    this.assets = readAssetsManifest(this.publicDir, major, this.manifest.tag);
    const index = JSON.parse(readFileSync(join(this.storeDir, 'index.json'), 'utf8')) as StoreEntry[];
    this.entries = new Map(index.map((entry) => [entry.key, entry]));
  }

  /** The stored entry for a request below the prefix (`pathname` without it), or null. */
  entry(method: string, pathname: string, search: string, body: string, contentType: string): StoreEntry | null {
    return this.entries.get(requestKey(method, pathname, search, body, contentType)) ?? null;
  }

  /** The stored answer, its URLs below `prefix`; null when the store has none. */
  answer(
    method: string,
    pathname: string,
    search: string,
    body: string,
    contentType: string,
    prefix: string,
  ): ReplayAnswer | null {
    const entry = this.entry(method, pathname, search, body, contentType);
    return entry ? this.served(entry, prefix) : null;
  }

  served(entry: StoreEntry, prefix: string): ReplayAnswer {
    const raw = entry.file ? readFileSync(join(this.storeDir, 'bodies', entry.file)) : Buffer.alloc(0);
    const body = rewritten.test(entry.type) ? Buffer.from(servedText(raw.toString('utf8'), prefix), 'utf8') : raw;
    const answer: ReplayAnswer = { status: entry.status, type: entry.type, body };
    if (entry.location) answer.location = servedText(entry.location, prefix);
    return answer;
  }

  /**
   * `/typo3/main`, as core's `BackendController` renders it for `redirect` (module identifier or alias) and
   * `redirectParams`: the recorded frame with the router pointing at that module. Unknown modules open the recorded
   * start module.
   */
  frame(prefix: string, redirect: string | null, redirectParams: string | null): ReplayAnswer | null {
    const entry = this.entries.get('GET /typo3/main');
    if (!entry) return null;
    const answer = this.served(entry, prefix);
    const html = answer.body.toString('utf8');
    const module = redirect ? this.module(html, redirect) : null;
    if (!module) return answer;
    const parameters = new URLSearchParams(redirectParams ?? '');
    parameters.delete('token');
    parameters.set('token', 'playground');
    const endpoint = `${module.link.split('?')[0]}?${parameters}`;
    const router = html.replace(/<typo3-backend-module-router\b[^>]*>/, (tag) =>
      tag
        .replace(/(\smodule=")[^"]*"/, `$1${module.name}"`)
        .replace(/(\sendpoint=")[^"]*"/, `$1${endpoint.replaceAll('&', '&amp;')}"`),
    );
    return { ...answer, body: Buffer.from(router, 'utf8') };
  }

  /** The frame's module information for an identifier or alias (`data-modules-information`, links below the prefix). */
  private module(html: string, identifier: string): ModuleLink | null {
    const information = modulesInformation(html);
    const found =
      information[identifier] ?? Object.values(information).find((entry) => entry.aliases.includes(identifier));
    return found && found.link !== '' ? found : null;
  }

  /** The identifier of the module whose link is `pathname` (below the prefix): deep links open it in the frame. */
  moduleAt(prefix: string, pathname: string): string | null {
    const frame = this.frame(prefix, null, null);
    if (!frame) return null;
    const trim = (path: string) => (path.split('?')[0] ?? '').replace(/\/$/, '');
    const found = Object.values(modulesInformation(frame.body.toString('utf8'))).find(
      (entry) => entry.link !== '' && trim(entry.link) === trim(pathname),
    );
    return found?.name ?? null;
  }

  /** A public asset (`/_assets/<hash>/…`, path without the prefix), or null when the sync has no such file. */
  assetFile(pathname: string): string | null {
    if (!pathname.startsWith('/_assets/')) return null;
    const file = resolve(this.publicDir, `.${sep}${pathname}`);
    if (!file.startsWith(resolve(this.publicDir) + sep) || !existsSync(file)) return null;
    const real = realpathSync(file);
    return statSync(real).isFile() ? real : null;
  }
}
