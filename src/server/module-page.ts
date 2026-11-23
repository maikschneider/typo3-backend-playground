import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adapterFor, catalogFile, colorSchemeAttributes } from '../adapters/index.ts';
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
import {
  type DocHeaderButtonData,
  type Extension,
  type Module,
  type PageData,
  type Project,
  ProjectError,
} from '../project/project.ts';
import {
  type DropDownItemProperties,
  dropDownButton,
  flashMessages,
  fullyRenderedButton,
  genericButton,
  inputButton,
  linkButton,
  severities,
} from '../shell/components.ts';
import type { PlacedButton } from '../shell/types.ts';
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
  return mergeImportMaps(core, prototypeImportMap(context));
}

/** The import map of the prototype's extensions alone (`/_ext/…`). */
export function prototypeImportMap(context: PageContext): ImportMap {
  return composeImportMap(
    context.extensions.map((extension) => ({
      extKey: extension.extKey,
      file: join(extension.dir, 'Configuration/JavaScriptModules.php'),
      config: extension.javaScriptModules,
    })),
    context.resolver,
  );
}

/**
 * The `TYPO3.settings.ajaxUrls` key of an AJAX route (`PageRenderer::addAjaxUrlsToInlineSettings()`): core registers
 * the route as `ajax_<identifier>`; 13.4 then removes every `ajax_` (`str_replace`), 14.3 only the prefix.
 */
export function ajaxUrlKey(major: Major, identifier: string): string {
  return major === 13 ? `ajax_${identifier}`.replaceAll('ajax_', '') : identifier;
}

/** The prototype's AJAX routes (`AjaxRoutes.php`); the adapter adds the core ones. */
export async function ajaxUrls(context: PageContext): Promise<Record<string, string>> {
  const base = `/${context.major}/typo3/ajax`;
  const urls: Record<string, string> = {};
  for (const route of await context.project.ajaxRoutes()) {
    urls[ajaxUrlKey(context.major, route.identifier)] = base + route.path;
  }
  return urls;
}

