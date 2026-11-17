import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adapterFor } from '../adapters/index.ts';
import { createPageRendererState, type FluidEnvironment, FluidLite, type Value } from '../fluid-lite/render.ts';
import { escapeHtml } from '../html.ts';
import { type Major, typo3Dir } from '../paths.ts';
import {
  composeImportMap,
  type ImportMap,
  type ImportMapResolver,
  mergeImportMaps,
  resolveExtPath,
} from '../project/importmap.ts';
import { type Extension, type Module, type Project, ProjectError } from '../project/project.ts';
import { Icons } from './icons.ts';
import { Labels } from './labels.ts';

export interface PageContext {
  project: Project;
  major: Major;
  extensions: Extension[];
  labels: Labels;
  icons: Icons;
  resolver: ImportMapResolver;
  publicUrl: (path: string) => string;
}

export async function pageContext(project: Project, major: Major): Promise<PageContext> {
  const extensions = await project.extensions();
  const own = new Set(extensions.map((extension) => extension.extKey));
  const sysexts = adapterFor(major).manifest.sysexts;
  const resolver: ImportMapResolver = {
    publicUrl: (extKey) =>
      own.has(extKey) ? `/_ext/${extKey}/` : sysexts.includes(extKey) ? `/_t3/${major}/public/${extKey}/` : null,
    virtual: (name) => (name === 'labels/' ? `/_t3/${major}/labels/` : null),
  };
  const publicUrl = (path: string) => resolveExtPath(path, resolver, 'resource');
  return {
    project,
    major,
    extensions,
    labels: new Labels(major, extensions),
    icons: new Icons(major, extensions, publicUrl),
    resolver,
    publicUrl,
  };
}

export function importMap(context: PageContext): ImportMap {
  const core = JSON.parse(readFileSync(join(typo3Dir(context.major), 'importmap.json'), 'utf8')) as ImportMap;
  const prototype = composeImportMap(
    context.extensions.map((extension) => ({
      extKey: extension.extKey,
      file: join(extension.dir, 'Configuration/JavaScriptModules.php'),
      config: extension.javaScriptModules,
    })),
    context.resolver,
  );
  return mergeImportMaps(core, prototype);
}

export async function ajaxUrls(context: PageContext): Promise<Record<string, string>> {
  const base = `/${context.major}/typo3/ajax`;
  const urls: Record<string, string> = {
    icons: `${base}/_core/icons`,
    usersettings_process: `${base}/_core/usersettings_process`,
  };
  for (const route of await context.project.ajaxRoutes()) urls[route.identifier] = base + route.path;
  return urls;
}

/** JSON for an inline `<script>`: `</script>` and `<!--` can't break out. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003C');
}

/** Module title like `BaseModule::createFromConfiguration()`: LLL file, label array or (14) domain. */
export function moduleTitle(module: Module, labels: Labels): string {
  const config = module.config.labels;
  let reference: [string, string] | null = null;
  if (typeof config === 'string' && config.startsWith('LLL:')) {
    reference = [config.slice('LLL:'.length), 'mlang_tabs_tab'];
  } else if (typeof config === 'string' && /^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(config)) {
    reference = [config, 'title'];
  } else if (config && typeof config === 'object' && !Array.isArray(config) && !('className' in config)) {
    const title = typeof config.title === 'string' ? /^LLL:(EXT:[^:]+):(.+)$/.exec(config.title) : null;
    if (!title) return typeof config.title === 'string' ? config.title : module.identifier;
    reference = [title[1] ?? '', title[2] ?? ''];
  }
  return (reference && labels.label(...reference)) ?? module.identifier;
}

export interface RenderedPage {
  html: string;
  warnings: string[];
  unsupported: string[];
}

