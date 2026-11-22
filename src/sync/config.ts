import type { Major } from '../paths.ts';

/** Inputs of the sync (PLAN.md section 2). Adding a sysext is a one-line change plus the size check. */

export const repositoryUrl = 'https://github.com/TYPO3/typo3.git';

/**
 * Oldest tag per major the playground supports (PLAN.md 9, G2). Older ones fail the snapshot job's contract
 * fixture (13.4.19 has no `DropDownButton::setDisabled()`) or core's own smoke (13.4.0 to 13.4.18).
 */
export const minimumTags: Record<Major, string> = { 13: 'v13.4.20', 14: 'v14.0.0' };

/** Sysexts whose public assets, labels and import maps ship. `filelist` is imported by the backend's file tree. */
export const sysexts = ['core', 'backend', 'filelist'] as const;

/**
 * Directories of the sparse checkout. Cone mode accepts directories only and adds the files of
 * every parent directory, so `Build/package.json` and the root `LICENSE.txt` come along.
 */
export const sparsePaths = [
  'Build/Sources/TypeScript',
  ...sysexts.flatMap((ext) =>
    ['Resources/Public', 'Resources/Private/Language', 'Configuration'].map((dir) => `typo3/sysext/${ext}/${dir}`),
  ),
  'typo3/sysext/backend/Classes/Controller',
];

/**
 * Licenses a bundled library may have (gate G7). Each may ship together with GPL-2.0-or-later code:
 * Apache-2.0 through GPL-3.0, OFL-1.1 because fonts are bundled, not linked. Anything else fails the
 * sync until someone has checked it.
 */
export const allowedLicenses = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1'];

/** Licenses whose full text has to travel with the files (OFL-1.1 section 2: fonts). */
export const licensesWithText = ['OFL-1.1'];

/** `Contrib/` entries whose name differs from their npm package (13.4.0 still used the short names). */
export const contribPackages: Record<string, string> = {
  markjs: 'mark.js',
  mark: 'mark.js',
  interact: 'interactjs',
  'tablesort.dotsep': 'tablesort',
  'tablesort.number': 'tablesort',
  // dashboard
  chartjs: 'chart.js',
  // rte_ckeditor's `Contrib/translations/`: CKEditor 5's UI translations
  translations: 'ckeditor5',
};

/**
 * Licenses the npm registry doesn't state as SPDX, checked by hand: applied only while the registry still returns
 * exactly `npm`, so a changed license field fails the gate again. A name ending in `*` matches by prefix.
 */
export const licenseOverrides: { name: string; npm: string; license: string; why: string }[] = [
  ...['ckeditor5', '@ckeditor/ckeditor5-*'].map((name) => ({
    name,
    npm: 'SEE LICENSE IN LICENSE.md',
    license: 'GPL-2.0-or-later',
    why: 'LICENSE.md: GPL-2.0-or-later or commercial terms; core starts the editor with `licenseKey: "GPL"`',
  })),
];

/**
 * Runtime dependencies of `Build/package.json` that live in sysexts outside `sysexts`, so they don't ship.
 * A name ending in `*` matches by prefix: older tags (13.4.0, 14.0.0 … 14.2.0) depend on every `@ckeditor/ckeditor5-*` package.
 */
export const notShipped: { name: string; why: string }[] = [
  { name: 'ckeditor5', why: 'rte_ckeditor' },
  { name: '@ckeditor/*', why: 'rte_ckeditor' },
  { name: 'chart.js', why: 'dashboard' },
];

/** Which sysexts' libraries a notice covers, and what may ship with them (the catalog, or a replay export). */
export interface NoticeScope {
  sysexts: readonly string[];
  notShipped: readonly { name: string; why: string }[];
  /** Licenses allowed on top of `allowedLicenses` */
  licenses: readonly string[];
}

/** The catalog: three sysexts, permissive licenses only (prototypes may be under any license). */
export const catalogScope: NoticeScope = { sysexts, notShipped, licenses: [] };

/**
 * A replay export ships every recorded sysext as TYPO3 delivers it, a GPL-2.0-or-later work like TYPO3 itself
 * (PLAN.md 13.5): CKEditor 5 and Chart.js ship, and GPL-2.0-or-later is allowed.
 */
export function replayScope(replaySysexts: readonly string[]): NoticeScope {
  return { sysexts: replaySysexts, notShipped: [], licenses: ['GPL-2.0-or-later'] };
}

/** Paths (relative to `Resources/Public/` of a sysext) that are not copied, except the files in `keep`. */
export const prune: { ext: string; path: string; why: string; keep?: string[] }[] = [
  {
    ext: 'core',
    path: 'Icons/T3Icons/svgs',
    why: 'one SVG per icon (≈ 4 MB); the sprites plus icons.json render every icon through <use>',
    // The backend frame's user toolbar item shows it as an <img> (`Avatar` without an image)
    keep: ['Icons/T3Icons/svgs/avatar/avatar-default.svg'],
  },
];
