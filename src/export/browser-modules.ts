import { existsSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `src/` (run from a checkout, `.ts`) or `dist/` (installed, compiled `.js`): where this file and its siblings live. */
const codeRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fromSource = import.meta.url.endsWith('.ts');

const relativeImport = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * Browser modules of the playground (PLAN.md 11.6) with every module they import, as JavaScript keyed by their
 * path below `src/` (`client/mock-layer.js`). Installed packages ship them compiled; in a checkout the types of
 * the `.ts` sources are stripped. Importing anything but a relative module (`node:…`) is an error.
 */
export function browserModules(entries: string[]): Map<string, string> {
  const modules = new Map<string, string>();
  const visit = (path: string) => {
    const file = join(codeRoot, fromSource ? path.replace(/\.js$/, '.ts') : path);
    if (modules.has(path)) return;
    if (!existsSync(file)) throw new Error(`Browser module ${file} not found`);
    let code = readFileSync(file, 'utf8');
    if (fromSource) {
      code = stripTypeScriptTypes(code).replace(relativeImport, (match) => match.replace(/\.ts(['"])$/, '.js$1'));
    }
    const bare = /(?:\bfrom\s*|^\s*import\s*)['"](?!\.{1,2}\/)([^'"]+)['"]/m.exec(code);
    if (bare) throw new Error(`Browser module ${path} imports "${bare[1]}"; only relative imports work in the browser`);
    modules.set(path, code);
    for (const match of code.matchAll(relativeImport)) {
      visit(relative(codeRoot, resolve(dirname(join(codeRoot, path)), match[1] ?? '')).replaceAll('\\', '/'));
    }
  };
  for (const entry of entries) visit(entry);
  return modules;
}