export async function renderModulePage(context: PageContext, module: Module, options: { dev: boolean }) {
  const { major, labels } = context;
  const adapter = adapterFor(major);
  const page = context.project.page(module.identifier);
  const templatesDir = join(module.extension.dir, 'Resources/Private');
  const templateFile = join(templatesDir, 'Templates', `${page.template}.html`);
  if (!existsSync(templateFile)) {
    throw new ProjectError(
      `Template ${templateFile} not found (playground/pages/${module.identifier}.json "template")`,
    );
  }

  const pageRenderer = createPageRendererState();
  const env: FluidEnvironment = {
    major,
    label: (source, id) => labels.label(source, id),
    icon: (identifier, size, overlay, state, title) => context.icons.markup(identifier, size, overlay, state, title),
    publicUrl: context.publicUrl,
    template: (kind, name) => {
      const file = join(templatesDir, kind, `${name}.html`);
      return existsSync(file) ? { source: readFileSync(file, 'utf8'), file } : null;
    },
    moduleLayout: (renderSection) =>
      adapter.moduleLayout({
        moduleName: module.identifier,
        docHeader: adapter.docHeaderDefaults({
          moduleIdentifier: module.identifier,
          moduleTitle: moduleTitle(module, labels),
          moduleIcon: typeof module.config.iconIdentifier === 'string' ? module.config.iconIdentifier : null,
          url: `/${major}/typo3${module.path}`,
          label: (reference) => {
            const match = /^LLL:(EXT:[^:]+):(.+)$/.exec(reference);
            return (match && labels.label(match[1] ?? '', match[2] ?? '')) ?? '';
          },
          icon: (identifier) => context.icons.markup(identifier, 'small', null, 'default', null),
        }),
        before: renderSection('Before'),
        content: renderSection('Content'),
        after: renderSection('After'),
      }),
    pageRenderer,
    unsupported: new Set(),
    warnings: [],
  };
  const body = new FluidLite(env).render(
    readFileSync(templateFile, 'utf8'),
    templateFile,
    (page.variables ?? {}) as Record<string, Value>,
  );

  const lang: Record<string, string> = {};
  for (const file of [...adapter.manifest.topFrameLabelFiles, ...(page.labelFiles ?? [])]) {
    const fileLabels = labels.file(file);
    if (fileLabels === null) throw new ProjectError(`Label file ${file} not found`);
    Object.assign(lang, fileLabels);
  }
  Object.assign(lang, pageRenderer.inlineLabels);

  const settings = { ...adapter.settings(await ajaxUrls(context)), ...pageRenderer.inlineSettings };
  const modules = [...new Set([...adapter.headModules(), ...pageRenderer.javaScriptModules])];
  const title = pageRenderer.pageTitle ?? page.title ?? module.identifier;
  // $GLOBALS['TYPO3_CONF_VARS']['BE']['stylesheets']['backend'] = 'EXT:backend/Resources/Public/Css': every file in it
  const stylesheets = readdirSync(join(typo3Dir(major), 'public/backend/Css'))
    .filter((file) => file.endsWith('.css'))
    .sort()
    .map((file) => `/_t3/${major}/public/backend/Css/${file}`);
  const htmlAttributes = Object.entries(adapter.htmlAttributes())
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join('');
  const head = [
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<link rel="icon" href="/_t3/${major}/public/backend/Icons/favicon.ico">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    ...[...stylesheets, ...pageRenderer.cssFiles].map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
    `<script type="importmap">${scriptJson(importMap(context))}</script>`,
    `<script>window.TYPO3 = Object.assign(window.TYPO3 || {}, ${scriptJson({ settings, lang })});</script>`,
    `<script type="module">${modules.map((module) => `import ${scriptJson(module)};`).join('')}</script>`,
    ...pageRenderer.jsFiles.map((src) => `<script src="${escapeHtml(src)}"></script>`),
    ...(options.dev ? ['<script type="module" src="/_playground/reload.js"></script>'] : []),
  ];
  const html = `<!DOCTYPE html>
<html${htmlAttributes}>
<head>
${head.join('\n')}
</head>
<body>
${body}
</body>
</html>
`;
  return { html, warnings: env.warnings, unsupported: [...env.unsupported] } satisfies RenderedPage;
}
