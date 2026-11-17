import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Major, packageRoot, typo3Dir } from '../paths.ts';
import { type ImportMap, resolveSpecifier } from '../project/importmap.ts';
import type { ColorScheme } from '../project/project.ts';
import type { DocHeaderContext, DocHeaderData, ModuleLayoutParts } from '../shell/types.ts';
import * as shell13 from '../shell/v13.ts';
import * as shell14 from '../shell/v14.ts';
import type { Manifest } from '../sync/index.ts';

/**
 * Per-version differences of a module page (PLAN.md 3.2). Labels and settings key on the features
 * recorded in the manifest; shell markup is per major by design.
 */
export interface Adapter {
  major: Major;
  manifest: Manifest;
  /** Modules a module page loads, in order; module-only mode adds what the backend frame would provide. */
  headModules(): string[];
  /** Whether the synced tag ships a core module specifier (see `coreFileExists()`). */
  shipsModule(specifier: string): boolean;
  /** Attributes of the `<html>` tag a module page gets for a user without theme settings. */
  htmlAttributes(): Record<string, string>;
  /** The docheader parts core adds without the controller asking for them. */
  docHeaderDefaults(context: DocHeaderContext): DocHeaderData;
  moduleLayout(parts: ModuleLayoutParts): string;
  /** `TYPO3.settings` of a module page, recorded from real TYPO3 (see `recordedSettings()`). */
  settings(ajaxUrls: Record<string, string>): Record<string, unknown>;
}

export function loadManifest(major: Major): Manifest {
  const file = join(typo3Dir(major), 'manifest.json');
  if (!existsSync(file)) {
    throw new Error(`TYPO3 ${major} assets are missing (${file}). Run: npm run sync ${major}`);
  }
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
  const features: (keyof Manifest['features'])[] = ['virtualLabels', 'topWindowUtility', 'multiStepWizard'];
  if (!features.every((feature) => typeof manifest.features?.[feature] === 'boolean')) {
    throw new Error(`TYPO3 ${major} assets were synced by an older playground (${file}). Run: npm run sync ${major}`);
  }
  return manifest;
}

/**
 * `PageRenderer` @13 (`setHtmlTag` in `render()`) and @14 (`getThemeAndColorSchemeHtmlTagAttributes()`): a user's
 * color scheme other than `auto` becomes `data-color-scheme`; `auto` leaves it to `prefers-color-scheme`.
 */
export function colorSchemeAttributes(scheme: ColorScheme): Record<string, string> {
  return scheme === 'auto' ? {} : { 'data-color-scheme': scheme };
}

/** A recording of the snapshot job (PLAN.md 5), e.g. `module/settings.json`. */
export function catalogFile(major: Major, file: string): string {
  const path = join(packageRoot, 'catalog', `v${major}`, file);
  if (!existsSync(path)) {
    throw new Error(
      `catalog/v${major}/${file} is missing; the snapshot job records it (node snapshot/run.ts ${major})`,
    );
  }
  return readFileSync(path, 'utf8');
}

/** Path below `/<major>/typo3/ajax` of the core AJAX routes; the server answers `icons` and `usersettings_process`. */
export const coreAjaxPrefix = '/_core/';

/**
 * The module frame settings the snapshot job recorded in real TYPO3. Core AJAX routes keep their identifiers
 * but point to the playground (`/<major>/typo3/ajax/_core/<identifier>`); the prototype's routes are added.
 */
export function recordedSettings(major: Major, ajaxUrls: Record<string, string>): Record<string, unknown> {
  const settings = JSON.parse(catalogFile(major, 'module/settings.json')) as Record<string, unknown> & {
    ajaxUrls?: Record<string, string>;
  };
  const core = Object.keys(settings.ajaxUrls ?? {}).map((identifier) => [
    identifier,
    `/${major}/typo3/ajax${coreAjaxPrefix}${identifier}`,
  ]);
  return { ...settings, ajaxUrls: { ...Object.fromEntries(core), ...ajaxUrls } };
}

/**
 * The real backend frame imports this handler (`Main(.fluid).html`); without it
 * `topLevelModuleImport()` rejects and the wizard's progress tracker is missing.
 */
const moduleOnlyModules = ['@typo3/backend/java-script-module-import-event-handler.js'];

/**
 * Whether a core URL (`/_t3/<major>/public/…`) exists in the synced tag. The shells and recordings list the
 * modules of the pinned patch; an older tag in the same slot lacks some (14.0 has no `module-docheader.js`).
 */
export function coreFileExists(major: Major, url: string): boolean {
  const prefix = `/_t3/${major}/public/`;
  return !url.startsWith(prefix) || existsSync(join(typo3Dir(major), 'public', url.slice(prefix.length)));
}

export function adapterFor(major: Major): Adapter {
  const manifest = loadManifest(major);
  const shell = major === 13 ? shell13 : shell14;
  const { imports } = JSON.parse(readFileSync(join(typo3Dir(major), 'importmap.json'), 'utf8')) as ImportMap;
  const shipsModule = (specifier: string): boolean => {
    const url = resolveSpecifier(imports, specifier);
    return url !== null && coreFileExists(major, url);
  };
  return {
    major,
    manifest,
    // One missing head module would abort every import of the page's single module script
    headModules: () => [...moduleOnlyModules, ...shell.headModules].filter(shipsModule),
    shipsModule,
    htmlAttributes: () => shell.htmlAttributes,
    docHeaderDefaults: (context) => shell.docHeaderDefaults(context),
    moduleLayout: (parts) => shell.moduleLayout(parts),
    // Core keys its localStorage icon cache by this; the recording holds `{host}` for both majors on one origin.
    settings: (ajaxUrls) => ({
      ...recordedSettings(major, ajaxUrls),
      cache: { iconCacheIdentifier: `tbp-${manifest.typo3}` },
    }),
  };
}
