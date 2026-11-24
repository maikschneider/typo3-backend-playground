import type { Major } from '../../src/paths.ts';
import { corePackages } from '../instance.ts';

/**
 * Demo profile of the replay recording instance (PLAN.md 13.2): the sysexts a typical project installs, each adding
 * backend modules or their content, on top of the catalog instance's packages. Listed once here; the catalog's
 * `corePackages` stays as it is.
 */
const demoSysexts = [
  'adminpanel',
  'belog',
  'beuser',
  'dashboard',
  'felogin',
  'fluid-styled-content',
  'form',
  'impexp',
  'indexed-search',
  'info',
  'linkvalidator',
  'reactions',
  'recycler',
  'redirects',
  'reports',
  'rte-ckeditor',
  'scheduler',
  'seo',
  'setup',
  'tstemplate',
  'webhooks',
  'workspaces',
];

/** typo3/cms-* packages of the demo instance: 32 on 14 (styleguide included), 33 on 13 (+ `viewpage`). */
export function replayPackages(major: Major): string[] {
  const extra = major === 13 ? [...demoSysexts, 'viewpage'] : demoSysexts;
  return [...corePackages, ...extra.filter((name) => !corePackages.includes(name))];
}

/**
 * Pages of the walk plan (13.3): styleguide's frontend demo root, its first five subpages, the TCA demo page
 * `elements basic`, and the curated site's root with three pages that show its content types (`snapshot/replay/demo/
 * site.json`). Uids differ per instance, so they are looked up by title after the content is generated.
 */
export const pageTitles = {
  frontendRoot: 'styleguide frontend demo',
  tca: 'elements basic',
  curatedRoot: 'Riverside Cycles',
  curated: ['Repairs', 'City bikes', 'Journal'],
} as const;

/**
 * Tables and columns that change by logging in and looking, not by writing: excluded from the database checksum
 * that proves the walk wrote nothing (13.2). `cache_*` tables are always excluded.
 */
export const volatile: { tables: readonly string[]; columns: Readonly<Record<string, readonly string[]>> } = {
  tables: [
    'be_sessions',
    'fe_sessions',
    'sys_log',
    'sys_http_report',
    'sys_lockedrecords',
    'sys_registry',
    // The file abstraction layer indexes files and renders thumbnails when the file list shows a folder: derived from
    // the files on disk, not written by an action (deleting or editing files goes through routes the walk never follows)
    'sys_file',
    'sys_file_metadata',
    'sys_file_processedfile',
    // Derived from the records (core refreshes it on its own, e.g. v13's reports module): a real record change shows in
    // the record's own table
    'sys_refindex',
  ],
  // `workspace_id`: showing a user in the user management makes core resolve and store that user's workspace
  // (13 sets -99, "no access", for a user without one); a view, not a walk action
  // `pages.SYS_LASTCHANGED`: the frontend sets it when it renders a page (the page preview module shows one)
  columns: {
    be_users: ['lastlogin', 'uc', 'user_settings', 'mfa', 'workspace_id'],
    pages: ['SYS_LASTCHANGED'],
  },
};
