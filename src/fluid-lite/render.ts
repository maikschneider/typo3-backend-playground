import { escapeHtml } from '../html.ts';
import type { Major } from '../paths.ts';
import { type Argument, type Expr, FluidLiteError, type Node, type ParsedTemplate, parseTemplate } from './parser.ts';
import { unknownArguments, viewHelpers } from './viewhelpers.ts';

export type Value = string | number | boolean | null | Value[] | { [key: string]: Value };

export interface PageRendererState {
  pageTitle: string | null;
  javaScriptModules: string[];
  cssFiles: string[];
  jsFiles: string[];
  /** `TYPO3.lang` entries from `addJsInlineLabels` (key → resolved label) */
  inlineLabels: Record<string, string>;
  inlineSettings: Record<string, Value>;
}

export interface FluidEnvironment {
  major: Major;
  /** Label `id` from a label file (`EXT:…xlf`) or, on 14, a translation domain; null if missing. */
  label(source: string, id: string): string | null;
  icon(identifier: string, size: string, overlay: string | null, state: string, title: string | null): string;
  /** `EXT:<ext>/Resources/Public/…` → URL */
  publicUrl(path: string): string;
  /** Source of `Resources/Private/<kind>/<name>.html` of the template's extension, or null. */
  template(kind: 'Layouts' | 'Partials', name: string): { source: string; file: string } | null;
  /** The backend request: `returnUrl` and `module` of record links default to it, like in core. */
  request?: { uri: string; module: string };
  /** Renders core's `Module` layout around the template's sections. */
  moduleLayout(renderSection: (name: string) => string): string;
  pageRenderer: PageRendererState;
  unsupported: Set<string>;
  warnings: string[];
}

export function createPageRendererState(): PageRendererState {
  return { pageTitle: null, javaScriptModules: [], cssFiles: [], jsFiles: [], inlineLabels: {}, inlineSettings: {} };
}

interface Frame {
  template: ParsedTemplate;
  sections: Map<string, Node & { type: 'vh' }>;
  /** Set while a layout renders: sections then come from this template with its variables. */
  layoutOf: { frame: Frame; variables: Record<string, Value> } | null;
}

interface Scope {
  variables: Record<string, Value>;
  frame: Frame;
  /** Escape `{…}` output (false inside `f:format.raw` and other `escapeChildren = false` ViewHelpers). */
  escape: boolean;
}

interface ViewHelperContent {
  children: (scope?: Scope) => Value;
  childNodes: Node[];
  /** Tag arguments as written (`f:if` conditions) */
  rawArgs?: Record<string, Argument>;
  argExprs: Record<string, Expr>;
}
/**
 * `http_build_query(…, PHP_QUERY_RFC3986)` as Symfony's `UrlGenerator` writes a query: `rawurlencode()`, then
 * `QUERY_FRAGMENT_DECODED` turns some characters back.
 */
function urlGeneratorEncode(value: string): string {
  const decoded: Record<string, string> = {
    '%2F': '/',
    '%3F': '?',
    '%40': '@',
    '%3A': ':',
    '%21': '!',
    '%3B': ';',
    '%2C': ',',
    '%2A': '*',
  };
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%(2F|3F|40|3A|21|3B|2C|2A)/g, (match) => decoded[match] ?? match);
}

/** PHP string cast. */
export function toText(value: Value | undefined): string {
  if (value === null || value === undefined || value === false) return '';
  if (value === true) return '1';
  if (typeof value === 'object') return 'Array';
  return String(value);
}

/** PHP truthiness (an empty array is false). */
export function isTruthy(value: Value | undefined): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === '' || value === '0') {
    return false;
  }
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

function toBool(value: Value | undefined): boolean {
  return value !== 'false' && isTruthy(value);
}

function looseEquals(a: Value, b: Value): boolean {
  const numeric = (v: Value) =>
    typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)));
  if (numeric(a) && numeric(b)) return Number(a) === Number(b);
  return toText(a) === toText(b);
}

/** `vsprintf()` for the `%s`/`%d`/`%1$s` placeholders labels use. */
export function vsprintf(format: string, args: Value[]): string {
  let next = 0;
  return format.replace(/%(?:(\d+)\$)?([sdf%])/g, (whole, position: string | undefined, type: string) => {
    if (type === '%') return '%';
    const value = args[position ? Number(position) - 1 : next++];
    if (type === 'd') return String(Math.trunc(Number(toText(value)) || 0));
    if (type === 'f') return (Number(toText(value)) || 0).toFixed(6);
    return value === undefined ? whole : toText(value);
  });
}

