import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Major, typo3Dir } from '../paths.ts';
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
  /** Attributes of the `<html>` tag a module page gets for a user without theme settings. */
  htmlAttributes(): Record<string, string>;
  /** The docheader parts core adds without the controller asking for them. */
  docHeaderDefaults(context: DocHeaderContext): DocHeaderData;
  moduleLayout(parts: ModuleLayoutParts): string;
  /** Hand-written `TYPO3.settings` base (the spike's set) until phase 3 records the real one. */
  settings(ajaxUrls: Record<string, string>): Record<string, unknown>;
}

export function loadManifest(major: Major): Manifest {
  const file = join(typo3Dir(major), 'manifest.json');
  if (!existsSync(file)) {
    throw new Error(`TYPO3 ${major} assets are missing (${file}). Run: npm run sync ${major}`);
  }
  return JSON.parse(readFileSync(file, 'utf8')) as Manifest;
}

/**
 * The real backend frame imports this handler (`Main(.fluid).html`); without it
 * `topLevelModuleImport()` rejects and the wizard's progress tracker is missing.
 */
const moduleOnlyModules = ['@typo3/backend/java-script-module-import-event-handler.js'];

export function adapterFor(major: Major): Adapter {
  const manifest = loadManifest(major);
  const shell = major === 13 ? shell13 : shell14;
  return {
    major,
    manifest,
    headModules: () => [...moduleOnlyModules, ...shell.headModules],
    htmlAttributes: () => shell.htmlAttributes,
    docHeaderDefaults: (context) => shell.docHeaderDefaults(context),
    moduleLayout: (parts) => shell.moduleLayout(parts),
    settings: (ajaxUrls) => ({
      ajaxUrls,
      cache: { iconCacheIdentifier: `tbp-${manifest.typo3}` },
      Persistent: { uc: {} },
      DateConfiguration: {},
    }),
  };
}
