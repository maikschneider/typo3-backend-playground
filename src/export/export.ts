import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { adapterFor, catalogFile } from '../adapters/index.ts';
import { escapeHtml } from '../html.ts';
import { type Major, typo3Dir } from '../paths.ts';
import { findLabelDomains, labelModule } from '../project/label-domains.ts';
import { type Project, ProjectError } from '../project/project.ts';
import { readXlf } from '../project/xlf.ts';
import { ReplaySource } from '../replay/source.ts';
import { coreAjaxData, frameModel, renderFrame, startModule, systemInformationMenu } from '../server/frame.ts';
import { initialState, mockFile } from '../server/mocks.ts';
import { pageContext, renderModulePage, renderPlaceholderPage, scriptJson } from '../server/module-page.ts';
import { browserModules } from './browser-modules.ts';
import { embedPage, embedScript } from './embed.ts';
import { normalizeBase, rebase } from './rebase.ts';
import { exportReplay, replayStubScript, stubPage } from './replay.ts';
import { runtimeScript } from './runtime.ts';
import { readScenario, scenarioNames } from './scenario.ts';

/**
 * `tbp export` (PLAN.md 11): the project as a static site. Pages are rendered by the same code as `tbp serve
 * --frame`; `rebase()` moves every URL below `--base`, and `_playground/runtime.js` replaces the server.
 */

export interface ExportOptions {
  out: string;
  /** URL path the site is served from, `/` or `/sub/path/` */
  base: string;
  majors: Major[];
  /** `--replay <bundle>`: the recorded backend (`npm run replay:bundle` layout) instead of placeholder modules */
  replay?: string;
}

export interface ExportResult {
  files: number;
  warnings: string[];
}

/** What the presenter needs (`_playground/site.json`). */
export interface SiteConfig {
  name: string;
  majors: Major[];
  /** Badge text, or false without a badge (`playground.json` `badge`) */
  badge: string | false;
  scenarios: Record<string, string>;
}

/** What the mock layer needs per version (`_playground/v<major>/core.json`). */
export interface CoreData {
  icons: unknown;
  pageTree: unknown;
  pageTreeConfiguration: unknown;
  bookmarks: unknown;
  systemInformation: string;
  /** Path below `/<major>/typo3/ajax` → core route, as the frame settings recorded them */
  framePaths: Record<string, string>;
  /** Core routes the playground doesn't answer (501 instead of 404) */
  coreRoutes: string[];
  /** Path below `/<major>/typo3/ajax` → prototype route and its mock file in `_playground/mocks/` (null: none) */
  routes: Record<string, { identifier: string; mock: string | null }>;
}

const defaultBadge = 'Prototype · sample data';
const replayBadge = 'Recorded TYPO3 backend · sample data';

/** Refuses to empty a folder that isn't an earlier export, or that holds the project. */
function prepareOut(out: string, project: Project): void {
  const target = resolve(out);
  const root = resolve(project.root);
  if (root === target || root.startsWith(target + sep)) {
    throw new ProjectError(`--out ${out} contains the project; choose a folder of its own, e.g. site/`);
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    if (!existsSync(join(target, '_playground/runtime.js'))) {
      throw new ProjectError(`--out ${out} is not empty and is not an earlier export; remove it or choose another`);
    }
    rmSync(target, { recursive: true, force: true });
  }
  mkdirSync(target, { recursive: true });
}

