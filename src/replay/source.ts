import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { type Major, typo3Dir } from '../paths.ts';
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
 * the G12 spike proved for the whole walk: `/typo3…`, `/_assets/`, `/fileadmin/`, `/typo3temp/`, 14's Install Tool at
 * `/?__typo3_install`, and the recorded frontend pages (`frontend`: first path segments, 13's page preview opens
 * `/styleguide-demo-192/`). Only after a delimiter, so a path inside another path stays.
 *
 * `/_assets_install/<hash>/` becomes `/_assets/<hash>/`: the Install Tool publishes the same packages under the same
 * hash a second time (byte-identical), and only the synced `_assets` hold the files nobody loaded while recording.
 */
export function servedText(text: string, prefix: string, frontend: readonly string[] = []): string {
  const escaped = prefix.replaceAll('/', '\\/');
  const roots = frontend.map((root) => root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const plain = new RegExp(
    String.raw`(?<=^|["'(=\s,;]|\\u0022|&quot;)\/(_assets_install\/|(?=typo3(?:[/?"'\s#&]|$)|(?:_assets|fileadmin|typo3temp)\/|\?__typo3_install${roots ? String.raw`|(?:${roots})(?:[/?"'\s#&]|$)` : ''}))`,
    'g',
  );
  const json = new RegExp(
    String.raw`(?<="|&quot;|\\u0022)\\\/(_assets_install\\\/|(?=typo3(?:\\\/|["?])|(?:_assets|fileadmin|typo3temp)\\\/|\?__typo3_install${roots ? String.raw`|(?:${roots})(?:\\\/|["?])` : ''}))`,
    'g',
  );
  return text
    .replace(plain, (_match, install?: string) => (install ? `${prefix}_assets/` : prefix))
    .replace(json, (_match, install?: string) => (install ? `${escaped}_assets\\/` : escaped));
}

/**
 * A store's `index.json`. A body file is a plain name in `bodies/`: the manifest hash is written by whoever built the
 * archive, so it proves integrity, not trust, and `../` would read any file of the machine.
 */
export function readStoreIndex(storeDir: string): StoreEntry[] {
  const index = JSON.parse(readFileSync(join(storeDir, 'index.json'), 'utf8')) as StoreEntry[];
  const bad = index.find((entry) => entry.file !== null && !/^[\w-]+(?:\.[\w-]+)*$/.test(entry.file));
  if (bad) throw new Error(`${storeDir}: body file ${JSON.stringify(bad.file)} of ${bad.key} is not a plain name`);
  return index;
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

/**
 * Why a recording of `tag` can't serve the installed core (`dist/typo3/v<major>`), or null: the prototype renders with
 * the installed core, another patch level than the recording would mix two cores in one frame.
 */
function tagMismatch(major: Major, tag: string): string | null {
  const installed = join(typo3Dir(major), 'manifest.json');
  if (!existsSync(installed)) return null;
  const current = (JSON.parse(readFileSync(installed, 'utf8')) as { tag: string }).tag;
  if (current === tag) return null;
  return `the replay of TYPO3 ${major} was recorded with ${tag}, the installed core is ${current}: use a recording of ${current} (replay.yml records one after each pin change, artifact replay-v${major})`;
}

export class ReplaySource {
  readonly major: Major;
  readonly manifest: Manifest;
  readonly assets: AssetsManifest;
  private readonly storeDir: string;
  private readonly publicDir: string;
  private readonly entries: Map<string, StoreEntry>;
  /** First path segments of the recorded frontend pages (`styleguide-demo-192`) */
  readonly frontend: string[];

  /** Whether `dir` has a store for `major` (`v<major>/store/manifest.json`). */
  static exists(dir: string, major: Major): boolean {
    return existsSync(join(dir, `v${major}`, 'store', 'manifest.json'));
  }

  /** Why the recording of `major` in `dir` can't serve the installed core, or null (also when there is none) */
  static mismatch(dir: string, major: Major): string | null {
    if (!ReplaySource.exists(dir, major)) return null;
    return tagMismatch(major, readManifest(join(dir, `v${major}`, 'store')).tag);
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
    const mismatch = tagMismatch(major, this.manifest.tag);
    if (mismatch) throw new Error(mismatch);
    const index = readStoreIndex(this.storeDir);
    this.entries = new Map(index.map((entry) => [entry.key, entry]));
    // Recorded frontend pages (outside `/typo3`, not the Install Tool): their URLs move below the prefix too
    this.frontend = [
      ...new Set(
        index
          .filter((entry) => entry.type.includes('html') && /^GET \/(?!typo3\b|\?|_assets)[^/?\s]+/.test(entry.key))
          .map((entry) => /^GET \/([^/?\s]+)/.exec(entry.key)?.[1] ?? ''),
      ),
    ].filter((root) => root !== '');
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
    const body = rewritten.test(entry.type)
      ? Buffer.from(servedText(raw.toString('utf8'), prefix, this.frontend), 'utf8')
      : raw;
    const answer: ReplayAnswer = { status: entry.status, type: entry.type, body };
    if (entry.location) answer.location = servedText(entry.location, prefix, this.frontend);
    return answer;
  }

  /** The recorded `/typo3/main` (URLs below `prefix`): `renderReplayFrame()` adds the project and the redirect. */
  frame(prefix: string): ReplayAnswer | null {
    const entry = this.entries.get('GET /typo3/main');
    return entry ? this.served(entry, prefix) : null;
  }

  /** The identifier of the module whose link is `pathname` (below the prefix): deep links open it in the frame. */
  moduleAt(prefix: string, pathname: string): string | null {
    const frame = this.frame(prefix);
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
    // A symlink inside the folder must not lead out of it
    const real = realpathSync(file);
    if (!real.startsWith(realpathSync(this.publicDir) + sep)) return null;
    return statSync(real).isFile() ? real : null;
  }
}
