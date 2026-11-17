import { globalNamespaces, namespaceUris } from './viewhelpers.ts';

/**
 * Parser for the Fluid subset of PLAN.md 3.5: ViewHelper tags of declared namespaces, inline
 * `{object.path}`, `{value -> ns:vh(…)}`, `{ns:vh(…)}` and array literals `{key: value}`.
 */

export class FluidLiteError extends Error {}

export type Expr =
  | { kind: 'literal'; value: string | number | boolean }
  | { kind: 'path'; path: string[] }
  | { kind: 'array'; entries: [string, Expr][] }
  | { kind: 'text'; nodes: Node[] }
  | { kind: 'call'; name: string; args: Record<string, Expr>; input: Expr | null; line: number };

export interface Argument {
  raw: string;
  expr: Expr;
}

export type Node =
  | { type: 'text'; value: string }
  | { type: 'expr'; expr: Expr; line: number }
  | { type: 'vh'; name: string; args: Record<string, Argument>; children: Node[]; line: number };

export interface ParsedTemplate {
  file: string;
  nodes: Node[];
}

const identifier = /[A-Za-z_][A-Za-z0-9_]*/y;
const pathSegment = /[A-Za-z0-9_][A-Za-z0-9_-]*/y;
const vhName = /([A-Za-z][A-Za-z0-9]*):([A-Za-z][A-Za-z0-9.]*)\s*\(/y;
const number = /-?\d+(\.\d+)?/y;

/** Recursive-descent parser for one inline expression or array, starting at a `{`. */
class ExpressionParser {
  pos: number;
  readonly src: string;
  readonly context: ParserContext;
  readonly line: number;

  constructor(src: string, pos: number, context: ParserContext, line: number) {
    this.src = src;
    this.pos = pos;
    this.context = context;
    this.line = line;
  }

  fail(message: string): never {
    throw new FluidLiteError(`${this.context.file}:${this.line}: ${message} in "${this.src.slice(0, 80)}"`);
  }

  skipSpace(): void {
    while (/\s/.test(this.src[this.pos] ?? '')) this.pos++;
  }

  match(re: RegExp): RegExpExecArray | null {
    re.lastIndex = this.pos;
    const result = re.exec(this.src);
    if (result) this.pos = re.lastIndex;
    return result;
  }

  expect(char: string): void {
    this.skipSpace();
    if (this.src[this.pos] !== char) this.fail(`expected "${char}" at ${this.pos}`);
    this.pos++;
  }

  /** `{…}`: an expression (`{a.b -> f:vh()}`) or an array (`{key: value}`). */
  braces(): Expr {
    this.expect('{');
    this.skipSpace();
    const expr = this.looksLikeArray() ? this.arrayBody() : this.chain();
    this.expect('}');
    return expr;
  }

  looksLikeArray(): boolean {
    const start = this.pos;
    if (this.src[this.pos] === '}') return true;
    const key = this.match(/(?:[A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:/y);
    if (key === null) return false;
    vhName.lastIndex = start;
    const isCall = vhName.exec(this.src) !== null;
    this.pos = start;
    return !isCall;
  }

  arrayBody(): Expr {
    const entries: [string, Expr][] = [];
    this.skipSpace();
    while (this.src[this.pos] !== '}') {
      const key = this.key();
      this.expect(':');
      entries.push([key, this.value()]);
      this.skipSpace();
      if (this.src[this.pos] === ',') {
        this.pos++;
        this.skipSpace();
      } else break;
    }
    return { kind: 'array', entries };
  }

  key(): string {
    this.skipSpace();
    const quoted = this.match(/'([^']*)'|"([^"]*)"/y);
    if (quoted) return quoted[1] ?? quoted[2] ?? '';
    const bare = this.match(/[A-Za-z0-9_-]+/y);
    if (!bare) this.fail('expected an array key');
    return bare[0];
  }

  /** Value inside arrays and ViewHelper argument lists. */
  value(): Expr {
    this.skipSpace();
    const char = this.src[this.pos];
    if (char === '{') return this.braces();
    if (char === "'" || char === '"') return this.quoted();
    const num = this.match(number);
    if (num) return { kind: 'literal', value: Number(num[0]) };
    const bool = this.match(/(true|false|TRUE|FALSE)\b/y);
    if (bool) return { kind: 'literal', value: bool[0].toLowerCase() === 'true' };
    return this.chain();
  }

  quoted(): Expr {
    const quote = this.src[this.pos];
    let end = this.pos + 1;
    let raw = '';
    while (end < this.src.length && this.src[end] !== quote) {
      if (this.src[end] === '\\' && end + 1 < this.src.length) {
        raw += this.src[end + 1];
        end += 2;
        continue;
      }
      raw += this.src[end];
      end++;
    }
    if (end >= this.src.length) this.fail('unterminated string');
    this.pos = end + 1;
    if (!raw.includes('{')) return { kind: 'literal', value: raw };
    return { kind: 'text', nodes: parseText(raw, this.context, this.line) };
  }

  /** `operand (-> ns:vh(…))*` */
  chain(): Expr {
    this.skipSpace();
    let expr = this.operand();
    for (;;) {
      this.skipSpace();
      if (!this.src.startsWith('->', this.pos)) return expr;
      this.pos += 2;
      this.skipSpace();
      const call = this.call();
      if (call === null) this.fail('expected a ViewHelper after "->"');
      call.input = expr;
      expr = call;
    }
  }

  operand(): Expr {
    const call = this.call();
    if (call) return call;
    const segments: string[] = [];
    do {
      const segment = this.match(pathSegment);
      if (!segment) this.fail('expected a variable');
      segments.push(segment[0]);
    } while (this.src[this.pos] === '.' && ++this.pos);
    return { kind: 'path', path: segments };
  }

  call(): (Expr & { kind: 'call' }) | null {
    const start = this.pos;
    const head = this.match(vhName);
    if (!head) return null;
    const [, prefix = '', name = ''] = head;
    const canonical = this.context.namespaces.get(prefix);
    if (canonical === undefined) {
      this.pos = start;
      return null;
    }
    const args: Record<string, Expr> = {};
    this.skipSpace();
    while (this.src[this.pos] !== ')') {
      const argName = this.match(identifier);
      if (!argName) this.fail('expected an argument name');
      this.expect(':');
      args[argName[0]] = this.value();
      this.skipSpace();
      if (this.src[this.pos] === ',') {
        this.pos++;
        this.skipSpace();
      } else break;
    }
    this.expect(')');
    return { kind: 'call', name: `${canonical}:${name}`, args, input: null, line: this.line };
  }
}

interface ParserContext {
  file: string;
  /** prefix → canonical prefix of a known namespace (`f`, `core`, `be`), or the prefix itself if foreign */
  namespaces: Map<string, string>;
}

function lineAt(source: string, offset: number, base: number): number {
  let line = base;
  for (let i = 0; i < offset; i++) if (source[i] === '\n') line++;
  return line;
}

/** Text with inline expressions. A `{` that doesn't start a valid expression stays literal (CSS, JSON). */
function parseText(text: string, context: ParserContext, baseLine: number): Node[] {
  const nodes: Node[] = [];
  let literal = '';
  let pos = 0;
  while (pos < text.length) {
    const open = text.indexOf('{', pos);
    if (open === -1) break;
    literal += text.slice(pos, open);
    const next = text[open + 1] ?? '';
    const line = lineAt(text, open, baseLine);
    if (/[A-Za-z_]/.test(next)) {
      const parser = new ExpressionParser(text, open, context, line);
      try {
        const expr = parser.braces();
        if (literal) nodes.push({ type: 'text', value: literal });
        literal = '';
        nodes.push({ type: 'expr', expr, line });
        pos = parser.pos;
        continue;
      } catch (error) {
        // Something that starts like a ViewHelper call but doesn't parse is a template error, not text.
        if (/^[A-Za-z][A-Za-z0-9]*:[A-Za-z][A-Za-z0-9.]*\s*\(/.test(text.slice(open + 1))) {
          const prefix = text.slice(open + 1).split(':')[0] ?? '';
          if (context.namespaces.has(prefix)) throw error;
        }
      }
    }
    literal += '{';
    pos = open + 1;
  }
  literal += text.slice(pos);
  if (literal) nodes.push({ type: 'text', value: literal });
  return nodes;
}

function parseArgument(raw: string, context: ParserContext, line: number): Argument {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parser = new ExpressionParser(trimmed, 0, context, line);
      const expr = parser.braces();
      if (parser.pos === trimmed.length) return { raw, expr };
    } catch {
      // not a single expression: fall through to text
    }
  }
  const nodes = parseText(raw, context, line);
  if (nodes.length === 1 && nodes[0]?.type === 'text') return { raw, expr: { kind: 'literal', value: raw } };
  return { raw, expr: { kind: 'text', nodes } };
}

const attributePattern = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function parseTemplate(source: string, file: string): ParsedTemplate {
  const namespaces = new Map(globalNamespaces.map((prefix) => [prefix, prefix]));
  let body = source;

  // `{namespace be=TYPO3\CMS\Backend\ViewHelpers}` declarations.
  body = body.replace(/\{namespace\s+([A-Za-z0-9]+)\s*=\s*([^}]+)\}/g, (_, prefix: string, target: string) => {
    const uri = `http://typo3.org/ns/${target.trim().replaceAll('\\', '/')}`;
    namespaces.set(prefix, namespaceUris[uri] ?? prefix);
    return '';
  });

  // `<html xmlns:be="…" data-namespace-typo3-fluid="true">` declares namespaces and is not rendered.
  // Tags of a declared namespace Fluid-lite doesn't know render as unsupported.
  const html = /<html\b([^>]*)>/i.exec(body);
  // Lines after a removed <html> tag shift up by the tag's line breaks; error messages count source lines.
  let removedAt = Number.POSITIVE_INFINITY;
  let removedLines = 0;
  if (html) {
    for (const [, prefix = '', uri = ''] of (html[1] ?? '').matchAll(/xmlns:([A-Za-z0-9]+)\s*=\s*"([^"]*)"/g)) {
      namespaces.set(prefix, namespaceUris[uri] ?? prefix);
    }
    if (/data-namespace-typo3-fluid\s*=\s*"true"/.test(html[1] ?? '')) {
      removedAt = html.index;
      removedLines = html[0].split('\n').length - 1;
      const before = body.slice(0, html.index);
      const after = body.slice(html.index + html[0].length);
      const close = after.lastIndexOf('</html>');
      body = before + (close === -1 ? after : after.slice(0, close) + after.slice(close + '</html>'.length));
    }
  }

  const context: ParserContext = { file, namespaces };
  const sourceLine = (offset: number) => lineAt(body, offset, 1) + (offset >= removedAt ? removedLines : 0);
  const root: Node[] = [];
  const stack: { node: Node & { type: 'vh' }; line: number }[] = [];
  const current = (): Node[] => stack.at(-1)?.node.children ?? root;

  const tag = /<(\/?)([A-Za-z0-9]+):([A-Za-z][A-Za-z0-9.]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let pos = 0;
  for (const match of body.matchAll(tag)) {
    const [whole, closing, prefix = '', name = '', attributes = '', selfClosing] = match;
    const canonical = namespaces.get(prefix);
    if (canonical === undefined) continue;
    const offset = match.index;
    const line = sourceLine(offset);
    current().push(...parseText(body.slice(pos, offset), context, sourceLine(pos)));
    pos = offset + whole.length;
    const fullName = `${canonical}:${name}`;
    if (closing) {
      const open = stack.pop();
      if (open?.node.name !== fullName) {
        throw new FluidLiteError(
          `${file}:${line}: closing </${fullName}> does not match ${open ? `<${open.node.name}> from line ${open.line}` : 'any open tag'}`,
        );
      }
      continue;
    }
    const args: Record<string, Argument> = {};
    for (const [, argName = '', double, single] of attributes.matchAll(attributePattern)) {
      args[argName] = parseArgument(double ?? single ?? '', context, line);
    }
    const node: Node & { type: 'vh' } = { type: 'vh', name: fullName, args, children: [], line };
    current().push(node);
    if (!selfClosing) stack.push({ node, line });
  }
  const unclosed = stack.pop();
  if (unclosed) {
    throw new FluidLiteError(`${file}:${unclosed.line}: <${unclosed.node.name}> is never closed`);
  }
  current().push(...parseText(body.slice(pos), context, sourceLine(pos)));
  return { file, nodes: root };
}
