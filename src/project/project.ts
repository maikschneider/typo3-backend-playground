import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isMajor, type Major } from '../paths.ts';
import { evaluateNodeRegistry, type PhpMap, type PhpValue, readPhpConfig } from './php-config.ts';

/**
 * A prototype project (PLAN.md 3.4): `playground.json`, extensions under `packages/`, and
 * sample data under `playground/`. Everything is read fresh per request, so edits show on reload.
 */

/** `uc['colorScheme']` of the backend user: `auto` follows the browser (13 and 14). */
export type ColorScheme = 'auto' | 'light' | 'dark';
export const colorSchemes: readonly ColorScheme[] = ['auto', 'light', 'dark'];

export interface PlaygroundConfig {
  name: string;
  typo3: Major[];
  extensions: string[];
  startModule?: string;
  /** Badge text of exported sites (PLAN.md 11.2), false = none; default "Prototype · sample data" */
  badge?: string | false;
  /** Color scheme of the simulated backend user, default `auto` */
  colorScheme: ColorScheme;
}

export interface Extension {
  dir: string;
  extKey: string;
  composerName: string;
  modules: Record<string, PhpValue>;
  ajaxRoutes: Record<string, PhpValue>;
  javaScriptModules: PhpValue | null;
  icons: Record<string, PhpValue>;
  /** `Configuration/TCA/<table>.php` by table (`Overrides/` isn't read) */
  tca: Record<string, PhpMap>;
  /** FormEngine nodes registered in `ext_localconf.php` (`nodeRegistry`) */
  formEngineNodes: FormEngineNode[];
}

/** `$GLOBALS['TYPO3_CONF_VARS']['SYS']['formEngine']['nodeRegistry'][<key>]` */
export interface FormEngineNode {
  nodeName: string;
  priority: number;
  /** `AbstractFormElement` subclass */
  class: string;
  extension: Extension;
}

/**
 * What a custom FormEngine element's `render()` does (`playground/elements/<renderType>.json`): the Fluid template it
 * renders and the JavaScript modules it adds to `$resultArray['javaScriptModules']`.
 */
export interface ElementData {
  template: string;
  javaScriptModules?: string[];
  /** `$resultArray['additionalInlineLanguageLabelFiles']`: label files for `TYPO3.lang` */
  labelFiles?: string[];
}

export interface Module {
  identifier: string;
  extension: Extension;
  /** Route path below `/typo3`, e.g. `/module/web/demo` */
  path: string;
  config: Record<string, PhpValue>;
}

export interface AjaxRoute {
  identifier: string;
  extension: Extension;
  path: string;
  /** `Class::method` */
  target?: string;
}

/** A docheader button the controller adds with `ButtonBar::addButton()` (see the module recipe's PORTING.md). */
export interface DocHeaderButtonData {
  /** `LinkButton`, `InputButton`, `GenericButton`, `DropDownButton` or `FullyRenderedButton` */
  type: 'link' | 'input' | 'generic' | 'dropdown' | 'fullyRendered';
  /** `ButtonBar::BUTTON_POSITION_*`, default left */
  position?: 'left' | 'right';
  /** Button group, default 1; groups are sorted by number */
  group?: number;
  /** `LLL:EXT:…` reference or plain text */
  title?: string;
  /** generic, dropdown: `setLabel()`, `LLL:EXT:…` reference or plain text */
  label?: string;
  /** Icon identifier, rendered small */
  icon?: string;
  showLabelText?: boolean;
  classes?: string;
  dataAttributes?: Record<string, string>;
  disabled?: boolean;
  /** link: `setHref()`; generic: `setHref()` */
  href?: string;
  /** link: `setRole()`, default `button` */
  role?: string;
  /** input: `setName()`, `setValue()`, `setForm()` */
  name?: string;
  value?: string;
  form?: string;
  /** generic: `setTag()` (default `button`) and `setAttributes()` */
  tag?: string;
  attributes?: Record<string, string>;
  /** dropdown: one `addItem()` per entry */
  items?: DropDownItemData[];
  /** dropdown (14 only): `setShowActiveLabelText()` */
  showActiveLabelText?: boolean;
  /** fullyRendered: `setHtmlSource()` */
  html?: string;
}

