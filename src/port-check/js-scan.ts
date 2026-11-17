/**
 * A small JavaScript scanner for port-check: blanks comments and string contents (keeping offsets
 * and line breaks) and collects string literals. Regex literals are not recognized; a quote inside
 * one can confuse the scan, which only costs a missed or extra finding.
 */

export interface ScannedJs {
  /** Source with comments replaced by spaces */
  code: string;
  /** `code` with string and template literal contents replaced by spaces as well */
  bare: string;
  strings: { value: string; offset: number }[];
}

export function scanJs(source: string): ScannedJs {
  const code = source.split('');
  const bare = source.split('');
  const strings: { value: string; offset: number }[] = [];
  const blank = (target: string[], from: number, to: number) => {
    for (let i = from; i < to; i++) if (target[i] !== '\n') target[i] = ' ';
  };
  /** Open template literals: the brace depth of their current `${…}` (-1 = inside the literal text). */
  const templates: number[] = [];
  let i = 0;
  const readString = (quote: string) => {
    const start = i;
    i++;
    let value = '';
    while (i < source.length && source[i] !== quote && source[i] !== '\n') {
      if (source[i] === '\\') {
        value += source[i + 1] ?? '';
        i += 2;
      } else {
        value += source[i];
        i++;
      }
    }
    i++;
    strings.push({ value, offset: start });
    blank(bare, start + 1, i - 1);
  };
  /** Template literal text from `i` up to the closing backtick or the next `${`. */
  const readTemplateText = () => {
    const start = i;
    let value = '';
    while (i < source.length) {
      if (source[i] === '\\') {
        value += source[i + 1] ?? '';
        i += 2;
      } else if (source[i] === '`') {
        templates.pop();
        strings.push({ value, offset: start });
        blank(bare, start, i);
        i++;
        return;
      } else if (source[i] === '$' && source[i + 1] === '{') {
        templates[templates.length - 1] = 0;
        strings.push({ value, offset: start });
        blank(bare, start, i);
        i += 2;
        return;
      } else {
        value += source[i];
        i++;
      }
    }
    blank(bare, start, i);
  };

  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
    } else if (char === "'" || char === '"') {
      readString(char);
    } else if (char === '`') {
      templates.push(-1);
      i++;
      readTemplateText();
    } else if (templates.length > 0 && char === '{') {
      templates[templates.length - 1] = (templates.at(-1) ?? 0) + 1;
      i++;
    } else if (templates.length > 0 && char === '}') {
      const depth = templates.at(-1) ?? 0;
      i++;
      if (depth === 0) {
        templates[templates.length - 1] = -1;
        readTemplateText();
      } else {
        templates[templates.length - 1] = depth - 1;
      }
    } else {
      i++;
    }
  }
  return { code: code.join(''), bare: bare.join(''), strings };
}

/** 1-based line of `offset` in `source`. */
export function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) if (source[i] === '\n') line++;
  return line;
}
