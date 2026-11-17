import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { adapterFor } from '../adapters/index.ts';
import { type Argument, type Expr, type Node, parseTemplate } from '../fluid-lite/parser.ts';
import { shortKeyError, translationReference } from '../fluid-lite/render.ts';
import { unknownArguments, viewHelpers } from '../fluid-lite/viewhelpers.ts';
import { type Major, typo3Dir } from '../paths.ts';
import { resolveSpecifier } from '../project/importmap.ts';
import type { AjaxRoute, Extension, Module, Project } from '../project/project.ts';
import { readXlf } from '../project/xlf.ts';
import { renderEditForm } from '../server/edit-form.ts';
import { mockFile } from '../server/mocks.ts';
import {
  ajaxUrlKey,
  importMap,
  type PageContext,
  pageContext,
  renderModulePage,
  templatePath,
} from '../server/module-page.ts';
import { lineAt, scanJs } from './js-scan.ts';

/**
 * `port-check` (PLAN.md 6.1): static checks that a prototype's `packages/` folder runs unchanged in
 * real TYPO3. Errors block the port, warnings are probably wrong, info is FYI.
 */

export type Level = 'error' | 'warn' | 'info';

export interface Finding {
  level: Level;
  rule: string;
  /** Path relative to the project root */
  file: string;
  line: number | null;
  message: string;
  /** TYPO3 majors the finding applies to; empty = version-independent */
  majors: Major[];
}

/** Rule ids, in report order. */
export const rules = [
  'php-config',
  'imports',
  'routes-mocks',
  'classes',
  'labels',
  'icons',
  'top-window',
  'hard-coded-url',
  'inline-script',
  'fluid',
  'render',
  'wizard-slide',
  'modal-trigger',
  'template-name',
] as const;
export type Rule = (typeof rules)[number];

interface Source {
  file: string;
  text: string;
}

function filesBelow(dir: string, pattern: RegExp): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

const read = (file: string): Source => ({ file, text: readFileSync(file, 'utf8') });

const hardCodedUrl = /(?<![\w.:/-])\/(?:_t3|_ext|typo3)\//;

class Checker {
  readonly findings: Finding[] = [];
  readonly project: Project;
  readonly majors: Major[];

  constructor(project: Project, majors: Major[]) {
    this.project = project;
    this.majors = majors;
  }

  add(level: Level, rule: Rule, file: string, line: number | null, message: string, majors: Major[] = []): void {
    const path = relative(this.project.root, resolve(this.project.root, file)) || file;
    this.findings.push({ level, rule, file: path, line, message, majors });
  }