function camelCaseToLowerCaseUnderscored(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

function collectSections(nodes: Node[], sections = new Map<string, Node & { type: 'vh' }>()) {
  for (const node of nodes) {
    if (node.type !== 'vh') continue;
    if (node.name === 'f:section') {
      const name = node.args.name?.raw;
      if (name !== undefined) sections.set(name, node);
    }
    collectSections(node.children, sections);
  }
  return sections;
}

/** Raw output: `escapeOutput = false` ViewHelpers and the unsupported badge, which is markup too. */
function rawOutput(name: string): boolean {
  const definition = viewHelpers[name];
  return definition === undefined || definition.raw === true;
}

function findLayout(nodes: Node[]): (Node & { type: 'vh' }) | null {
  for (const node of nodes) {
    if (node.type !== 'vh') continue;
    if (node.name === 'f:layout') return node;
    if (node.name === 'f:section') continue;
    const nested = findLayout(node.children);
    if (nested) return nested;
  }
  return null;
}

/**
 * Where `<f:translate>` looks up a label outside Extbase (`TranslateViewHelper`): a full `LLL:EXT:` key,
 * `extensionName` (short key in the main label file) or, on 14, a translation domain.
 * null = no source; real Fluid throws unless there is a default.
 */
export function translationReference(
  major: Major,
  key: string,
  domain: string | null,
  extensionName: string | null,
): { source: string; id: string } | { error: string } | null {
  let id = key;
  let source: string | null = null;
  const lll = /^LLL:(EXT:[^:]+):(.+)$/.exec(id);
  if (lll) {
    source = lll[1] ?? null;
    id = lll[2] ?? id;
  }
  if (domain) {
    source = domain;
  } else if (source === null && extensionName) {
    source = extensionName;
  } else if (source === null && major >= 14) {
    const implicit =
      /^LLL:([a-z0-9_]+(?:\.[a-z0-9_]+)+):(.+)$/.exec(id) ?? /^([a-z0-9_]+(?:\.[a-z0-9_]+)+):(.+)$/.exec(id);
    if (implicit) {
      source = implicit[1] ?? null;
      id = implicit[2] ?? id;
    }
  }
  if (source === null) return null;
  if (!source.startsWith('EXT:') && !source.includes('.')) {
    // extensionName: short key in the extension's main label file
    const extKey = camelCaseToLowerCaseUnderscored(source);
    source = major >= 14 ? `${extKey}.messages` : `EXT:${extKey}/Resources/Private/Language/locallang.xlf`;
  } else if (!source.startsWith('EXT:') && major < 14) {
    return { error: `translation domains like "${source}" need TYPO3 14` };
  }
  return { source, id };
}

export function shortKeyError(key: string, major: Major): string {
  return `<f:translate key="${key}"> outside Extbase needs a full LLL:EXT: reference or "extensionName"${major >= 14 ? '/"domain"' : ''} (real Fluid throws)`;
}

export class FluidLite {
  readonly env: FluidEnvironment;

  constructor(env: FluidEnvironment) {
    this.env = env;
  }

  render(source: string, file: string, variables: Record<string, Value>): string {
    return this.renderParsed(parseTemplate(source, file), variables);
  }

  renderParsed(template: ParsedTemplate, variables: Record<string, Value>): string {
    const frame: Frame = { template, sections: collectSections(template.nodes), layoutOf: null };
    const layout = findLayout(template.nodes);
    if (layout === null) {
      return this.nodes(template.nodes, { variables, frame, escape: true });
    }
    const scope: Scope = { variables, frame, escape: true };
    this.checkArguments(layout.name, Object.keys(layout.args), template.file, layout.line);
    const name = toText(layout.args.name ? this.argument(layout.args.name, scope) : 'Default');
    if (name === 'Module') {
      return this.env.moduleLayout((section) => this.section(frame, section, variables, true, template.file));
    }
    const layoutSource = this.env.template('Layouts', name);
    if (layoutSource === null) {
      throw new FluidLiteError(`${template.file}:${layout.line}: layout "${name}" not found`);
    }
    const parsed = parseTemplate(layoutSource.source, layoutSource.file);
    const layoutFrame: Frame = { template: parsed, sections: new Map(), layoutOf: { frame, variables } };
    return this.nodes(parsed.nodes, { variables, frame: layoutFrame, escape: true });
  }

  private section(
    frame: Frame,
    name: string,
    variables: Record<string, Value>,
    optional: boolean,
    file: string,
    line = 0,
  ): string {
    const section = frame.sections.get(name);
    if (section === undefined) {
      if (optional) return '';
      throw new FluidLiteError(`${file}:${line}: section "${name}" does not exist`);
    }
    return this.nodes(section.children, { variables, frame, escape: true });
  }

  private fail(scope: Scope, line: number, message: string): never {
    throw new FluidLiteError(`${scope.frame.template.file}:${line}: ${message}`);
  }

  private nodes(nodes: Node[], scope: Scope): string {
    let out = '';
    for (const node of nodes) {
      if (node.type === 'text') {
        out += node.value;
      } else if (node.type === 'expr') {
        out += this.output(node.expr, scope);
      } else {
        out += this.tag(node, scope);
      }
    }
    return out;
  }

  /** An inline expression in text: escaped unless it ends in a raw ViewHelper. */
  private output(expr: Expr, scope: Scope): string {
    const value = this.evaluate(expr, scope);
    const raw = expr.kind === 'call' && rawOutput(expr.name);
    const text = toText(value);
    return scope.escape && !raw ? escapeHtml(text) : text;
  }

  private argument(argument: Argument, scope: Scope): Value {
    return this.evaluate(argument.expr, scope);
  }

  /**
   * An argument that Fluid's escaping interceptor covers (`f:if` then/else, content arguments such as the infobox
   * message): variables are escaped, literal text and raw ViewHelpers are not.
   */
  private escapedArgument(expr: Expr, scope: Scope): Value {
    if (!scope.escape) return this.evaluate(expr, scope);
    if (expr.kind === 'text') return this.nodes(expr.nodes, scope);
    const value = this.evaluate(expr, scope);
    const raw = expr.kind === 'literal' || (expr.kind === 'call' && rawOutput(expr.name));
    return raw || typeof value !== 'string' ? value : escapeHtml(value);
  }

  evaluate(expr: Expr, scope: Scope): Value {
    switch (expr.kind) {
      case 'literal':
        return expr.value;
      case 'path':
        return this.lookup(expr.path, scope.variables);
      case 'array': {
        const result: Record<string, Value> = {};
        for (const [key, value] of expr.entries) result[key] = this.evaluate(value, scope);
        return result;
      }
      case 'text':
        return this.nodes(expr.nodes, { ...scope, escape: false });
      case 'call': {
        const input = expr.input === null ? undefined : this.evaluate(expr.input, scope);
        const args: Record<string, () => Value> = {};
        for (const [name, value] of Object.entries(expr.args)) args[name] = () => this.evaluate(value, scope);
        return this.viewHelper(expr.name, args, scope, expr.line, {
          children: () => (input === undefined ? null : input),
          childNodes: [],
          argExprs: expr.args,
        });
      }
    }
  }

  private lookup(path: string[], variables: Record<string, Value>): Value {
    if (path[0] === '_all' && path.length === 1) return variables;
    let current: Value | undefined = variables;
    for (const segment of path) {
      if (current === null || typeof current !== 'object') return null;
      current = Array.isArray(current) ? current[Number(segment)] : current[segment];
    }
    return current ?? null;
  }

  private checkArguments(name: string, args: string[], file: string, line: number): void {
    const unknown = unknownArguments(name, args, this.env.major);
    if (unknown && unknown.length > 0) {
      throw new FluidLiteError(
        `${file}:${line}: <${name}> has no argument "${unknown.join('", "')}" in TYPO3 ${this.env.major} (real Fluid throws)`,
      );
    }
    for (const required of viewHelpers[name]?.required ?? []) {
      if (!args.includes(required)) {
        throw new FluidLiteError(`${file}:${line}: <${name}> needs the argument "${required}"`);
      }
    }
  }

  private tag(node: Node & { type: 'vh' }, scope: Scope): string {
    const args: Record<string, () => Value> = {};
    for (const [name, argument] of Object.entries(node.args)) args[name] = () => this.argument(argument, scope);
    const value = this.viewHelper(node.name, args, scope, node.line, {
      children: (childScope = scope) => this.nodes(node.children, childScope),
      childNodes: node.children,
      rawArgs: node.args,
      argExprs: Object.fromEntries(Object.entries(node.args).map(([key, argument]) => [key, argument.expr])),
    });
    const raw = rawOutput(node.name);
    const text = toText(value);
    return raw ? text : escapeHtml(text);
  }

  private viewHelper(
    name: string,
    args: Record<string, () => Value>,
    scope: Scope,
    line: number,
    content: ViewHelperContent,
  ): Value {
    const file = scope.frame.template.file;
    if (viewHelpers[name] === undefined) {
      this.env.unsupported.add(name);
      return `<span class="badge badge-danger" title="Fluid-lite renders only the ViewHelpers of PLAN.md 3.5">[unsupported: ${escapeHtml(name)}]</span>`;
    }
    this.checkArguments(name, Object.keys(args), file, line);
    const arg = (key: string): Value | undefined => args[key]?.();
    const childText = (childScope?: Scope): string => toText(content.children(childScope));

    switch (name) {
      case 'f:layout':
      case 'f:section':
        return '';
      case 'f:format.raw': {
        const value = arg('value');
        return value !== undefined ? toText(value) : childText({ ...scope, escape: false });
      }
      case 'f:then':
      case 'f:else':
        return childText();
      case 'f:if':
        return this.ifViewHelper(args, scope, line, content);
      case 'f:for':
        return this.forViewHelper(arg, scope, content.children);
      case 'f:render':
        return this.renderViewHelper(arg, scope, line, content.children);
      case 'f:translate':
        return this.translate(arg, scope, line, () => childText({ ...scope, escape: false }));
      case 'f:be.pageRenderer':
        this.pageRenderer(arg, scope, line);
        return '';
      case 'f:asset.module':
        this.env.pageRenderer.javaScriptModules.push(toText(arg('identifier')));
        return '';
      case 'f:uri.resource': {
        if (args.resource) this.fail(scope, line, '<f:uri.resource resource="…"> is not supported by Fluid-lite');
        let path = toText(arg('path'));
        const extensionName = arg('extensionName');
        if (!path.startsWith('EXT:')) {
          if (!extensionName) {
            this.fail(scope, line, '<f:uri.resource> needs an EXT: path or "extensionName" outside Extbase');
          }
          path = `EXT:${camelCaseToLowerCaseUnderscored(toText(extensionName))}/Resources/Public/${path}`;
        }
        return this.env.publicUrl(path);
      }
      case 'core:icon':
        return this.env.icon(
          toText(arg('identifier')),
          toText(arg('size') ?? 'small') || 'small',
          arg('overlay') ? toText(arg('overlay')) : null,
          toText(arg('state') ?? 'default') || 'default',
          arg('title') ? toText(arg('title')) : null,
        );
      case 'f:be.infobox':
        return this.infobox(arg, childText, () =>
          content.argExprs.message === undefined ? undefined : this.escapedArgument(content.argExprs.message, scope),
        );
      case 'f:be.link':
      case 'be:link.editRecord':
      case 'be:link.newRecord':
        return this.link(name, args, arg, childText);
      default:
        return this.fail(scope, line, `<${name}> is whitelisted but not implemented`);
    }
  }

  private condition(raw: Argument | undefined, value: () => Value, scope: Scope, line: number): boolean {
    if (raw === undefined || raw.expr.kind !== 'text') return isTruthy(value());
    const operand = String.raw`(\{[^{}]*\}|'[^']*'|"[^"]*"|-?\d+(?:\.\d+)?)`;
    const negation = /^\s*!\s*(\{[^{}]*\})\s*$/.exec(raw.raw);
    const parse = (source: string): Value => {
      if (/^['"]/.test(source)) return source.slice(1, -1);
      if (/^-?\d/.test(source)) return Number(source);
      const parsed = parseTemplate(source, scope.frame.template.file).nodes[0];
      if (parsed?.type !== 'expr') this.fail(scope, line, `cannot read "${source}"`);
      return this.evaluate(parsed.expr, scope);
    };
    if (negation?.[1]) return !isTruthy(parse(negation[1]));
    const comparison = new RegExp(`^\\s*${operand}\\s*(==|!=)\\s*${operand}\\s*$`).exec(raw.raw);
    if (comparison) {
      const [, left = '', operator, right = ''] = comparison;
      if (left.startsWith('{') && right.startsWith('{')) {
        this.fail(scope, line, `condition "${raw.raw}": Fluid-lite compares a variable with a literal only`);
      }
      const equal = looseEquals(parse(left), parse(right));
      return operator === '==' ? equal : !equal;
    }
    return this.fail(
      scope,
      line,
      `condition "${raw.raw}" is not supported by Fluid-lite (use {var}, !{var}, {var} == 'literal' or {var} != 'literal')`,
    );
  }

  private ifViewHelper(
    args: Record<string, () => Value>,
    scope: Scope,
    line: number,
    content: ViewHelperContent,
  ): Value {
    const verdict = this.condition(content.rawArgs?.condition, () => args.condition?.() ?? false, scope, line);
    const branch = content.argExprs[verdict ? 'then' : 'else'];
    if (branch !== undefined) return this.escapedArgument(branch, scope);
    const branches = content.childNodes.filter(
      (node): node is Node & { type: 'vh' } => node.type === 'vh' && (node.name === 'f:then' || node.name === 'f:else'),
    );
    if (branches.length === 0) return verdict ? content.children() : '';
    if (verdict) {
      const then = branches.find((node) => node.name === 'f:then');
      return then ? this.tag(then, scope) : '';
    }
    for (const branch of branches) {
      if (branch.name !== 'f:else') continue;
      const elseIf = branch.args.if;
      if (elseIf === undefined || this.condition(elseIf, () => this.argument(elseIf, scope), scope, branch.line)) {
        return this.nodes(branch.children, scope);
      }
    }
    return '';
  }

  private forViewHelper(arg: (key: string) => Value | undefined, scope: Scope, children: (scope?: Scope) => Value) {
    const each = arg('each');
    if (each === null || each === undefined) return '';
    if (typeof each !== 'object') {
      throw new FluidLiteError(`${scope.frame.template.file}: <f:for each> needs an array`);
    }
    let entries = Object.entries(each);
    if (toBool(arg('reverse'))) entries = entries.reverse();
    const as = toText(arg('as'));
    const key = arg('key') ? toText(arg('key')) : null;
    const iteration = arg('iteration') ? toText(arg('iteration')) : null;
    let out = '';
    entries.forEach(([entryKey, item], index) => {
      const variables: Record<string, Value> = { ...scope.variables, [as]: item };
      if (key) variables[key] = Array.isArray(each) ? index : entryKey;
      if (iteration) {
        variables[iteration] = {
          index,
          cycle: index + 1,
          total: entries.length,
          isFirst: index === 0,
          isLast: index === entries.length - 1,
          isEven: (index + 1) % 2 === 0,
          isOdd: (index + 1) % 2 === 1,
        };
      }
      out += toText(children({ ...scope, variables }));
    });
    return out;
  }

  private renderViewHelper(
    arg: (key: string) => Value | undefined,
    scope: Scope,
    line: number,
    children: (scope?: Scope) => Value,
  ): Value {
    if (arg('delegate') !== undefined) this.fail(scope, line, '<f:render delegate="…"> is not supported by Fluid-lite');
    const optional = toBool(arg('optional'));
    const fallback = arg('default');
    const sectionName = arg('section') === undefined ? null : toText(arg('section'));
    const partialName = arg('partial') === undefined ? null : toText(arg('partial'));
    const given = arg('arguments');
    const passed =
      given !== undefined && given !== null && typeof given === 'object' && !Array.isArray(given) ? given : {};
    // Like Fluid's getScopeCopy(): only `settings` and the passed arguments.
    const variables: Record<string, Value> = { ...passed };
    if (scope.variables.settings !== undefined && variables.settings === undefined) {
      variables.settings = scope.variables.settings;
    }
    const contentAs = arg('contentAs');
    if (contentAs) variables[toText(contentAs)] = toText(children());
    const missing = (what: string): Value => {
      if (fallback !== undefined) return fallback;
      if (optional) return '';
      return this.fail(scope, line, `${what} not found`);
    };

    if (partialName !== null) {
      const partial = this.env.template('Partials', partialName);
      if (partial === null) return missing(`partial "${partialName}"`);
      const parsed = parseTemplate(partial.source, partial.file);
      const frame: Frame = { template: parsed, sections: collectSections(parsed.nodes), layoutOf: null };
      if (sectionName !== null) {
        if (!frame.sections.has(sectionName)) return missing(`section "${sectionName}" in partial "${partialName}"`);
        return this.section(frame, sectionName, variables, false, parsed.file);
      }
      return this.nodes(parsed.nodes, { variables, frame, escape: true });
    }
    if (sectionName === null) return this.fail(scope, line, '<f:render> needs "section" or "partial"');
    const layoutOf = scope.frame.layoutOf;
    if (layoutOf !== null) {
      // A layout renders sections of its template with the template's variables, ignoring "arguments".
      if (!layoutOf.frame.sections.has(sectionName)) return missing(`section "${sectionName}"`);
      return this.section(layoutOf.frame, sectionName, layoutOf.variables, false, scope.frame.template.file, line);
    }
    if (!scope.frame.sections.has(sectionName)) return missing(`section "${sectionName}"`);
    return this.section(scope.frame, sectionName, variables, false, scope.frame.template.file, line);
  }

  private translate(arg: (key: string) => Value | undefined, scope: Scope, line: number, children: () => string) {
    let id = toText(arg('id') ?? arg('key'));
    if (id === '') this.fail(scope, line, '<f:translate> needs "key" or "id"');
    const defaultValue = arg('default') !== undefined ? toText(arg('default')) : children();
    const translateArguments = arg('arguments');
    const format = (label: string): string => {
      if (translateArguments === undefined || translateArguments === null || typeof translateArguments !== 'object') {
        return label;
      }
      return vsprintf(label, Object.values(translateArguments));
    };
    const reference = translationReference(
      this.env.major,
      id,
      arg('domain') ? toText(arg('domain')) : null,
      arg('extensionName') ? toText(arg('extensionName')) : null,
    );
    if (reference === null) {
      if (defaultValue !== '') return format(defaultValue);
      this.fail(scope, line, shortKeyError(id, this.env.major));
    }
    if ('error' in reference) this.fail(scope, line, reference.error);
    const { source } = reference;
    id = reference.id;
    const label = this.env.label(source, id);
    if (label === null) {
      this.env.warnings.push(`${scope.frame.template.file}:${line}: label "${id}" not found in ${source}`);
      return format(defaultValue);
    }
    return format(label);
  }

  private pageRenderer(arg: (key: string) => Value | undefined, scope: Scope, line: number): void {
    const state = this.env.pageRenderer;
    const list = (key: string): Value[] => {
      const value = arg(key);
      if (value === undefined || value === null) return [];
      if (typeof value !== 'object') this.fail(scope, line, `<f:be.pageRenderer ${key}> needs an array`);
      return Object.values(value);
    };
    const title = arg('pageTitle');
    if (title) state.pageTitle = toText(title);
    for (const file of list('includeCssFiles')) state.cssFiles.push(this.env.publicUrl(toText(file)));
    for (const file of list('includeJsFiles')) state.jsFiles.push(this.env.publicUrl(toText(file)));
    for (const module of list('includeJavaScriptModules')) state.javaScriptModules.push(toText(module));
    const labels = arg('addJsInlineLabels');
    if (labels && typeof labels === 'object') {
      for (const [key, reference] of Object.entries(labels)) {
        // Outside Extbase the keys stay and the values are LLL references (PageRendererViewHelper).
        const match = /^LLL:(EXT:[^:]+):(.+)$/.exec(toText(reference));
        const label = match ? this.env.label(match[1] ?? '', match[2] ?? '') : null;
        if (label === null)
          this.env.warnings.push(`${scope.frame.template.file}:${line}: label "${toText(reference)}" not found`);
        state.inlineLabels[key] = label ?? '';
      }
    }
    const settings = arg('addInlineSettings');
    if (settings && typeof settings === 'object' && !Array.isArray(settings))
      Object.assign(state.inlineSettings, settings);
  }

  private infobox(
    arg: (key: string) => Value | undefined,
    children: () => string,
    escapedMessage: () => Value | undefined,
  ): string {
    const severities: Record<string, [string, string]> = {
      '-2': ['notice', 'actions-lightbulb'],
      '-1': ['info', 'actions-info'],
      '0': ['success', 'actions-check'],
      '1': ['warning', 'actions-exclamation'],
      '2': ['danger', 'actions-close'],
    };
    const state = String(Math.trunc(Number(toText(arg('state') ?? -2))));
    const [cssClass, iconIdentifier] = severities[state] ?? severities['-2'] ?? ['notice', 'actions-lightbulb'];
    const message = escapedMessage();
    const body = message === undefined ? children() : toText(message);
    const title = toText(arg('title'));
    const icon = toBool(arg('disableIcon'))
      ? ''
      : `<div class="callout-icon"><span class="icon-emphasized">${this.env.icon(arg('iconName') ? toText(arg('iconName')) : iconIdentifier, 'small', null, 'default', null)}</span></div>`;
    const titleMarkup = title === '' ? '' : `<div class="callout-title">${escapeHtml(title)}</div>`;
    return `<div class="callout callout-${cssClass}">${icon}<div class="callout-content">${titleMarkup}<div class="callout-body">${body}</div></div></div>`;
  }

  /** Links render with `href="#"`: the playground has no backend routes (PLAN.md 3.5). */
  private link(
    name: string,
    args: Record<string, () => Value>,
    arg: (key: string) => Value | undefined,
    children: () => string,
  ): string {
    const own = viewHelpers[name]?.arguments ?? {};
    const attributes: [string, string][] = [];
    for (const key of Object.keys(args)) {
      if (own[key] !== undefined && (own[key] ?? 0) <= this.env.major) continue;
      attributes.push([key, toText(arg(key))]);
    }
    for (const group of ['data', 'aria'] as const) {
      const value = arg(group);
      if (value && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) attributes.push([`${group}-${key}`, toText(item)]);
      }
    }
    const additional = arg('additionalAttributes');
    if (additional && typeof additional === 'object') {
      for (const [key, item] of Object.entries(additional)) attributes.push([key, toText(item)]);
    }
    const rendered = attributes.map(([key, value]) => ` ${key}="${escapeHtml(value)}"`).join('');
    const href = name === 'f:be.link' ? '#' : this.recordEditUrl(name, arg);
    return `<a href="${escapeHtml(href)}"${rendered}>${children()}</a>`;
  }

  /**
   * `EditRecordViewHelper`/`NewRecordViewHelper`: the `record_edit` URL with `edit[<table>][<uid|pid>]`, (14) `module`
   * and `returnUrl`, both defaulting to the current request; encoded like Symfony's `UrlGenerator`.
   */
  private recordEditUrl(name: string, arg: (key: string) => Value | undefined): string {
    const table = toText(arg('table'));
    const params: [string, string][] = [];
    if (name === 'be:link.editRecord') {
      params.push([`edit[${table}][${toText(arg('uid'))}]`, 'edit']);
    } else {
      const target = arg('uid') ?? arg('pid') ?? 0;
      params.push([`edit[${table}][${toText(target)}]`, 'new']);
    }
    if (this.env.major >= 14) params.push(['module', toText(arg('module')) || (this.env.request?.module ?? '')]);
    params.push(['returnUrl', toText(arg('returnUrl')) || (this.env.request?.uri ?? '')]);
    const fields = toText(arg('fields'));
    if (name === 'be:link.editRecord' && fields !== '') {
      fields
        .split(',')
        .map((field) => field.trim())
        .filter(Boolean)
        .forEach((field, index) => {
          params.push([`columnsOnly[${table}][${index}]`, field]);
        });
    }
    const defaults = arg('defaultValues');
    if (name === 'be:link.newRecord' && defaults && typeof defaults === 'object' && !Array.isArray(defaults)) {
      const flatten = (prefix: string, value: Value) => {
        if (value && typeof value === 'object') {
          for (const [key, item] of Object.entries(value)) flatten(`${prefix}[${key}]`, item);
        } else params.push([prefix, toText(value)]);
      };
      for (const [key, value] of Object.entries(defaults)) flatten(`defVals[${key}]`, value);
    }
    const query = params.map(([key, value]) => `${urlGeneratorEncode(key)}=${urlGeneratorEncode(value)}`).join('&');
    return `/${this.env.major}/typo3/record/edit?${query}`;
  }
}