/** An item of a `DropDownButton`: `DropDownItem`, `DropDownRadio`, `DropDownToggle`, `DropDownDivider`, `DropDownHeader` */
export interface DropDownItemData {
  type: 'item' | 'radio' | 'toggle' | 'divider' | 'header';
  /** `LLL:EXT:…` reference or plain text */
  label?: string;
  title?: string;
  href?: string;
  icon?: string;
  /** radio, toggle: `setActive()` */
  active?: boolean;
  /** `setTag()`, default `a` */
  tag?: string;
  attributes?: Record<string, string>;
}

/** A message the controller adds with `$moduleTemplate->addFlashMessage()`. */
export interface FlashMessageData {
  /** `ContextualFeedbackSeverity` case, lowercase */
  severity: 'notice' | 'info' | 'ok' | 'warning' | 'error';
  /** `LLL:EXT:…` reference or plain text */
  title?: string;
  message: string;
}

export interface PageData {
  /** Template below `Resources/Private/Templates/`, without `.html` (like `renderResponse('Wizard/Index')`) */
  template: string;
  title?: string;
  variables?: Record<string, unknown>;
  /** Label files the controller adds with `$pageRenderer->addInlineLanguageLabelFile()` */
  labelFiles?: string[];
  docHeader?: { buttons?: DocHeaderButtonData[] };
  flashMessages?: FlashMessageData[];
}

export class ProjectError extends Error {}

function readJson<T>(file: string): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (error) {
    throw new ProjectError(`Cannot read ${file}: ${(error as Error).message}`, { cause: error });
  }
}

function asMap(value: PhpValue | null, file: string): Record<string, PhpValue> {
  if (value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value) || 'className' in value) {
    throw new ProjectError(`${file} must return an array keyed by identifier`);
  }
  return value as Record<string, PhpValue>;
}

async function optionalConfig(file: string): Promise<PhpValue | null> {
  return existsSync(file) ? readPhpConfig(file) : null;
}

export class Project {
  readonly root: string;
  /** Settings that win over `playground.json`, e.g. `shot --color-scheme` */
  private readonly overrides: Partial<PlaygroundConfig>;

  constructor(root: string, overrides: Partial<PlaygroundConfig> = {}) {
    this.root = resolve(root);
    this.overrides = overrides;
  }

  static find(start: string): Project {
    let dir = resolve(start);
    for (;;) {
      if (existsSync(join(dir, 'playground.json'))) return new Project(dir);
      const parent = resolve(dir, '..');
      if (parent === dir)
        throw new ProjectError(
          `No playground.json in ${resolve(start)} or above: run this in a project, or create one with tbp new`,
        );
      dir = parent;
    }
  }

  config(): PlaygroundConfig {
    const config = readJson<Partial<PlaygroundConfig>>(join(this.root, 'playground.json'));
    const typo3 = config.typo3 ?? [13, 14];
    if (!Array.isArray(typo3) || !typo3.every((major) => isMajor(major))) {
      throw new ProjectError('playground.json: "typo3" must list 13 and/or 14');
    }
    if (!Array.isArray(config.extensions) || config.extensions.length === 0) {
      throw new ProjectError('playground.json: "extensions" must list at least one packages/<ext> folder');
    }
    if (config.badge !== undefined && config.badge !== false && typeof config.badge !== 'string') {
      throw new ProjectError('playground.json: "badge" must be a text or false');
    }
    const colorScheme = config.colorScheme ?? 'auto';
    if (!colorSchemes.includes(colorScheme)) {
      throw new ProjectError(`playground.json: "colorScheme" must be one of ${colorSchemes.join(', ')}`);
    }
    return {
      name: config.name ?? 'playground',
      typo3,
      extensions: config.extensions,
      startModule: config.startModule,
      badge: config.badge,
      colorScheme,
      ...this.overrides,
    };
  }

  async extensions(): Promise<Extension[]> {
    return Promise.all(this.config().extensions.map((dir) => this.extension(join(this.root, dir))));
  }

