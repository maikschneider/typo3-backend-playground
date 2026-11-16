import { readFile } from 'node:fs/promises';
import { Engine } from 'php-parser';

/**
 * Reads PHP configuration files (`return [...]`) without PHP: only literal
 * values are evaluated, everything else throws, so a config file that works
 * here behaves the same in TYPO3.
 */

export type PhpValue = string | number | boolean | null | PhpClassConstant | PhpValue[] | PhpMap;
export type PhpMap = { [key: string]: PhpValue };

/**
 * A class constant or enum case (`AccessLifetime::veryShort`) or a backed enum's value
 * (`PageViewMode::LayoutView->value`). Its value lives in PHP code, so it stays symbolic;
 * serializes as `FQCN::name` or `FQCN::name->value`.
 */
export class PhpClassConstant {
  readonly className: string;
  readonly name: string;
  readonly enumValue: boolean;

  constructor(className: string, name: string, enumValue = false) {
    this.className = className;
    this.name = name;
    this.enumValue = enumValue;
  }

  toJSON(): string {
    return `${this.className}::${this.name}${this.enumValue ? '->value' : ''}`;
  }
}

export class UnsupportedPhpError extends Error {}

interface Node {
  kind: string;
  loc?: { start: { line: number } } | null;
  [property: string]: unknown;
}

const engine = new Engine({
  parser: { extractDoc: false, suppressErrors: false, version: '8.4' },
  ast: { withPositions: true },
});

export async function readPhpConfig(file: string): Promise<PhpValue> {
  return evaluatePhpConfig(await readFile(file, 'utf8'), file);
}

