import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { type Major, packageRoot } from '../paths.ts';

/**
 * `new`: copies a recipe and renames its extension identity (PLAN.md 6.1). A recipe is a complete,
 * runnable project; its extension's composer name and extension key are the strings replaced.
 */

export const recipesDir = join(packageRoot, 'recipes');
/** Copied into every new project as its AGENTS.md. */
export const projectGuide = join(recipesDir, '_project', 'guide.md');

const textExtensions = /\.(php|ts|js|mjs|json|html|xlf|xml|md|yaml|yml|txt|css|svg)$/;

export interface ExtensionIdentity {
  vendor: string;
  extKey: string;
}

export function listRecipes(): string[] {
  return readdirSync(recipesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => entry.name)
    .sort();
}

export function parseExtensionArgument(value: string): ExtensionIdentity {
  const match = /^([a-z0-9][a-z0-9-]*)\/([a-z][a-z0-9_-]*)$/.exec(value);
  if (!match) {
    throw new Error(`--ext must look like vendor/ext_key (lowercase), got "${value}"`);
  }
  const extKey = (match[2] ?? '').replaceAll('-', '_');
  if (/^(tx|user|pages|tt|sys|ts|t3|csh|xml|typo3)_/.test(extKey) || extKey.endsWith('_')) {
    throw new Error(`"${extKey}" is not a valid TYPO3 extension key`);
  }
  return { vendor: match[1] ?? '', extKey };
}

const upperCamel = (value: string) =>
  value
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join('');

/** Every spelling of an extension identity, as it appears in a TYPO3 extension. */
export function spellings({ vendor, extKey }: ExtensionIdentity): string[] {
  const dashed = extKey.replaceAll('_', '-');
  const namespace = `${upperCamel(vendor)}\\${upperCamel(extKey)}`;
  return [
    namespace.replaceAll('\\', '\\\\'), // composer.json autoload
    namespace,
    `@${vendor}/${dashed}`, // JavaScript import prefix
    `${vendor}/${dashed}`, // composer name
    extKey,
    dashed, // paths, composer name
    upperCamel(extKey), // class names
    extKey.replaceAll('_', ''), // module identifiers
  ];
}

/** Replaces every spelling of `from` by the same spelling of `to` in one pass. */
export function renamer(from: ExtensionIdentity, to: ExtensionIdentity): (text: string) => string {
  const pairs = new Map<string, string>();
  const target = spellings(to);
  spellings(from).forEach((spelling, index) => {
    if (!pairs.has(spelling)) pairs.set(spelling, target[index] ?? spelling);
  });
  const keys = [...pairs.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(keys.map((key) => key.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|'), 'g');
  return (text) => text.replace(pattern, (match) => pairs.get(match) ?? match);
}

function recipeIdentity(recipe: string): ExtensionIdentity {
  const config = JSON.parse(readFileSync(join(recipesDir, recipe, 'playground.json'), 'utf8')) as {
    extensions: string[];
  };
  const extensionDir = join(recipesDir, recipe, config.extensions[0] ?? '');
  const composer = JSON.parse(readFileSync(join(extensionDir, 'composer.json'), 'utf8')) as {
    name: string;
    extra: { 'typo3/cms': { 'extension-key': string } };
  };
  return { vendor: composer.name.split('/')[0] ?? '', extKey: composer.extra['typo3/cms']['extension-key'] };
}

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

export interface NewProjectOptions {
  target: string;
  recipe: string;
  extension: ExtensionIdentity;
  typo3?: Major[];
}

/** Returns the project's start module identifier. */
export function createProject(options: NewProjectOptions): string {
  const { target, recipe } = options;
  if (!listRecipes().includes(recipe)) {
    throw new Error(`Unknown recipe "${recipe}". Available: ${listRecipes().join(', ')}`);
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    throw new Error(`${target} exists and is not empty`);
  }
  const source = join(recipesDir, recipe);
  const rename = renamer(recipeIdentity(recipe), options.extension);
  for (const file of files(source)) {
    const destination = join(target, rename(relative(source, file)));
    mkdirSync(dirname(destination), { recursive: true });
    if (textExtensions.test(file)) {
      writeFileSync(destination, rename(readFileSync(file, 'utf8')));
    } else {
      copyFileSync(file, destination);
    }
  }
  writeFileSync(join(target, 'AGENTS.md'), readFileSync(projectGuide, 'utf8'));

  const configFile = join(target, 'playground.json');
  const config = JSON.parse(readFileSync(configFile, 'utf8')) as { name: string; typo3: Major[]; startModule: string };
  config.name = options.extension.extKey;
  if (options.typo3) config.typo3 = options.typo3;
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
  return config.startModule;
}