  /** Every bare specifier must resolve in the import map of every targeted major, to a file that exists. */
  checkImport(contexts: Map<Major, PageContext>, file: string, line: number, specifier: string): void {
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      if (!existsSync(resolve(dirname(file), specifier))) {
        this.add('error', 'imports', file, line, `"${specifier}" does not exist`);
      }
      return;
    }
    if (/^(\/|[a-z]+:)/.test(specifier)) {
      this.add('error', 'imports', file, line, `"${specifier}" is a URL: import bare specifiers only`);
      return;
    }
    if (specifier.endsWith('/java-script-module-import-event-handler.js')) {
      this.add('error', 'imports', file, line, `don't import "${specifier}": the backend frame loads it already`);
      return;
    }
    for (const [major, context] of contexts) {
      if (specifier.startsWith('~labels/')) {
        if (major < 14) {
          this.add(
            'error',
            'imports',
            file,
            line,
            `"${specifier}": ~labels/ needs TYPO3 14; use TYPO3.lang with labelFiles`,
            [major],
          );
        } else if (context.labels.domain(specifier.slice('~labels/'.length)) === null) {
          this.add('error', 'labels', file, line, `"${specifier}": no such label domain`, [major]);
        }
        continue;
      }
      const url = resolveSpecifier(importMap(context).imports, specifier);
      if (url === null) {
        this.add(
          'error',
          'imports',
          file,
          line,
          `"${specifier}" is not in the import map: register its prefix in Configuration/JavaScriptModules.php`,
          [major],
        );
        continue;
      }
      const target = this.urlToFile(major, context, url);
      if (target !== null && !existsSync(target.file)) {
        this.add(
          'error',
          'imports',
          file,
          line,
          `"${specifier}" resolves to ${target.reference}, which does not exist`,
          [major],
        );
      }
    }
  }

  /** Unregistered icons render as `default-not-found` in TYPO3: probably a typo or a missing `Icons.php` entry. */
  checkIcon(contexts: Map<Major, PageContext>, file: string, line: number | null, identifier: string): void {
    for (const [major, context] of contexts) {
      if (context.icons.has(identifier)) continue;
      this.add(
        'warn',
        'icons',
        file,
        line,
        `icon "${identifier}" is neither a core icon nor in Configuration/Icons.php (TYPO3 shows default-not-found)`,
        [major],
      );
    }
  }

  /** The file behind a playground URL, and the same file as an `EXT:` reference. */
  urlToFile(major: Major, context: PageContext, url: string): { file: string; reference: string } | null {
    const core = new RegExp(`^/_t3/${major}/public/([a-z_]+)/(.*)$`).exec(url);
    if (core) {
      return {
        file: join(typo3Dir(major), 'public', core[1] ?? '', core[2] ?? ''),
        reference: `EXT:${core[1]}/Resources/Public/${core[2]}`,
      };
    }
    const ext = /^\/_ext\/([a-z0-9_]+)\/(.*)$/.exec(url);
    const extension = ext && context.extensions.find((candidate) => candidate.extKey === ext[1]);
    if (!ext || !extension) return null;
    return {
      file: join(extension.dir, 'Resources/Public', ext[2] ?? ''),
      reference: `EXT:${ext[1]}/Resources/Public/${ext[2]}`,
    };
  }
}

/** Walks every ViewHelper use: tags and inline calls, including calls inside arguments. */
function walkViewHelpers(nodes: Node[], visit: (name: string, args: Record<string, Expr>, line: number) => void): void {
  const walkExpr = (expr: Expr, line: number): void => {
    if (expr.kind === 'call') {
      visit(expr.name, expr.args, expr.line);
      for (const arg of Object.values(expr.args)) walkExpr(arg, expr.line);
      if (expr.input) walkExpr(expr.input, expr.line);
    } else if (expr.kind === 'array') {
      for (const [, value] of expr.entries) walkExpr(value, line);
    } else if (expr.kind === 'text') {
      walkViewHelpers(expr.nodes, visit);
    }
  };
  for (const node of nodes) {
    if (node.type === 'expr') walkExpr(node.expr, node.line);
    if (node.type !== 'vh') continue;
    const args = Object.fromEntries(
      Object.entries(node.args).map(([name, arg]: [string, Argument]) => [name, arg.expr]),
    );
    visit(node.name, args, node.line);
    for (const arg of Object.values(node.args)) walkExpr(arg.expr, node.line);
    walkViewHelpers(node.children, visit);
  }
}

const literal = (expr: Expr | undefined): string | null =>
  expr?.kind === 'literal' && typeof expr.value === 'string' ? expr.value : null;

const arrayValues = (expr: Expr | undefined): Expr[] =>
  expr?.kind === 'array' ? expr.entries.map(([, value]) => value) : [];