export function evaluatePhpConfig(code: string, file: string): PhpValue {
  let program: Node;
  try {
    program = engine.parseCode(code, file) as unknown as Node;
  } catch (error) {
    throw new UnsupportedPhpError(`Cannot parse ${file}: ${(error as Error).message}`, { cause: error });
  }
  const unsupported = (node: Node, what = node.kind): UnsupportedPhpError =>
    new UnsupportedPhpError(
      `Unsupported PHP in ${file}:${node.loc?.start.line ?? '?'} (${what}) – keep config files literal`,
    );

  const uses = new Map<string, string>();
  let returned: Node | undefined;
  for (const statement of program.children as Node[]) {
    if (returned) {
      throw unsupported(statement, 'statement after return');
    }
    if (statement.kind === 'declare' && isStrictTypesOnly(statement)) {
      continue;
    }
    if (statement.kind === 'usegroup' && statement.type === null && statement.name === null) {
      for (const item of statement.items as Node[]) {
        const name = item.name as string;
        const alias = (item.alias as Node | null)?.name as string | undefined;
        uses.set((alias ?? name.split('\\').at(-1) ?? name).toLowerCase(), name);
      }
      continue;
    }
    if (statement.kind === 'return' && statement.expr) {
      returned = statement.expr as Node;
      continue;
    }
    throw unsupported(statement);
  }
  if (!returned) {
    throw new UnsupportedPhpError(`No return statement in ${file} – config files must \`return [...]\``);
  }

  const resolveClass = (node: Node): string => {
    const name = (node.name ?? node.raw ?? node.kind) as string;
    if (node.kind !== 'name' || ['self', 'static', 'parent'].includes(name.toLowerCase())) {
      throw unsupported(node, `class reference ${name}`);
    }
    if (node.resolution === 'fqn') {
      return name.slice(1);
    }
    if (node.resolution === 'rn') {
      return name.replace(/^namespace\\/i, '');
    }
    const [first = '', ...rest] = name.split('\\');
    const imported = uses.get(first.toLowerCase());
    return imported ? [imported, ...rest].join('\\') : name;
  };

  const evaluate = (node: Node): PhpValue => {
    switch (node.kind) {
      case 'string':
        return node.value as string;
      case 'number':
        return parseNumber(node.value as string);
      case 'boolean':
        return node.value as boolean;
      case 'nullkeyword':
        return null;
      case 'unary': {
        const value = node.type === '-' || node.type === '+' ? evaluate(node.what as Node) : undefined;
        if (typeof value !== 'number') {
          throw unsupported(node, `unary ${node.type}`);
        }
        return node.type === '-' ? -value : value;
      }
      case 'bin': {
        if (node.type !== '.') {
          throw unsupported(node, `operator ${node.type}`);
        }
        const left = evaluate(node.left as Node);
        const right = evaluate(node.right as Node);
        if (!isConcatenable(left) || !isConcatenable(right)) {
          throw unsupported(node, 'concatenation of non-scalar values');
        }
        return `${left}${right}`;
      }
      case 'staticlookup': {
        const offset = node.offset as Node;
        if (offset.kind !== 'identifier') {
          throw unsupported(node, 'dynamic class constant');
        }
        const className = resolveClass(node.what as Node);
        const constant = offset.name as string;
        return constant.toLowerCase() === 'class' ? className : new PhpClassConstant(className, constant);
      }
      case 'propertylookup': {
        // Enum properties in constant expressions (PHP 8.2+): `->name` is the case name, `->value` stays symbolic.
        const target = evaluate(node.what as Node);
        const property = (node.offset as Node).name;
        if (
          !(target instanceof PhpClassConstant) ||
          target.enumValue ||
          !['name', 'value'].includes(property as string)
        ) {
          throw unsupported(node, 'property access other than an enum case ->name or ->value');
        }
        return property === 'name' ? target.name : new PhpClassConstant(target.className, target.name, true);
      }
      case 'array':
        return evaluateArray(node);
      default:
        throw unsupported(node);
    }
  };

  const evaluateArray = (node: Node): PhpValue[] | PhpMap => {
    const entries: Array<[string | number, PhpValue]> = [];
    const index = new Map<string | number, number>();
    let nextIndex = 0;
    for (const item of node.items as Node[]) {
      if (item.kind !== 'entry' || item.byRef || item.unpack) {
        throw unsupported(item, item.kind === 'entry' ? 'by-reference or unpacked array item' : item.kind);
      }
      const key = item.key ? toArrayKey(evaluate(item.key as Node), item.key as Node) : nextIndex;
      if (typeof key === 'number' && key >= nextIndex) {
        nextIndex = key + 1;
      }
      const value = evaluate(item.value as Node);
      const position = index.get(key);
      if (position === undefined) {
        index.set(key, entries.length);
        entries.push([key, value]);
      } else {
        // PHP keeps the first position of a duplicate key, but the last value.
        entries[position] = [key, value];
      }
    }
    if (entries.every(([key], position) => key === position)) {
      return entries.map(([, value]) => value);
    }
    if (entries.some(([key]) => typeof key === 'number')) {
      // A JS object would reorder integer keys; refuse instead of changing the order silently.
      throw unsupported(node, 'array mixing integer keys with string keys or a non-sequential list');
    }
    return Object.fromEntries(entries);
  };

  const toArrayKey = (key: PhpValue, node: Node): string | number => {
    if (typeof key === 'string') {
      return /^(0|-?[1-9][0-9]*)$/.test(key) && Number.isSafeInteger(Number(key)) ? Number(key) : key;
    }
    if (typeof key === 'number') {
      return Math.trunc(key);
    }
    throw unsupported(node, 'array key that is not a string or integer');
  };

  return evaluate(returned);
}

function isStrictTypesOnly(statement: Node): boolean {
  const directives = statement.directives as Node[];
  return (
    (statement.children as Node[]).length === 0 &&
    directives.every((directive) => (directive.key as Node).name === 'strict_types')
  );
}

function isConcatenable(value: PhpValue): value is string | number {
  return typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));
}

function parseNumber(raw: string): number {
  const literal = raw.replaceAll('_', '');
  if (/^0[xX]/.test(literal)) return Number.parseInt(literal.slice(2), 16);
  if (/^0[bB]/.test(literal)) return Number.parseInt(literal.slice(2), 2);
  if (/^0[oO]/.test(literal)) return Number.parseInt(literal.slice(2), 8);
  if (/^0[0-7]+$/.test(literal)) return Number.parseInt(literal.slice(1), 8);
  return Number(literal);
}