  private async extension(dir: string): Promise<Extension> {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new ProjectError(`Extension folder ${dir} not found`);
    const composer = readJson<{ name?: string; extra?: { 'typo3/cms'?: { 'extension-key'?: string } } }>(
      join(dir, 'composer.json'),
    );
    const extKey = composer.extra?.['typo3/cms']?.['extension-key'];
    if (!extKey || !composer.name) {
      throw new ProjectError(`${dir}/composer.json needs "name" and extra.typo3/cms.extension-key`);
    }
    const modulesFile = join(dir, 'Configuration/Backend/Modules.php');
    const routesFile = join(dir, 'Configuration/Backend/AjaxRoutes.php');
    const iconsFile = join(dir, 'Configuration/Icons.php');
    const tcaDir = join(dir, 'Configuration/TCA');
    const tca: Record<string, PhpMap> = {};
    for (const name of existsSync(tcaDir)
      ? readdirSync(tcaDir)
          .filter((file) => file.endsWith('.php'))
          .sort()
      : []) {
      const tcaFile = join(tcaDir, name);
      tca[name.slice(0, -'.php'.length)] = asMap(await readPhpConfig(tcaFile), tcaFile) as PhpMap;
    }
    const extension: Extension = {
      dir,
      extKey,
      composerName: composer.name,
      modules: asMap(await optionalConfig(modulesFile), modulesFile),
      ajaxRoutes: asMap(await optionalConfig(routesFile), routesFile),
      javaScriptModules: await optionalConfig(join(dir, 'Configuration/JavaScriptModules.php')),
      icons: asMap(await optionalConfig(iconsFile), iconsFile),
      tca,
      formEngineNodes: [],
    };
    const localconf = join(dir, 'ext_localconf.php');
    if (existsSync(localconf)) {
      for (const { key, value } of evaluateNodeRegistry(readFileSync(localconf, 'utf8'), localconf)) {
        const node = asMap(value, `${localconf}: nodeRegistry[${key}]`);
        // NodeFactory::registerNodeResolver(): the three keys are required
        if (typeof node.nodeName !== 'string' || typeof node.priority !== 'number' || typeof node.class !== 'string') {
          throw new ProjectError(`${localconf}: nodeRegistry[${key}] needs "nodeName", "priority" and "class"`);
        }
        extension.formEngineNodes.push({
          nodeName: node.nodeName,
          priority: node.priority,
          class: node.class,
          extension,
        });
      }
    }
    return extension;
  }

  /** The TCA of every table the prototype's extensions define, by table. */
  async tables(): Promise<Record<string, PhpMap>> {
    return Object.assign({}, ...(await this.extensions()).map((extension) => extension.tca));
  }

  /** `playground/elements/<renderType>.json` of a custom FormEngine element. */
  element(renderType: string): ElementData {
    const file = join(this.root, 'playground/elements', `${renderType}.json`);
    if (!existsSync(file)) {
      throw new ProjectError(
        `No sample data for the FormEngine element "${renderType}": create playground/elements/${renderType}.json`,
      );
    }
    const element = readJson<ElementData>(file);
    if (typeof element.template !== 'string') throw new ProjectError(`${file}: "template" is required`);
    return element;
  }

  async modules(): Promise<Module[]> {
    const modules: Module[] = [];
    for (const extension of await this.extensions()) {
      for (const [identifier, config] of Object.entries(extension.modules)) {
        const map = asMap(config, `Modules.php "${identifier}"`);
        // ModuleFactory::sanitizeConfiguration() and BaseModule::createFromConfiguration()
        const path =
          typeof map.path === 'string' && map.path !== ''
            ? map.path
            : `/module/${identifier.replaceAll('_', '/').replace(/^\/+|\/+$/g, '')}`;
        modules.push({ identifier, extension, path: `/${path.replace(/^\/+/, '')}`, config: map });
      }
    }
    return modules;
  }

  async ajaxRoutes(): Promise<AjaxRoute[]> {
    const routes: AjaxRoute[] = [];
    for (const extension of await this.extensions()) {
      for (const [identifier, config] of Object.entries(extension.ajaxRoutes)) {
        const { path, target } = asMap(config, `AjaxRoutes.php "${identifier}"`);
        if (typeof path !== 'string') throw new ProjectError(`AjaxRoutes.php "${identifier}" needs a "path"`);
        routes.push({ identifier, extension, path, target: typeof target === 'string' ? target : undefined });
      }
    }
    return routes;
  }

  page(moduleIdentifier: string): PageData {
    const file = join(this.root, 'playground/pages', `${moduleIdentifier}.json`);
    if (!existsSync(file)) {
      throw new ProjectError(
        `No sample data for module "${moduleIdentifier}": create playground/pages/${moduleIdentifier}.json`,
      );
    }
    const page = readJson<PageData>(file);
    if (typeof page.template !== 'string') throw new ProjectError(`${file}: "template" is required`);
    return page;
  }
}