/** Literal icon identifiers in markup (`<typo3-backend-icon identifier="…">`, also inside lit templates). */
function checkMarkupIcons(checker: Checker, contexts: Map<Major, PageContext>, file: string, text: string): void {
  for (const match of text.matchAll(/<typo3-backend-icon\b[^>]*?\bidentifier\s*=\s*["']([a-z0-9][a-z0-9-]*)["']/g)) {
    checker.checkIcon(contexts, file, lineAt(text, match.index), match[1] ?? '');
  }
}

function checkTemplate(checker: Checker, contexts: Map<Major, PageContext>, template: Source): boolean {
  const { file, text } = template;
  let clean = true;
  const name = basename(file);
  if (name.endsWith('.fluid.html') && checker.majors.includes(13)) {
    checker.add('warn', 'template-name', file, null, 'TYPO3 13 only finds .html templates; rename it to *.html', [13]);
  } else if (!name.endsWith('.fluid.html') && !checker.majors.includes(13)) {
    checker.add('info', 'template-name', file, null, 'a TYPO3 14-only extension may rename it to *.fluid.html');
  }

  for (const match of text.matchAll(/<script\b([^>]*)>/gi)) {
    if (!/\bsrc\s*=/.test(match[1] ?? '')) {
      checker.add(
        'error',
        'inline-script',
        file,
        lineAt(text, match.index),
        'inline <script>: load JS through <f:be.pageRenderer includeJavaScriptModules> (CSP blocks inline scripts)',
      );
    }
  }
  for (const match of text.matchAll(new RegExp(hardCodedUrl, 'g'))) {
    checker.add(
      'error',
      'hard-coded-url',
      file,
      lineAt(text, match.index),
      `hard-coded URL "${match[0]}…": use f:uri.resource, f:be.link or TYPO3.settings.ajaxUrls`,
    );
  }
  if (/<be:|\{be:/.test(text) && !/xmlns:be\s*=|\{namespace\s+be\s*=/.test(text)) {
    clean = false;
    checker.add(
      'error',
      'fluid',
      file,
      null,
      'be: ViewHelpers need xmlns:be="http://typo3.org/ns/TYPO3/CMS/Backend/ViewHelpers" (be is not a global namespace)',
    );
  }
  if (checker.majors.includes(14)) {
    for (const match of text.matchAll(/<[a-z][^>]*\bt3js-modal-trigger\b[^>]*>/gi)) {
      if (/\sdata-bs-content\s*=/.test(match[0]) && !/\sdata-content\s*=/.test(match[0])) {
        checker.add(
          'error',
          'modal-trigger',
          file,
          lineAt(text, match.index),
          'TYPO3 14 ignores data-bs-content on .t3js-modal-trigger and logs a console error; use data-content',
          [14],
        );
      }
    }
  }
  checkMarkupIcons(checker, contexts, file, text);

  let parsed: Node[];
  try {
    parsed = parseTemplate(text, file).nodes;
  } catch (error) {
    checker.add('error', 'fluid', file, null, (error as Error).message);
    return false;
  }
  walkViewHelpers(parsed, (vh, args, line) => {
    if (viewHelpers[vh] === undefined) {
      checker.add(
        'info',
        'fluid',
        file,
        line,
        `<${vh}> is not part of Fluid-lite and renders as an [unsupported] badge`,
      );
      return;
    }
    for (const major of checker.majors) {
      const unknown = unknownArguments(vh, Object.keys(args), major) ?? [];
      if (unknown.length > 0) {
        clean = false;
        checker.add(
          'error',
          'fluid',
          file,
          line,
          `<${vh}> has no argument "${unknown.join('", "')}" (real Fluid throws)`,
          [major],
        );
      }
      const missing = (viewHelpers[vh]?.required ?? []).filter((required) => args[required] === undefined);
      if (missing.length > 0) {
        clean = false;
        checker.add('error', 'fluid', file, line, `<${vh}> needs the argument "${missing.join('", "')}"`, [major]);
      }
    }
    if (vh === 'core:icon') {
      for (const icon of [literal(args.identifier), literal(args.overlay)]) {
        if (icon !== null && icon !== '') checker.checkIcon(contexts, file, line, icon);
      }
      return;
    }
    if (vh === 'f:asset.module' || vh === 'f:be.pageRenderer') {
      const modules = vh === 'f:asset.module' ? [args.identifier] : arrayValues(args.includeJavaScriptModules);
      for (const module of modules) {
        const specifier = literal(module);
        if (specifier !== null) checker.checkImport(contexts, file, line, specifier);
      }
      return;
    }
    if (vh !== 'f:translate') return;
    const key = literal(args.key ?? args.id);
    if (key === null) return;
    for (const [major, context] of contexts) {
      const domain = args.domain === undefined ? null : literal(args.domain);
      const extensionName = args.extensionName === undefined ? null : literal(args.extensionName);
      if ((args.domain && domain === null) || (args.extensionName && extensionName === null)) continue;
      const reference = translationReference(major, key, domain, extensionName);
      if (reference === null) {
        if (args.default === undefined) {
          clean = false;
          checker.add('error', 'fluid', file, line, shortKeyError(key, major), [major]);
        }
      } else if ('error' in reference) {
        clean = false;
        checker.add('error', 'fluid', file, line, reference.error, [major]);
      } else if (context.labels.label(reference.source, reference.id) === null) {
        checker.add('error', 'labels', file, line, `label "${reference.id}" not found in ${reference.source}`, [major]);
      }
    }
  });
  return clean;
}

function checkJs(checker: Checker, contexts: Map<Major, PageContext>, script: Source, jsLabels: Map<Major, JsLabels>) {
  const { file, text } = script;
  const { code, bare, strings } = scanJs(text);
  const importPatterns = [
    /\b(?:import|export)\s[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g,
    /\bimport\s*(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
  ];
  for (const pattern of importPatterns) {
    for (const match of code.matchAll(pattern)) {
      checker.checkImport(contexts, file, lineAt(text, match.index), match[2] ?? '');
    }
  }

  const hacks: [RegExp, string][] = [
    [/(?<![\w$.])top\s*\./g, '`top.`'],
    [/\bwindow\s*\.\s*(?:top|parent)\b/g, '`window.top`/`window.parent`'],
    [/(?<![\w$.])parent\s*\.\s*(?:TYPO3|document|window|location|frames)\b/g, '`parent.`'],
    [/(?<![\w$])(?:window\s*\.\s*)?TYPO3\s*=(?!=)/g, '`window.TYPO3 =`'],
  ];
  for (const [pattern, what] of hacks) {
    for (const match of bare.matchAll(pattern)) {
      checker.add(
        'error',
        'top-window',
        file,
        lineAt(text, match.index),
        `${what}: a module page must not reach into other frames or replace TYPO3; core modules (Modal, Notification) already render in the top frame`,
      );
    }
  }
  for (const { value, offset } of strings) {
    if (hardCodedUrl.test(value)) {
      checker.add(
        'error',
        'hard-coded-url',
        file,
        lineAt(text, offset),
        `hard-coded URL "${value}": use TYPO3.settings.ajaxUrls.<route id> or an import`,
      );
    }
  }
  checkMarkupIcons(checker, contexts, file, code);
  for (const match of code.matchAll(/\bIcons\.getIcon\(\s*(['"])([a-z0-9][a-z0-9-]*)\1/g)) {
    checker.checkIcon(contexts, file, lineAt(text, match.index), match[2] ?? '');
  }
  for (const match of code.matchAll(/addSlide\(\s*[^,]+,\s*[^,]+,\s*['"`]/g)) {
    checker.add(
      'warn',
      'wizard-slide',
      file,
      lineAt(text, match.index),
      'MultiStepWizard.addSlide() content given as a string is inserted as text; pass DOM nodes',
    );
  }

  for (const match of code.matchAll(/\bTYPO3\.lang\[(?!\s*(['"])[^'"]+\1\s*\])/g)) {
    checker.add(
      'warn',
      'labels',
      file,
      lineAt(text, match.index),
      'computed TYPO3.lang[…] key: port-check cannot check it; write the key literally',
    );
  }

  const keys = [
    ...[...code.matchAll(/\bTYPO3\.lang\[\s*(['"])([^'"]+)\1\s*\]/g)].map((match) => ({
      key: match[2] ?? '',
      index: match.index,
    })),
    ...[...code.matchAll(/\bTYPO3\.lang\.([A-Za-z_$][\w$]*)/g)].map((match) => ({
      key: match[1] ?? '',
      index: match.index,
    })),
  ];
  for (const { key, index } of keys) {
    for (const [major, labels] of jsLabels) {
      if (labels.loaded.has(key)) continue;
      if (labels.unlisted.has(key)) {
        checker.add(
          'warn',
          'labels',
          file,
          lineAt(text, index),
          `TYPO3.lang["${key}"] is in ${labels.unlisted.get(key)}, which no page lists in "labelFiles"`,
          [major],
        );
      } else {
        checker.add('error', 'labels', file, lineAt(text, index), `TYPO3.lang["${key}"] is not in any label file`, [
          major,
        ]);
      }
    }
  }
}

/** Labels JS can read from TYPO3.lang: loaded = top frame + every page's labelFiles; unlisted = other xlf of the extensions. */
interface JsLabels {
  loaded: Set<string>;
  unlisted: Map<string, string>;
}

function checkLabelReference(checker: Checker, context: PageContext, file: string, value: unknown, where: string) {
  if (typeof value !== 'string') return;
  const match = /^LLL:(EXT:[^:]+):(.+)$/.exec(value);
  if (match && context.labels.label(match[1] ?? '', match[2] ?? '') === null) {
    checker.add('error', 'labels', file, null, `${where}: label ${value} not found`, [context.major]);
  }
}

function checkModuleLabels(checker: Checker, context: PageContext, module: Module, file: string) {
  const labels = module.config.labels;
  if (typeof labels === 'string' && labels.startsWith('LLL:')) {
    const reference = labels.slice('LLL:'.length);
    const content = context.labels.file(reference);
    if (content === null) {
      checker.add('error', 'labels', file, null, `${module.identifier}: label file ${reference} not found`, [
        context.major,
      ]);
    } else if (content.mlang_tabs_tab === undefined) {
      checker.add(
        'error',
        'labels',
        file,
        null,
        `${module.identifier}: ${reference} has no "mlang_tabs_tab" (the module title)`,
        [context.major],
      );
    }
  } else if (labels && typeof labels === 'object' && !Array.isArray(labels)) {
    for (const [key, value] of Object.entries(labels)) {
      checkLabelReference(checker, context, file, value, `${module.identifier} labels.${key}`);
    }
  }
}

function checkRoutesAndMocks(checker: Checker, routes: AjaxRoute[]) {
  const ids = new Set(routes.map((route) => route.identifier));
  for (const route of routes) {
    const key = ajaxUrlKey(13, route.identifier);
    if (checker.majors.includes(13) && key !== route.identifier) {
      checker.add(
        'error',
        'routes-mocks',
        join(route.extension.dir, 'Configuration/Backend/AjaxRoutes.php'),
        null,
        `route "${route.identifier}": TYPO3 13 removes every "ajax_" from AJAX route identifiers, so TYPO3.settings.ajaxUrls has it as "${key}"; rename the route`,
        [13],
      );
    }
    if (mockFile(checker.project.root, route.identifier) === null) {
      checker.add(
        'error',
        'routes-mocks',
        join(route.extension.dir, 'Configuration/Backend/AjaxRoutes.php'),
        null,
        `route "${route.identifier}" has no mock: create playground/mocks/${route.identifier}.json or .mjs`,
      );
    }
  }
  for (const mock of filesBelow(join(checker.project.root, 'playground/mocks'), /\.(json|mjs)$/)) {
    const id = basename(mock).replace(/\.(json|mjs)$/, '');
    if (!ids.has(id)) {
      checker.add(
        'error',
        'routes-mocks',
        mock,
        null,
        `mock "${id}" has no route in Configuration/Backend/AjaxRoutes.php (the PHP side would be missing)`,
      );
    }
  }
}

/** PSR-4 prefixes of an extension's composer.json (`Acme\Demo\` → `<dir>/Classes/`). */
function psr4(extension: Extension): [string, string][] {
  const composer = JSON.parse(readFileSync(join(extension.dir, 'composer.json'), 'utf8')) as {
    autoload?: { 'psr-4'?: Record<string, string | string[]> };
  };
  return Object.entries(composer.autoload?.['psr-4'] ?? {}).flatMap(([prefix, paths]) =>
    (Array.isArray(paths) ? paths : [paths]).map((path): [string, string] => [prefix, join(extension.dir, path)]),
  );
}

/**
 * Route and module targets (`Class::method`, Extbase `controllerActions`) must exist in the extension's
 * `Classes/`: they are what gets ported, and TYPO3 fails on the first request without them.
 */
function checkClasses(
  checker: Checker,
  extensions: Extension[],
  targets: { target: string; file: string; where: string }[],
): void {
  const prefixes = extensions.flatMap(psr4).sort((a, b) => b[0].length - a[0].length);
  for (const { target, file, where } of targets) {
    const [className = '', method] = target.replace(/^\\/, '').split('::');
    const entry = prefixes.find(([prefix]) => className.startsWith(prefix));
    if (!entry) {
      if (!className.startsWith('TYPO3\\CMS\\')) {
        checker.add(
          'error',
          'classes',
          file,
          null,
          `${where}: ${className} is not autoloaded by any packages/*/composer.json "autoload.psr-4"`,
        );
      }
      continue;
    }
    const classFile = join(entry[1], `${className.slice(entry[0].length).split('\\').join('/')}.php`);
    if (!existsSync(classFile)) {
      checker.add(
        'error',
        'classes',
        file,
        null,
        `${where}: ${className} needs ${relative(checker.project.root, classFile)}`,
      );
    } else if (method && !new RegExp(`function\\s+${method}\\s*\\(`).test(readFileSync(classFile, 'utf8'))) {
      checker.add(
        'error',
        'classes',
        classFile,
        null,
        `${where}: ${className} has no method ${method}() (the PHP stub must match the page JSON and mocks)`,
      );
    }
  }
}

/** `Class::render` of every FormEngine element the extensions register in the nodeRegistry. */
function nodeTargets(extensions: Extension[]): { target: string; file: string; where: string }[] {
  return extensions.flatMap((extension) =>
    extension.formEngineNodes.map((node) => ({
      target: `${node.class}::render`,
      file: join(extension.dir, 'ext_localconf.php'),
      where: `nodeRegistry "${node.nodeName}"`,
    })),
  );
}

/** `Class::method` targets of every module and AJAX route. */
function routeTargets(modules: Module[], routes: AjaxRoute[]): { target: string; file: string; where: string }[] {
  const targets: { target: string; file: string; where: string }[] = [];
  for (const module of modules) {
    const file = join(module.extension.dir, 'Configuration/Backend/Modules.php');
    const routeMap = module.config.routes;
    if (routeMap && typeof routeMap === 'object' && !Array.isArray(routeMap)) {
      for (const [name, route] of Object.entries(routeMap)) {
        const target = (route as { target?: unknown } | null)?.target;
        if (typeof target === 'string') targets.push({ target, file, where: `${module.identifier} route ${name}` });
      }
    }
    const actions = module.config.controllerActions;
    if (actions && typeof actions === 'object' && !Array.isArray(actions)) {
      for (const [controller, list] of Object.entries(actions)) {
        const names = Array.isArray(list) ? list.map(String) : String(list).split(',');
        for (const action of names.map((name) => name.trim()).filter(Boolean)) {
          targets.push({
            target: `${controller}::${action}Action`,
            file,
            where: `${module.identifier} controllerActions`,
          });
        }
      }
    }
  }
  for (const route of routes) {
    if (typeof route.target === 'string') {
      targets.push({
        target: route.target,
        file: join(route.extension.dir, 'Configuration/Backend/AjaxRoutes.php'),
        where: `route ${route.identifier}`,
      });
    }
  }
  return targets;
}

/** Every `source`/`sprite` file in Icons.php must exist. */
function checkIconSources(checker: Checker, extensions: Extension[]): void {
  const dirs = new Map(extensions.map((extension) => [extension.extKey, extension.dir]));
  for (const extension of extensions) {
    const file = join(extension.dir, 'Configuration/Icons.php');
    for (const [identifier, config] of Object.entries(extension.icons)) {
      const options = config as { source?: unknown; sprite?: unknown };
      const source = typeof options.source === 'string' ? options.source : options.sprite;
      if (typeof source !== 'string') continue;
      const match = /^EXT:([a-z0-9_]+)\/([^#]+)/.exec(source);
      const dir = match ? dirs.get(match[1] ?? '') : undefined;
      if (match && dir !== undefined && !existsSync(join(dir, match[2] ?? ''))) {
        checker.add('error', 'icons', file, null, `icon "${identifier}": ${source} does not exist`);
      }
    }
  }
}

export async function portCheck(project: Project, majors: Major[]): Promise<Finding[]> {
  const checker = new Checker(project, majors);
  let extensions: Extension[];
  let modules: Module[];
  let routes: AjaxRoute[];
  try {
    extensions = await project.extensions();
    modules = await project.modules();
    routes = await project.ajaxRoutes();
  } catch (error) {
    const message = (error as Error).message;
    const where = /(\S+\.php):(\d+)/.exec(message);
    checker.add('error', 'php-config', where?.[1] ?? 'playground.json', where ? Number(where[2]) : null, message);
    return checker.findings;
  }
  const contexts = new Map<Major, PageContext>();
  for (const major of majors) contexts.set(major, await pageContext(project, major));

  checkRoutesAndMocks(checker, routes);
  checkClasses(checker, extensions, [...routeTargets(modules, routes), ...nodeTargets(extensions)]);
  checkIconSources(checker, extensions);

  const pages = new Map<string, ReturnType<Project['page']>>();
  for (const module of modules) {
    try {
      pages.set(module.identifier, project.page(module.identifier));
    } catch (error) {
      checker.add(
        'error',
        'render',
        join(project.root, 'playground/pages', `${module.identifier}.json`),
        null,
        (error as Error).message,
      );
    }
  }

  const jsLabels = new Map<Major, JsLabels>();
  for (const [major, context] of contexts) {
    const loaded = new Set<string>();
    const listed = new Set([...adapterFor(major).manifest.topFrameLabelFiles]);
    for (const [identifier, page] of pages) {
      for (const labelFile of page.labelFiles ?? []) {
        listed.add(labelFile);
        if (context.labels.file(labelFile) === null) {
          checker.add(
            'error',
            'labels',
            join(project.root, 'playground/pages', `${identifier}.json`),
            null,
            `labelFiles: ${labelFile} not found`,
            [major],
          );
        }
      }
    }
    for (const node of extensions.flatMap((extension) => extension.formEngineNodes)) {
      try {
        for (const labelFile of project.element(node.nodeName).labelFiles ?? []) listed.add(labelFile);
      } catch {
        // reported by the edit-form render below
      }
    }
    for (const labelFile of listed)
      for (const key of Object.keys(context.labels.file(labelFile) ?? {})) loaded.add(key);
    const unlisted = new Map<string, string>();
    for (const extension of extensions) {
      for (const xlf of filesBelow(join(extension.dir, 'Resources/Private/Language'), /\.xlf$/)) {
        const reference = `EXT:${extension.extKey}/${relative(extension.dir, xlf).split('\\').join('/')}`;
        if (listed.has(reference)) continue;
        for (const key of Object.keys(readXlf(xlf))) if (!unlisted.has(key)) unlisted.set(key, reference);
      }
    }
    jsLabels.set(major, { loaded, unlisted });
  }

  const cleanTemplates = new Set<string>();
  for (const extension of extensions) {
    for (const file of filesBelow(join(extension.dir, 'Resources/Private'), /\.html$/)) {
      if (checkTemplate(checker, contexts, read(file))) cleanTemplates.add(file);
    }
    for (const file of filesBelow(join(extension.dir, 'Resources/Public'), /\.m?js$/)) {
      checkJs(checker, contexts, read(file), jsLabels);
    }
  }

  for (const module of modules) {
    const page = pages.get(module.identifier);
    const pageFile = join(project.root, 'playground/pages', `${module.identifier}.json`);
    for (const [major, context] of contexts) {
      const modulesFile = join(module.extension.dir, 'Configuration/Backend/Modules.php');
      checkModuleLabels(checker, context, module, modulesFile);
      const single = new Map([[major, context]]);
      if (typeof module.config.iconIdentifier === 'string') {
        checker.checkIcon(single, modulesFile, null, module.config.iconIdentifier);
      }
      if (!page) continue;
      for (const [index, button] of (page.docHeader?.buttons ?? []).entries()) {
        const where = `docHeader.buttons[${index}]`;
        for (const icon of [button.icon, ...(button.items ?? []).map((item) => item.icon)]) {
          if (icon) checker.checkIcon(single, pageFile, null, icon);
        }
        checkLabelReference(checker, context, pageFile, button.title, `${where}.title`);
        checkLabelReference(checker, context, pageFile, button.label, `${where}.label`);
        for (const [itemIndex, item] of (button.items ?? []).entries()) {
          checkLabelReference(checker, context, pageFile, item.label, `${where}.items[${itemIndex}].label`);
          checkLabelReference(checker, context, pageFile, item.title, `${where}.items[${itemIndex}].title`);
        }
      }
      for (const [index, message] of (page.flashMessages ?? []).entries()) {
        checkLabelReference(checker, context, pageFile, message.title, `flashMessages[${index}].title`);
        checkLabelReference(checker, context, pageFile, message.message, `flashMessages[${index}].message`);
      }
      // Rendering finds what the static checks can't (missing partials, invalid buttons); skip templates
      // whose Fluid errors are already reported.
      const template = templatePath(join(module.extension.dir, 'Resources/Private/Templates'), page.template, major);
      if (template !== null && !cleanTemplates.has(template)) continue;
      try {
        const rendered = await renderModulePage(context, module, { dev: false });
        for (const vh of rendered.unsupported)
          checker.add('info', 'fluid', template ?? pageFile, null, `<${vh}> renders as an [unsupported] badge`, [
            major,
          ]);
      } catch (error) {
        checker.add('error', 'render', pageFile, null, `${module.identifier}: ${(error as Error).message}`, [major]);
      }
    }
  }

  // Edit forms of the extensions' tables, as the record/edit route composes them
  for (const extension of extensions) {
    for (const table of Object.keys(extension.tca)) {
      const tcaFile = join(extension.dir, 'Configuration/TCA', `${table}.php`);
      for (const [major, context] of contexts) {
        try {
          const form = await renderEditForm(context, {
            request: { table, uid: '0', command: 'new', returnUrl: null },
            values: null,
            posted: null,
            dev: false,
          });
          for (const warning of form.warnings) checker.add('warn', 'render', tcaFile, null, warning, [major]);
        } catch (error) {
          checker.add('error', 'render', tcaFile, null, `${table}: ${(error as Error).message}`, [major]);
        }
      }
    }
  }
  return merge(checker.findings, majors);
}

/** One finding per rule, file, line and message; the majors of identical findings are merged. */
function merge(findings: Finding[], majors: Major[]): Finding[] {
  const merged = new Map<string, Finding>();
  for (const finding of findings) {
    const key = [finding.level, finding.rule, finding.file, finding.line, finding.message].join('\u0000');
    const existing = merged.get(key);
    if (existing) {
      existing.majors = [...new Set([...existing.majors, ...finding.majors])].sort();
    } else {
      merged.set(key, { ...finding, majors: [...finding.majors] });
    }
  }
  return [...merged.values()]
    .map((finding) => (finding.majors.length === majors.length ? { ...finding, majors: [] } : finding))
    .sort(
      (a, b) =>
        ['error', 'warn', 'info'].indexOf(a.level) - ['error', 'warn', 'info'].indexOf(b.level) ||
        rules.indexOf(a.rule as Rule) - rules.indexOf(b.rule as Rule) ||
        a.file.localeCompare(b.file) ||
        (a.line ?? 0) - (b.line ?? 0),
    );
}

export function reportPortCheck(findings: Finding[]): boolean {
  for (const finding of findings) {
    const where = finding.line ? `${finding.file}:${finding.line}` : finding.file;
    const versions = finding.majors.length > 0 ? ` (TYPO3 ${finding.majors.join(', ')})` : '';
    console.log(`${finding.level.padEnd(5)} ${finding.rule.padEnd(14)} ${where}${versions}\n      ${finding.message}`);
  }
  const count = (level: Level) => findings.filter((finding) => finding.level === level).length;
  const errors = count('error');
  console.log(
    `port-check: ${errors} error${errors === 1 ? '' : 's'}, ${count('warn')} warning(s), ${count('info')} info`,
  );
  return errors === 0;
}
