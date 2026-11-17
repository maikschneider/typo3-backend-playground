import { readFileSync } from 'node:fs';

/**
 * Reads the default-language labels of an XLIFF 1.2 file (`trans-unit id` → `source`),
 * the shape TYPO3 hands to `TYPO3.lang` and to `~labels/` modules.
 */
export function parseXlf(xml: string, file = 'xlf'): Record<string, string> {
  if (!/<xliff[\s>]/.test(xml)) {
    throw new Error(`${file} is not an XLIFF file`);
  }
  const labels: Record<string, string> = {};
  for (const unit of xml.matchAll(/<trans-unit\b([^>]*)>([\s\S]*?)<\/trans-unit>/g)) {
    const id = /\bid\s*=\s*"([^"]*)"/.exec(unit[1] ?? '')?.[1] ?? /\bid\s*=\s*'([^']*)'/.exec(unit[1] ?? '')?.[1];
    const source = /<source\b[^>]*>([\s\S]*?)<\/source>/.exec(unit[2] ?? '')?.[1];
    if (id === undefined || source === undefined) {
      continue;
    }
    labels[decodeEntities(id)] = decodeText(source);
  }
  return labels;
}

export function readXlf(file: string): Record<string, string> {
  return parseXlf(readFileSync(file, 'utf8'), file);
}

function decodeText(raw: string): string {
  // CDATA sections are taken verbatim; everything around them is entity-decoded.
  return raw
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part) => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decodeEntities(part)))
    .join('');
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? '';
  });
}