export async function exportSite(project: Project, options: ExportOptions): Promise<ExportResult> {
  const base = normalizeBase(options.base);
  const config = project.config();
  const out = resolve(options.out);
  // A bundle may hold some of the majors (as with serve --replay); checked before --out is emptied
  const replayed = new Set<Major>();
  if (options.replay) {
    for (const major of options.majors) {
      if (!ReplaySource.exists(options.replay, major)) continue;
      new ReplaySource(options.replay, major);
      replayed.add(major);
    }
    if (replayed.size === 0) {
      throw new ProjectError(
        `${options.replay} holds no recording of TYPO3 ${options.majors.join(' or ')} (expected v<major>/store/manifest.json)`,
      );
    }
  }
  prepareOut(out, project);
  let files = 0;
  const warnings: string[] = [];
  const write = (path: string, content: string | Buffer) => {
    const file = join(out, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    files++;
  };
  const copy = (from: string, to: string) => {
    cpSync(from, join(out, to), { recursive: true });
    files += countFiles(from);
  };
  const tag = (major: Major, module?: string, replay?: 'frame' | 'document') =>
    `<script src="${base}_playground/runtime.js" data-base="${escapeHtml(base)}" data-major="${major}"${
      module ? ` data-module="${escapeHtml(module)}"` : ''
    }${replay ? ` data-replay="${replay}"` : ''}></script>`;
  const labelDomains = new Map<Major, string[]>();
  const page = (major: Major, html: string, module?: string) =>
    withLabelFiles(rebase(html, base), labelDomains.get(major) ?? []).replace(
      /<head\b[^>]*>/i,
      (head) => `${head}\n${tag(major, module, replayed.has(major) && module ? 'document' : undefined)}`,
    );

  const extensions = await project.extensions();
  for (const extension of extensions) {
    const publicDir = join(extension.dir, 'Resources/Public');
    if (existsSync(publicDir)) copy(publicDir, `_ext/${extension.extKey}`);
  }

  const routes: CoreData['routes'] = {};
  for (const route of await project.ajaxRoutes()) {
    const file = mockFile(project.root, route.identifier);
    // `.js`: static hosts don't all serve `.mjs` as JavaScript
    const mock = file === null ? null : `${route.identifier}${file.endsWith('.mjs') ? '.js' : '.json'}`;
    if (file !== null && mock !== null) copy(file, `_playground/mocks/${mock}`);
    routes[route.path] = { identifier: route.identifier, mock };
  }
  write('_playground/state.json', `${JSON.stringify(initialState(project.root), null, 2)}\n`);

  const scenarios: Record<string, string> = {};
  for (const major of options.majors) {
    if (!config.typo3.includes(major)) throw new ProjectError(`TYPO3 ${major} is not in playground.json "typo3"`);
    const context = await pageContext(project, major);
    const model = await frameModel(context);
    const frameSettings = JSON.parse(catalogFile(major, 'frame/settings.json')) as { ajaxUrls: Record<string, string> };
    const dist = typo3Dir(major);
    copy(join(dist, 'public'), `_t3/${major}/public`);
    if (existsSync(join(dist, 'labels'))) copy(join(dist, 'labels'), `_t3/${major}/labels`);
    for (const file of ['LICENSE.txt', 'THIRD-PARTY-NOTICES.md']) {
      if (existsSync(join(dist, file))) copy(join(dist, file), `_t3/${major}/${file}`);
    }
    const ownLabels: Record<string, string> = {};
    for (const extension of extensions) {
      for (const [domain, file] of findLabelDomains(extension.dir, extension.extKey)) {
        write(`_t3/${major}/labels/${domain}.js`, labelModule(readXlf(join(extension.dir, file))));
        ownLabels[`~labels/${domain}`] = `${base}_t3/${major}/labels/${domain}.js`;
      }
    }
    const labelsDir = join(out, `_t3/${major}/labels`);
    if (existsSync(labelsDir)) {
      labelDomains.set(
        major,
        readdirSync(labelsDir)
          .filter((file) => file.endsWith('.js'))
          .map((file) => file.slice(0, -'.js'.length)),
      );
    }

    if (options.replay && !replayed.has(major)) {
      warnings.push(`TYPO3 ${major}: ${options.replay} has no recording of it, its modules stay placeholders`);
    }
    if (options.replay && replayed.has(major)) {
      // The recorded backend: frame, core modules and their AJAX from the recording, the prototype's pages rendered
      const replayed = await exportReplay(major, {
        project,
        context,
        bundle: options.replay,
        base,
        write,
        copy,
        ownLabels,
        runtimeTag: (kind) => tag(major, undefined, kind),
      });
      for (const module of replayed.prototypes) {
        if (!module.prototype) continue;
        const rendered = await renderModulePage(context, module.prototype, { dev: false });
        warnings.push(...rendered.warnings.map((warning) => `TYPO3 ${major}: ${warning}`));
        write(`${major}/typo3${module.path}/index.html`, page(major, rendered.html, module.identifier));
      }
    } else {
      const start = startModule(model, project, null);
      const frame = await renderFrame(context, model, start, `/${major}/typo3${start.path}`, { dev: false });
      write(`${major}/typo3/index.html`, page(major, frame));
      write(`${major}/typo3/main/index.html`, page(major, frame));
      write(`${major}/typo3/state-tracker/index.html`, '');
      // Core's Persistent storage can load the user settings with a synchronous XMLHttpRequest, which the fetch shim
      // can't answer; a file answers it with no settings, like `tbp serve` does.
      const userSettings = frameSettings.ajaxUrls.usersettings_process?.split('?')[0];
      for (const path of [userSettings, `/${major}/typo3/ajax/_core/usersettings_process`]) {
        if (path) write(path.slice(1), '{}');
      }
      for (const module of model.modules) {
        const rendered = module.prototype
          ? await renderModulePage(context, module.prototype, { dev: false })
          : await renderPlaceholderPage(context, module, { dev: false });
        warnings.push(...rendered.warnings.map((warning) => `TYPO3 ${major}: ${warning}`));
        write(`${major}/typo3${module.path}/index.html`, page(major, rendered.html, module.identifier));
      }
    }

    const data = coreAjaxData(project, major);
    const ajaxBase = `/${major}/typo3/ajax`;
    const core: CoreData = {
      icons: context.icons.registry.data,
      pageTree: data.pageTree(),
      pageTreeConfiguration: data.pageTreeConfiguration(),
      bookmarks: data.bookmarks(),
      systemInformation: systemInformationMenu(major),
      framePaths: Object.fromEntries(
        Object.entries(frameSettings.ajaxUrls)
          .filter(([, url]) => url.startsWith(`${ajaxBase}/`))
          .map(([identifier, url]) => [url.split('?')[0]?.slice(ajaxBase.length) ?? '', identifier]),
      ),
      coreRoutes: [
        ...new Set([
          ...Object.keys(frameSettings.ajaxUrls),
          ...Object.keys((adapterFor(major).settings({}) as { ajaxUrls: Record<string, string> }).ajaxUrls),
        ]),
      ],
      routes,
    };
    write(`_playground/v${major}/core.json`, rebase(JSON.stringify(core), base));

    const identifiers = model.modules.map((module) => module.identifier);
    for (const name of scenarioNames(project.root)) {
      const scenario = readScenario(project.root, name, identifiers);
      scenarios[name] = scenario.title;
      write(`_playground/scenarios/${name}.json`, `${JSON.stringify(scenario, null, 2)}\n`);
    }
  }

  const site: SiteConfig = {
    name: config.name,
    majors: options.majors,
    badge: config.badge ?? (replayed.size > 0 ? replayBadge : defaultBadge),
    scenarios,
  };
  write('_playground/site.json', `${JSON.stringify(site, null, 2)}\n`);
  write('_playground/runtime.js', runtimeScript);
  const clients = ['client/mock-layer.js', 'client/presenter.js'];
  if (replayed.size > 0) {
    write('_playground/replay-stub.js', replayStubScript());
    // Every address the recording lacks (or a host without the stub's folder) lands on the dispatcher too
    write('404.html', stubPage(base, [...replayed]));
    clients.push('client/replay-layer.js');
  }
  for (const [path, code] of browserModules(clients)) {
    write(`_playground/lib/${path}`, code);
  }
  write('_playground/embed.js', embedScript);
  write('embed.html', embedPage(site, base));
  write('index.html', landingPage(site, base));
  // GitHub Pages' Jekyll drops folders starting with `_` (`_playground`, `_assets`, `_replay`)
  write('.nojekyll', '');
  return { files, warnings };
}

/**
 * `~labels/<domain>` resolves to a URL without `.js`, which only a server can answer as JavaScript; a static host
 * needs the file name. One import map entry per label domain points there (an exact entry beats the prefix).
 */
function withLabelFiles(html: string, domains: string[]): string {
  if (domains.length === 0) return html;
  return html.replace(
    /(<script type="importmap">)([\s\S]*?)(<\/script>)/,
    (_match, open: string, json: string, close: string) => {
      const map = JSON.parse(json) as { imports: Record<string, string> };
      const prefix = map.imports['~labels/'];
      if (prefix === undefined) return open + json + close;
      for (const domain of domains) map.imports[`~labels/${domain}`] = `${prefix}${domain}.js`;
      return open + scriptJson(map) + close;
    },
  );
}

function countFiles(path: string): number {
  if (statSync(path).isFile()) return 1;
  return readdirSync(path, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile()).length;
}

/** `index.html`: the backend and the tours per version. */
function landingPage(site: SiteConfig, base: string): string {
  const versions = site.majors
    .map((major) => {
      const backend = `${base}${major}/typo3/`;
      const tours = Object.entries(site.scenarios)
        .map(
          ([name, title]) =>
            `<li><a href="${escapeHtml(`${backend}?tour=${encodeURIComponent(name)}`)}">Tour: ${escapeHtml(title)}</a></li>`,
        )
        .join('');
      return `<h2>TYPO3 ${adapterFor(major).manifest.typo3}</h2><ul><li><a href="${escapeHtml(backend)}">Backend</a></li>${tours}</ul>`;
    })
    .join('\n');
  const badge = site.badge === false ? '' : `<p>${escapeHtml(site.badge)}</p>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(site.name)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem}</style>
</head>
<body>
<h1>${escapeHtml(site.name)}</h1>
${badge}
${versions}
<p>To put it on a page of this origin: <a href="${escapeHtml(base)}embed.html">embed.html</a> (TYPO3 13 needs the same origin).</p>
<p><small>A click dummy built with typo3-backend-playground: the real TYPO3 backend CSS and JavaScript with sample data, no PHP behind it. TYPO3 is GPL-2.0-or-later, see the license and notices next to the core assets (<code>_t3/&lt;version&gt;/</code>).</small></p>
</body>
</html>
`;
}
