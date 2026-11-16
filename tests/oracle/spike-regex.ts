// Test oracle: the regex import-map reader of the research spike
// (`parseModules` in the spike's server.mjs), copied unchanged apart from types and the export.
// Excluded from linting and formatting on purpose.
import { readFileSync } from 'node:fs';

export function parseModules(file: string){ const t=readFileSync(file,'utf8'); const out: Record<string, string>={};
  for (const m of t.matchAll(/^\s*'([^']+)'\s*=>\s*(?:'([^']+)'|\[\s*'path'\s*=>\s*'([^']+)')/gm)) { const k=m[1]!, v=m[2]||m[3]; if(v && v.startsWith('EXT:')) out[k]=v; } return out; }