/** JSON for an inline `<script>`: `</script>` and `<!--` can't break out. */
export function scriptJson(value: unknown): string {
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

/** Fluid 5 (14) tries `<name>.fluid.html` before `<name>.html` (Feature-108166); 13 knows only `.html`. */
export function templatePath(dir: string, name: string, major: Major): string | null {
  const candidates = major >= 14 ? [`${name}.fluid.html`, `${name}.html`] : [`${name}.html`];
  return candidates.map((candidate) => join(dir, candidate)).find((file) => existsSync(file)) ?? null;
}

export interface RenderedPage {
  html: string;
  warnings: string[];
  unsupported: string[];
}

/** `LanguageService::sL()`: an `LLL:EXT:` reference becomes its label, anything else stays as is. */
function translate(value: string, labels: Labels, where: string): string {
  const match = /^LLL:(EXT:[^:]+):(.+)$/.exec(value);
  if (!match) return value;
  const label = labels.label(match[1] ?? '', match[2] ?? '');
  if (label === null) throw new ProjectError(`${where}: label ${value} not found`);
  return label;
}

/** The buttons of `playground/pages/<module>.json#docHeader`, validated like `ButtonBar::addButton()`. */
export function docHeaderButtons(context: PageContext, page: PageData, file: string): PlacedButton[] {
  const { major } = context;
  const icon = (identifier: string) => context.icons.markup(identifier, 'small', null, 'default', null);
  return (page.docHeader?.buttons ?? []).map((button, index) => {
    const where = `${file}: docHeader.buttons[${index}]`;
    const text = (value: unknown, key: string, at = where): string => {
      if (value === undefined) return '';
      if (typeof value !== 'string') throw new ProjectError(`${at}.${key} must be a string`);
      return value;
    };
    const label = (value: unknown, key: string, at = where) =>
      translate(text(value, key, at), context.labels, `${at}.${key}`);
    const map = (value: unknown, key: string, at = where): Record<string, string> => {
      const object = value ?? {};
      if (typeof object !== 'object' || Array.isArray(object)) throw new ProjectError(`${at}.${key} must be an object`);
      return Object.fromEntries(Object.entries(object).map(([name, item]) => [name, String(item)]));
    };
    const only14 = (key: keyof DocHeaderButtonData) => {
      if (major < 14 && button[key] !== undefined) {
        throw new ProjectError(`${where}.${key} doesn't exist in TYPO3 13 (core throws on the setter)`);
      }
    };
    const position = button.position ?? 'left';
    const group = button.group ?? 1;
    if (position !== 'left' && position !== 'right') throw new ProjectError(`${where}.position must be left or right`);
    if (!Number.isInteger(group)) throw new ProjectError(`${where}.group must be an integer`);
    const title = label(button.title, 'title');
    const iconIdentifier = text(button.icon, 'icon');
    const iconMarkup = iconIdentifier === '' ? '' : icon(iconIdentifier);
    const showLabelText = button.showLabelText === true;
    const classes = text(button.classes, 'classes');
    const disabled = button.disabled === true;
    let html: string;
    if (button.type === 'link' || button.type === 'input') {
      const properties = {
        title,
        icon: iconMarkup,
        showLabelText,
        classes,
        dataAttributes: map(button.dataAttributes, 'dataAttributes'),
        disabled,
      };
      if (button.type === 'link') {
        const href = text(button.href, 'href');
        // LinkButton::isValid(); ButtonBar::addButton() throws otherwise
        if (href.trim() === '' || title.trim() === '' || iconIdentifier === '') {
          throw new ProjectError(`${where}: a link button needs "href", "title" and "icon" (core throws otherwise)`);
        }
        html = linkButton(major, { ...properties, href, role: text(button.role, 'role') || 'button' });
      } else {
        const name = text(button.name, 'name');
        const value = text(button.value, 'value');
        if (name.trim() === '' || value.trim() === '' || title.trim() === '' || iconIdentifier === '') {
          throw new ProjectError(
            `${where}: an input button needs "name", "value", "title" and "icon" (core throws otherwise)`,
          );
        }
        html = inputButton({ ...properties, name, value, form: text(button.form, 'form') });
      }
    } else if (button.type === 'generic') {
      only14('disabled');
      const buttonLabel = label(button.label, 'label');
      if (buttonLabel.trim() === '' || iconIdentifier === '') {
        throw new ProjectError(`${where}: a generic button needs "label" and "icon" (core throws otherwise)`);
      }
      html = genericButton(major, {
        tag: text(button.tag, 'tag').trim() || 'button',
        label: buttonLabel,
        title: button.title === undefined ? null : title,
        href: text(button.href, 'href'),
        icon: iconMarkup,
        showLabelText,
        classes,
        attributes: map(button.attributes, 'attributes'),
        disabled,
      });
    } else if (button.type === 'dropdown') {
      only14('showActiveLabelText');
      const buttonLabel = label(button.label, 'label');
      const items = (button.items ?? []).map((item, itemIndex): DropDownItemProperties => {
        const at = `${where}.items[${itemIndex}]`;
        if (!['item', 'radio', 'toggle', 'divider', 'header'].includes(item.type)) {
          throw new ProjectError(`${at}.type must be item, radio, toggle, divider or header`);
        }
        const itemLabel = label(item.label, 'label', at);
        // AbstractDropDownItem::isValid(); DropDownButton::addItem() throws otherwise
        if (item.type !== 'divider' && itemLabel.trim() === '') {
          throw new ProjectError(`${at}: a dropdown ${item.type} needs a "label" (core throws otherwise)`);
        }
        const itemIcon = text(item.icon, 'icon', at);
        return {
          type: item.type,
          tag: text(item.tag, 'tag', at).trim() || 'a',
          label: itemLabel,
          title: item.title === undefined ? null : label(item.title, 'title', at),
          href: text(item.href, 'href', at),
          icon: itemIcon === '' ? '' : icon(itemIcon),
          active: item.active === true,
          attributes: map(item.attributes, 'attributes', at),
        };
      });
      if (buttonLabel.trim() === '' || (!showLabelText && iconIdentifier === '') || items.length === 0) {
        throw new ProjectError(
          `${where}: a dropdown button needs "label", "items" and "icon" or "showLabelText" (core throws otherwise)`,
        );
      }
      html = dropDownButton(
        major,
        {
          label: buttonLabel,
          title: button.title === undefined ? null : title,
          icon: iconMarkup,
          showLabelText,
          showActiveLabelText: button.showActiveLabelText === true,
          disabled,
          items,
        },
        icon,
      );
    } else if (button.type === 'fullyRendered') {
      const source = text(button.html, 'html');
      if (source.trim() === '')
        throw new ProjectError(`${where}: a fullyRendered button needs "html" (core throws otherwise)`);
      html = fullyRenderedButton(source);
    } else {
      throw new ProjectError(`${where}.type must be "link", "input", "generic", "dropdown" or "fullyRendered"`);
    }
    return { position, group, html };
  });
}

/** `playground/pages/<module>.json#flashMessages` as `<f:flashMessages>` renders them. */
function pageFlashMessages(context: PageContext, page: PageData, file: string): string {
  const messages = (page.flashMessages ?? []).map((message, index) => {
    const where = `${file}: flashMessages[${index}]`;
    if (!(message.severity in severities)) {
      throw new ProjectError(`${where}.severity must be one of ${Object.keys(severities).join(', ')}`);
    }
    if (typeof message.message !== 'string') throw new ProjectError(`${where}.message must be a string`);
    return {
      severity: message.severity,
      title: translate(message.title ?? '', context.labels, `${where}.title`),
      message: translate(message.message, context.labels, `${where}.message`),
    };
  });
  return flashMessages(context.major, messages, (identifier) =>
    context.icons.markup(identifier, 'small', null, 'default', null),
  );
}

/** What a module page needs besides the template: identity of the module and the controller's page data. */
export interface PageSpec {
  identifier: string;
  title: string;
  iconIdentifier: string | null;
  /** Route path below `/typo3`, e.g. `/module/web/demo` */
  path: string;
  /** Resolved navigation component, e.g. `@typo3/backend/tree/page-tree-element`; empty without one */
  navigationComponent: string;
  template: { source: string; file: string };
  /** `Resources/Private` of the extension (layouts, partials), null for built-in pages */
  privateDir: string | null;
  page: PageData;
  pageFile: string;
}

/**
 * `BaseModule::getNavigationComponent()`: the parent's component wins while inheritance is on (default).
 * Parents are core main modules (`web`, `file`, …), looked up in the recorded module menu.
 */
export function navigationComponent(major: Major, module: Module): string {
  const { config } = module;
  const own = typeof config.navigationComponent === 'string' ? config.navigationComponent : '';
  if (config.inheritNavigationComponentFromMainModule === false || typeof config.parent !== 'string') return own;
  const parent = config.parent;
  const recorded = JSON.parse(catalogFile(major, 'frame/module-menu.json')) as Record<
    string,
    { name: string; aliases: string[]; navigationComponentId: string }
  >;
  const main = Object.values(recorded).find((entry) => entry.name === parent || entry.aliases.includes(parent));
  return main?.navigationComponentId || own;
}

export async function renderModulePage(context: PageContext, module: Module, options: { dev: boolean }) {
  const page = context.project.page(module.identifier);
  const privateDir = join(module.extension.dir, 'Resources/Private');
  const templateFile = templatePath(join(privateDir, 'Templates'), page.template, context.major);
  if (templateFile === null) {
    throw new ProjectError(
      `Template ${join(privateDir, 'Templates', page.template)}.html not found (playground/pages/${module.identifier}.json "template")`,
    );
  }
  return renderPage(
    context,
    {
      identifier: module.identifier,
      title: moduleTitle(module, context.labels),
      iconIdentifier: typeof module.config.iconIdentifier === 'string' ? module.config.iconIdentifier : null,
      path: module.path,
      navigationComponent: navigationComponent(context.major, module),
      template: { source: readFileSync(templateFile, 'utf8'), file: templateFile },
      privateDir,
      page,
      pageFile: `playground/pages/${module.identifier}.json`,
    },
    options,
  );
}

/** A core module the playground can't run: its title and icon in core's module layout, plus a notice. */
/** What a placeholder page says: a core module without PHP, or (replay) a screen the recording doesn't hold. */
export interface PlaceholderNotice {
  heading: string;
  text: string;
}

export async function renderPlaceholderPage(
  context: PageContext,
  module: { identifier: string; title: string; iconIdentifier: string | null; path: string },
  options: { dev: boolean },
  notice: PlaceholderNotice = {
    heading: `${module.title} isn't available in the playground`,
    text: 'The playground runs the modules of your prototype. Core modules need PHP, so this is a placeholder.',
  },
) {
  const source = `<f:layout name="Module" />
<f:section name="Content">
<h1>{title}</h1>
<f:be.infobox title="{heading}" state="-1">
<p>{text}</p>
</f:be.infobox>
</f:section>`;
  return renderPage(
    context,
    {
      ...module,
      navigationComponent: '',
      template: { source, file: `(placeholder of ${module.identifier})` },
      privateDir: null,
      page: { template: '', title: module.title, variables: { title: module.title, ...notice } },
      pageFile: `(placeholder of ${module.identifier})`,
    },
    options,
  );
}

/** Reloads a standalone module page on file changes; inside the frame, the frame reloads itself. */
const moduleReloadScript = `if (window.top === window) new EventSource('/_playground/events').addEventListener('reload', () => location.reload());`;

async function renderPage(context: PageContext, spec: PageSpec, options: { dev: boolean }): Promise<RenderedPage> {
  const { major, labels } = context;
  const adapter = adapterFor(major);
  const { page, pageFile, privateDir } = spec;
  const pageRenderer = createPageRendererState();
  const env: FluidEnvironment = {
    major,
    label: (source, id) => labels.label(source, id),
    icon: (identifier, size, overlay, state, title) => context.icons.markup(identifier, size, overlay, state, title),
    publicUrl: context.publicUrl,
    request: { uri: `/${major}/typo3${spec.path}`, module: spec.identifier },
    template: (kind, name) => {
      const file = privateDir === null ? null : templatePath(join(privateDir, kind), name, major);
      return file === null ? null : { source: readFileSync(file, 'utf8'), file };
    },
    moduleLayout: (renderSection) => {
      const defaults = adapter.docHeaderDefaults({
        moduleIdentifier: spec.identifier,
        moduleTitle: spec.title,
        moduleIcon: spec.iconIdentifier,
        url: `/${major}/typo3${spec.path}`,
        pageTree: spec.navigationComponent === '@typo3/backend/tree/page-tree-element',
        siteName: context.project.config().name,
        label: (reference) => {
          const match = /^LLL:(EXT:[^:]+):(.+)$/.exec(reference);
          return (match && labels.label(match[1] ?? '', match[2] ?? '')) ?? '';
        },
        icon: (identifier) => context.icons.markup(identifier, 'small', null, 'default', null),
      });
      return adapter.moduleLayout({
        moduleName: spec.identifier,
        // The controller's buttons come before the ones core adds in docHeaderContent()
        docHeader: { ...defaults, buttons: [...docHeaderButtons(context, page, pageFile), ...defaults.buttons] },
        flashMessages: pageFlashMessages(context, page, pageFile),
        before: renderSection('Before'),
        content: renderSection('Content'),
        after: renderSection('After'),
      });
    },
    pageRenderer,
    unsupported: new Set(),
    warnings: [],
  };
  const body = new FluidLite(env).render(
    spec.template.source,
    spec.template.file,
    (page.variables ?? {}) as Record<string, Value>,
  );

  return {
    html: await pageDocument(context, {
      title: pageRenderer.pageTitle ?? page.title ?? spec.identifier,
      body,
      lang: { ...topFrameLabels(context, page.labelFiles ?? []), ...pageRenderer.inlineLabels },
      settings: pageRenderer.inlineSettings,
      modules: pageRenderer.javaScriptModules,
      cssFiles: pageRenderer.cssFiles,
      jsFiles: pageRenderer.jsFiles,
      dev: options.dev,
    }),
    warnings: env.warnings,
    unsupported: [...env.unsupported],
  };
}

/** What a backend page needs besides the shared head (core CSS, import map, settings, head modules). */
export interface DocumentParts {
  title: string;
  body: string;
  /** `TYPO3.lang` */
  lang: Record<string, string>;
  /** Added to the recorded module frame settings */
  settings: Record<string, unknown>;
  /** Imported after the head modules */
  modules: string[];
  cssFiles?: string[];
  jsFiles?: string[];
  /** Items for core's `java-script-item-handler.js` (`JavaScriptRenderer`), e.g. `JavaScriptModuleInstruction`s */
  instructions?: unknown[];
  dev: boolean;
}

/** A backend page as `PageRenderer` renders it for a module or route in the content frame. */
export async function pageDocument(context: PageContext, parts: DocumentParts): Promise<string> {
  const { major } = context;
  const adapter = adapterFor(major);
  const settings = { ...adapter.settings(await ajaxUrls(context)), ...parts.settings };
  const modules = [...new Set([...adapter.headModules(), ...parts.modules])];
  const htmlAttributes = Object.entries({
    ...adapter.htmlAttributes(),
    ...colorSchemeAttributes(context.project.config().colorScheme),
  })
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join('');
  const head = [
    '<meta charset="utf-8">',
    `<title>${escapeHtml(parts.title)}</title>`,
    `<link rel="icon" href="/_t3/${major}/public/backend/Icons/favicon.ico">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    ...[...backendStylesheets(major), ...(parts.cssFiles ?? [])].map(
      (href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`,
    ),
    `<script type="importmap">${scriptJson(importMap(context))}</script>`,
    `<script>window.TYPO3 = Object.assign(window.TYPO3 || {}, ${scriptJson({ settings, lang: parts.lang })});</script>`,
    `<script type="module">${modules.map((module) => `import ${scriptJson(module)};`).join('')}</script>`,
    ...(parts.jsFiles ?? []).map((src) => `<script src="${escapeHtml(src)}"></script>`),
    ...(parts.instructions?.length
      ? [
          // JavaScriptRenderer::renderImportMap(): the items ride in a comment of the handler script
          `<script src="/_t3/${major}/public/core/JavaScript/java-script-item-handler.js" async>/* ${scriptJson(parts.instructions).replaceAll('*/', '*\\/')} */</script>`,
        ]
      : []),
    ...(parts.dev ? [`<script type="module">${moduleReloadScript}</script>`] : []),
  ];
  return `<!DOCTYPE html>
<html${htmlAttributes}>
<head>
${head.join('\n')}
</head>
<body>
${parts.body}
</body>
</html>
`;
}

/** `$GLOBALS['TYPO3_CONF_VARS']['BE']['stylesheets']['backend'] = 'EXT:backend/Resources/Public/Css'`: every file in it */
function backendStylesheets(major: Major): string[] {
  return readdirSync(join(typo3Dir(major), 'public/backend/Css'))
    .filter((file) => file.endsWith('.css'))
    .sort()
    .map((file) => `/_t3/${major}/public/backend/Css/${file}`);
}

/** The labels core puts into `TYPO3.lang` of the top frame (`BackendController`), plus `extra` files. */
export function topFrameLabels(context: PageContext, extra: string[] = []): Record<string, string> {
  const lang: Record<string, string> = {};
  for (const file of [...adapterFor(context.major).manifest.topFrameLabelFiles, ...extra]) {
    const fileLabels = context.labels.file(file);
    if (fileLabels === null) throw new ProjectError(`Label file ${file} not found`);
    Object.assign(lang, fileLabels);
  }
  return lang;
}
