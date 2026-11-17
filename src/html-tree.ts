/**
 * Small HTML parser and canonical serializer for recordings and contract tests. It handles the
 * well-formed markup TYPO3 renders (no full HTML5 tree construction): void elements, raw text
 * elements, `/>` on foreign elements and the implicit end of `li`, `option` and `p`.
 *
 * Canonical form: comments dropped, attributes sorted by name, entities decoded and re-escaped the same
 * way, whitespace runs collapsed, whitespace-only text between tags dropped, one node per line.
 */

export interface ElementNode {
  type: 'element';
  name: string;
  attributes: Map<string, string>;
  children: HtmlNode[];
}

export interface TextNode {
  type: 'text';
  value: string;
}

export type HtmlNode = ElementNode | TextNode;

const voidElements = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const rawTextElements = new Set(['script', 'style', 'textarea', 'title']);
/** Elements whose start tag ends an open `p` (subset of the HTML spec list that TYPO3 markup uses). */
const closesParagraph = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'div',
  'dl',
  'fieldset',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

const namedEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return namedEntities[body.toLowerCase()] ?? entity;
  });
}

export function element(name: string, attributes: Record<string, string> = {}, children: HtmlNode[] = []): ElementNode {
  return { type: 'element', name, attributes: new Map(Object.entries(attributes)), children };
}

export function parseHtml(html: string): HtmlNode[] {
  const root = element('#root');
  const stack: ElementNode[] = [root];
  const current = () => stack[stack.length - 1] as ElementNode;
  const close = (name: string) => {
    const index = stack.map((node) => node.name).lastIndexOf(name);
    if (index > 0) stack.length = index;
  };
  const tag = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;
  const attribute = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let position = 0;
  let text = '';
  const flushText = () => {
    if (text !== '') current().children.push({ type: 'text', value: decodeEntities(text) });
    text = '';
  };
  while (position < html.length) {
    const next = html.indexOf('<', position);
    if (next === -1) {
      text += html.slice(position);
      break;
    }
    text += html.slice(position, next);
    position = next;
    if (html.startsWith('<!--', position)) {
      const end = html.indexOf('-->', position + 4);
      position = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', position) || html.startsWith('<?', position)) {
      const end = html.indexOf('>', position);
      position = end === -1 ? html.length : end + 1;
      continue;
    }
    tag.lastIndex = position;
    const match = tag.exec(html);
    if (!match) {
      text += '<';
      position += 1;
      continue;
    }
    flushText();
    position = tag.lastIndex;
    const [, closing, rawName = '', rawAttributes = '', selfClosing] = match;
    const name = rawName.toLowerCase();
    if (closing) {
      close(name);
      continue;
    }
    if ((name === 'li' || name === 'option') && current().name === name) close(name);
    if (closesParagraph.has(name) && stack.some((node) => node.name === 'p')) {
      const paragraph = stack.map((node) => node.name).lastIndexOf('p');
      if (stack.slice(paragraph + 1).every((node) => !['div', 'td', 'li', 'th', 'button'].includes(node.name))) {
        close('p');
      }
    }
    const node = element(name);
    for (const [, attributeName = '', double, single, unquoted] of rawAttributes.matchAll(attribute)) {
      const key = attributeName.toLowerCase();
      if (!node.attributes.has(key)) node.attributes.set(key, decodeEntities(double ?? single ?? unquoted ?? ''));
    }
    current().children.push(node);
    if (rawTextElements.has(name)) {
      const end = html.toLowerCase().indexOf(`</${name}`, position);
      const content = html.slice(position, end === -1 ? html.length : end);
      if (content !== '')
        node.children.push({
          type: 'text',
          value: name === 'script' || name === 'style' ? content : decodeEntities(content),
        });
      position = end === -1 ? html.length : html.indexOf('>', end) + 1;
      continue;
    }
    if (!voidElements.has(name) && !selfClosing) stack.push(node);
  }
  flushText();
  return root.children;
}

/** Depth-first search over a node list. */
export function findAll(nodes: HtmlNode[], predicate: (node: ElementNode) => boolean): ElementNode[] {
  const found: ElementNode[] = [];
  const visit = (list: HtmlNode[]) => {
    for (const node of list) {
      if (node.type !== 'element') continue;
      if (predicate(node)) found.push(node);
      visit(node.children);
    }
  };
  visit(nodes);
  return found;
}

export function find(nodes: HtmlNode[], predicate: (node: ElementNode) => boolean): ElementNode | null {
  return findAll(nodes, predicate)[0] ?? null;
}

export const hasClass = (node: ElementNode, name: string) =>
  (node.attributes.get('class') ?? '').split(/[ \t\n\r\f]+/).includes(name);

const escapeText = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\u00a0', '&nbsp;');
const escapeAttribute = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('\u00a0', '&nbsp;');
const collapse = (value: string) => value.replace(/[ \t\n\r\f]+/g, ' ');

/**
 * HTML of `nodes` as the browser should get it: no indentation or whitespace changes, so text in `textarea` and
 * `pre` stays exactly as it is (the canonical `serializeHtml()` is for comparisons).
 */
export function renderHtml(nodes: HtmlNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return escapeText(node.value);
      const attributes = [...node.attributes.entries()]
        .map(([name, value]) => (value === '' ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`))
        .join('');
      if (voidElements.has(node.name)) return `<${node.name}${attributes}>`;
      const children =
        rawTextElements.has(node.name) && node.name !== 'textarea'
          ? node.children.map((child) => (child.type === 'text' ? child.value : '')).join('')
          : renderHtml(node.children);
      return `<${node.name}${attributes}>${children}</${node.name}>`;
    })
    .join('');
}

/** Canonical, line-based HTML of `nodes` (see the module comment). */
export function serializeHtml(nodes: HtmlNode[]): string {
  const lines: string[] = [];
  const visit = (list: HtmlNode[], depth: number, raw: boolean) => {
    const indent = '  '.repeat(depth);
    for (const node of list) {
      if (node.type === 'text') {
        if (raw) {
          lines.push(node.value);
          continue;
        }
        const value = collapse(node.value).replace(/^ | $/g, '');
        if (value !== '') lines.push(indent + escapeText(value));
        continue;
      }
      const attributes = [...node.attributes.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, value]) => (value === '' ? ` ${name}` : ` ${name}="${escapeAttribute(collapse(value))}"`))
        .join('');
      lines.push(`${indent}<${node.name}${attributes}>`);
      if (voidElements.has(node.name)) continue;
      visit(node.children, depth + 1, rawTextElements.has(node.name) && node.name !== 'title');
      lines.push(`${indent}</${node.name}>`);
    }
  };
  visit(nodes, 0, false);
  return `${lines.join('\n')}\n`;
}
