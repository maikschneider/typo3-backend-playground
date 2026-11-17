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
};

/**
 * Runtime dependencies of `Build/package.json` that live in sysexts outside `sysexts`, so they don't ship.
 * A name ending in `*` matches by prefix: older tags (13.4.0, 14.0.0 … 14.2.0) depend on every `@ckeditor/ckeditor5-*` package.
 */
export const notShipped: { name: string; why: string }[] = [
  { name: 'ckeditor5', why: 'rte_ckeditor' },
  { name: '@ckeditor/*', why: 'rte_ckeditor' },
  { name: 'chart.js', why: 'dashboard' },
];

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
