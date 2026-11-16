/** Inputs of the sync (PLAN.md section 2). Adding a sysext is a one-line change plus the size check. */

export const repositoryUrl = 'https://github.com/TYPO3/typo3.git';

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
  'typo3/sysext/theme_camino/Resources/Public/Fonts',
];

/** Paths (relative to `Resources/Public/` of a sysext) that are not copied. */
export const prune: { ext: string; path: string; why: string }[] = [
  {
    ext: 'core',
    path: 'Icons/T3Icons/svgs',
    why: 'one SVG per icon (≈ 4 MB); the sprites plus icons.json render every icon through <use>',
  },
];
