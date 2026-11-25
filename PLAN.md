# typo3-backend-playground: architecture plan

> Plan only. Implement phase by phase (section 8); every phase names the gates it depends on (section 9).

**Goal:** an npm package that lets agents and humans prototype TYPO3 13/14 backend UIs with the real compiled core CSS/JS, no PHP at runtime, laid out so the prototype's files copy into a TYPO3 extension unchanged.

**Architecture in one paragraph:** the prototype is a mini extension tree (`packages/<ext_key>/`, same layout as `EXT:`). A small Node server reads the same PHP config files the extension will ship (`JavaScriptModules.php`, `Backend/Modules.php`, `Backend/AjaxRoutes.php`, `Icons.php`), builds the import map and `TYPO3.settings` the way core does, serves the core assets of the selected TYPO3 version, renders templates with a strict Fluid subset, and answers AJAX routes from mock files. A per-version adapter covers the differences (labels, settings, shell markup). PHP-rendered markup (backend frame, FormEngine, ViewHelper output) is never re-implemented by hand: a CI job boots a real TYPO3 + EXT:styleguide, records it, and the playground replays the recordings.

**Tech stack:** TypeScript (tool code; `[as-built]` plain Node toolchain instead of bun, see "Toolchain" below), `node:http` (no framework, no Vite), `playwright-core` (shots, smoke, crawler), `php-parser` (reads PHP array configs, no PHP needed), GitHub Actions (sync, snapshot, release, npm trusted publishing). PHP only appears in the CI snapshot job.

**Evidence base:** research brief `~/research/2026-11-typo3-backend-prototyping.md` (abbreviated "brief §n"), spike `~/research/2026-11-typo3-backend-prototyping-spike/`, core clones `~/research/t915/{t13,t14}` = tags v13.4.39 / v14.3.11 (abbreviated `@13`/`@14`, paths relative to `typo3/sysext/`), and a new frame spike in this repo (`spikes/frame/`, run in this planning task, see G8).

## Decisions by Maik (2026-11-16)

Maik took the recommended options of the review ("use the recommended decisions from the plan"). They are binding and are worked into the sections below; the open questions in section 10 and the review's "Decisions for Maik" are answered by this list.

| # | Decision |
|---|---|
| **D1** Versioning | Tool semver, both TYPO3 majors (13, 14) in one package/tarball, a single `main` branch, dist-tag `latest` only (1.1). |
| **D2** FormEngine | Phase 5 moves **after 1.0**. 1.0 = phases 0–4 + 6. `[as-built]` built in P11 (before a 1.0 release, on FRIDAY's card while Maik was away); 1.0 doesn't depend on it. |
| **D3** MVP split | **P1a** = `wizard` recipe, module-only mode, `new`/`serve`/`shot`. **P1b** = `module` recipe, `smoke`, `port-check` (8). |
| **D4** Publishing gate | The sync bot may auto-publish a TYPO3 patch sync only when everything since the last release tag is bot commits (1.3); tool releases need a manual approval through a GitHub environment. |
| **D5** Fluid-lite | The corrected whitelist including `f:for`/`f:if` (3.5 + review B1). |
| **Q4** Repo / npm name | GitHub repo now (done, private). npm name reservation and any publish: not now, only after Maik's explicit OK. |
| **Q5** Skill distribution | The companion skill ships inside the package only (6.4). |

Earlier decisions stay: name `typo3-backend-playground`, standalone npm package, no PHP at runtime, GPL-2.0-or-later, TS sources shipped, full backend frame in 1.0, snapshot job in the same repo, agent-first.

**Workflow (Maik, 2026-11-16):** one PR per phase with base `main`; a phase PR is merged (merge commit) once the local gates, and CI where it exists, are green on the exact head. Releasing stays manual: no npm publish, tags or releases without Maik's OK. Until the first release, `package.json` keeps `"private": true` so an accidental `npm publish` fails.

**Toolchain `[as-built]`:** plain Node ≥ 22.18 instead of bun (no bun on the dev host; Node runs the TS sources natively through type stripping). `tsc` (TypeScript 7) typechecks and builds `src/` to `dist/` (Node refuses to strip types under `node_modules/`, so the published bin must be JS); `node:test` runs the unit tests directly from `.ts`; Biome lints and formats (`--error-on-warnings`); npm is the package manager (`package-lock.json` committed). Scripts: `npm run check` = typecheck + lint + test, `npm run build`. The `bun …` commands of the original plan were replaced by their Node equivalents. Versions: `engines` is Node ≥ 22.18 (type stripping without a flag); the dev host runs Node 26 (v26.12.1); CI runs Node 24 (`actions/setup-node`), and `npm run check` was also run green in a `node:24` container.

---

## 1. Package layout, repo and versioning

### 1.1 Decision: one branch, one package, both TYPO3 majors in the tarball

The brief proposed the `typo3-typescript-sources` model: one git branch per TYPO3 major, npm version = TYPO3 version, dist-tags per major. That works for a pure mirror, but this package is mostly hand-written tool code, so I'm not taking it over:

- **Tool fixes need their own releases.** With `version = 14.3.11`, a CLI bugfix can't ship until TYPO3 tags 14.3.12. Prerelease tricks (`14.3.11-1`) sort *below* `14.3.11` in semver, and npm doesn't count build metadata (`+1`) as a new version.
- **Branch-per-major means cherry-picking every tool commit to `v13.x` and `v14.x`.** That's the merge-conflict source the card wants to avoid.
- **Maik's extensions target 13 and 14 at the same time.** One install that renders and screenshots both versions side by side (`shot --typo3 13,14`) is the main feedback loop. Per-major installs would need two node_modules.

So the plan is:

| Aspect | Decision |
|---|---|
| Git | a single `main` branch. Tool code is hand-written; generated core assets are **not committed** (they're built from pinned tags at build/publish time); the recorded catalog is committed, but only the bot writes it. |
| TYPO3 pins | `typo3-versions.json` (bot-owned), e.g. `{"13": "v13.4.39", "14": "v14.3.11"}`. Each entry is the latest patch tag of a supported major. |
| npm version | the tool's own semver. **Patch** = TYPO3 patch sync or a tool fix. **Minor** = tool feature or a newly supported TYPO3 major (15). **Major** = a TYPO3 major dropped (13 EOL) or a breaking CLI/project-format change. `0.x` until 1.0 (phase 6). |
| TYPO3 ↔ tool mapping | `package.json#typo3` = `{"13": "13.4.39", "14": "14.3.11"}`, `[review]` set by the release job in its own checkout right before `npm publish` (`npm pkg set`), never committed, so the tracked `package.json` stays human-owned; also printed by `serve`/`shot`, and listed in every GitHub release note. Need an older patch? Install the tool version whose release note lists it. |
| dist-tags | `latest` only. TYPO3 `main` (15-dev) isn't published: a CI smoke against `main` gives early warning (section 7; `[as-built]` manual only for now). Once 15.0.0 is tagged, `"15"` goes into `typo3-versions.json` → minor release. |
| Size | estimate measured on the clones: compiled assets (`core`+`backend`, without per-icon SVGs) are 1.35 MB gz @13 / 1.31 MB gz @14, and all TS sources are 0.51 / 0.64 MB gz. That gives **≈ 4–5 MB tarball, ≈ 25 MB unpacked** including catalog. Gate R1 confirms it. |

### 1.2 Repo layout

```
typo3-backend-playground/
├── package.json                  # bin: typo3-backend-playground (+ alias tbp); files: dist, recipes, catalog, skills, AGENTS.md
├── typo3-versions.json           # BOT-OWNED: pinned upstream tags per major
├── src/                          # HAND-WRITTEN tool code (TypeScript)
│   ├── cli/                      # new, serve, shot, port-check, catalog, smoke
│   ├── server/                   # http server, routes, module page renderer, frame renderer
│   ├── project/                  # reads playground.json + ext tree (php-config.ts, xlf.ts)
│   ├── fluid-lite/               # strict Fluid subset renderer (section 3.5)
│   ├── adapters/                 # v13.ts, v14.ts + feature detection (section 3.2)
│   ├── shell/                    # per-version TS template functions: module layout, docheader, module menu
│   └── sync/                     # fetch tag, prune, importmap, labels, icons, notices → dist/typo3/vNN
├── scripts/                      # dev scripts (g10-scan.ts); not shipped
├── site/                         # [as-built] P8: website landing page; docs/assets/ holds its screenshots
├── recipes/                      # HAND-WRITTEN prototype templates (section 6.2)
├── catalog/                      # BOT-OWNED recordings from the snapshot job
│   ├── v13/ …
│   └── v14/ …
├── snapshot/                     # CI-only: TYPO3 instance + crawler (section 5)
│   ├── instance/composer.json    # typo3/cms-* + cms-styleguide pinned by the workflow
│   ├── instance/router.php       # php -S router (CI only)
│   ├── fixture_ext/              # tiny extension: docheader buttons, module with known markup (contract fixtures)
│   └── crawl.ts                  # Playwright: login, visit, record, normalize
│   # [as-built] instance.ts (generates composer.json; instance/ holds router.php + additional.php), run.ts (entry
│   # point), crawl.ts, normalize.ts, html.ts (parser + canonical serializer), fixture/ (a playground project
│   # whose packages/tbp_fixture is the fixture extension), see 5.1
├── skills/typo3-backend-playground/SKILL.md
├── AGENTS.md  README.md  CHANGELOG.md  LICENSE.txt
├── tests/                        # unit (node:test) + e2e (playwright-core); [as-built] contract/ (G6, 7)
├── spikes/                       # throwaway evidence (frame spike); never shipped
├── .github/workflows/            # ci.yml, sync.yml, snapshot.yml, release.yml, nightly-main.yml
└── dist/                         # gitignored build output (shipped)
    ├── cli/index.js …            # [as-built] tsc output of src/ (not bundled)
    └── typo3/v13|v14/
        ├── manifest.json         # {typo3, sourceSha, sysexts, adapter features}; deterministic, no timestamps
        ├── public/<ext>/…        # = EXT:<ext>/Resources/Public, pruned
        ├── sources/<ext>/…       # = Build/Sources/TypeScript/<ext> (decision 4, reading material)
        ├── labels/<domain>.js    # v14 `~labels/` modules for core domains
        ├── lang/<file>.json      # xlf → JSON for TYPO3.lang (v13 and v14 inline label files)
        ├── importmap.json        # core part of the import map
        └── THIRD-PARTY-NOTICES.md
```

### 1.3 How the bot avoids merge conflicts

- **Ownership split by path.** The bot only writes `typo3-versions.json` and `catalog/**`, and humans never hand-edit those (regenerate them instead; `AGENTS.md` and the PR template say so). Humans own everything else, so the two never touch the same file.
- **No generated core assets in git.** `dist/typo3/**` is rebuilt from the pin, so a TYPO3 release produces a one-line diff plus catalog changes.
- **The bot pushes with `git pull --rebase`** inside a `concurrency: sync` group. Because the paths are disjoint, the rebase can't conflict. If it fails anyway, the job fails loudly and never force-pushes.
- `[review]` **The release commit is the exception.** A release bumps `version` in `package.json` and adds a `CHANGELOG.md` entry, both human-owned. That's a line-level change at the top of each file, so the rebase only conflicts if a human PR edits the same lines, and then the job fails loudly as above. Keep it that way instead of claiming "disjoint paths" for releases.
  `[as-built]` There is no release commit: the version lives in the tag `vX.Y.Z` only. The release checkout sets `version` (newest tag + bump) and `typo3` in `package.json` right before `npm publish`, the same way as the `typo3` map (1.1), then pushes just the tag. The tracked `package.json` keeps `0.0.0`, `CHANGELOG.md` is updated by hand in a PR before a manual release, and a release never pushes to `main`.
- `[review]` **A bot patch release must not ship unreleased tool code.** `main` can hold merged features that aren't released yet; publishing it as a "TYPO3 patch sync" would ship them under a patch version. Rule: the bot publishes only if `git log <last release tag>..HEAD` contains bot commits only. Otherwise it commits the pin (and catalog) and stops; the next manual release carries the sync. `[as-built]` `scripts/release.ts` (`npm run release -- gate`): a bot commit is one authored by `41898282+github-actions[bot]@users.noreply.github.com`; the last release tag is the newest `vX.Y.Z` tag reachable from HEAD; no tag yet (the first release is manual) or no commits since it means no publish. The publish command re-checks the rule with `--bot` on the commit it publishes.
- `[review]` **Pin and catalog land in one commit** (from phase 3). The release job checks `catalog/vNN/index.json` → `typo3` equals the pin for every major and refuses to publish on a mismatch. `[as-built]` `sync.yml` runs `npm run sync:bot -- --snapshot`: after smoke it records every changed major (`npm run snapshot -- <major>`) and commits `typo3-versions.json` and `catalog/` together; a failure restores both. `scripts/release.ts` refuses to publish while `catalogMismatches()` reports a major whose `index.json` holds another version.
- `[review]` Commits pushed with `GITHUB_TOKEN` don't trigger other workflows, so `ci.yml` won't run on bot commits. Smoke and contract tests therefore run inside `sync.yml` before its commit, and the release step is a `workflow_call` from the same run, not a push trigger. `[as-built]` `sync.yml` has its own `gate` → `ci` (`ci.yml` reused through `workflow_call`, on the pushed commit) → `publish` jobs; npm's trusted publishing checks the triggering workflow, so `sync.yml` and `release.yml` are both registered as trusted publishers.
- **Catalog diffs are reviewable.** Committing recordings shows exactly what changed in core markup between patches, which is also a useful signal for Maik's other extensions.

### 1.4 Licensing in the package

`license: GPL-2.0-or-later`. `LICENSE.txt` is core's GPL text. Each `dist/typo3/vNN/THIRD-PARTY-NOTICES.md` is generated at sync (section 2.5). The README states that prototypes importing core modules form a combined GPL work when *distributed* (brief §7); local scratch has no obligation.

---

## 2. Sync pipeline (pin → `dist/typo3/vNN`)

One TS entry point, `src/sync/index.ts <major>`, runs both locally (`npm run sync 14`) and in CI. Steps per major:

### 2.1 Fetch

Partial clone, so nothing larger than needed is downloaded:

```
git clone --depth 1 --filter=blob:none --sparse --branch v14.3.11 https://github.com/TYPO3/typo3.git .cache/typo3-v14.3.11
git sparse-checkout set Build/Sources/TypeScript \
  typo3/sysext/{core,backend,filelist}/{Resources/Public,Resources/Private/Language,Configuration} \
  typo3/sysext/backend/Classes/Controller \
  typo3/sysext/theme_camino/Resources/Public/Fonts
```

`[as-built]` (phase 2) `theme_camino/…/Fonts` is not in the sparse set: the notices take every OFL text from the font's npm package (2.5), which also covers Source Sans @13.

`[review]` Cone mode (the default) accepts directories only: the original list with `Build/package.json` and `BackendController.php` aborts with `fatal: 'Build/package.json' is not a directory` (reproduced with git 2.47 against the @14 clone). Cone mode includes the files of every parent directory anyway, so `Build/package.json` and the root `LICENSE.txt` still come along; `theme_camino/…/Fonts` is added for the OFL text (2.5). The sync script runs each git step without pipes and fails on a non-zero exit: in the reproduction a `| tail` hid the fatal error behind exit 0.

Cached under `.cache/` (gitignored), keyed by tag. One source supplies assets, TS sources, labels and the Contrib versions. The brief's option B is narrowed by the sparse set; split-repo zipballs were rejected because TS sources only exist in the monorepo.

**Sysext scope:** `core`, `backend`, `filelist`. `filelist` is in because `@typo3/backend/tree/file-storage-tree-container.js` imports `@typo3/filelist/…` (one of the two failing imports in the brief's smoke). The scope is a list in `src/sync/config.ts`, so adding `dashboard`/`form` later is a one-line change plus the size check. `rte_ckeditor` (4.7 MB) is out: RTE fields stay static markup.

### 2.2 Copy and prune

- `public/<ext>/` ← `typo3/sysext/<ext>/Resources/Public/**`, minus `Icons/T3Icons/svgs/**` (3.2–3.9 MB; `sprites/` + `icons.json` are enough for `<use>` rendering, brief §1) and minus anything matched by `src/sync/prune.ts`. Prune rules are a short list with a comment per rule. `[as-built]` The prune list is `prune` in `src/sync/config.ts`, next to `sysexts` and `sparsePaths`.
- `sources/<ext>/` ← `Build/Sources/TypeScript/<ext>/**` for **all** sysexts (decision 4; 3.9 MB @13 / 4.9 MB @14 raw).
- Compiled JS keeps its GPL headers, and nothing is re-minified or rewritten.

### 2.3 Generate

| Output | How | Per-version notes |
|---|---|---|
| `importmap.json` | Evaluate each sysext's `Configuration/JavaScriptModules.php` with the PHP-array evaluator (G10; the spike's regex is the fallback). Emit **prefix entries only** (`"@typo3/backend/": "/_t3/14/public/backend/JavaScript/"`). Browsers resolve trailing-slash prefixes natively, so no per-file enumeration and no `?bust=` (brief §3, verified in spike). Honor `exclude`/named Contrib entries and override order like `ImportMap::resolveImport` (later package wins). `[as-built]` `exclude` lists are ignored: they only drop files from core's per-file enumeration, and prefix entries have none. `VIRTUAL:` targets the playground can't serve are dropped, as core drops unresolvable ones. | `bootstrap` lives in core Contrib @13 and in backend Contrib @14 (brief §1); handled automatically because it's read from the PHP files. `VIRTUAL:labels/` → `"~labels/": "/_t3/14/labels/"` only if present (14.2+). |
| `labels/<domain>.js` | One ES module per core label domain, body copied from `JavaScriptLanguageDomainProvider` output: `import { LabelProvider } from "@typo3/backend/localization/label-provider.js"; export default new LabelProvider({...});`. Domain names follow `TranslationDomainMapper` (brief §3 rules). | Only when the `~labels/` feature is detected. |
| `lang/<ext>/<file>.json` | Every `.xlf` (default language only) → `{id: source}`. Used for `TYPO3.lang`. | Both versions: `addInlineLanguageLabelFile()` still exists and is **not deprecated** in 14.3 (`core/Classes/Page/PageRenderer.php:821` @14; only `addInlineLanguageDomain` is deprecated, Changelog 14.2 Deprecation-108963). |
| `manifest.json` | `typo3`, `sourceSha`, `sysexts`, `features: {virtualLabels, topWindowUtility, …}`, `topFrameLabelFiles` | `topFrameLabelFiles` is **parsed from `BackendController.php`'s `addInlineLanguageLabelFile(...)` calls** (`@13` l.144–149: `locallang_core`, `locallang_misc`, `locallang_layout`, `locallang_settingseditor`, `locallang_mod_web_list`, `wizard`). That's what fills `top.TYPO3.lang` in the real backend, and v13's wizard reads `top.TYPO3.lang['wizard.*']` hard. Deriving the list from source keeps it honest per version instead of hand-curated. |
| icon registry | Copy `icons.json` (core T3Icons). | Icon *markup* is a per-version template, contract-tested against recorded `core:icon` output (section 5). |

### 2.4 Smoke test (blocks publish)

`src/cli/smoke.ts` uses playwright-core + Chromium against the built `dist/typo3/vNN`, served by the real playground server:

1. **Import-all:** every non-Contrib module of the bundled sysexts is imported one by one. It passes when the failure list equals `tests/smoke/allowed-failures.json`, which holds today's single allowed failure (`close-current-window.js`, which needs `window.opener`). A new failure or an unexpected fix fails the run. Brief baseline: 247 ok / 2 fail @13, 306 ok / 2 fail @14. The `filelist` failure disappears once `filelist` is mapped.
2. **Runtime set:** wizard (3 slides, Next/Prev, progress tracker), `Modal.confirm`, `Notification.success`, `<typo3-backend-icon>`, a `~labels/` import (v14), and `TYPO3.lang` wizard labels (v13).
3. **Frame (from phase 4):** a menu click switches the iframe, the page tree renders the recorded nodes, and a wizard opened from the iframe renders in the top frame.
4. **Console must be clean:** any `error`, `unhandledrejection` or `console.error` fails, unless it's on the allow-list.

The release job runs smoke for **every** major in `typo3-versions.json`, and any red result blocks `npm publish`. In the sync job, a red smoke means the pin isn't bumped: the old pin stays published, and the failing job is the notification.

`[as-built]` (phase 1b) `tbp smoke [--typo3 13,14]` (`src/cli/smoke.ts`) serves a throwaway copy of the `wizard` recipe, so it needs no project. Deviations:
- The allow-list is `allowedImportFailures` in `src/cli/smoke.ts` instead of `tests/smoke/allowed-failures.json`: the shipped CLI needs it, and `tests/` isn't in the package. Per major it holds `close-current-window.js` only.
- The module list comes from the prefix entries of `dist/typo3/vNN/importmap.json` (non-Contrib files), so `@typo3/t3editor/` (an alias into `backend`) counts too: **269 of 270 @13, 321 of 322 @14** import, the one failure being the allowed one.
- Import-all sets the two settings a FormEngine page adds (`TYPO3.settings.FormEngine`, `DateTimePicker`), as the brief's spike did. Without them 17 FormEngine modules fail @13 on import, which real module pages would show too.
- Import-all runs in its own page, and only import failures count there: modules such as `login.js` or `user-settings-manager.js` run their side effects against a page they don't belong to and throw. The runtime set (step 2) runs in a fresh page whose console must be clean (step 4). Checks: `Modal.confirm`, `Notification.success`, `<typo3-backend-icon>` through the icons route, `MultiStepWizard` (3 slides, Next/Prev, progress tracker) whose "Next" label must equal `TYPO3.lang['wizard.button.next']` @13 or `~labels/core.wizard` @14.

### 2.5 Third-party notices (gate G7)

- Contrib libraries: names and versions come from `Build/package.json` of the same tag, and licenses from `npm view <name>@<version> license` in CI. An unknown or non-allow-listed license (allow-list: MIT, BSD-2/3-Clause, Apache-2.0, ISC, OFL-1.1) **fails the sync**, so a new dependency forces a look.
- Fonts: @14 ships `backend/Resources/Public/Fonts/OpenSans/open-sans-latin-wdth-{normal,italic}.woff2` `[review]` (path corrected; `git ls-files` @14); the same family's OFL-1.1 text is in `theme_camino/Resources/Public/Fonts/open-sans-LICENSE` @14 (verified; now in the sparse set, 2.1). Neither `backend` version ships a license file next to its fonts. @13 ships `Fonts/SourceSans/SourceSans3VF-{Roman,Italic}.otf.woff2`, whose license still has to be verified (G7). The OFL text is included in the notices.
- Icons: TYPO3.Icons is MIT (brief §7, `@typo3/icons` npm).

`[as-built]` (phase 2) `src/sync/notices.ts`, run by every `sync` before it touches `dist/`, writes `dist/typo3/vNN/THIRD-PARTY-NOTICES.md`:
- Libraries: the `dependencies` of `Build/package.json`, plus every `Contrib/` entry of the synced sysexts (CodeMirror's `crelt`, `style-mod`, `w3c-keyname` and the `@lezer/*` grammars are vendored without being direct dependencies), minus `notShipped` in `src/sync/config.ts` (`ckeditor5`, `@ckeditor/ckeditor5-inspector`: rte_ckeditor; `chart.js`: dashboard; listing one that `Contrib/` does bundle is an error). Versions come from the lockfile, because `package.json` only has ranges. 55 libraries each @13.4.39 and @14.3.11. `[review]` A `Contrib/` JavaScript file or directory that matches no locked package fails the sync (G7), since its license would go unchecked; names that differ from the npm package are mapped in `contribPackages` (`markjs` → `mark.js`).
- Licenses: `https://registry.npmjs.org/<name>/<version>` → `license` (what `npm view` reads, without spawning npm 55 times). The gate accepts an SPDX id from `allowedLicenses` (the list above), `A OR B` with one allowed side and `A AND B` with both; anything else, including a missing field or `SEE LICENSE IN …`, fails the sync and lists every offender with what to do. Today: MIT, BSD-3-Clause, ISC, `(MPL-2.0 OR Apache-2.0)` (dompurify) and OFL-1.1.
- Fonts: `source-sans@3.46.0` @13 and `@fontsource-variable/open-sans@5.2.7` @14 are OFL-1.1 on npm, and their license files (from jsDelivr, the npm package's own `LICENSE`/`LICENSE.md`) are embedded in full, as OFL-1.1 requires. Source Sans: Copyright 2010-2020 Adobe, Reserved Font Name 'Source' (verified, G7).
- The table links each package on npmjs.com; the compiled Contrib files keep their own license headers (checked: jQuery). Libraries bundled *inside* a Contrib file (e.g. `@formatjs/*` in `intl-messageformat.js`) aren't listed separately.

---

## 3. Runtime

### 3.1 Dev server

`typo3-backend-playground serve` starts one `node:http` server for **all** bundled majors, each under its own prefix:

| URL | Serves |
|---|---|
| `/13/typo3/`, `/14/typo3/` | backend frame (section 4); `entry-point` for the module router |
| `/14/typo3/module/<path>` | a prototype module page (works standalone too = "module-only mode") |
| `/14/typo3/ajax/<path>` | the prototype's AJAX routes → mocks (3.3) |
| `/14/typo3/ajax/_core/<route>` | core AJAX routes the playground answers itself: `icons`, `page_tree_*`, `usersettings_process` (no-op), labels |
| `/_t3/14/public/<ext>/…` | core assets from `dist/typo3/v14/public` |
| `/_t3/14/labels/<domain>.js` | core label modules; extension domains generated on the fly from the prototype's xlf |
| `/_ext/<ext_key>/…` | the prototype's `Resources/Public` (path is never hard-coded by prototypes; port-check enforces this) |
| `/_catalog/14/…` | catalog browser (section 5) |

The server watches the project and reloads the browser on change (an SSE endpoint plus a 10-line client injected only in dev pages). It has no HMR and no bundler: prototype JS is plain ESM exactly as it will ship.

### 3.2 Shim per version = adapter

A module page gets, in this order: `backend.css`, the import map (core + prototype), `TYPO3` settings, then module scripts. The adapter decides the per-version parts. **Adapters key on detected features from `manifest.json`, not on the major number**, so a 14.0 build or a feature that moves between minors picks the right behavior without new code paths. `[review]` That covers labels/settings/imports only: shell markup (`src/shell/vNN`) is per major by design, so a new major (15) still needs its own shell templates, contract-tested against its recordings.

| Concern | v13 adapter | v14 adapter | Source of truth |
|---|---|---|---|
| `TYPO3.settings` base | hand-written minimum (spike) until phase 3; then **recorded** top-frame and module-frame settings from the real backend, with URLs rewritten to playground routes | same | `catalog/vNN/frame/settings.*.json` (phase 3); `[as-built]` `catalog/vNN/module/settings.json` (the top frame's `frame/settings.json` is identical on both versions), core AJAX routes → `/<major>/typo3/ajax/_core/<id>` |
| Labels for core JS | `TYPO3.lang` ← `manifest.topFrameLabelFiles` (in module-only mode injected into the page itself, because then the page is `top`) | `~labels/` map entry; plus `TYPO3.lang` for the same files, because core still fills it | `BackendController.php`, `JavaScriptModules.php` |
| Labels for prototype JS | `TYPO3.lang` ← files listed in `playground/pages/<module>.json#labelFiles` (mirrors the PHP `addInlineLanguageLabelFile` call) | same, **plus** `~labels/<ext_key>.<domain>` generated from the prototype xlf | prototype xlf |
| `topLevelModuleImport` | in module-only mode, inject `@typo3/backend/java-script-module-import-event-handler.js` (otherwise the wizard's progress tracker fails, brief §2); in frame mode the frame loads it, as core's `Main.html` does | same | `Main(.fluid).html` asset list |
| Shell markup | module layout + docheader templates @13 | @14 (`module-docheader-wrapper`, `typo3-breadcrumb`, `typo3-messages-container`, brief §4) | `src/shell/v13|v14/*.ts`, contract-tested (G6) |
| Icon markup | `core:icon` output @13 | @14 | contract-tested against recorded output |

The adapter interface has about 8 methods (`settings()`, `labelsFor()`, `headModules()`, `moduleLayout()`, `docHeader()`, `moduleMenu()`, `iconMarkup()`, `frame()`). Each method is a small function that a junior can diff against the core template it mirrors, which is linked in a comment.

`[as-built]` Phase 1a adapter (`src/adapters/index.ts`): `headModules()`, `htmlAttributes()` (`data-theme` auto @13 / fresh @14, from `PageRenderer`), `docHeaderDefaults()` (what `DocHeaderComponent` adds by itself: nothing @13; module breadcrumb + reload button @14), `moduleLayout()`, `settings()`. Labels and icon markup are version-neutral functions in `src/server/` and `src/shell/icon.ts`; the rest arrives with its phase. A module page loads every stylesheet in `backend/Resources/Public/Css` like `$GLOBALS['TYPO3_CONF_VARS']['BE']['stylesheets']['backend']` does (`webfonts.css` included).

### 3.3 Mock AJAX routes (`AjaxRoutes.php` ↔ `playground/mocks/`)

- The playground evaluates the prototype's `Configuration/Backend/AjaxRoutes.php`. Each route id becomes `TYPO3.settings.ajaxUrls[<id>] = '/14/typo3/ajax<path>'`, the same shape core produces, so prototype JS uses `TYPO3.settings.ajaxUrls.my_route` exactly as it will in production.
- Responses come from `playground/mocks/<route_id>.json` (static: `{status, headers?, body}` or a bare JSON body) or from `playground/mocks/<route_id>.mjs` (`export default (req) => ({status, body})`, for echoing POST data or for state). Each mock can add a `delay` to show loading states.
- **Contract, enforced by `port-check` and at runtime:** a declared route without a mock answers `501` with a console warning (`no mock for my_route`). A mock without a declared route is a port-check **error**, because the PHP side would be missing.
- `recipes/*/PORTING.md` shows the controller signature to write for each mock (`JsonResponse` shape = the mock body).

### 3.4 Prototype project structure

`typo3-backend-playground new my-proto --recipe wizard --ext acme/my_ext` creates:

```
my-proto/
├── playground.json                # {"typo3": [13, 14], "extensions": ["packages/my_ext"], "startModule": "web_myext"}
├── AGENTS.md                      # project-level rules (copied from package, short)
├── packages/my_ext/               # ← this folder IS the extension; copy it, fill Classes/, done
│   ├── composer.json              # name acme/my-ext, type typo3-cms-extension, extra.typo3/cms.extension-key
│   ├── Classes/Controller/MyModuleController.php   # port stub from the recipe (not executed here)
│   ├── Configuration/Backend/Modules.php           # read by the playground → module menu, routes, labels, icon
│   ├── Configuration/Backend/AjaxRoutes.php        # read → ajaxUrls + mock contract
│   ├── Configuration/JavaScriptModules.php         # read → import map (single source of truth)
│   ├── Configuration/Icons.php                     # read → extension icons
│   ├── Resources/Private/Templates/MyModule/Index.html   # Fluid-lite; `.html` (works in 13 and 14)
│   ├── Resources/Private/Partials/…
│   ├── Resources/Private/Language/locallang_mod.xlf, locallang.xlf
│   └── Resources/Public/{JavaScript,Css,Icons}/…
└── playground/                    # NOT ported: sample data only
    ├── pages/web_myext.json       # per module page: template, variables, docHeader buttons, flash messages, labelFiles
    ├── mocks/<route_id>.json|.mjs
    └── page-tree.json             # optional override of the recorded tree
```

**Naming:** templates use `.html`, because Fluid 5 in v14 prefers `*.fluid.html` but falls back to `.html` (Changelog 14.0 `Feature-108166`, read @14), and v13 doesn't know `.fluid.html`. Only an extension that targets 14+ exclusively should rename them (port-check prints this as a hint). `[as-built]` (phase 1b) Fluid-lite resolves templates, layouts and partials in the same order on 14 (`.fluid.html` first) and only `.html` on 13.

**Docheader and module data** live in `playground/pages/*.json`, because in real TYPO3 they come from PHP (`ModuleTemplate`, `ButtonBar`), not from the template. Each JSON key maps 1:1 to a `ButtonBar`/`ModuleTemplate` call listed in the module recipe's `PORTING.md` (e.g. `{"type": "link", "icon": "actions-plus", "title": "LLL:…", "position": "left", "group": 1}` → `$buttonBar->makeLinkButton()->setIcon(...)…`). The playground renders them with the per-version docheader template.

`[as-built]` (phase 1b) `docHeader.buttons[]` takes `type` (`link`/`input`), `position`, `group`, `title` (`LLL:` or text), `icon`, `showLabelText`, `classes`, `dataAttributes`, `disabled`, plus `href`/`role` (link) or `name`/`value`/`form` (input). Markup copies `LinkButton::render()`/`InputButton::render()` (`src/shell/components.ts`, @14 a disabled link also gets `tabindex="-1"`), and an invalid button throws like `ButtonBar::addButton()`. Groups are sorted like `ButtonBar::getButtons()`; @14 core's reload button sits in right group 90. `flashMessages[]` takes `severity` (`notice`/`info`/`ok`/`warning`/`error`), `title`, `message` and renders like `BootstrapRenderer` (@13 inside the module body, @14 inside `.typo3-messages-container`). `PORTING.md` maps them to `GeneralUtility::makeInstance(LinkButton::class)` (`ButtonBar::make*()` is deprecated in 14) and `$view->addFlashMessage()`. Docheader menus (`DropDownButton`) and the v14 language selector are not supported yet. `[as-built]` (phase 3) Also `generic` (`GenericButton`: `tag`, `label`, `title`, `href`, `attributes`; `disabled` 14 only), `dropdown` (`DropDownButton`: `label`, `title`, `items[]` of type `item`/`radio`/`toggle`/`divider`/`header`; `showActiveLabelText` 14 only) and `fullyRendered` (`FullyRenderedButton`: `html`), validated like their `isValid()`; a setter one version lacks throws for that version. Not supported: `SplitButton` (renders icons `inline`, i.e. the SVG source, which the playground doesn't ship), `ShortcutButton` (needs route and arguments) and the v14 language selector.

### 3.5 Template engine: Fluid-lite (strict subset)

There are two engines, each with one job:

- **Shell (layout, docheader, module menu, frame pieces):** plain TS template-literal functions in `src/shell/v13|v14/`. Each mirrors one core template file and has a contract test (G6).
- **Prototype templates:** Fluid-lite, a strict, whitelist-only Fluid renderer, so the template file ports unchanged.

| Supported (v1) | Notes |
|---|---|
| `<f:layout name="Module" />`, `<f:section>`, `<f:render section|partial arguments>` | `Module` layout = per-version shell; own layouts/partials resolved from the ext tree |
| `{var}`, `{var.path}`, `{var -> f:format.raw()}` | escaped by default, like Fluid |
| `<f:for each as key iteration>`, `<f:if condition>` + `f:then`/`f:else` | condition = truthiness, `!`, `==`/`!=` against literals only |
| `<f:translate key|id domain extensionName arguments>` and inline `{f:translate(...)}` | `LLL:EXT:` keys, `domain` (v14), short keys **only with `extensionName`** `[review]`: recipe controllers are non-Extbase, and there real Fluid throws on a short key without `extensionName` (`fluid/Classes/ViewHelpers/TranslateViewHelper.php:97` @13). Fluid-lite throws the same. `domain` is not a registered argument @13 (undeclared argument = exception), so port-check errors on it when `typo3` includes 13. |
| `<core:icon identifier size overlay state>` | per-version markup |
| `<f:uri.resource path="EXT:…">` | → `/_ext/…` |
| `<f:be.pageRenderer includeJavaScriptModules="{0:'@acme/…'}" addJsInlineLabels="{myKey: 'LLL:EXT:…'}">`, `<f:asset.module identifier>` | → `<script type="module">` / `TYPO3.lang` `[review]` The ViewHelper has **no** `addInlineLanguageLabelFile` argument in 13 or 14 (`fluid/Classes/ViewHelpers/Be/PageRendererViewHelper.php:47–52`, identical arguments @13/@14); Fluid-lite must reject it, like real Fluid does. `addJsInlineLabels` in a non-Extbase context keeps the array **keys** as `TYPO3.lang` keys and resolves the `LLL:` values (l.95–100), so `{0:'LLL:…'}` yields `TYPO3.lang[0]`. Whole label files stay in `playground/pages/<module>.json#labelFiles`, which maps to `$pageRenderer->addInlineLanguageLabelFile()` in the controller. |
| `<f:be.infobox>`, `<be:link.editRecord>`, `<f:be.link route>` (href `#`) | the ones recipes need; markup recorded in the catalog. `[review]` `editRecord` lives in the `be:` namespace (`backend/Classes/ViewHelpers/Link/EditRecordViewHelper.php`), not under `f:be.`; `be` is not a global namespace in either version, so templates declare `xmlns:be` (as core templates do) and Fluid-lite requires it. `f:link.action` was replaced: it throws outside an Extbase request (`fluid/Classes/ViewHelpers/Link/ActionViewHelper.php:96` @13/@14), and recipe controllers are non-Extbase. |

Anything else renders as a visible red `[unsupported: f:foo]` badge and shows up as a `port-check` **info** line (it's still valid Fluid in real TYPO3). That keeps the parser small, and no ViewHelper semantics are silently invented. Parity with real Fluid is gate **G9**, proven by rendering the recipe templates in the snapshot TYPO3 and diffing normalized DOM.

### 3.6 PHP config evaluator

`src/project/php-config.ts` parses `return [...]` files with `php-parser` (npm, pure JS) and evaluates **literals only**: strings, ints, bools, null, nested arrays, `Foo::class` → FQCN string, `'a' . 'b'`, and `__DIR__`-free paths. Anything else throws `Unsupported PHP in Configuration/Backend/Modules.php:12 (function call) – keep config files literal`. The same evaluator reads core's `JavaScriptModules.php` at sync time. This is gate **G10**, which also verifies the `php-parser` license at implementation time.

`[as-built]` (phase 0, G10 proven, see section 9):
- API: `readPhpConfig(file)` / `evaluatePhpConfig(code, file)` → plain JSON-like values. A PHP list becomes an array, a keyed array an object in source order; duplicate keys keep PHP semantics (first position, last value).
- Allowed statements: `declare(strict_types=1)`, class `use` imports (aliases too), one `return`. `Foo::class` resolves through the `use` imports to the FQCN, so route targets read `Vendor\Ext\Controller\FooController::action` exactly like in TYPO3.
- Core's `Modules.php` uses class constants and enum values (`AccessLifetime::medium`, `PageViewMode::LayoutView->value` @14, `SortDirection::ASCENDING->value` in `filelist` @13/@14). Their values live in PHP classes, so they evaluate to a symbolic `PhpClassConstant` that serializes as `FQCN::name` / `FQCN::name->value`; `->name` evaluates to the case name. Nothing in the playground needs the real values (they are module-data defaults and sudo-mode options).
- Rejected with file and line: function calls (including `defined('TYPO3') or die()`), variables, magic constants such as `__DIR__`, global constants, interpolated strings, arithmetic, `self::`/`static::`, spreads, and arrays that mix integer keys with string keys or list integer keys out of order (a JS object would reorder them silently). Parse errors name the file.
- Parser version: `php-parser` is set to PHP 8.4 syntax (default would be 8.3).

---

## 4. Backend frame (decision 5)

### 4.1 What the frame spike proved (G8, run during this planning task)

`spikes/frame/` holds a hand-written v13 and v14 scaffold: topbar stub, module menu with `data-modules-information`, `<typo3-backend-module-router>`, and v13 `typo3-backend-navigation-switcher` / v14 `typo3-backend-content-navigation`. It loads the same core modules as `Main(.fluid).html` and serves page-tree JSON from mock files. On **13.4.39 and 14.3.11**:

- module menu click → `typo3-backend-module-router` → `typo3-iframe-module` loads the module page ✅
- the module with `navigationComponentId: '@typo3/backend/tree/page-tree-element'` mounts the **live page tree**, filled from `page_tree_configuration` + `page_tree_data` JSON (3 nodes, icons) ✅
- a `MultiStepWizard` opened **inside the iframe** renders in the **top frame** with the progress tracker, the same as in the real backend ✅
- zero `error` / `unhandledrejection` / `console.error` in both frames ✅

Key finding: the router reads module metadata from `[data-modulemenu]` → `data-modules-information` (`backend/Classes/Sidebar/ModuleMenuSidebarComponent.php` @14, `module.ts` `getParsedInformation()`). So the module menu and the router need **markup + JSON**, not PHP.

### 4.2 Live vs static, part by part

| Part | v1 behavior | Markup source | Data source | Live core JS? |
|---|---|---|---|---|
| Scaffold container, header, overlay | static | **recorded** `/typo3/main` per version (phase 3); hand-written spike markup until then | n/a | CSS only |
| Topbar: logo, site name, version | static | recorded | `playground.json` name, TYPO3 version from manifest | n/a |
| Topbar: sidebar toggle (v14), module-menu collapse (v13) | live | recorded | n/a | ✅ |
| Toolbar items (clear cache, help, user, bookmarks, system info) | dropdowns open (Bootstrap); actions inside answer `501` + a notification "not available in the playground" | recorded, including dropdown HTML | recorded | dropdown only |
| Live search button | disabled (title explains) | recorded | n/a | ❌ (needs `livesearch_form`) |
| Module menu | live: collapse, keyboard nav, active state, click → router | **generated** by the per-version `moduleMenu()` template, contract-tested against the recorded menu | recorded core modules **+ prototype `Modules.php`** | ✅ `module-menu.js` @13 / sidebar module menu @14 |
| Core module entries | placeholder page "<Module> isn't available in the playground" (title, icon, link to docs) | playground | recorded menu model | n/a |
| Content navigation / navigation switcher | live: resize, collapse, show/hide per module | recorded | n/a | ✅ |
| Page tree | live: expand/collapse, select (`id` passed to the module URL), filter input filters the loaded nodes | core web component | recorded styleguide tree JSON, or `playground/page-tree.json` | ✅; `allowDragMove:false`; `record_process` → 501 (no rename/move) |
| Context menu | off (empty response) | core | n/a | element loaded, no items |
| File storage tree | out of v1 | n/a | n/a | n/a |
| Module router + iframe module | live, including deep links (`/14/typo3/module/web/myext?id=1` reloads into the frame) and back/forward | core element | `Modules.php` | ✅ |
| Modals/notifications from module pages | live, rendered in the top frame | core | n/a | ✅ (proven) |

### 4.3 Keeping the frame honest per version

1. **Recorded, not hand-written.** Phase 3 records each version's real `/typo3/main` (logged in as admin, styleguide installed), its `TYPO3.settings`, the module-menu model and the page-tree responses. The frame renderer takes the recorded scaffold and swaps only two things: the module-menu `<nav data-modulemenu>` (re-rendered with prototype modules added) and the router's `module`/`endpoint`/`entry-point` attributes.
2. **The menu template is contract-tested.** The recorded menu model is rendered with `moduleMenu()` and must equal the recorded `<nav>` after normalization. If core changes the partial, CI goes red on the next sync.
3. **Smoke covers the frame per version** (section 2.4 step 3).
4. **Not a hidden re-implementation:** the playground writes no frame *behavior*. All interaction is core JS. The playground only supplies markup (recorded) and JSON (recorded or project-supplied).

---

## 5. Catalog and snapshots (decision 6: same repo)

### 5.1 Snapshot job (`.github/workflows/snapshot.yml`, reusable)

Per major, in parallel:

1. `shivammathur/setup-php` (8.2 @13, 8.2+ @14), then `composer install` in `snapshot/instance/` with `typo3/cms-{core,backend,frontend,extbase,fluid,install,filelist,styleguide}:<exact version>`. `typo3/cms-styleguide` is part of the core monorepo with an exact core pin (`styleguide/composer.json` @13 `"typo3/cms-core": "13.4.39"`, @14 `14.3.11`, verified), so its split package exists per release. This resolves the brief's UNVERIFIED item about styleguide `main`.
2. `vendor/bin/typo3 setup --driver=sqlite --server-type=other …` (`other` per typo3-dev-knowledge; random admin password per run, env only), then `extension:setup`, then `styleguide:generate tca` (`styleguide/Classes/Command/GeneratorCommand.php`).
3. Install `snapshot/fixture_ext` and every `recipes/*/packages/*` as path repositories (for the contract and port tests).
4. `php -S 127.0.0.1:8080 -t public snapshot/instance/router.php` in the background.
5. `node snapshot/crawl.ts <major>` (Playwright): log in, then visit and record into `catalog/vNN/`:
   - `frame/`: `/typo3/main` scaffold HTML, top-frame `TYPO3.settings`, the module-menu model (`data-modules-information` + menu tree), and responses of `page_tree_configuration` / `page_tree_data` (network capture).
   - `module/`: module layout + docheader of `fixture_ext` (one button of every `ButtonBar` type, a dropdown menu, breadcrumb, flash messages of every severity), plus `core:icon` output samples.
   - `components/`: every styleguide Components page, split into one fragment per `<h2>` section of `.styleguide-content` (the templates are structured that way, e.g. `Components/Modal.fluid.html`).
   - `formengine/`: `record_edit` for styleguide records `tx_styleguide_elements_basic|_select|_group|_rte|_t3editor|_slugs|flex|inline_*`, one fragment per field (`.form-section` row) and per container (tab, palette, inline).
   - `port/`: each recipe module rendered by real TYPO3 (G5/G9 input).
6. **Normalize** (`snapshot/normalize.ts`): strip tokens, `returnUrl` and `?bust=`; rewrite asset URLs to `/_t3/NN/public/…`; replace generated IDs (`formengine-*`, `t3js-*` uniq ids, `md5` hashes) with stable ones derived from table/field; drop timestamps (styleguide data uses fixed values where possible; the rest are normalized), and sort attributes. Then run the crawl **twice** and fail if the two outputs differ (G4).
7. Upload `catalog/vNN` as an artifact. The calling workflow commits it, `[review]` in the same commit as the pin bump (1.3).

Expected runtime is about 8–15 minutes per version (unproven, G4). The job runs on pin change (from `sync.yml`), weekly, and manually. It does **not** run on every PR (PRs reuse the committed catalog). `[review]` The double crawl (step 6) runs only in the weekly and manual runs. Weekly runs are **verify-only**: they fail on any diff against the committed catalog and never commit, because a fixed pin must not produce new recordings. Manual runs verify too, unless started with the input `commit: true`. A pin-change run crawls once, so the sync path stays at one crawl per version. A PR that changes `snapshot/**` triggers the job in verify-only mode and uploads the catalog diff as an artifact for review; after merge, a manual `commit: true` run on `main` commits the regenerated catalog. `[review]` Make the job runnable locally too (`node snapshot/run.ts 14` driving a `php:8.2-cli` container via `docker run --rm --name probe-snapshot-14 …`), so a contributor can see a catalog diff without waiting for CI.

`[as-built]` (phase 3) `node snapshot/run.ts <13|14> [--docker] [--verify]` (`npm run snapshot`). Deviations and details:
- **Instance** (`snapshot/instance.ts`): a fresh `.cache/snapshot/v<major>` per run with a generated `composer.json`: `typo3/cms-{core,backend,frontend,extbase,fluid,install,filelist,extensionmanager,lowlevel,styleguide}` at the pinned version (`extensionmanager` and `lowlevel` because the styleguide cards page links their routes and fails without them) plus `tbp/fixture` from a path repository. `typo3 setup --driver=sqlite --server-type=other` with a random admin password (process env only), `extension:setup`, `styleguide:generate tca --create`, then `php -S` with 4 workers and `snapshot/instance/router.php` (Composer mode serves the backend through `public/index.php`). PHP 8.3 on both versions.
- **Local runner**: `--docker` runs every PHP/Composer step in `ddev/ddev-webserver:v1.25.5` (container `probe-snapshot-<major>`, repository mounted at the same path, host UID, removed afterwards) instead of `php:8.2-cli`, which lacks `ext-intl` (required by `typo3/cms-core`). Playwright runs on the host. Composer cache: `.cache/composer`. CI uses `shivammathur/setup-php` (8.3, `intl, pdo_sqlite, gd, zip`).
- `[as-built]` P11 records `formengine/` (see 5.2/5.3 as-built). **Recipes and FormEngine aren't recorded**: `port/` belongs to the automated port test (G5, phase 6) and `formengine/` to phase 5 (after 1.0, D2), so neither the recipe packages nor `record_edit` pages are crawled yet.
- **What is recorded** (`snapshot/crawl.ts`): `frame/main.html` (`/typo3/main` as served, without the import map and the inline settings/labels script), `frame/settings.json`, `frame/module-menu.json` (`data-modules-information`), `frame/page-tree-configuration.json` and `page-tree-data.json` (the start module's network responses), `module/fixture.html` (the body the fixture module's iframe gets), `module/fixture-head.json` (`<html>` attributes, stylesheets, module scripts, JS instructions), `module/settings.json` (module frame), and `components/<page>/<section>.html` (every `<h2>` section of `.styleguide-content` of every components page; 119 fragments @13, 181 @14). Raw pages are fetched with a same-origin referrer and `Sec-Fetch-Dest: iframe` (otherwise `ReferrerEnforcer` answers a refresh page and `BackendModuleValidator` the whole frame). Skipped pages: the overview, `exception`, `developerTools` (PHP object ids and absolute paths) and `datetime` (dates relative to now).
- **Normalizer** (`snapshot/normalize.ts`, `snapshot/html.ts`): every fragment is parsed and serialized in a canonical form (attributes sorted, entities re-escaped, comments and blank text dropped, one node per line) so diffs stay readable. Strings in attributes, text and JSON lose host/port, `token`, `bust` and `?<timestamp>` cache busters and `nonce`; `/_assets/<hash>/` becomes `/_t3/<major>/public/<ext>/` (`/_ext/<ext>/` for the fixture), and backend URLs `/typo3/…` become `/<major>/typo3/…`. JSON attributes (breadcrumb nodes, module menu) are normalized as JSON. PHP `uniqid()` values created during the run (styleguide example and checkbox ids) become `uniqid0001`, … per file. Values of the machine, not the TYPO3 version, become `{host}`: web server, PHP, database and OS in the system information toolbar item, and `cache.iconCacheIdentifier` (a hash over the project path); found by comparing the local Docker recording with the CI one.
- **Fragment format**: `catalog/vNN/index.json` = `{typo3, fragments: [{id, kind, file, title?}]}`; no per-fragment meta file, no `jsModules` and no TCA copies yet (both only matter for FormEngine compose, phase 5).
- **Runs** (`.github/workflows/snapshot.yml`): weekly, on PRs that touch `snapshot/` and manually. Each run records, uploads `catalog-v<major>` as an artifact and fails if it differs from the committed catalog (`git diff --exit-code`), which is the double crawl of G4 against the committed recording; a manual run on `main` with `commit` commits the recording as the bot instead. Pin changes record inside `sync.yml` (1.3). `--verify` does the same comparison locally without writing.
- **Runtime** (local, Docker, warm Composer cache, 2026-11-17): 13.4.39 44–50 s (instance ready after 36–40 s, crawl 7–9 s), 14.3.11 48–55 s (37–43 s + 9–11 s).

### 5.2 Fragment format

```
catalog/v14/
├── index.json                                  # list of all fragments (generated)
├── components/modal/playground.html
├── formengine/input/text.html                  # outerHTML of the field row
├── formengine/input/text.tca.php               # the originating TCA column, copied from styleguide's TCA file
├── formengine/input/text.json                  # meta (below)
└── frame/…, module/…, port/…
```

```json
{ "id": "formengine/input/text", "kind": "formengine-field", "typo3": "14.3.11",
  "origin": { "table": "tx_styleguide_elements_basic", "field": "input_1", "uid": 1, "tcaFile": "EXT:styleguide/Configuration/TCA/tx_styleguide_elements_basic.php" },
  "tca": { "type": "input", "renderType": null, "flags": ["required:false", "size:30"] },
  "jsModules": ["@typo3/backend/form-engine/element/…"],
  "tags": ["input", "text", "string"] }
```

`jsModules` is recorded from the page's `JavaScriptModuleInstruction` scripts, so compose knows which core modules a fragment needs. Every fragment carries its TYPO3 version, and the catalog never mixes versions.

`[as-built]` P11, simpler than planned:
- **Fixture form instead of fragment matching.** The snapshot job records the `record_edit` documents (new and edit) of a dedicated fixture table `tx_tbpfixture_item` in `snapshot/fixture` (one field per composable type: `title` input required with description, `description` text, `featured` check toggle, `category` select single, `release` datetime date, `link` link; two tabs; record 4711 created by the console command `tbp-fixture:record --create`, which also prints the evaluated TCA). Files: `catalog/vNN/formengine/fixture/{new,edit}.html` (the `<body>`) + `.json` (`TYPO3.settings` keys `FormEngine`, `FormEngineInline`, `DateConfiguration`@14/`DateTimePicker`@13, the `FormEngine.*` labels, the `java-script-item-handler.js` instructions), plus one `<field>.html`/`.json` row per field.
- **Catalog lookups** for other types: one `formengine-field` fragment per field row of `tx_styleguide_elements_basic` and `_elements_select` (`catalog/vNN/formengine/elements-*/<field>.html`, `meta` = the evaluated TCA column), searchable with `tbp catalog formengine <type>`. Flex fields and rows over 64 KiB (country lists) are skipped. No `.tca.php` copies and no `tags`: the evaluated TCA in `meta` covers both.
- **Normalization:** `token` in URL-encoded `returnUrl`s, 40-hex HMACs (`{hmac}`), `DTM-<md5>` tab ids and the window-name md5 (`{md5}`); uniqids are numbered per file, so body and head of one document name the NEW id differently (compose reads both).

### 5.3 Edit-form compose (phase 5, depends on G3)

The agent writes the **real TCA** it intends to ship (`packages/my_ext/Configuration/TCA/tx_myext_item.php`). Then `/14/typo3/record/edit/tx_myext_item` composes:

1. Evaluate the TCA (php-config evaluator; TCA files are literal arrays as long as they don't call `LLL` helpers; `ExtensionManagementUtility` calls in Overrides are out of scope and listed as unsupported).
2. For each column in `types[…].showitem` order, pick the catalog fragment with the same `type`+`renderType` and the most matching flags.
3. Substitute only what is safe to substitute: label (from xlf), field name/`data-formengine-input-name`, description, default value, required marker. Everything else stays as recorded.
4. Wrap the result in the recorded `EditDocument`/tabs/palette containers.
5. Show a **"nearest match" notice** per field (`input.text used for eval=email: differs in eval`), so nobody mistakes a mockup for a pixel-exact render.

The custom element recipe uses the same wrapper: the field row frame is recorded, the inner element is the agent's own markup + JS, and a form submit is intercepted to show the posted `data[table][uid][field]` values in a panel.

`[as-built]` P11 (`src/server/edit-form.ts`, route in `src/server/server.ts`):
- **URL** is core's: `/<NN>/typo3/record/edit?edit[<table>][<uid>]=edit` or `[<pid>]=new` (+ `returnUrl`), so `be:link.editRecord`/`be:link.newRecord` (Fluid-lite builds core's URL, `module`@14, `returnUrl` defaulting to the request) work unchanged after the port.
- **Compose:** TCA from `packages/*/Configuration/TCA/<table>.php` (no `Overrides/`), fields and `--div--` tabs from `showitem` of the first `types` entry (no palettes). Per field the recorded fixture row of the same type (`input`, `text`, `check`, `select`, `datetime`, `link`) or the nearest one (`number`/`email`/`password`/`color`/`slug`/`uuid` → input, `radio` → select); other types are skipped. Substituted: field name and ids, label, description (13: field information inside the item, 14: after the label), `required` (validation rules), `max`, select `items`, the value (13 renders datetime values with `+00:00`, like `date('c')` on the UTC instance). Every other config key that differs from the fixture is listed. The document around the rows (docheader, header, tabs, hidden fields, FormEngine settings, labels and instructions) is the recorded one with the table, uid, titles and record icon replaced.
- **Notices** (nearest matches, skipped fields) go into a playground panel above the form, which also lists the `data[…]` fields of the last save; `port-check` composes every table and reports compose errors.
- **Save:** `POST` stores `data[<table>][<uid>][<field>]` in the demo state (`records.<table>.<uid>`, strings; a NEW id gets the next free uid) and redirects to the record's form, or to `returnUrl` on "save and close" (`EditDocumentController`). No DataHandler, relations or history.
- **Custom elements:** `nodeRegistry` entries are read from `ext_localconf.php`; a TCA `renderType` of a registered node renders `playground/elements/<renderType>.json` (`template` with `id`, `name`, `value`, `label`, `config`; `javaScriptModules`; `labelFiles`) inside the recorded row frame (label, description). There is no submit interception: the save posts into the demo state and the panel shows the posted values.
- **Contract:** `tests/contract/edit-form.test.ts` composes the fixture table from its own TCA and demo record and compares the form with the recorded one (ids by order of appearance), on 13 and 14.
- **Export** doesn't include edit forms (no POST in a static site).

---

## 6. Agent layer

### 6.1 CLI (`typo3-backend-playground`, alias `tbp`)

| Command | Does | Exit code |
|---|---|---|
| `new <dir> --recipe <name> --ext vendor/ext_key [--typo3 13,14]` | Copies the recipe, renames ext key / namespace / module identifiers / label keys | 0 |
| `serve [--port 8080] [--open]` | Dev server for all majors in `playground.json` | n/a |
| `shot <module-id\|path> [--typo3 13,14] [--frame] [--click sel]… [--wait sel] [--viewport 1400x900] [--out shots/]` | One PNG per version plus `shots/<name>.console.json` | ≠0 on console errors or a missing `--wait` selector |
| `[as-built]` P9: `shot … [--fill sel=value]… [--check sel]… [--wait sel]… [--color-scheme light,dark]` | `--click`/`--fill`/`--check`/`--wait` run in command-line order; one PNG per scheme (`<name>-<scheme>-v13.png`), also with `--scenario` | same |
| `port-check [--typo3 13,14]` | Static checks (below) | ≠0 on errors |
| `catalog [query] [--typo3 14] [--show id]` | Search `index.json`; `--show` prints HTML + TCA + meta | 0 |
| `[as-built]` `catalog [words…] [--typo3 13,14] [--show <id>]` | Lists fragments whose id, kind or title contain every word, per version (default both); `--show` prints the fragment with a comment naming version, id and kind. Needs no project. | 1 if `--show` finds nothing |
| `smoke [--typo3 …]` | Section 2.4 (CI, also useful after upgrading the tool) | ≠0 on failure |

`[review]` `shot`/`smoke` need a Chromium, and `playwright-core` doesn't download one. They use an installed Chrome/Chromium (`channel: 'chrome'` or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`) and otherwise exit with the exact install command (`npx playwright-core install chromium`). The README and `AGENTS.md` quick start list that step, because agents otherwise fail on the first `shot`.

`port-check` rules (error = blocks the port, warn = probably wrong, info = FYI):

- **error:** an `@vendor/…` import that isn't covered by `JavaScriptModules.php`; a declared AJAX route without a mock, or a mock without a route; a label key used in a template/JS/`Modules.php` that's missing in the xlf; an inline `<script>` in templates; a hard-coded `/_t3/`, `/_ext/` or `/typo3/` URL; `top.`, `parent.` or `window.TYPO3 =` in prototype JS; an explicit import of `java-script-module-import-event-handler.js` (core's frame loads it); a non-literal PHP config; `[review]` a ViewHelper argument that isn't registered in one of the targeted versions (e.g. `f:translate domain` with 13 in `typo3`, `f:be.pageRenderer addInlineLanguageLabelFile`), or a short `f:translate` key without `extensionName` (both throw in real Fluid, 3.5).
- **warn:** a `TYPO3.lang[...]` key from a file not listed in `labelFiles`; `~labels/` used while `typo3` includes 13 (`~labels/` is 14.2+ only); wizard slide content passed as a string (brief §2 gotcha); a template not named `.html`.
- **info:** a Fluid-lite unsupported ViewHelper; the `.fluid.html` rename hint for 14-only extensions.

`[as-built]` (phase 1b) `tbp port-check [--typo3 13,14]` (`src/port-check/`) reports `level rule file:line (TYPO3 n)` and exits 1 on errors. Rule ids: `php-config`, `imports`, `routes-mocks`, `labels`, `top-window`, `hard-coded-url`, `inline-script`, `fluid`, `render` (errors); `wizard-slide`, `template-name`, `labels` for a key from an unlisted file (warn); unsupported ViewHelpers and the rename hint (info). Deviations from the list above:
- `~labels/` with 13 in `typo3` is an **error**, not a warning: the import fails at runtime @13. @14 the domain must exist.
- Imports are checked per targeted major, including the target file: a core module that one version lacks is an error for that version. Template `includeJavaScriptModules`/`f:asset.module` identifiers count as imports.
- Labels: literal `f:translate` keys in every template (all branches, not only the rendered ones), `Modules.php` labels, `labelFiles`, `docHeader`/`flashMessages` `LLL:` references, and literal `TYPO3.lang['key']`/`TYPO3.lang.key` in JS. Keys built at runtime aren't checked.
- `parent.` is only flagged before a frame property (`TYPO3`, `document`, `window`, `location`, `frames`), because `parent` is a common local variable name; `top.`, `window.top`, `window.parent` and any `TYPO3 =` assignment are always flagged.
- `render` renders every module page per major with Fluid-lite, which catches what static checks can't (missing partials, invalid docheader buttons); it skips templates that already have `fluid` errors.
- A non-literal PHP config stops the check (nothing else can be read).
- Seeded violations for every rule are unit tests (`tests/unit/port-check.test.ts`).

`[as-built]` (phase 6) Full rule set. New rule ids `classes` (error), `icons` (error/warn) and `modal-trigger` (error):
- `classes`: every `Class::method` target of a module route, Extbase `controllerActions` entry and AJAX route must resolve through an extension's `composer.json` PSR-4 map to a file in `Classes/` with that method; a class that no `packages/*` autoloads (and isn't `TYPO3\CMS\…`) is an error too. The stubs are what gets ported.
- `icons`: an `Icons.php` `source`/`sprite` that doesn't exist is an error; an identifier that is neither a core icon (`icons.json`, aliases included) nor in `Icons.php` is a warning (core renders `default-not-found`), for `Modules.php` `iconIdentifier`, docheader button and item icons, literal `core:icon identifier`/`overlay`, `<typo3-backend-icon identifier>` in templates and JS, and `Icons.getIcon('…')`.
- `modal-trigger`: `.t3js-modal-trigger` with `data-bs-content` and no `data-content` is an error for 14 (14.3 `modal.ts` logs a console error and shows the default text); the brief's matrix row, now enforced.
- `routes-mocks` also errors for 13 on an AJAX route identifier containing `ajax_`: 13.4 `PageRenderer::addAjaxUrlsToInlineSettings()` keys `TYPO3.settings.ajaxUrls` with `str_replace('ajax_', '', 'ajax_' . $identifier)`, 14.3 strips only the prefix. Found by the port test (below): the `ajax-action` recipe itself (`ajax_action_demo_warmup`) was broken on real 13. The playground now builds the keys the same way per version (`ajaxUrlKey()`), and the recipe's extension key is `warmup_demo`.
- `[as-built]` P9: `labels` warns on a computed `TYPO3.lang[…]` key (template literal, variable): the wizard recipe's `label()` helper silenced every label check (port trial F7).
- Not added: a rule for `Services.yaml` (the recipes' controllers use `#[AsController]` with the standard autowiring block; a missing file only breaks constructor injection, which the port test would catch), and checks on label keys built at runtime (unknowable statically).

### 6.2 Recipes

Each recipe is a complete prototype project (`recipes/<name>/` = the output of `new`), plus `PORTING.md`. MVP recipes come first:

| # | Recipe | Phase | Port target in `PORTING.md` |
|---|---|---|---|
| 1 | `wizard` (module page with a button → Modal.confirm → MultiStepWizard with 3 slides + final slide → AJAX save → notification) | 1 | `JavaScriptModules.php` entry, `<f:be.pageRenderer includeJavaScriptModules>`, `AjaxRoutes.php` + controller returning `JsonResponse`, `addInlineLanguageLabelFile` for v13 / `~labels` for 14-only |
| 2 | `module` (module with docheader buttons, flash messages, table, page-tree navigation) | 1 | `Modules.php`, a controller using `ModuleTemplateFactory` + `ButtonBar` (one line per JSON button), Fluid with `<f:layout name="Module" />` |
| 3 | `ajax-action` (button → `AjaxRequest` → notification) | 2 | `AjaxRoutes.php`, controller |
| 4 | `formengine-element` (custom renderType) | 5 | `AbstractFormElement` subclass, `nodeRegistry` registration (`nodeName`, `priority`, `class` keys, verified in `reactions/ext_localconf.php` @13 and @14, `redirects/ext_localconf.php` @14), TCA `renderType`, `JavaScriptModuleInstruction` |
| 5 | `edit-form` (TCA mockup) | 5 | the TCA file itself, plus the field list of nearest-match deviations |
| 6 | `lit-element` (backend web component) | 6 | same as 1 |
| 7 | `wizard-form` (docheader button → validated MultiStepWizard with inputs → AJAX create → list reload) | 10 | same as 1, plus server-side validation in the AJAX controller |

`[as-built]` (phase 6) Recipe `lit-element` ("Release checklist"): `<lit-element-demo-checklist items="{itemsJson}">`, a `LitElement` with `static properties` (no decorators, no build step) rendering into the light DOM so the backend CSS applies. It shows core's `<typo3-backend-progress-bar>` (Bootstrap `.progress` has no styles in 14.3's `backend.css`; found through `tbp catalog progress`), a "hide done" switch and a checkbox list. Ticking updates the item at once, posts it to `lit_element_demo_toggle` and replaces it with the response; a failed request restores it (`live()` resets the checkbox) and shows an error notification. The controller assigns `json_encode()` of the items; Fluid escapes it into the attribute. Recipe e2e (`tests/e2e/recipes/lit-element.test.ts`, including the failure path with a stubbed 500) and the port test pass on 13 and 14. The `ajax-action` recipe's extension key changed to `warmup_demo` (see 6.1).

`PORTING.md` has the same skeleton for every recipe: **Copy** (the `packages/<ext>` folder), **Write** (PHP files with signatures; stubs already in `Classes/`), **Register** (exact lines, v13 vs v14 columns), **Remove** (`playground/` is never ported), **Verify** (`composer require`, `extension:setup`, open the module, compare to `shot`).

### 6.3 `AGENTS.md` (package root; a short copy goes into each project)

Covers: what this is; the quick start (`new → serve → shot`); folder rules (`packages/` ports, `playground/` doesn't; never edit `catalog/` or `dist/`); rules of the road (bare `@typo3/*` imports only, labels in xlf, no `top`/`window.TYPO3` hacks, DOM nodes as wizard slide content); "look up APIs in `dist/typo3/vNN/sources/`, compiled JS is minified"; the version matrix table; "done" = `port-check` clean + `shot --typo3 13,14` clean console + screenshots reviewed.

### 6.4 Companion skill outline (`skills/typo3-backend-playground/SKILL.md`)

1. **When to use:** designing or prototyping any TYPO3 backend UI (module, modal/wizard, FormEngine element, edit form) before writing the extension.
2. **Quick start** with the exact commands.
3. **Recipe index:** one grep-able line per recipe (problem → `new --recipe` → key files → `PORTING.md`).
4. **Catalog lookup:** `catalog <query>` → fragment id → `--show`.
5. **Version matrix:** labels, modal implementation (Bootstrap @13, `<dialog>` @14), docheader, Bootstrap location, `.html`/`.fluid.html`.
6. **Porting checklist + `port-check`.**
7. **Verification loop:** `shot --typo3 13,14` → read the PNGs → fix → repeat.
8. **Known gaps:** FormEngine runtime (until G3), no PHP behavior, toolbar actions, context menu, live search.
9. **Pitfalls:** carried from the brief §2 plus the typo3-dev-knowledge lessons that apply to backend JS (modal in top frame, datetime formats per version, etc.).

The skill ships in the package; installing it is a copy step documented in the README.

`[as-built]` (phase 6) `skills/typo3-backend-playground/SKILL.md` follows the outline: when to use (and when not), quick start, a recipe table with the shot command per recipe, catalog lookup, version matrix (13 vs 14 incl. modal implementation, `ajaxUrls` keys, breadcrumb, `.progress`, template names), verification loop, porting checklist, known gaps and pitfalls. `tbp --help` now prints the directories of the core TypeScript sources, so the skill can point there without guessing the install path. Every command in the skill, the README, the project guide and the four `PORTING.md` files was run against the built CLI before the PR. The README is slim now; maintainer documentation moved to `docs/maintaining.md`.

---

## 7. Testing strategy

| Layer | What | Where | Blocks |
|---|---|---|---|
| Unit (`npm test`, node:test) | php-config evaluator (core `JavaScriptModules.php`/`Modules.php` @13/@14 as fixtures), import-map merge order, label domain mapper (all 23 v14 core domains from brief §3), xlf parser, Fluid-lite (golden files), mock contract, port-check rules | `tests/unit` | PR |
| Contract | `src/shell/v13|v14` templates vs `catalog/vNN/module|frame` recordings (normalized DOM equality); icon markup vs recorded `core:icon` | `tests/contract` | PR + sync |
| `[as-built]` Contract | `tests/contract/module.test.ts`, part of `npm test`: the playground renders `snapshot/fixture` (page JSON) per version, serialized with the snapshot normalizer, and must equal `catalog/vNN/module/fixture.html` (layout, docheader with every supported button type, flash messages of every severity, `core:icon` sizes/overlay/state/title/alias/extension SVG/unknown, `f:be.infobox`, `f:for`/`f:if`); the shell's `headModules` resolve to the recorded module scripts in order; `htmlAttributes` equal the recorded ones | `tests/contract` | PR (unit job), sync (`ci.yml` before publish) |
| Smoke | section 2.4, per bundled major | `tbp smoke` | publish |
| Recipe e2e | `new` each recipe into a temp dir → `serve` → Playwright clicks the main flow (wizard: open, Next ×2, finish, notification visible) on 13 and 14 → `shot` PNGs uploaded as CI artifacts (no pixel diffing: too flaky across font rendering; DOM assertions + clean console instead) | `tests/e2e` | PR |
| Port test (G5/G9) | snapshot job: recipe extensions installed in real TYPO3 13/14 → module opens, no JS errors, normalized `.module-body` DOM equals the playground render of the same template/data | `snapshot.yml` | sync + weekly |
| `[as-built]` Port test | `npm run port-test -- <13\|14> [--docker]` (`snapshot/port-test.ts`): `tbp new` for **every** recipe (not only wizard + module), all installed unchanged through a Composer path repository into the snapshot instance without styleguide; per recipe (1) installed files equal `packages/<ext>` byte for byte, (2) the module page body equals the playground render, normalized like the catalog, (3) the flow from `tests/e2e/recipes/flows.ts` (the recipe e2e's own steps, now shared) passes in the real backend frame with no console error and no failed request. About 45 s per version locally | `snapshot.yml` job `port-test` (13, 14), artifacts with screenshots | weekly + PRs touching `snapshot/`, `recipes/`, `src/`; not wired into `sync.yml` yet |
| Nightly main | sync + smoke against TYPO3 `main` (15-dev), not published, failure = red badge. `[as-built]` `workflow_dispatch` only, no schedule (Maik, 2026-11-17): `main` removed `MultiStepWizard`, so every nightly run would be red until the v15 decision (section 9, G2 item 4). P9: the smoke detects the missing wizard and passes on `main`; the wizard recipe e2e still fails there (section 12) | `nightly-main.yml` | nothing (early warning) |

Repo rule (from conventions): new tests must fail without the code they cover, and CI runs `npm run check` (typecheck + lint + unit) fresh on the final tree.

---

## 8. Phased roadmap

Nothing is published without Maik's OK. "Publish" below means *after* that OK. `[as-built]` Phase PRs (base `main`) are merged once their gates are green on the exact head (see "Workflow" at the top).

### Phase 0: groundwork (no product code) — `[as-built]` done
- Repo skeleton: `package.json` (bins `typo3-backend-playground` + `tbp`, `files`, `private: true`), `tsconfig.json` + `tsconfig.build.json`, Biome, npm scripts (`check`, `typecheck`, `lint`, `test`, `build`, `g10`), `LICENSE.txt` (core's GPL text), README stub, `CHANGELOG.md`, `.gitignore` (`dist/`, `.cache/`), `AGENTS.md` stub (repo rules; the user-facing guide replaces it in phase 1a). The CLI is a `--help`/`--version` stub.
- **G10** proven: `src/project/php-config.ts` (3.6) + `scripts/g10-scan.ts` (section 9).
- **Acceptance:** `npm test` green with G10 fixtures; evaluator output for core `JavaScriptModules.php` equals the spike's regex output for both tags. `[as-built]` Equal for `core` @13/@14 and `backend` @14. For `backend` @13 the evaluator finds one entry more: the regex misses `@typo3/t3editor/`, whose `[` is followed by a comment line instead of `'path'`. The test pins that difference. The regex also reports the nested `'path'` line of each prefix entry as a key of its own, which the test drops.
- **Depends on:** nothing.

### Phase 1a: MVP, the modal + wizard use case (D3)
- `src/sync` for local use (2.1–2.3, no notices yet) → `dist/typo3/v13|v14`.
- Server (3.1) in **module-only mode**, adapters v13/v14 with **hand-written** settings (the spike's set), module page renderer, hand-written module layout per version, Fluid-lite (3.5) with the D5 whitelist, mocks (3.3).
- Recipe `wizard`, CLI `new`, `serve`, `shot`.
- Draft `AGENTS.md`.
- **Acceptance:**
  1. `tbp new demo --recipe wizard --ext acme/demo && cd demo && tbp shot web_demo --click '#open-wizard' --wait '.modal' --typo3 13,14` gives two PNGs with the wizard open and a clean console on both.
  2. **Manual G5-lite:** `packages/demo` copied into a DDEV TYPO3 13.4 and 14.3 (Maik's existing setup or a throwaway) → `extension:setup` → the module opens and the wizard runs the same, with no edits to the copied files except the PHP stubs.
- **Depends on:** G1 (manual part already proven in the brief), G9 (manual check in step 2: if a template needs edits to render in real Fluid, Fluid-lite gets fixed or narrowed before phase 2), G10 (proven).
- `[as-built]` Done on `feat/p1a-wizard-mvp`. The shot command uses `--wait '.modal-multi-step-wizard'` (`.modal` matches the confirm modal too). `shot` finds a Playwright-cached Chromium (`PLAYWRIGHT_BROWSERS_PATH` or the per-OS cache, newest first), else `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, else prints `npx playwright-core install chromium`. Recipe e2e (`npm run test:e2e`: open, Next ×2 to the summary, finish, notification, clean console) green on 13 and 14. Port check: `packages/demo` from `tbp new demo --recipe wizard --ext acme/demo` installed unchanged via a Composer path repository into throwaway DDEV `typo3/cms-base-distribution` ^13 (13.4) and ^14 (14.3) instances; module opens, wizard runs to the notification, no console errors on either; normalized module page body (docheader + module body) of real TYPO3 equals the playground render on both (G9-lite). Real TYPO3 adds a breadcrumb and reload button to the 14.3 docheader by itself; the v14 shell now does the same (part of the 1b docheader work pulled forward). The docheader button API for prototypes (`ButtonBar` per JSON button) stays in 1b.

### Phase 1b: module recipe, smoke, port-check (D3)
- Hand-written docheader templates per version; recipe `module` (page tree off); CLI `smoke` (2.4 steps 1, 2, 4) and a basic `port-check` (imports, routes ↔ mocks, labels, the Fluid argument rules of 3.5).
- **Acceptance:** smoke green for both versions; `port-check` clean on both recipes; `tbp shot` of the `module` recipe on 13 and 14 with a clean console.
- **Depends on:** P1a.
- `[as-built]` Done on `feat/p1b-module-smoke-portcheck`. Recipe `module` ("Imports": docheader link buttons in two groups, info + warning flash messages, a table via `f:for` with status badges via `f:if`, "New import" form in `Modal.advanced` → AJAX create, row and docheader delete → `Modal.confirm` → AJAX delete, notifications). Docheader buttons and flash messages from page JSON (3.4), smoke (2.4) and port-check (6.1) as described there. Recipe e2e (`tests/e2e/module.test.ts`) and a smoke e2e run on 13 and 14. Port check: `tbp new … --recipe module --ext acme/imports` installed unchanged into the P1a DDEV instances (13.4.39 / 14.3.11); the module opens from the menu, create and delete run through to their notifications with no console output at all, and the normalized module page body equals the playground render on both (G9-lite). The Fluid-lite parser now counts source lines across the removed `<html>` wrapper, so error lines match the file.

### Phase 2: CI, sync bot, release pipeline
- `ci.yml` (check, unit, smoke, recipe e2e); `sync.yml` (daily: new tag → pin → build → smoke → commit → release patch); `release.yml` (manual: bump + publish with provenance via npm trusted publishing, same mechanism as `typo3-typescript-sources`); notices (2.5); `nightly-main.yml`. `[as-built]` Publish steps run only from a manual `workflow_dispatch` behind the GitHub environment `npm-publish` (D4), so merging the workflows can't publish anything.
- Recipe `ajax-action`.
- **Acceptance:** a dry run where the sync workflow, fed a manual `tag` input of the previous patch (e.g. v14.3.10), produces the expected one-line pin diff and a green smoke; a deliberately broken shim (test branch) blocks publish; the first `0.1.0` is published **after Maik's OK**; `npm view typo3-backend-playground typo3` shows both pins.
- **Depends on:** G1 (automated), G2, G7, R1.
- `[as-built]` **Acceptance evidence** (local, before the PR; the workflows themselves first run on GitHub with the phase PR):
  - **Sync dry run:** `npm run sync:bot -- --tag v14.3.10 --dry-run` gives the one-line pin diff `"14": "v14.3.11"` → `"v14.3.10"`, smoke all ok on 14.3.10, exit 0, pin restored. Without `--tag` it prints "Nothing to sync, pins are current"; `--tag v14.3.10` without `--dry-run` is refused (older than the pin). The `--commit` path ran in a detached scratch worktree with an older pin committed: one commit `chore(sync): pin TYPO3 14.3.11` authored by `github-actions[bot]`.
  - **Broken shim blocks publish:** with `moduleOnlyModules` emptied in `src/adapters/index.ts` (the import handler is no longer loaded), the same dry run fails: `FAIL MultiStepWizard: locator.waitFor: Timeout 10000ms exceeded`, `FAIL console: uncaught: Top level did not respond with a promise`, "Sync failed, pin restored", exit 1. In `sync.yml` the `gate`, `ci` and `publish` jobs need the `sync` job, so a red smoke stops the publish path; `release.yml`'s `publish` needs `ci`, which runs the same smoke. Break reverted.
  - **G7:** `left-pad@1.3.0` (WTFPL) seeded into `Build/package.json` + lockfile of the cached v14.3.10 checkout fails the sync before `dist/` is touched: `G7 license gate: 1 bundled library has a license that is not allowed: left-pad@1.3.0: "WTFPL"`, exit 1, pin restored. Reverted with `git checkout -- Build/`.
  - **Workflow validation:** `actionlint` 1.7.12 from the `rhysd/actionlint` Docker image (`docker run --name probe-actionlint -v "$PWD:/repo" -w /repo rhysd/actionlint:latest -no-color .github/workflows/*.yml`, container removed afterwards), 0 errors on `ci.yml`, `sync.yml`, `release.yml` and `nightly-main.yml`. Biome formats the workflow YAML too.
  - **Release dry run:** `npm run release -- publish --bump minor --dry-run` → 0.1.0 with TYPO3 13.4.39 / 14.3.11 and `npm pack --dry-run`, `package.json` restored. Without GitHub Actions, while `private: true`, with `--bot` and no tag, and with `--bot` and a minor bump, it refuses.
  - **CI scripts:** `npm run check:static`, `npm run sync 13 14` + `npm test`, `npm run smoke`, `npm run test:recipes:13` and `:14` green on the PR head (Node 26).
- `[as-built]` Part 3: `release.yml` and the D4 publish path. **Every publish job is off until Maik's OK**: it runs only on a manual `workflow_dispatch` on `main`, only if the repository variable `NPM_PUBLISH_ENABLED` is `'true'` (unset by default, so the jobs are skipped), only after an approval in the GitHub environment `npm-publish`, and `scripts/release.ts` refuses while `package.json` is `"private": true` or outside GitHub Actions. The guard is commented in both workflows.
  - `release.yml` (`workflow_dispatch`, input `bump`): `ci` (`ci.yml` as a reusable workflow: check, unit, smoke, recipe e2e), `preview` (`npm run release -- publish --bump <bump> --dry-run`: next version, TYPO3 pins from the synced manifests, `npm pack --dry-run`), then `publish` (environment `npm-publish`, `id-token: write`, no `NPM_TOKEN`, npm ≥ 11.5.1, no dependency cache): `npm run sync 13 14` → `npm run release -- publish --bump <bump>` = set `version` + `typo3` → `npm publish --tag latest` → push tag `vX.Y.Z` → GitHub release with generated notes and the TYPO3 versions. Publishing before the tag push means a failed publish leaves nothing behind. If the tag push fails after a publish, the next run stops at `npm publish` (version exists) until the tag is pushed by hand. No `--provenance` flag: npm adds provenance automatically with trusted publishing, but only for a public repository.
  - `sync.yml` gained `gate` (`npm run release -- gate`, D4 above), `ci` and `publish` (`--bump patch --bot`) after the pin push; scheduled runs never get there.
  - `ci.yml` is also a reusable workflow (input `ref`); its concurrency group includes the workflow name so a release can't cancel a CI run on `main`.
  - Unit tests: `tests/unit/release.test.ts` (all bot commits, mixed history, no previous tag, nothing to release, version bumps, and the gate on a real temporary git repository).
  - **One-time setup by Maik** (README "Publishing", `[as-built]` P6: moved to `docs/maintaining.md`, each step after his OK): claim the npm name `typo3-backend-playground` with a hand-published `0.0.0` placeholder (trusted publishing needs an existing package); add two npm trusted publishers (user `maikschneider`, repo `typo3-backend-playground`, workflows `release.yml` and `sync.yml`, environment `npm-publish`, "Allow npm publish" ticked; a configuration expires if it doesn't publish within 2 days); create the GitHub environment `npm-publish` with Maik as required reviewer, limited to `main`; remove `"private": true` in a PR; set the variable `NPM_PUBLISH_ENABLED=true`.
  - Open decision for Maik: the environment's required reviewers also hold the bot's D4 patch releases, so D4's "auto-publish" currently still waits for an approval. Fully automatic bot releases need a second environment without reviewers and a matching trusted publisher entry.
- `[as-built]` Part 2: `sync.yml` and notices (2.5). `sync.yml` (daily 04:17 UTC + `workflow_dispatch` with `tag` and `dry-run`, default `true`) is a thin wrapper around `npm run sync:bot` (`scripts/sync-bot.ts`): newest `vX.Y.Z` per pinned major from `git ls-remote --tags` (or the `tag` input) → write `typo3-versions.json` → `npm run sync <changed majors>` (includes G7) → `npm run smoke -- --typo3 <changed majors>` (builds first) → `git diff` of the pin → commit `chore(sync): pin TYPO3 <versions>` as `github-actions[bot]`. Any failure restores the pin file and fails the job. A tag older than the pin is refused unless it's a dry run, which restores the pin after showing the diff. The workflow commits only when it runs on `main` and isn't a dry run (scheduled runs have no inputs, so they commit), then `git pull --rebase` and `git push origin HEAD:main` (1.3). It never publishes; the D4 publish path is part 3.
- `[as-built]` Part 1 on `feat/p2-ci-sync-release`: `ci.yml`, `nightly-main.yml`, recipe `ajax-action`; `sync.yml`, `release.yml` and notices (2.5) were still open after part 1.
  - `ci.yml` (pull requests and pushes to `main`, `contents: read`, actions pinned by SHA, Node 24) has the jobs `check` (`npm run check:static` = typecheck + lint), `unit` (`npm run sync 13 14`, `npm test`), `smoke` (`npm run chromium -- --with-deps`, `npm run sync 13 14`, `npm run smoke` = build + the built CLI's `smoke`) and recipe e2e as a matrix over 13/14 (`npm run sync <major>`, `npm run test:recipes:<major>`). Each job calls the npm scripts a local run uses; `npm run check` = `check:static` + `test`. Recipe e2e tests moved to `tests/e2e/recipes/`; `test:recipes:<major>` selects one major by test name, and the server loads a major's assets only when it's requested, so each matrix job syncs only its own major. No shot PNGs are uploaded: the e2e tests assert DOM and console and write no screenshots (7).
  - `nightly-main.yml` (manual only, see section 7) builds TYPO3 `main` into the **14 slot** with `npm run sync -- 14 --ref main` (new `--ref <tag|branch>`: builds another ref without touching the pin; the checkout guard accepts a tag at HEAD or the branch) and runs `smoke --typo3 14` and `test:recipes:14`. The playground knows only majors 13 and 14, and `main` is 15-dev, so the 14 shell and adapter stand in until 15 is supported. Run locally on `main` @ `11d16ac`: red as expected (G2), `@typo3/backend/multi-step-wizard.js` answers 404 (smoke's wizard check and the wizard recipe e2e fail); `module` and `ajax-action` e2e pass.
  - Recipe `ajax-action` ("Cache warmup": one button per table row → `AjaxRequest` POST to `ajax_action_demo_warmup`, spinner via `<typo3-backend-icon>` and a disabled button while it runs → `Notification.success` with the response data, or `Notification.warning` for `success: false`, `Notification.error` on an HTTP error). `PORTING.md`, e2e on 13 and 14, clean `port-check`. Not yet installed in real TYPO3 (G5-lite).

### Phase 3: snapshot job, catalog and recorded shell
- `snapshot/` instance + crawler + normalizer; recording of frame, module, components, settings; the adapters switch from hand-written to recorded `TYPO3.settings`; contract tests for docheader/layout/icon; CLI `catalog`; catalog browser page.
- **Acceptance:** the snapshot job is green for 13 and 14 within the agreed time budget; two consecutive runs give a byte-identical `catalog/`; contract tests green; the module recipe's docheader in the playground equals real TYPO3 for every `ButtonBar` type in `fixture_ext`.
- **Depends on:** G4, G6.

- `[as-built]` Done on `feat/p3-snapshot-catalog` (section 5.1 for the job). The `/_catalog` browser page is skipped (review nit: `tbp catalog --show` covers it). Acceptance evidence (local):
  - **G4**: `npm run snapshot -- 13 --docker` and `-- 14 --docker` succeed; after committing the catalog a second pair of fresh runs (new instance, new database, new admin password) leaves `git diff --stat` empty, and `--verify` reports `catalog/v14 is identical to this run`. Runtime 44 s (13) and 50 s (14) wall clock with a warm Composer cache, far below the 15-minute budget. On GitHub Actions (`snapshot.yml`, cold Composer cache) the snapshot step takes 33 s (13) and 28 s (14), the whole job 1:22 and 1:09 min, and the CI recording equals the committed local one byte for byte. The first CI runs found two things the local double run couldn't: an uncaught `fetch` assertion in Node 24 on an unread response body, and host-dependent values (5.1 normalizer).
  - **Contract tests** green on 13 and 14 (`tests/contract/module.test.ts`, 6 tests). They found and fixed a real difference: core keeps an icon alias's own identifier (`actions-document-save`) in the markup, the playground used the alias target.
  - **Docheader = real TYPO3 for every `ButtonBar` type in `fixture_ext`**: link (label shown, classes; disabled with data attributes), input (form; disabled with data attributes), generic (`<button>` with attributes; `<a>` with href), dropdown (header, active/inactive radio, divider, active/inactive toggle, item with title and attributes, label shown; icon-only and disabled) and fully rendered, on both versions. `SplitButton` and `ShortcutButton` are not in the fixture because the playground doesn't support them (3.4).
  - **Sync path**: `npm run sync:bot -- --tag v14.3.10 --dry-run --snapshot --docker` pins 14.3.10, syncs, smoke passes, records `catalog/v14` (5 files differ from 14.3.11: `frame/main.html`, `page-tree-configuration.json`, both `settings.json`, `index.json`), shows both diffs and restores pin and catalog.
  - **R1** with the catalog: 3.5 MB tarball (3,543,241 B, 59 % of 6 MB), 17.1 MB unpacked (17,089,856 B, 57 % of 30 MB), 3108 files; the catalog adds 302 files and 1.57 MB unpacked.

### Phase 4: full backend frame (needed for 1.0)
- [as-built] Recorded scaffold renderer, generated menu with recorded inline core icons plus prototype icons, core router and page-tree components. The shared HTML parser moved from snapshot tooling into src. Standalone stays the default; use `serve --frame` / `shot --frame`. Frame smoke is part of `smoke`, so existing CI gates cover it.
- [as-built] G8 initial mount, group icons, tree selection, deep-link reload and back/forward are covered by `tests/e2e/recipes/frame.test.ts` on both majors. Menu HTML equals the recording in `tests/contract/frame.test.ts`. Tree data can be overridden with `playground/page-tree.json`; no mutable records, context actions or drag/drop. Core module placeholders and disabled live search make those boundaries explicit.
- [as-built] Frame settings disable session refresh; system-information values normalized to `{host}` display as n/a. Keep the avatar SVG during sync because the recorded user toolbar references it as an image. Recorded menu icon markup avoids shipping every single SVG (v13 inlines these; v14 still inlines install-tool icons).
- [as-built] The wizard recipe initializes `Modal.currentModal` in a microtask after `show()` when core has not yet assigned it: TYPO3 14.3's wizard callback otherwise races the modal's animation-frame assignment inside the full frame. No core assets are patched.
- Frame renderer from the recorded scaffold (4.2/4.3), module menu from recorded model + prototype `Modules.php`, page tree with recorded data, deep links, core-module placeholder pages, `shot --frame`, frame smoke.
- **Acceptance:** `shot web_demo --frame --typo3 13,14` shows topbar, menu with the prototype module active, page tree with styleguide pages and the module in the iframe, with a clean console on both; clicking a tree node reloads the module with `id=`; the browser reload on the deep link restores the same state; the menu contract test is green.
- **Depends on:** G8 (core proven; remaining items listed in section 9), phase 3 recordings. **Fallback if recordings slip:** ship the frame with hand-written per-version scaffold templates (the spike shows they work) and mark the topbar/toolbar as simplified in `AGENTS.md`.

### Phase 6: agent polish → 1.0.0
- Full `port-check` rule set; companion skill (ships in the package only, Q5); recipe `lit-element`; automated port test (G5) in `snapshot.yml`; README (slim) + CHANGELOG.
- **Acceptance:** a **fresh agent run** (no context but the skill) takes the `wizard` and `module` recipes (D2: no FormEngine recipe before 1.0) from `new` to an installed extension in real TYPO3 13 and 14 without human edits to template/JS files; the automated port test is green; 1.0.0 is published after Maik's OK.
- **Depends on:** G5.
- `[as-built]` Done on `feat/p6-agent-polish` except the fresh-agent run and the release: port-check rule set (6.1), recipe `lit-element` (6.2), companion skill and slim README (6.4), port test (7). Port test green locally with `--docker` on 13.4.39 and 14.3.11 for all four recipes. It found two real differences that the earlier manual G5-lite checks didn't cover: the `ajax_` route key mangling of 13.4 (the `ajax-action` recipe had never been installed in real TYPO3) and the 14.3 breadcrumb of page tree modules (`NullContextBreadcrumbProvider` appends the page tree root and links the module with `id=0`; the `module` recipe inherits the page tree since phase 4). Both are fixed in the playground, each with a unit test that fails without the fix. The fresh-agent run needs a separate agent session, so it is written up as `docs/port-trial.md` (operator setup, the exact prompt, the verification checklist) for FRIDAY to run. No version bump, tag or publish.

### Phase 7: click dummies and static export
- `tbp export` (static site, fetch-shim mocks, demo state, `--base`), scenarios with a presenter overlay, `shot --scenario`, `examples/showcase/`. Design: section 11.
- **Acceptance:** the export of `examples/showcase` served by a plain static server below `/typo3-backend-playground/` runs the whole scenario on 13 and 14 with a clean console; state survives module switches; Reset restores the start; next/prev/deep link per step work; `shot --scenario` PNGs for 13 + 14; `port-check` clean on all recipes and the showcase.
- **Depends on:** phase 4 (frame), phase 6.
- `[as-built]` Done on `feat/p7-click-dummies` as designed in section 11, with these findings:
  - `~labels/<domain>` resolves to a URL without `.js`, which only a server answers as JavaScript. The export adds one import map entry per label domain that points to the `.js` file (an exact entry beats the `~labels/` prefix).
  - Core's Persistent storage can load the user settings with a **synchronous** `XMLHttpRequest` (`loadFromServer()`, seen on deep-link reloads), which a fetch shim can't answer. The export writes `{}` as a file at that route, which is what `serve` answers.
  - A TYPO3 14 modal is a modal `<dialog>`: everything outside it is inert, popovers included (checked in Chromium). The presenter moves into the open dialog while there is one, so its buttons stay usable.
  - Core's page tree selects a node only for `click` events with `detail` 1; tour clicks are dispatched as such. Expand state comes from local storage, not from `expanded` in the node data, so the showcase tour reveals nodes with the tree search instead of toggles.
  - Card deviations: no `--frame` flag (an export always has the frame), no GIF/MP4. Reset without a tour reloads the current module, with a tour step 1.
  - Evidence: `tests/unit/export.test.ts` (URLs below the base, file list without PHP/xlf/templates/page JSON, label entries, scenario validation, browser module collection), `tests/unit/project.test.ts` (demo state in `serve`), `port-check` clean on the showcase, `tests/e2e/export/showcase.test.ts` (export below `/typo3-backend-playground/` served by the plain static server: whole tour, deep link + back + keys, state across module switches and reloads, Reset; 13 and 14, clean console). Also run once by hand from `python3 -m http.server` with the built CLI: all 7 steps ready on 13 and 14, no console error or failed request.

### Phase 8: README and project website (build only)
- README for GitHub (pitch, screenshots per use case, quick start, how it works, versions, limits); screenshots generated by `npm run docs:shots` into `docs/assets/`; website in `site/` with the showcase as live demo for 13 and 14; `pages.yml` builds the Pages artifact, deploy switched off (`vars.PAGES_ENABLED`).
- **Acceptance:** every README command runs against the built CLI; the site built and served below `/typo3-backend-playground/` passes a Playwright click-through on 13 and 14 (landing, links, tour) with a clean console; actionlint clean; nothing public.
- `[as-built]` Done on `feat/p8-readme-site`:
  - `npm run site` (`scripts/site.ts`) = `site/` + `docs/assets/` + one `tbp export` of the showcase with both majors below `demo/`. `demo/v13/` and `demo/v14/` are redirect pages to `demo/<major>/typo3/?tour=plan-an-event`, not two exports: one export already holds both versions, and two would duplicate `_playground/` and nest the backend one level deeper (`demo/v13/13/typo3/`). The URLs the card asks for exist; only the layout behind them differs.
  - Plain HTML/CSS, no generator: the landing page needs no templating because every URL in it is relative to the site root. Colors after the 14 backend (dark purple, TYPO3 orange); no core CSS loaded on the landing page.
  - `pages.yml` builds with `SITE_BASE` (variable, default `/<repo>/`) and uploads with `include-hidden-files` for `.nojekyll` (branch-based Pages of hosting option b run Jekyll). Hosting options documented in `docs/maintaining.md` ("Website").
  - `tests/e2e/site/` runs in `test:recipes:<major>` (CI), per synced major: landing images and every local link answer 200, `demo/v<major>/` reaches tour step 7 without a console error.
  - `port-test-real-v14.png` comes from the port test's real TYPO3 screenshot; `docs:shots` refreshes it only with `--port-test` or a port test run before.
  - No GIF: PNGs only (as in phase 7).

### Phase 9: pre-1.0 hardening (G2, port-trial findings, color scheme)
- G2 green or a documented minimum tag per major that `sync` enforces; every tool or doc defect of the fresh-agent port trial fixed; a `colorScheme` setting for `serve`/`export` and `shot --color-scheme`; a "v15 readiness" section (12) without adding 15 to the bundled majors.
- **Acceptance:** G2 matrix below green from the minimum; check, e2e, smoke and port test green; exact-head CI green.
- `[as-built]` Done on `feat/p9-hardening`:
  - **G2** (section 9, "G2 results P9"): shells and the recorded frame list the modules of the pinned patch. The adapter now keeps only head modules the synced tag ships (`shipsModule()`: import map + file), and the frame drops recorded `<script src>` files and item-handler instructions the tag lacks. The smoke keys the wizard's label source and presence on `manifest.features` (`virtualLabels`, new `multiStepWizard`), not on the major. The license gate maps the old `Contrib/` names (`interact`, `mark`, `tablesort.*`) and skips `@ckeditor/*` (`notShipped` entries ending in `*` match by prefix). Minimum tags: **13.4.20** and **14.0.0** (`minimumTags` in `src/sync/config.ts`); `sync` refuses older tags and tags of another major before cloning. Below 13.4.20 the gaps are core's, not the shim's: 13.4.19 lacks `DropDownButton::setDisabled()` (the contract fixture's docheader fails), 13.4.0–13.4.18 `user-pass-login.ts` throws on import outside the login page (fixed in 13.4.19, core `2059694f52`), 13.4.0–13.4.9 `icons.ts` fetches an `icons_cache` route (removed in 13.4.10, `c416a5dcbe`), and 13.4.0 no longer installs with the current `doctrine/dbal` (`typo3 setup` fails in `SQLitePlatform`). The snapshot fixture now requires `^14.0` instead of `^14.3`, so 14.0 to 14.2 can be recorded.
  - A tag in a slot needs its own catalog: 14.0.0 assets with the 14.3.11 frame recording fail (14.0's `navigation-container.js` expects other scaffold markup, and the recorded toolbar imports `bookmark-store.js`, which 14.0 doesn't have); with a 14.0.0 recording the frame check passes. The smoke prints `catalog recorded from <tag>` when the two differ. The sync bot already records the catalog with every pin change (phase 3).
  - The smoke's modal check waited for nothing between `Modal.confirm()` and the OK click; on 13 a click during Bootstrap's show transition is ignored (`hide()` returns while `_isTransitioning`), which left the modal open about 1 run in 5. It now waits for `typo3-modal-shown`. The smoke page is the module recipe, so TYPO3 `main` (no `MultiStepWizard`) passes the smoke.
  - **Port-trial findings** (`~/research/2026-11-tbp-port-trial.md`): F1 the package ships `docs/assets`, `docs/maintaining.md` and `docs/port-trial.md`; README links to `PLAN.md` and `pages.yml` are absolute. F2 the repository `AGENTS.md` (with the maintainer section) is no longer in `files`; the agent rules ship as `recipes/_project/guide.md`, which `tbp new` writes into every project. F3 `shot --fill <sel>=<value>` (also `<select>`) and `--check <sel>`; `--click`, `--fill`, `--check` and `--wait` run in command-line order and `--wait` may repeat. F4 + F5 guide/skill: per-step validation pattern (keep `forceSelection`, lock/unlock in slide callbacks, `.has-error`), verified on 13 and 14 with `shot --fill`, and 13's late first slide callback (wait for a marker the callback sets). F6 native `type="date"` documented as the proven choice. F7 the wizard recipe and the showcase write `TYPO3.lang` keys literally, and `port-check` warns on computed keys (rule `labels`, seeded test). F8 the showcase is named as the starting point for wizards with inputs (README, guide, skill). F9 `tbp new` prints the module URL and says that labels keep the recipe's wording. F10 local installs: `npx tbp` (README, guide, skill). Rejected: F11 (`tbp verify` against a real backend is a feature, not a defect; a candidate after 1.0), F12 and F13 (harness and operator errors of the trial agent).
  - **Color scheme**: TYPO3 13.4 and 14.3 both have it (`ColorScheme` enum, `uc['colorScheme']`, `PageRenderer` writes `data-color-scheme` unless `auto`; `backend.css` uses `light-dark()` with `color-scheme: light dark`). `playground.json` `"colorScheme"` (`auto` default, `light`, `dark`) sets the attribute on module pages and on the recorded frame's `<html>`; exports inherit it. `shot --color-scheme light,dark` (also with `--scenario`) renders once per scheme through a config override (`new Project(root, { colorScheme })`), emulates `prefers-color-scheme` for the same value and adds `-<scheme>` to the file names. Not done: the frame's user-menu scheme switch still posts to a core route that answers 501.
  - R1 (section 9): 4.1 MB tarball, 17.9 MB unpacked, 3172 files.

### Phase 10: recipe `wizard-form` (Maik's original use case)
- A new interaction that core has no component for: modal + multi-step wizard + inputs, per-step client validation with core styles, summary, AJAX create into the demo state, notification, list update; PHP stub validating the same fields; port test; guide/skill walkthrough "build a new interaction".
- **Acceptance:** recipe e2e (fill, invalid → blocked, valid → next, finish, row appears) on 13 and 14; port test installs it unchanged in real 13.4 and 14.3 and runs the same flow; `shot` PNGs light + dark.
- `[as-built]` Done on `feat/p10-wizard-form`:
  - Recipe `wizard-form` (ext key `wizard_form_demo`, module `web_wizardformdemo`, no page tree): docheader `LinkButton` (page JSON + `EventController`) → `MultiStepWizard` with details (text `maxlength` 100, native `type="date"`), options (select with an empty "Choose" option, switch) and summary. Each slide callback assigns `oninput`/`onchange` and locks/unlocks "Next" (`forceSelection` kept true, set explicitly per open); errors (`.has-error` on `.form-group`, `.is-invalid`, `aria-invalid`, a `.form-text` message from `components/input/additional-text`) show only once a field was changed, so a fresh step isn't red. `data-ready` on each field marks that its step listens (13's late first callback). The list is a plain table filled from the route `wizard_form_demo_list` (`event-list.js`, only the newest response renders); after a create the wizard reloads it, so the new row proves the create route wrote the state. No custom CSS.
  - Server side: mock `wizard_form_demo_create.mjs` and `EventAjaxController::createAction()` apply the same rules (title 1–100 characters after trim, a real `Y-m-d` date, a known category) and answer 400 `{"success": false, "errors": [<field>, …]}`; the JS maps the field names to labels in an error notification. The PHP stub stores the events in `TYPO3\CMS\Core\Registry` (default = the mock's `state.json` events), so the real flow works without a table.
  - `tests/e2e/recipes/flows.ts` `wizard-form`: untouched step has no errors and "Next" locked; a cleared title is marked and stays locked; missing date stays locked; category required; back to step 1 and forward keeps the values valid; summary text; notification; third row from the list route; a direct POST with invalid data (`page.request`, so the console stays clean) gets the 400 with all three fields. Runs standalone and in the frame on 13 and 14, and in `npm run port-test` against real 13.4.39 and 14.3.11 (PHP validation and registry proven there). Red check: with `forceSelection = false` and no `lockNextStep()` the e2e fails.
  - Showcase: decided against a second wizard in the tour (the showcase wizard is already this interaction with a page tree). Its wizard now validates step 1 (title, date) the same way and the tour waits for `#event-planner-title[data-ready]`. That exposed a presenter defect: a tour `fill` left the focus in the field, so → / ← / h were swallowed on that step (seen on 13, where the fill now waits for the late slide callback); `fill` now blurs the field, covered by the existing export e2e (red before, green after).
  - Guide/skill: section "Build a new interaction" (catalog → core component → compose from the closest recipe → validate twice → `shot` every state → `port-check`); wizard gotchas point at the recipe. AGENTS.md is write-guarded: its copy of the guide change is `AGENTS.draft.md` for FRIDAY.

### Phase 5 (after 1.0, D2): FormEngine (custom element + edit-form mockups)
- Recipe `formengine-element`; edit-form compose (5.3); FormEngine JS initialization on composed forms.
- **Acceptance:** the custom element recipe shows its field in a recorded field row with working JS, and the submit panel shows the posted value on 13 and 14; compose renders a 6-field TCA (input, textarea, check, select single, datetime, link) with nearest-match notices; with G3 green, FormEngine validation marks a required empty field and its tab.
- `[as-built]` **P11** (branch `feat/p11-formengine`): G3 proven on both majors (9, "G3 results"), so the full path shipped: `record/edit` compose with `form-engine.js` (5.3 as-built), `be:link.newRecord`, `shot '/record/edit?…'`, and the recipe `formengine-element` (star rating `renderType`, `AbstractFormElement` subclass, `nodeRegistry`, own table TCA). Its e2e (standalone and framed, 13 and 14) leaves the required title empty (save blocked, alert, field marked), rates 4 stars, saves and finds the stored value in the reloaded form; the port test runs the same flow in real TYPO3 13.4.39 and 14.3.11 with DataHandler.
- **Depends on:** G3, 1.0. **Fallback:** static markup only, plus the custom element's own JS; `AGENTS.md` says FormEngine JS isn't initialized.

### Phase 12: final pre-1.0 review (no release)
- Fresh critical review of the whole repo against this plan: simplicity, serve/export duplication, CLI UX, security (bind address, path traversal, Fluid-lite escaping, export contents), 13/14 correctness, docs accuracy, package contents and licenses. Fixes land in the same PR; the ranked findings and a "Ready for 1.0?" checklist for Maik are in the PR body. No version bump, tag or publish.
- `[as-built]` (branch `chore/p12-final-review`):
  - Fixed: `f:if` `then`/`else` and the infobox `message` were not escaped (real Fluid 13/14 escapes them); `IconSize`-unknown icon sizes were reflected unescaped by the icons route, `core:icon` and exports (now an error, like `IconSize::from()`); a malformed URL crashed `export --serve` and gave 500 in `serve` (now 400); the `serve` index page didn't escape the project name.
  - Simplified: one browser-safe `decodeBody()` (`src/server/mock-response.ts`) for `serve` and exports (the export threw on a malformed form, serve kept it as text); helpers used only in their own module are no longer exported; `dist/sync` is not packed.
  - CLI: `--help`/`-h` after any command; unknown commands and options exit 2 with a short hint instead of the full help or a bare parse error.
  - Docs: every command in README, guide, skill and `docs/port-trial.md` was run (`tbp new` for all six recipes, serve, `--frame`, `record/edit`, shot with every flag, scenario, port-check, smoke, catalog, export below a sub-path). Fixed: README recipe list, the skill's wizard flow, module ids of keys with underscores, the outdated "FormEngine isn't supported" gap.
  - Checked and kept: `serve` binds 127.0.0.1 by default; static/asset routes stay below their roots; exports contain no host paths (byte scan of a two-version export); `scriptJson` escapes `</script>`; R1 4.3 MB tarball, 19.9 MB unpacked, 4013 files.

---

## 9. Spike gates

Proven = evidence exists today. No phase starts work that depends on an unproven gate without first running its proof.

| Gate | Must prove | Status | Minimal proof | Fallback | Needed by |
|---|---|---|---|---|---|
| **G1** sync + smoke | the build from a pinned tag produces a working `dist/typo3/vNN` for 13 and 14; smoke passes headless | **manually proven** (brief spike: import-all + wizard/modal/notification/icons on 13.4.39 and 14.3.11); `[as-built]` `tbp smoke` green locally on both (P1b); CI automation open | `npm run sync 13 && npm run sync 14 && tbp smoke` locally, then in CI | pin the last good tag per major; publish blocked | P1 (manual), P2 (CI) |
| **G2** shim stable across minors | smoke green on 13.4.0, 13.4.20, 14.0.0, 14.2.0 (`~labels/` boundary) and `main` | open; `[as-built]` **red** (P2 local run, see "G2 results" below): 13.4.20 passes, 13.4.0, 14.0.0, 14.2.0 and `main` fail; `[as-built]` P9 **green from the minimum tags 13.4.20 and 14.0.0** (enforced by `sync`), `main` green too (see "G2 results P9") | `sync.yml` with manual `tag` input, smoke only | per-feature adapter switches (already the design); worst case a minor-specific branch inside the adapter | P2 |
| **G3** FormEngine runtime | `form-engine.js` initialized on recorded edit-form markup: validation, tabs, field change events, without PHP; list the minimum stub routes | open (imports only, brief §2); `[as-built]` **proven** (P11) on 13.4.39 and 14.3.11: recorded `record_edit` markup + `form-engine.js` without PHP validates a required field (field and tab marked), switches tabs, fires change events and posts the form (see "G3 results") | a composed form with one required input + one tab; trigger validation | static markup + the custom element's own JS only | P5 (after 1.0); `[as-built]` done in P11 |
| **G4** snapshot pipeline | TYPO3 + styleguide + Playwright on GitHub Actions in ≤ 15 min per version; two runs diff-clean | open (never run; no PHP on this host); `[as-built]` **proven** (P3): locally (Docker) 13 and 14 take about 50 s each and two fresh runs give a byte-identical catalog; on GitHub Actions the jobs take 1:22 / 1:09 min and record the same bytes | the job for 14 only, run twice | hand-curated fragments for the ~15 most common fields and the frame, committed once per minor | P3 |
| **G5** port | a fresh agent ports recipes 1+2 (`wizard`, `module`; `[as-built]` was 1+4, D2 moves recipe 4 after 1.0) into real TYPO3 13/14 without template/JS edits | `[as-built]` lite done for `wizard` (P1a) and `module` (P1b): installed unchanged into DDEV 13.4 + 14.3 by the implementer, not a fresh agent. P6: **automated part proven** (`npm run port-test`, all four recipes, 13.4.39 + 14.3.11: installed unchanged, module DOM equals the playground, flows pass with a clean console); **fresh-agent part open**, procedure in `docs/port-trial.md` | P1a manual (wizard), P6 automated | improve `PORTING.md`/`port-check`; generators for repeated gaps | P1a (lite), P6 |
| **G6** shell parity | module layout, docheader and icon templates equal real output per version | open; `[as-built]` **proven** (P3): contract tests on the recorded fixture module, 13 and 14 | contract test against `fixture_ext` recordings | use recorded docheader HTML per button combination instead of templates | P3 |
| **G7** legal | Contrib license list complete and allowed; Open Sans OFL (@14: verified via `theme_camino/…/open-sans-LICENSE`); Source Sans license @13; GPL notice for prototypes. Trademark: **settled by Maik** (name accepted) | `[as-built]` **proven** (phase 2): the sync fails on a non-allow-listed license (2.5, seeded with WTFPL); every bundled library @13.4.39 and @14.3.11 is allowed; Source Sans @13 is OFL-1.1 (Adobe) and its text is in the notices; the GPL note for prototypes (1.4) is still open; `[as-built]` P6: the README's license section has it | sync fails on unknown license; read SourceSans license | drop the fonts → system font stack | P2 |
| **G8** frame live (new) | core frame JS works with playground markup + JSON | **proven** for menu → router → iframe, page tree with mock JSON, wizard from iframe in top frame, 13.4.39 + 14.3.11, clean console (`spikes/frame/`). **Open:** the recorded real scaffold (topbar/toolbar markup) with the same JS; deep-link reload + back/forward; switching between modules with and without a navigation component. `[review]` **Re-run by the reviewer at 1400×800:** on @14 the page tree is **not mounted on initial load** of the start module `web_spike` (whose `navigationComponentId` is the page tree); it only appears after a menu click. @13 mounts it on load. The `modulegroup-web` group icon also renders as the `?` placeholder on @14 although the identifier is in `icons.json`. Both are probably spike gaps (initial `typo3-module-load` handling, icon AJAX mock), but the deep-link acceptance of phase 4 depends on the first one, so it's an open G8 item, not "proven". | add a recorded scaffold to the spike in P3; Playwright test for deep link/back **and initial navigation mount on @14** | hand-written scaffold (the spike version) + simplified toolbar | P4 |
| **G9** Fluid-lite parity (new) | recipe templates render the same in Fluid-lite and real Fluid (normalized DOM) | `[as-built]` **manually proven for the `wizard` (P1a) and `module` (P1b, incl. docheader buttons and flash messages) recipes**: real 13.4 and 14.3 (DDEV) vs playground, normalized page body identical; no template edits | P1a: manual in DDEV; P3+: automated in the snapshot job | narrow the subset to layout/section/translate/icon and write sample data literally in templates | P1a |
| **G10** PHP config evaluator (new) | `php-parser` reads core `JavaScriptModules.php` @13/@14 and recipe `Modules.php`/`AjaxRoutes.php`/TCA; license OK | **proven** (phase 0). `npm run g10 -- <checkout>…` evaluates every core `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php`: 26 + 24 + 8 files @13, 25 + 23 + 8 files @14, zero failures. Unit tests pin parity with the spike regex (phase 0 acceptance) and the literal rules (3.6). **`php-parser` 3.7.0** (glayzzle): BSD-3-Clause (allowed, ships its `LICENSE` in the package), zero runtime dependencies, maintained (6 releases in 2026, last 3.7.0 on 2026-06-10, last push 2026-10-30, 35 open issues). PHP syntax: everything from 8.0 to 8.4 that was tested parses with `version: '8.4'` (named args, match, nullsafe, attributes, promotion, enums, first-class callables, readonly classes, DNF types, typed class constants, property hooks, asymmetric visibility, `new` without parentheses); the 8.5 pipe operator does not (`tests/unit/php-parser-coverage.test.ts` records it). Config files don't need 8.5 syntax; if one uses it, the evaluator reports a parse error with the file name. TCA (phase 5) is still unproven; `[as-built]` P11 evaluates the TCA files of the fixture and the `formengine-element` recipe (literal arrays, `::class`). | unit test in P0 | the spike's regex parser + a "canonical form" port-check rule (not needed) | P0 |
| **G11** core module replay (new, phase 13) | every navigable core module of a full instance (32 sysexts) and a page × module matrix run from recorded responses alone, with the real core JS: each step opens what it asked for, adds no console error or failed request over the real backend, no extra spinner, module iframe within 1 % pixels of the real one | **proven for original URLs** (`spikes/g11/`, 13.4.40 + 14.3.12, 2026-11-19): screens 77/77 and 80/80, in-module links 88/88 and 155/155, page tree clicks 8/8 and 8/8 (each must load the clicked node's `id`), every valid step within 1 % pixels; 5 and 10 steps excluded because they don't open in the real backend either (Install Tool, redirects). `[review]` The first run's 85/86 and 89/90 were overstated (menu groups counted, v13 list matrix never opened, an `ERR_ABORTED` filter hid unanswered clipboard POSTs, HAR dedupe kept an aborted response); fixed and re-run. `[review]` Tree clicks passed on any `id` and link probes followed docs.typo3.org links into an error frame; fixed and re-run. | record + store replay with misses failing | level A only (no link probes, no page matrix) | P13 |
| **G12** static replay (new, phase 13) | the replay store, normalized into the playground's URL space, answers the same walk from **files on a static host below a sub-path** (`python3 -m http.server`, GitHub Pages), where query strings don't select files: Service Worker maps `(method, path, normalized query)` to a file, iframe navigations included, first visit included | **proven, dispatcher wins** (`spikes/g12/`, 2026-11-20): page, list, file list, a cold deep link and 4 tree clicks × 2 modules from files under `/demo/`, Chromium/WebKit/Firefox × `static-server.ts`/`python3 -m http.server`; the bootstrap dispatcher has no host error in any combination, top window or same-origin iframe, both majors; the worker loses one step in same-origin WebKit/Firefox; module iframes within 1 % of the real backend (14: 96/96, 13: all same-origin/top screens). Cross-origin embedding fails on 13 (`top.TYPO3`): the homepage embeds on its own origin (D13-5). 2 icon requests missing from the 14 recording go to P13a | path-encoded URLs for the menu and tree only (no in-module links: core builds those at runtime) | P13 |
| **R1** size | tarball ≤ 6 MB, unpacked ≤ 30 MB | estimated (section 1.1); `[as-built]` P1a measured (`npm pack --dry-run`, no catalog yet): **3.4 MB tarball, 15.4 MB unpacked, 2763 files**; `dist/typo3/v14` 7.8 MB + `v13` 6.7 MB unpacked, of which TS sources 3.1 + 2.5 MB; P2 on the phase 2 head: **3.4 MB tarball, 15.5 MB unpacked, 2805 files**, within budget (see "R1 results" below); P3 with the catalog: **3.5 MB tarball, 17.1 MB unpacked, 3108 files**; P9 with `docs/assets` and the maintainer docs (0.6 MB): **4.1 MB tarball (4,143,357 B), 17.9 MB unpacked, 3172 files**; P11 with `catalog/vNN/formengine/` (2.0 MB unpacked per major): **4.3 MB tarball, 19.9 MB unpacked, 4017 files** | `npm pack --dry-run` in P2 | `[review]` TS sources for all sysexts stay in (Maik's decision: TS sources ship in the package). If the budget is exceeded, first prune compiled assets (prune list, 2.2) and the catalog (e.g. FormEngine fragments for rarely used types), then raise the budget with a measured number. The old fallback (core+backend sources only, rest behind a sync flag) contradicted that decision. | P2 |

#### G2 results (`[as-built]` P9, local run 2026-11-17)

Run the way the sync bot builds a tag: the major's pin in `typo3-versions.json` set to the tag (uncommitted), `npm run sync <major>`, `npm run snapshot -- <major> --docker` (catalog of the **same** tag) and `node src/cli/index.ts smoke --typo3 <major>`; then pins and catalog restored. `main` can't be recorded (PHP 8.5), so it ran with `npm run sync -- 14 --ref main` and the 14.3.11 catalog. Script and logs: `~/.hermes/profiles/coder/cache/scratch/p9/g2-full.sh`, `…/g2-logs/` (scratch, pruned after a day).

| TYPO3 | Slot | Result | Duration (sync + snapshot + smoke) | Notes |
|---|---|---|---|---|
| 13.4.0 | 13 | **refused** by `sync` (below the minimum) | – | before the minimum was enforced: `user-pass-login.js` import throws, `icons_cache` fetch of `undefined`, frame doesn't settle; the snapshot can't install it (`typo3 setup` fails in `SQLitePlatform::typeRequiresCommentHint()` with the current `doctrine/dbal`) |
| 13.4.18 | 13 | below the minimum | 65 s | smoke: `user-pass-login.js` (fixed in 13.4.19); snapshot: fixture module HTTP 500 |
| 13.4.19 | 13 | below the minimum | 66 s | smoke **pass**; snapshot: `Call to undefined method DropDownButton::setDisabled()` in the contract fixture (added in 13.4.20) |
| **13.4.20** | 13 | **pass** | 63 s | all 7 checks, own recording |
| **13.4.39** (pin) | 13 | **pass** | – | committed catalog |
| **14.0.0** | 14 | **pass** | 68 s | own recording; wizard labels from `TYPO3.lang` (no `~labels/`); with the 14.3.11 recording the frame check fails (see phase 9) |
| **14.2.0** | 14 | **pass** | 71 s | own recording; wizard labels from `~labels/core.wizard` |
| **14.3.11** (pin) | 14 | **pass** | – | committed catalog |
| `main` (`bac214c`, 15.0.0-dev) | 14 | **pass** | 13 s (sync + smoke) | import-all 324 of 325; wizard check skipped (`manifest.features.multiStepWizard: false`); frame green on the 14.3.11 recording |

**G2 verdict: green from 13.4.20 and 14.0.0.** `sync` refuses older tags (`minimumTags`). The P2 fallback items 1–4 below are done: head modules filtered by the synced tag (1), labels by `manifest.features.virtualLabels` (2), the 13.4.0 issues are below the minimum instead of per-minor exceptions (3), and the wizard is feature-detected (4).

#### G2 results (`[as-built]` P2, local run 2026-11-17)

Run locally, not in CI: `sync.yml` didn't exist yet at the time. `tbp smoke` then existed only on `feat/p1b-module-smoke-portcheck` (PR #3, draft, head `955479f`; merged since), not on `origin/main` (`b5910e3`). The matrix therefore ran in a detached worktree of that branch. The version comes from the repo's own mechanism: the major's pin in `typo3-versions.json` is set to the ref (uncommitted), then `npm run sync <major>` does the sparse partial clone into `.cache/` and `tbp smoke --typo3 <major>` runs. `main` goes into the `14` slot. `sync()` refuses a `.git` checkout that isn't exactly on the pinned tag, so `main` was cloned with the same sparse partial clone and synced from a `.git`-less copy via `--source`. Duration is wall clock for sync (including the fresh clone) plus smoke. Host: node v26.12.1, Playwright Chromium 1254. Raw logs: `/tmp/p2-g2-logs/`.

Command per tag (worktree root, after setting `typo3-versions.json["<major>"] = "<tag>"`, see `/tmp/p2-g2-logs/pin.mjs`): `npm run sync <major> && node src/cli/index.ts smoke --typo3 <major>`. The full script is `/tmp/p2-g2-logs/run-g2.sh <major> <ref>`.

| TYPO3 | Slot | Result | Duration (sync + smoke) | Failing steps | Error excerpt | Cause |
|---|---|---|---|---|---|---|
| 13.4.0 | 13 | **FAIL** | 20 s (4 + 16) | import-all, MultiStepWizard, console | `@typo3/backend/user-pass-login.js: TypeError: Cannot read properties of null (reading 'value')` · `MultiStepWizard: locator.waitFor: Timeout 10000ms exceeded.` · `404 …/backend/JavaScript/key-bindings.js` · `uncaught: Top level did not respond with a promise.` · `404 /13/typo3/module/web/undefined` | (1) `shell/v13.ts` `headModules` lists `key-bindings.js`, which only exists from 13.4.x (present in .20, absent in .0). The 404 aborts the single `<script type="module">`, so `java-script-module-import-event-handler.js` never runs, `topLevelModuleImport()` rejects, and the progress tracker is missing. (2) 13.4.0 `user-pass-login.ts` has no null guard for the login form. (3) 13.4.0 `icons.ts` fetches `TYPO3.settings.ajaxUrls.icons_cache`, which the playground doesn't set, so the URL becomes `undefined`. Icons still render. |
| 13.4.20 | 13 | **pass** | 14 s (3 + 11) | – | `265 of 266 modules, 1 allowed failure`; wizard `"Next" from TYPO3.lang`; console clean | – |
| 14.0.0 | 14 | **FAIL** | 20 s (4 + 16) | MultiStepWizard, console | `MultiStepWizard: locator.waitFor: Timeout 10000ms exceeded.` · 404 `dropdown.js`, `module-docheader.js`, `viewport/content-navigation-toggle.js` · `uncaught: Top level did not respond with a promise.` | (1) `shell/v14.ts` `headModules` is the 14.3 list; all three are missing in 14.0, with the same import-handler knock-on as above. (2) Masked by (1): with head modules filtered, the check still fails with `Failed to resolve module specifier '~labels/core.wizard'`. The smoke picks the label source by `major >= 14` instead of `manifest.features.virtualLabels`, and 14.0 has no `VIRTUAL:labels/`. |
| 14.2.0 | 14 | **FAIL** | 19 s (4 + 15) | MultiStepWizard, console | `MultiStepWizard: locator.waitFor: Timeout 10000ms exceeded.` · 404 `…/backend/JavaScript/module-docheader.js` · `uncaught: Top level did not respond with a promise.` | `module-docheader.js` was added after 14.2.0. Same head-module knock-on. With head modules filtered, the run is **all green**, including `~labels/core.wizard`. |
| main (`11d16ac`, 15.0.0-dev, 2026-11-16) | 14 | **FAIL** | 9 s (4 + 5) | MultiStepWizard, console | `TypeError: Failed to fetch dynamically imported module: …/backend/JavaScript/multi-step-wizard.js` · 404 for the same file | `@typo3/backend/multi-step-wizard.js` and `TYPO3.MultiStepWizard` are **removed in 15.0** with no replacement (`Breaking-109998-RemovedJQuery.rst`: "removed without a prior deprecation phase … no direct replacement"). import-all is green (324/325). |

Control runs on the current pins: 13.4.39 **pass** (14 s), 14.3.11 **pass** (13 s). Environment and harness are fine.

What-if (`whatif-headmodules-filtered.log`, a diagnostic patch that is reverted and not proposed as-is): with head modules filtered to files present in the synced tag, 14.2.0 goes green; 13.4.0 keeps the `user-pass-login` and `icons_cache` failures; 14.0.0 keeps the `~labels` failure; main keeps the MultiStepWizard failure.

**G2 verdict: red.** The shim isn't stable across minors yet. Fallback actions, all within the existing "per-feature adapter switches" design:
1. **Will bite:** make `headModules` minor-aware. Derive the list from the synced tag (filter to modules present in `dist/typo3/vNN`, or record it in the manifest) instead of hard-coding the latest minor. One missing head module kills every module script on the page.
2. **Will bite:** in the smoke wizard check, read labels via `manifest.features.virtualLabels`, not `major >= 14` (14.0/14.1 have no `~labels/`).
3. Per-minor `allowedImportFailures`, or a feature switch for `user-pass-login.js` on 13.4.0 (and older 13.4.x, untested); set `ajaxUrls.icons_cache` for minors whose `icons.ts` reads it.
4. **main/v15:** out of scope for 13+14, but a heads-up for the wizard recipe and the AGENTS "Wizard gotchas": `MultiStepWizard` has no v15 counterpart. The smoke's runtime set and the wizard recipe need a v15 decision before a v15 slot exists. Until then `nightly-main.yml` has no schedule and runs only on `workflow_dispatch`.

#### G3 results (`[as-built]` P11, local run 2026-11-17)

Spike: `spikes/g3/` (README there). A styleguide instance per version (`Instance`, Docker) gave the raw `record_edit` documents of `tx_styleguide_required`, `_elements_basic` and `_elements_select` and the behavior of the real form. The playground then served the recorded `<body>` on a module page's head (core CSS, import map, `TYPO3.settings`, head modules) plus what `FormResultCompiler`/`FormResultHandler` add: `TYPO3.settings.FormEngine.formName = 'editform'`, `DateConfiguration` (14) / `DateTimePicker.DateFormat` (13), the `FormEngine.*` label array (13; 14 reads `~labels/core.core`) and the recorded `java-script-item-handler.js` instructions (`@typo3/backend/form-engine.js` `initialize`, element modules).

| Check (`tx_styleguide_required`, 15 tabs) | 13.4.39 | 14.3.11 |
|---|---|---|
| `TYPO3.FormEngine` initialized, no page error | works | works |
| tabs switch | works | works |
| a cleared required input gets `.has-error`, its tab's `.nav-item` `has-validation-error` (same as the real backend) | works | works |
| `change` on the form, `t3-formengine-postfieldvalidation`, hidden `data[…]` field updated | works | works |
| Save while invalid: core alert, no request | works (needs the 13 label array) | works |
| Save while valid: multipart POST of every `data[…]` field, `doSave=1` | works | works |

**Verdict: works on 13 and 14**, with three things the playground must supply (workarounds, not core changes): the FormEngine settings and labels above, the edit form's JavaScript instructions in a `java-script-item-handler.js` script (the playground emits them like `PageRenderer`), and an answer for `POST record/edit`. **Minimum stub routes:** `record_edit` (GET form, POST save) only; `icons` exists. Not needed for input/text/check/select single/datetime/link: `record_tree_data` (select tree), `codeeditor_*` (t3editor; 501 makes 13 log two page errors on `_elements_basic`), `link_browser`/`wizard_element_browser` (only on click), `record_inline_*` (inline). Those stay 501, and compose doesn't offer their types.

#### R1 results (`[as-built]` P2)

`npm pack --dry-run` on `origin/main` `b5910e3` after `npm run sync 13 14` (pins 13.4.39 / 14.3.11, no `catalog/` yet): **3.4 MB tarball (3,380,426 B) / 6 MB budget (56 %), 15.4 MB unpacked (15,369,455 B) / 30 MB budget (51 %), 2763 files**. Within budget, and identical to the P1a measurement. Large contributors (unpacked): TS sources 5.92 MB (v14 3.27 + v13 2.65, 38 %); compiled `backend/JavaScript` 3.50 MB (v14 1.87 + v13 1.63), of which `Contrib/` totals 3.54 MB across all sysexts (e.g. `css-tree.js` 0.19 MB, `@codemirror/view.js` 0.19 MB per major); `core/JavaScript` 1.84 MB; `core/Icons` (sprites + `icons.json`) 1.70 MB; `backend/Css/backend.css` 0.55 + 0.50 MB; fonts 0.46 MB. Per major: `dist/typo3/v14` 8.15 MB, `v13` 7.05 MB. CLI, recipes and docs: 0.17 MB. Headroom for the catalog: about 2.6 MB packed / 14.6 MB unpacked.

Re-measured on the phase 2 head `7cb54fb` (`feat/p2-ci-sync-release`, after `npm run sync 13 14`, same pins, `prepack` builds `dist/`): **3.4 MB tarball (3,411,322 B) / 6 MB budget (57 %), 15.5 MB unpacked (15,503,882 B) / 30 MB budget (52 %), 2805 files**. Compared with `b5910e3` (P1a) there are 42 more files (+31 kB packed, +134 kB unpacked) and none fewer: the `module` (P1b) and `ajax-action` recipes, the two `THIRD-PARTY-NOTICES.md` (2.5) and new CLI, port-check, shell and sync modules; `dist/typo3/v14` 8.16 MB, `v13` 7.06 MB. **R1 verdict: within budget.**

Verified while planning (no longer open): `nodeRegistry` keys `nodeName`/`priority`/`class` (brief UNVERIFIED item); styleguide version alignment with core; `addInlineLanguageLabelFile` not deprecated in 14.3; `.html` templates still resolve in v14 (Fluid 5 fallback chain). Still unverified and not needed by any phase: why `backend.css` changed a lot between 13.4.5 and 13.4.10 (we always ship the latest patch, so it doesn't matter); quality of the archived `typo3-webcomponents` skill (only as inspiration for the skill outline).

---

## 10. Trade-offs, rejected alternatives, open questions

### Trade-offs taken
- **Both majors in one tarball** (≈ 25 MB unpacked) buys side-by-side 13/14 shots and single-branch development, at the cost of a bigger install than needed for one major.
- **Recordings over templates** for everything PHP renders: honest markup, but it needs a PHP CI job and a normalizer. Hand-written shell templates exist only where they are contract-tested against recordings.
- **Fluid-lite with a hard whitelist:** templates port unchanged, at the cost of a small parser to maintain. Unsupported ViewHelpers are visible, never faked.
- **No pixel-diff tests:** screenshots are review artifacts; assertions are DOM + console. Less coverage of pure CSS regressions, but no flaky CI.

### Rejected
| Alternative | Why not |
|---|---|
| Branch per TYPO3 major + npm version = TYPO3 version (brief §6) | tool fixes can't ship between TYPO3 releases; cherry-picks across branches; two installs for 13+14 work |
| Two packages (tool + per-version asset package) | contradicts decision 4's "one package" spirit; lock-step version juggling for agents |
| Depend on `typo3-typescript-sources` | brief §1: lock-step publishing, no assets; we copy the TS from the same sparse clone instead |
| Building assets from TS | needs core's rollup/sass/grunt chain; the compiled output is committed upstream anyway |
| Vite/webpack dev server | prototypes must be plain ESM exactly as shipped; a bundler hides import-map mistakes |
| Full Fluid in Node / Nunjucks-style templates | full Fluid = re-implementing ViewHelper semantics; a foreign syntax = the port isn't "unchanged" |
| TCA → HTML generator (pure Node) | re-implements PHP element classes (39 @14); a nearest-match compose from recordings first (brief §9b) |
| Running core's `e2e-prepare` for snapshots | monorepo-only tooling; a Composer instance with Packagist splits is simpler and matches what extensions use |
| Live toolbar/live search/context menu | each needs several backend routes with real data; low value for prototyping |
| Pixel-perfect visual regression | font/antialiasing noise across runners |

### Open questions for Maik
`[as-built]` All answered on 2026-11-16, see "Decisions by Maik" at the top: Q1 → D4, Q2 → D1, Q3 → D5, Q4 and Q5 as listed there.

1. **Publishing gate:** may the sync bot publish TYPO3-patch releases automatically after green smoke + snapshot (as `typo3-typescript-sources` does), or should every publish wait for a GitHub environment approval by you? *Default if no answer: auto for bot patch syncs, manual approval for tool releases.*
2. **Versioning model:** OK with tool semver + both majors in one tarball (section 1.1) instead of the brief's per-major dist-tags? It's the one structural choice that's expensive to reverse after 1.0.
3. **Fluid-lite scope:** is the whitelist subset with loops/conditions (3.5) acceptable, or do you prefer the fallback (labels/icons/layout only, sample data written literally) to keep the parser even smaller?
4. **Repo and name reservation:** when should the GitHub repo `maikschneider/typo3-backend-playground` be created and the npm name reserved (both free per the brief's 2026-11-16 check)? Reserving means publishing a placeholder `0.0.0`, which needs your OK.
5. **Skill distribution:** ship the companion skill only inside the package, or also add it to your agent skill set / a public skills repo?

---

## 11. Click dummies and static export (phase 7)

### 11.1 Goals and non-goals

**Goal:** a click dummy that shows a backend workflow before it is built, for a pitch or the public. Viewers open a URL and click through a believable TYPO3 backend: no Node, no install, no PHP.

- `tbp export` writes a static site (frame, module pages, core assets, import map, mocks) that runs from any static HTTP host (GitHub Pages, Netlify, `python3 -m http.server`), also below a sub-path.
- Mocks can keep a small **demo state** in the browser, so a workflow can create something that later shows up elsewhere. A **Reset demo** action restores the start.
- **Scenarios** (guided tours): ordered steps with a short text and a highlight, shown by a presenter overlay that lives outside the TYPO3 markup. `tbp shot --scenario` turns a scenario into one PNG per step (slides).
- `examples/showcase/` is a complete click dummy that uses what the recipes teach.

**Non-goals:**
- `file://` (a folder opened from disk or a USB stick): browsers block ES modules there, and core is ES modules. The site needs an HTTP server; any static one works.
- Faking core behavior: no fake record lists, edit forms, live search, context menus or login. What core can't do without PHP stays a placeholder (4.2), exactly as in `tbp serve --frame`.
- Video/GIF output: PNG slides only (optional in the card, cut to keep phase 7 small).
- Hosting: phase 8 builds the site; nothing is deployed here.
- Standalone (frame-less) exports: a click dummy is about the backend, so an export always contains the frame. The card's `--frame` flag is therefore not needed `[as-built]` deviation.

### 11.2 Honesty

- The exported site runs the same compiled core CSS/JS, recorded frame and Fluid-lite pages as `tbp serve --frame`; the export only writes them to files. No core file is patched.
- Everything the playground adds lives outside the TYPO3 markup: one small script tag at the start of each `<head>` (`_playground/runtime.js`) and, in the top frame, one `<tbp-presenter>` element with its own shadow root (badge, Reset demo, tour). Prototype files (`packages/`) are never touched, so `port-check` and the port test stay valid.
- Exported sites show a small dismissible badge, "Prototype · sample data" by default (`playground.json` `"badge"`: text, or `false` to hide it). Core branding stays as shipped.
- Core's GPL `LICENSE.txt` and `THIRD-PARTY-NOTICES.md` are copied next to the core assets (`_t3/<major>/`).
- Not shipped: PHP (`Classes/`), templates, xlf, `playground/pages`, `PORTING.md`, core TypeScript sources. Shipped from the project: rendered pages, `Resources/Public`, label modules, mocks of declared routes, `state.json`, the page tree and the scenarios.

### 11.3 CLI

| Command | Does | Exit code |
|---|---|---|
| `export [--typo3 13,14] [--base /] [--out site] [--serve] [--port 8080]` | Writes the static site to `--out` (emptied first). `--base` is the URL path the site is served from (`/typo3-backend-playground/` on GitHub Pages). `--serve` serves `--out` below `--base` afterwards (a plain static server, for previews). | ≠0 on a render error |
| `shot --scenario <name> [--typo3 13,14] [--viewport 1400x900] [--out shots]` | Exports to a temp dir, serves it, runs the tour and writes `shots/<name>-v<major>-<nn>.png` per step | ≠0 on a console error, a failed request or a step that can't run |

### 11.4 Site layout and URLs

```
<out>/index.html                         links: backend and tours per version
<out>/_playground/runtime.js             fetch shim + frame redirect (classic script, first in every <head>)
<out>/_playground/lib/…                  ES modules: presenter, mock layer, shared playground code (11.6)
<out>/_playground/v<major>/core.json     data for core AJAX answers (icons, page tree, bookmarks, …)
<out>/_playground/mocks/<route>.json|.mjs, state.json, scenarios/<name>.json
<out>/_t3/<major>/public/…, labels/…     core assets, as served by tbp serve
<out>/_ext/<ext_key>/…                   Resources/Public of each extension
<out>/<major>/typo3/index.html           the frame (start module)
<out>/<major>/typo3/main/index.html      the frame for `?redirect=` deep links
<out>/<major>/typo3/state-tracker/index.html
<out>/<major>/typo3/module/<path>/index.html   every module page, core placeholders included
```

- **Pages are directories** (`…/module/web/demo/`): every static host serves `dir/index.html` for `dir/` without a redirect and keeps the query string, so `?id=` works. A page is rendered once; `id` is read in the browser, as the module JS would read it in TYPO3.
- **Base path:** every URL the playground generates is root-relative and starts with one of five prefixes (`/_t3/`, `/_ext/`, `/_playground/`, `/13/typo3`, `/14/typo3`), recorded frame markup included. `rebase()` prefixes those tokens with `--base` and adds the trailing slash to page routes; nothing else is rewritten. The renderers stay unchanged, so `serve` and `export` can't drift.
- **Deep links:** a module URL opened as a document can't be redirected by a static host. `runtime.js` does what `BackendModuleValidator` does in TYPO3 and `tbp serve --frame` does in Node: a module page that is the top window replaces itself with `main/?redirect=<module>&redirectParams=<query>`. On the frame page it reads `redirect`/`redirectParams` before core's router starts (`readystatechange` → `interactive`, before deferred module scripts) and sets the router's `module` and `endpoint`. Reload, back/forward and page tree clicks then behave as in `serve --frame`.

### 11.5 Mocks without a server

`runtime.js` replaces `window.fetch` in every exported document before any module script runs. Requests below `<base><major>/typo3/ajax/` are answered in the browser; everything else goes to the network. Core's `AjaxRequest` uses `fetch`, so prototype JS and core JS need no change.

- **Prototype routes:** the same mock files as `tbp serve`: a `.json` mock is fetched and normalized (bare body or `{status, headers, body, delay}`); a `.mjs` mock is imported and called. Unknown routes answer 501, as in `serve`.
- **Core routes:** `icons`, `page_tree_*`, `bookmark_list`, `contextmenu*`, `usersettings_process`, `systeminformation_render` are answered by the same code `serve` uses (11.6) from `_playground/v<major>/core.json`; other recorded core routes answer 501.
- A service worker was rejected (11.9).

### 11.6 Shared code

The answers must be the same in Node and in the browser, so the pure parts move into browser-safe modules that both import: icon markup and registry (`src/shell/icon.ts`, new `src/shell/icon-registry.ts`), core AJAX answers (new `src/server/core-ajax.ts`), mock normalization (new `src/server/mock-response.ts`), plus the browser modules in `src/client/` (presenter, mock layer; DOM types only there). `export` copies them to `_playground/lib/` keeping their relative paths: the compiled `dist/*.js` when installed, or the `.ts` source with types stripped (`node:module` `stripTypeScriptTypes`) when run from a checkout. No bundler.

### 11.7 Demo state

- Optional `playground/state.json` is the start state. A `.mjs` mock gets it as a second argument and may change it: `export default (request, state) => ({ body })`. One extension of today's format; `.json` mocks and one-argument mocks keep working, and the route ↔ mock ↔ `AjaxRoutes.php` mapping is unchanged.
- Export: the state lives in `sessionStorage` (per tab, per version; frame and module iframe share it), saved after each mock call, so it survives module switches and reloads.
- `serve`: the state lives in memory per version until the server restarts.
- **Reset demo** (presenter): clears the state and reloads the start module, or step 1 of a running tour.
- Pages are rendered once, so state shows up through JS: data that changes in the dummy is loaded through an AJAX route (as the showcase list does), the honest shape for a module that updates without a reload.

### 11.8 Scenarios

`playground/scenarios/<name>.json`:

```json
{
  "title": "Plan an event",
  "steps": [
    { "module": "web_eventplanner", "params": "id=2", "text": "…", "highlight": "event-planner-list" },
    { "actions": [{ "click": "[data-event-planner-action=new]" }, { "wait": ".modal-multi-step-wizard .modal-body" }],
      "text": "…", "highlight": ".modal-multi-step-wizard .modal-body" }
  ]
}
```

- A step has `text` (required), optional `title`, `module` + `params` (opened through core's `TYPO3.ModuleMenu.App.showModule()`, the call a menu click makes), `actions` and `highlight`.
- Actions: `{"click": sel}`, `{"fill": sel, "value": "…"}` (sets the value and fires `input` + `change`; also for `<select>`), `{"check": sel}`, `{"wait": sel}`. Selectors are looked up in the module iframe first, then in the top frame (modals, notifications), like `shot --click`. Shadow roots aren't searched. Each action waits up to 10 s for a visible element.
- **Next** runs the next step on top of the current screen. **Prev, deep links and reloads** reset the demo state and replay steps 1…n, so step n always shows the same screen however you got there.
- Presenter: step title and text, "n / total", Prev/Next, close. Keys (top frame and module iframe, not while typing): → / PageDown next, ← / PageUp previous (presentation remotes send these), `h` hides and shows the overlay. Deep link: `<base><major>/typo3/?tour=<name>&step=<n>`. The overlay reports `data-step` and `data-status` (`busy`/`ready`/`failed`) for tests and `shot`; a failed step logs a console error.
- `tbp shot --scenario` uses the export and the presenter, so the slides show exactly what a viewer sees, overlay included.

### 11.9 Rejected alternatives

| Alternative | Why not |
|---|---|
| Service worker for mocks | not active on the first load (needs a reload dance), its lifecycle and cache are hard to debug, and it fails silently on some hosts; a fetch shim loaded first is synchronous and lives per document |
| Crawling `tbp serve` with Playwright and recording every response | only covers clicks someone recorded; an icon or tree node nobody clicked would be missing |
| Rendering Fluid-lite in the browser | ships the parser and the project's templates; templates are PHP-side files that aren't needed at view time |
| Pre-rendering every module × page `id` | the page doesn't depend on `id` (Fluid-lite has no request); one file per module is enough |
| Relative URLs instead of `--base` | the import map, `TYPO3.settings` and the recorded frame are shared by documents at different depths; one absolute base is simpler and is what GitHub Pages needs |
| Threading a base URL through every renderer | touches every URL in `serve`'s code paths and the recordings; one `rebase()` at the export boundary keeps `serve` byte-identical |
| Overlay inside the module iframe or templates | pollutes ported files and would be styled by the backend CSS; a shadow root in the top frame does neither |
| Video/GIF | optional in the card; PNG slides cover pitches |

---

## 12. v15 readiness (no support yet)

`[as-built]` Phase 9, from the brief `~/research/2026-11-typo3-v15-backend-changes.md` (TYPO3 `main` at `eaa8f182db`, 15.0.0-dev) and a smoke run against `main` at `bac214c` (2026-11-17). TYPO3 15 is not a bundled major; `paths.ts` knows 13 and 14 only. No official 15.0 date exists (only an unofficial RFC draft: early 2027).

**What breaks**
- `@typo3/backend/multi-step-wizard.js` and `TYPO3.MultiStepWizard` are removed without a deprecation phase and without a replacement (`62ebef805b` "[!!!][TASK] Remove jQuery", Forge #109998, `Breaking-109998-RemovedJQuery.rst`), together with `jquery` in the import map and the `.modal-multi-step-wizard` styles. The `wizard` recipe, the showcase wizard and every prototype built on them don't run on 15.
- Prototypes that pass jQuery objects as modal content or listen to `show.bs.tab` break (removed in 15.0).
- Ported PHP: `ButtonBar->make*()`, `MetaInformation` and the manual `ShortcutButton` are removed; backend route `'access' => 'public'` is deprecated; `<f:be.pagePath>` is deprecated. All PHP side, no runtime impact on the playground.

**What stays**: the import map changes only by `jquery`; `Main.fluid.html`, `DocHeader.fluid.html`, module menu, router, page tree, `~labels/`, `TYPO3.lang`, modal, notification and icons have no relevant diff. With phase 9's feature detection, `npm run sync -- 14 --ref main` + `smoke --typo3 14` passes completely (import-all 324 of 325, wizard check skipped, frame green; G2 table in section 9).

**Adapter impact when `v15.0.0` is tagged**: add `"15"` to `typo3-versions.json` and `majors`, start `src/shell/v15` as a re-export of the v14 shell (the templates are byte-identical on `main`), record catalog and settings for 15 (new settings keys `ajaxUrls.link_preview`, `Recycler.language`) and run the contract tests against the recording. The snapshot job needs PHP 8.5 (`Breaking-110211`). `minimumTags` gets `15: 'v15.0.0'`.

**MultiStepWizard replacement**: core's own wizard is the web component `typo3-backend-wizard` (`backend/wizard/wizard.ts`), internal "with no API stability guarantees yet" and present only from 14.2, so it can't back a recipe that also runs on 13.4. Decision for now: keep the `wizard` recipe on `MultiStepWizard` for 13 and 14 (its `PORTING.md` says so); give 15 a separate own-code variant (a small Lit or DOM component that opens `Modal.advanced()`, as the changelog advises: "bring their own wizard implementation") only when a 15 prototype is needed. Rejected: vendoring the removed module with jQuery (dead dependency, needs a `jquery` import map entry).

**Open until then**: `nightly-main.yml` stays `workflow_dispatch` only (Maik's decision): its smoke passes now, but the wizard recipe e2e fails by construction. A `port-check` warning for `multi-step-wizard.js` imports belongs to the v15 slot (it would flag every 13/14 wizard prototype today).

## 13. Core module replay (phase 13, after 1.0)

Goal (Maik, 2026-11-18): a static TYPO3 backend for a product homepage where visitors open **every core module** with
believable content and click around: level A (every module opens and renders like real TYPO3) plus level B (page tree
× page modules, in-module navigation such as list → edit form, file list folders, info/TypoScript per page). Writes are
never saved. Annotated mode and a custom skin are later phases on top of this one and are not planned here.

`[review]` Reviewed on 2026-11-18 by two independent reviewers (Claude, Codex) against the spike data and the code;
findings are folded in below and tagged `[review]`. Both found the first G11 numbers overstated (see 9, G11 row).

### 13.1 Decision: record and replay, never hand-mock

Same rule as the frame (4.3) and the catalog (5): PHP-rendered output is recorded from a real instance, not written by
hand. G11 shows that a module document plus the GET/AJAX answers it triggers is enough for core's JavaScript to behave
as in the real backend, on both majors, including sudo-mode modules after the recorder passed sudo mode. Hand mocks of
~60 modules would drift on every patch sync; a recording is re-made by the snapshot job in minutes.

`[review]` **Scoped exceptions to earlier decisions** (all apply to replay mode only; prototype serve/export stay as
they are, core assets stay unpatched, 11.2 honesty applies unchanged):
- Core module placeholders (4.2): replaced by recorded screens in replay mode; a request the store can't answer still
  gets an honest "not in this demo" answer (13.6).
- 11.9 rejected "crawling and recording every response" because it only covers what was clicked. For core modules that
  is the point: the recorder walks a defined plan (13.3) and the link-closure report (13.7) lists every link that leads
  out of the recording, so the gaps are known, not silent.
- 11.9 rejected a Service Worker. G12 confirmed it: the bootstrap dispatcher passes everywhere the worker does, so
  phase 13 ships no worker.
- 10 "no pixel-diff tests": the replay contract (13.7) compares the module iframe with the recording of the same run,
  same runner and fonts, not against a committed baseline, so runner noise doesn't apply.

### 13.2 Recording instance (`snapshot/replay/`)

- Same `Instance` as 5.1 with a **demo profile**: 32 packages on 14 (32 sysexts including styleguide), 33 on 13 (+
  `viewpage`). `[as-built]` Without the contract fixture: its module (`web_tbpfixture`, "Playground fixture") would
  sit in the demo's menu as if it were part of TYPO3; the recordings and replay assets no longer carry it
  (re-recorded: 13.4.40 332 answers, 222/222 steps; 14.3.12 547 answers, 272/272; one step less each, `--serve` the
  same). Listed once in `snapshot/replay/profile.ts` (the spike mutates `corePackages`; the product must not). Done:
  `node snapshot/replay/boot.ts <13|14> [--docker]` leaves it running on port 18313/18314 and writes URL, admin
  password and the walk's page uids to `.cache/replay/state-v<major>.json` (0600).
- Demo content (D13-2): **both in v1**: styleguide's TCA and frontend demo trees (every field type, for the
  modules) and a curated site imported from a committed `.t3d` (impexp), so the homepage shows a website, not only test
  fixtures. The page list of the walk plan covers pages of both trees.
  `[as-built]` P13f: not a `.t3d` but a readable definition, `snapshot/replay/demo/site.json`, imported by
  `snapshot/replay/demo.php` with DataHandler (as an editor would create it) right after styleguide's generator. A
  binary `.t3d` can't be reviewed in a diff, and an impexp XML export carries every column of every record; the JSON
  holds only what the site is about. "Riverside Cycles", a fictional bicycle workshop: 13 pages below its own site
  `/riverside-cycles/` (site set `typo3/fluid-styled-content`, a TypoScript record with a small page setup), 7 content
  types (text, textmedia, textpic, bullets, table, header, subpage menu), 6 generated images in
  `fileadmin/riverside-cycles/` (`snapshot/replay/demo/images/`, drawn by `snapshot/replay/demo-images.ts`, 276 KB, no third-party rights), 2 redirects,
  an editor group (page, list, file and preview modules on the curated tree) with 2 active users (random passwords
  nobody knows). Creating its root page at pid 0 makes core write `autogenerated-<uid>-…` (`CreateSiteConfiguration`);
  `demo.php` deletes every other site of that root before writing its own and exits 1 unless exactly one remains. The walk plan adds its root, `Repairs`, `City bikes` and `Journal`
  (`pageTitles.curated`). Re-recorded: 13: 267 steps (262 opened; `system_reports` opens in 2 of 3 local runs), 390 answers; 14: 322 steps (315 opened), 621 answers; store, `--serve` and
  `--export` clean on both, database unchanged. Link closure 22 % / 25 %; R2 frame 0.92 / 1.29 MB, heaviest screen
  0.99 / 1.45 MB, whole export 11.2 / 13.6 MB (within budget).
  `[as-built]` Recorder: a step's own target document (module URL, followed link) now replaces an earlier incidental
  response of the same key (`replaces()` in `snapshot/replay/store.ts`); first-wins alone kept the TypoScript module's
  entry URL as an earlier link step had left it ("Edit TypoScript record" instead of the overview, 4.97 %).
- Before recording: empty `sys_log` (the toolbar's system information badge counts it), grant sudo mode once, freeze
  "last login" and other times that show up in markup.
- `[review]` Checksum the database before and after the walk; a changed checksum fails the run (the walk must not write).
  Done (`snapshot/replay/checksum.php`): one SHA-1 per table without sessions, log, CSP reports, record locks, registry
  and `be_users` login columns; the first checksum is taken after the first login, which creates the default dashboard.

### 13.3 Recorder

`node snapshot/replay/run.ts <13|14> [--docker]` generalizes the spike's `record.ts`:

1. Log in, record the `/typo3/main` response (not the address bar, which core rewrites) and its module menu.
2. Walk plan: every **navigable** module (menu entries with a `link`; groups have none); page modules × the profile's
   page list, resolved per major through identifiers and aliases (`records` @14 has alias `web_list`, @13 the module is
   `web_list`); page tree clicks; file list folders; then in-module links breadth-first to depth 2 with a per-module cap.
3. `[review]` Links are followed by an **allow-list** of read routes per module (module routes, `record/edit` as
   GET, file list folder URLs, info/TypoScript submodule routes), not a deny list: the first spike walk on 13 followed a
   `record/history` rollback link. Every step asserts that the requested module, page or link actually opened (iframe
   path and `id`); unsaved-changes dialogs are dismissed before the next step.
4. Capture every completed response of the top frame and the module iframe through `context.on('response')` with the
   request body (`postDataBuffer`), not a HAR (the HAR left multipart bodies empty). Skip `/_assets/`: assets come from
   the synced sysexts (13.5), which also covers lazy imports.
5. `[review]` **Store rules:** one entry per key, the first *completed* response wins (later ones carry state an
   earlier step left behind); a step that opens again (sudo mode, unsaved-changes dialog) drops its documents, not its
   AJAX answers (icons stay in `localStorage`); a cancelled request is never stored. Redirects are stored with a rewritten `Location`. 4xx/5xx answers are stored but reported (13 had
   17 × 400, both majors a 500 on `record/browse`); a module whose own document is 4xx/5xx is left out.
6. `[review]` **Keys** (one shared function for recorder, `serve`, export and tests): method, path, query with PHP
   semantics (repeated parameters: last wins, as `id=194&id=192` on 13), sorted, without `token`, `bust`, cache
   busters and `returnUrl`; POST bodies canonicalized (multipart boundary removed, fields sorted). A body-insensitive
   list matches by method + route + action (only `clipboard/process` `action=getClipboardData` so far). Two different
   bodies that normalize to the same key fail the run.
7. `[review]` **Normalization**: the catalog normalizer (5.1) plus: URL-encoded `/typo3/` forms in `returnUrl` and
   `data-*` attributes, one uniqid/`{hmac}` mapping for the whole store (not per file), host paths (`/Users/…`,
   `/var/www/…` in `system/log` and `confVars`) and a secret scan before writing. Rendering and comparison use separate
   serializations: served documents keep their markup, only the catalog form is canonical.
8. `[review]` **Tokens**: core's router needs a `token` parameter to update the history (`frame.ts:28` `withToken`).
   Served links keep the playground's synthetic token; keys drop it.
9. Install Tool modules (D13-3): the recorder unlocks the Install Tool once (the instance's install tool password,
   like sudo mode) and records the **first screen** of Maintenance, Settings, Upgrade and Environment. Keys and
   normalization cover their URL space (`/typo3/install.php`, `?__typo3_install`, `/_assets_install/`) like `/typo3/`;
   their actions (cards, wizards, AJAX) answer "not in this demo" (13.6). G11 excluded these screens, so P13a proves
   their replay first.
10. Output: `replay/v<major>/` = `manifest.json` (TYPO3 tag and commit, profile, store schema version, content hash) +
   `index.json` (key → body file, status, headers, step) + bodies with real file extensions.

**Progress** (2026-11-22): steps 1–6 and the first screens of step 9 run on both majors (`snapshot/replay/run.ts`,
`check.ts`): 14 records 280 steps (273 opened), 13 records 227 (223 opened), database unchanged; replayed from the
store alone without a server, 14: 273/273, 13: 223/223 within 1 % of the recording (with the fixture; see 13.2). Both majors record and replay side
by side in about 24 minutes (was about 50 one after the other).
`[as-built]` Step 7 and 10 (`snapshot/replay/normalize.ts`, `manifest.ts`): the store is normalized when it is
written, not served documents in catalog form. Origin out (plain, JSON-escaped, URL-encoded), instance directory →
`/var/www/html`, `token`/`formToken` values → `playground`, HMACs and walk-time `uniqid()` values (also
`StringUtility::getUniqueId()`'s form without the dot) → one counter per value for the whole store, in the same
format; keys are computed again from the normalized request and a collision fails the run; `walk.json` gets the same
mapping, so the replay asks for what the store holds. Secret scan after normalization: admin password, encryption key,
Install Tool password hash, every session cookie, home directories, password hashes, the recording port; a hit deletes
the store and fails the run. `manifest.json`: schema, tag, `typo3/cms-core` commit, profile, step counts, entries,
bytes, SHA-256 over index and bodies; `check.ts` refuses a store whose content changed. The Install Tool actions'
"not in this demo" answer moves to the answer chain (13.6, P13c/d), where every miss gets its answer.
`[as-built]` Order independence: every module step starts cold (browser storage cleared, backend reloaded, login
kept), as a visitor's first click does, so a step's requests don't depend on the steps before it; `check.ts` replays
in 4 browser contexts (`--shards`), each slice starting at a module step. Replay instances live under
`/var/www/html` inside the container, so the recording shows the path the demo serves. Every module beside the page
tree also opens with the site root (13's TypoScript submodules only redirect without a page). Icon keys treat an
empty overlay as none, as core's icon cache does.

### 13.4 Where the store lives

Not in the npm package and not in `catalog/`: the spike's store (all responses incl. assets) is 30 MB raw / 4.3 MB gzipped
on 13 and 44 MB / 5.3 MB on 14, and a full matrix will be larger (estimate 10–30 MB gzipped per major). `[review]` New budget **R2**: export transfer
for the homepage, measured on the target host (cold load of the frame, largest screen, total), separate from R1.

`[review]` Releases need Maik's approval (D4) and the repository is private, so release assets are not a default.
Decided (D13-1): the snapshot workflow builds `replay-v13.tar.gz` / `replay-v14.tar.gz` (store +
`manifest.json`) as workflow artifacts; publishing goes through the existing release gate. `tbp export --replay <dir|
archive>` refuses a store whose manifest doesn't match the installed `dist/typo3/v<major>` tag.

### 13.5 Assets of more sysexts

`sync` ships `core`, `backend` and `filelist` (2.2). Replay needs the public assets and label domains of every recorded
sysext (9.2 MB extra on 14 as installed, Install Tool included (D13-3); CKEditor 5 is 4.7 MB of it). `npm run sync -- --replay` writes them to
`.cache/replay-public/v<major>/` (`[review]` not below `dist/`, which `package.json` `files` packs; a pack check in CI
proves it), and the store archive carries a copy so an installed package can export.

`[review]` **Licences (G7)**: allow GPL-2.0-or-later in the notice scanner for replay exports; scan `rte_ckeditor`'s
`Resources/Public/Contrib` (CKEditor 5, GPL-2.0-or-later; core already starts it with `licenseKey: "GPL"` in
`rte_ckeditor/Resources/Public/JavaScript/ckeditor5.js`);
map `chartjs` (MIT) and CodeMirror (MIT); `notShipped` becomes per mode. An export with replay ships `SOURCE.md` with
the TYPO3 tag and a link to the corresponding source. Trademark (D13-4): Maik sees no problem for the homepage (factual use of the name, no implied endorsement).

`[as-built]` P13b: `npm run sync:replay -- <13|14>…` (`snapshot/replay/assets.ts`, not a `sync --replay` flag: the
package list is the replay profile in `snapshot/`, which `src/` can't import). It adds every profile sysext's
`Resources/Public` to the sparse checkout of the pinned tag and writes `.cache/replay-public/v<major>/_assets/<md5(
'/vendor/<package>/')>/`, the directory core publishes a Composer package under, so no URL mapping is needed: the
hashes equal the recording instance's `public/_assets/` (34 packages on 13, 32 on 14, the contract fixture included;
12.5 / 12.8 MB with the catalog's T3Icons prune, the only SVG the stores reference, `avatar-default.svg`, is kept).
Labels need no sync: 13 inlines them, 14's `~labels/` modules are routes in the store. G7 (`NoticeScope`): the
catalog scope stays as it was; the replay scope scans both `Resources/Public/JavaScript/Contrib/` and
`Resources/Public/Contrib/`, ships CKEditor 5 and Chart.js, allows GPL-2.0-or-later, and maps `chartjs` and
rte_ckeditor's `translations/`. CKEditor 5 states `SEE LICENSE IN LICENSE.md` on npm (dual GPL-2.0-or-later /
commercial, checked): `licenseOverrides` applies GPL-2.0-or-later only while npm returns exactly that string.
101 libraries per major. Next to the assets: `LICENSE.txt`, `THIRD-PARTY-NOTICES.md`, `SOURCE.md` (tag, commit,
sysexts) and `manifest.json` (tag, commit, hash → package, bytes); `check.ts` serves `/_assets/` from there and
refuses another tag than the store's. Pack check: a unit test runs `npm pack --dry-run` and fails on any `.cache/`,
`replay-public/` or `_assets/` path. The store archive's copy of the assets moves to P13e (archives).

### 13.6 Serve and export

- **Frame**: in replay mode the frame renderer (4.3) takes the demo instance's recorded `main.html`, module menu and
  page tree (`[review]` from the store, not `catalog/` or `playground/page-tree.json`, or tree uids won't match the
  recorded documents; `frame.ts:69` caches per major and needs a source key). Prototype modules still merge into the
  menu. Core modules lose their placeholder pages.
- `[review]` **Who answers what** (same order in `serve` and export): (1) prototype mock of a declared route,
  (2) replay store, (3) playground core-ajax answers (icons, tree, bookmarks), (4) write routes → "not saved", (5) 501.
  Today `runtime.ts:19-27` hands every `/ajax/` fetch to `mock-layer.answer()`, which ends in 404/501
  (`mock-layer.ts:112-134`): the replay lookup goes into that chain, and recorded documents get `runtime.js` injected
  like rendered pages. In `serve --replay` the store is checked before `ajaxRoute` (`server.ts:341`).
- **`tbp serve --replay <dir>`**: documents below `/<major>/typo3/` that are in the store are answered from it before
  the placeholder/501 paths.
- **`tbp export --replay <dir>`**: static hosts ignore query strings, and core builds module URLs at runtime (menu,
  tree `id=`, in-module links). **G12 chose the bootstrap dispatcher** (`spikes/g12/README.md`): no worker lifecycle,
  works with workers blocked, the only variant without a host error in every browser. The two candidates were:
  1. **Bootstrap dispatcher** (`[review]` Codex): one HTML file per document path that reads `location.search`,
     computes the key and swaps in the stored document (`document.open/write` or fetch + replace), with the existing
     fetch shim for AJAX. No worker, works on first load; needs explicit handling of form submits.
  2. **Service Worker** at `<base>sw.js` (`[review]` not `_playground/sw.js`: a deeper script can't claim `<base>`
     without a `Service-Worker-Allowed` header, which GitHub Pages and `python3 -m http.server` can't send). Answers to
     11.9: first load = every entry document (landing page *and* cold deep links, via `404.html`) registers, waits for
     `controller`, then starts core; lifecycle = content-hashed index, `skipWaiting` + `clients.claim` with a version
     check, old caches deleted on activate, responses loaded lazily (no precache); silent failure = a visible
     "this browser blocks the demo" page when registration fails (private mode, disabled workers).
- **Writes and misses (honesty, 11.2)**: a document missing from the store answers a "Not in this demo" module page; a
  missing AJAX read and every write (`record_process`, `tce_db`, FormEngine save, file upload) answer a core
  notification "Not saved in this demo". `[review]` No demo-state path for recorded forms: `export` has no edit-form
  save (5.3 is `serve`-only), so recorded forms save nowhere and say so.
- `[review]` Badge: "Recorded TYPO3 backend · sample data" instead of "Prototype" in replay mode.
- **Embedding** (D13-5): the homepage embeds the export in an `<iframe>` **on its own origin** (e.g. `/demo/`). v13
  reads `top.TYPO3` (`viewport.ts:37`), which a cross-origin parent can't offer: G12 measured 0/7 cross-origin on 13.
  The export ships an `embed.html` pattern that forwards the homepage's `window.TYPO3` to the demo iframe; with it 13
  runs framed.

`[as-built]` P13c, part 1 (`src/replay/source.ts`, `server.ts` `replayRoute`): `tbp serve --replay <bundle>` reads
`<bundle>/v<major>/{store,public}` (`npm run replay:bundle`, the layout the P13e archives will have) and checks both
manifests. Everything below `/<major>/` goes through the chain above; stored HTML and JSON get their root-relative
URLs moved below `/<major>/` (`servedText()`, the G12 rewrite: plain, `&quot;`- and JSON-escaped, `/typo3…`,
`/_assets/`, `/_assets_install/`, `fileadmin`, `typo3temp`, 14's `/?__typo3_install`), so both majors share one
origin. The frame is the recorded `/typo3/main`; `redirect`/`redirectParams` set the router's module and endpoint
(identifier or alias), and a module URL opened as a document redirects there, as core does. A root-relative URL a
recorded page builds itself (13's page preview → `/styleguide-demo-192/`) is answered for the major in its referrer.
Misses: a write is 501 "Not saved in this demo" (JSON for AJAX, a module page for a form), a read 404 "Not in this
demo"; core notifications for them come with the export runtime (P13d). Proof: `check.ts <major> --serve <bundle>`
runs the walk through the real server below `/<major>/` (no route interception; every 404/501 is a miss, every request
to another origin a leak): 13: 223/223, 14: 273/273 (with the fixture; 222/222 and 272/272 since, see 13.2).
`[as-built]` P13c, part 2 (`renderReplayFrame()`): the recorded frame keeps every byte except three places. The menu
is parsed from the recorded `<nav data-modulemenu>` into the same model as the catalog frame (`frameModel(context,
nav)`, which keeps every recorded module, styleguide included), the prototype's `Modules.php` merges in (parent group,
`position`), and `moduleMenu()` renders it again: against both recordings without a prototype it gives the same items,
links, titles, icons, groups and order (13: 38, 14: 31). The prototype's import map (`/_ext/…`) joins the recorded
one; `redirect` resolves prototype modules too. The recording's site name becomes the project's in every HTML/JSON
answer (frame, page tree root, breadcrumbs); `check.ts --serve` keeps the recorded name so shots stay comparable.
Core routes the prototype's own pages call on the playground (`/ajax/_core/<id>`) stay with the playground. The badge
"Recorded TYPO3 backend · sample data" belongs to the export (11.2 badges exist only there): P13d.
`[as-built]` P13d (`src/export/replay.ts`, `client/replay-layer.ts`, `src/export/embed.ts`): `tbp export --replay
<bundle>` writes the recording below `<base><major>/` with the G12 dispatcher. Every recorded document path gets a stub
(`index.html`, plus `404.html` for the rest, as GitHub Pages answers): `_playground/replay-stub.js` computes the key from
`location` with `requestKey` shipped as source, writes the stored document (a `text/plain` answer as Chromium shows
it), or sends a module URL opened outside the frame to the frame (`_replay/modules.json`). Fetches go through
`runtime.js` (`data-replay`) in `serve --replay`'s order; a write shows core's notification "Not saved in this demo",
forms don't post. Bodies are named by content hash and `index.json`/`modules.json` revalidate (`no-cache`); a frame
open across a redeploy loads the index again once when a body is gone, else says "The demo was updated" (reload). The Install Tool's
`_assets_install/` URLs point to the same files in `_assets/`, its per-domain label URLs to label files. `embed.html`
and `_playground/embed.js` are the D13-5 pattern: a homepage on the export's origin loads the script before its
`<iframe data-tbp-demo>`, and 13 reads `top.TYPO3` through it. Proof: `check.ts <major> --export <bundle>` walks the
export on a static server below `/demo/`: 13: 222/222, 14: 272/272; framed in `embed.html` 13 and 14 open three
modules and follow a page tree click, 13 without `embed.js` throws on `top.TYPO3` and its tree stays empty. A full
export of both majors takes about 3 s (5013 files).

### 13.7 Tests

- **Replay contract** (`snapshot.yml`, weekly + pin change, both majors): the spike harness made permanent. Each step
  must open what it asked for, add no console error or failed/aborted request over the real backend, leave no visible
  spinner, and its **module iframe** screenshot must stay within 1 % pixels (grayscale delta > 24, viewport 1400×900,
  animations disabled) of the same run's real recording. Counts are never filtered after the fact (`[review]` the
  first spike's `ERR_ABORTED` filter hid unanswered clipboard requests).
- **Link closure report**: every `/typo3/` link in a stored document that has no store entry, per module; the export
  answers those "not in this demo", the report keeps the number visible.
- Unit: keys (PHP query semantics, tokens, `returnUrl`, multipart, body-insensitive list, `{hmac}` collisions), the
  allow-list, normalizer on recorded fixtures, manifest checks.

`[as-built]` P13e: `.github/workflows/replay.yml` (its own workflow, not `snapshot.yml`: ~45 min per major is too much
for every `src/` PR) records each major with `--docker` (host PHP put the runner's long instance path into the
recording, which the normalizer turns into `/var/www/html`: two modules then wrapped differently, 1–2 % pixels) and replays the walk from the store, through `serve --replay` and
as a static export; weekly, by hand, from `sync.yml` when `typo3-versions.json` changed (`workflow_call` on the pin
commit), and on PRs touching the replay code. `check.ts` keeps shots and results per mode (`replay-shots-<mode>/`,
`check-<mode>.json`). Archives (D13-1): `replay:bundle --archive` writes `replay-v<major>.tar.gz` (store + public),
uploaded as a 30-day artifact only when serve and export replayed it clean; `--replay` reads a bundle folder, one
archive or a folder of archives (system `tar`). An archive is input from elsewhere: entries outside its own
`v<major>/store|public` are refused, after unpacking anything but plain files and directories (symlinks, hard links)
is refused, and every store refuses a body `file` that isn't a plain name (the manifest hash is the archive author's,
so it proves integrity, not trust; `../` would read any file of the machine). `ReplaySource` refuses a recording
whose tag isn't the installed `dist/typo3/v<major>` (the prototype renders with that core), so a pin change ships
(sync.yml `publish` needs the `replay` job) only with a clean contract on the new tag. Sizes: 13: 8.1 MB, 14: 10.3 MB. Link closure
(`links.ts`, a report; double-quoted attributes only, form actions excluded, so a rough measure): 13: 1076 of 4722
distinct backend URLs per stored document (217 documents) lead to a recorded answer (23 %), 14: 1369 of 5399 in 264
(25 %); most open ones are per-row edit, history and commit links of lists and the TypoScript
editor. R2 (`budget.ts`, gzip as a static host sends text, fails over budget): cold frame 13: 0.91 MB / 14: 1.29 MB,
heaviest screen by gzip transfer (13 list, 14 `system/config?tree=tca`) 0.98 / 1.45–1.57 MB, whole export
10.6 / 12.8 MB; budget frame 2 MB, screen 2.5 MB, total 20 MB (measured plus about half). Measured locally with
`serveStatic`; the GitHub Pages measurement comes with the homepage.

### 13.8 Phases and effort

| Step | Content | Estimate |
|---|---|---|
| P13-0 | ~~G12: dispatcher vs worker~~ **done** (2026-11-20): dispatcher | 2 days (spent) |
| P13a | profile, recorder, allow-list, keys, normalization, store + manifest, DB checksum, secret scan, Install Tool first screens (D13-3) | 7–10 days |
| P13b | `--replay` sync of more sysexts, G7 notices, SOURCE.md, pack check | 2–3 days |
| P13c | `serve --replay`: recorded frame and tree, answer chain, miss pages | 3–4 days |
| P13d | ~~`export --replay` with the dispatcher (stubs, fetch shim, label modules, form submits), `embed.html`, update behaviour, honest writes~~ **done** | 3–4 days |
| P13e | ~~replay contract + link closure in `snapshot.yml`, archives, R2~~ **done** (`replay.yml`) | 2–3 days |
| P13f | ~~curated demo site `.t3d` (D13-2)~~ **done** (`site.json` + DataHandler, see 13.2) | 2–3 days |
| P13g | ~~the recorded backend on the website (`site --replay`, `pages.yml`)~~ **done**, see below | 1 day |

`[as-built]` P13g: `npm run site -- --replay <bundle>` adds the recorded backend as a **second export** below
`backend/<major>/typo3/` (`examples/backend`, a project whose one extension has no modules), next to the showcase in
`demo/` (Maik, 2026-11-24: two demos side by side). One export with both would put the showcase into the recorded
frame, whose page tree isn't the tour's (its steps 6–7 click the showcase's mocked pages); the second export is also
exactly what `check.ts --export` proves. Cost: the core assets twice on the host. The landing page links the backend
(`<!-- backend -->` section) only when every version has a recording; `pages.yml` fetches the newest `replay-v<major>`
artifacts built on `main` and builds without the backend (warning) when there are none. `tests/e2e/site/` with
`TBP_SITE_REPLAY` opens `backend/<major>/typo3/` (recorded dashboard, badge, the record list of the styleguide root,
console clean). R2 budget confirmed by Maik (2026-11-24): frame 2 MB, screen 2.5 MB, total 20 MB. The GitHub Pages
measurement waits for the deploy (`PAGES_ENABLED`, Maik's decision).

`[review]` About **4–6 weeks** for A + B (first estimate 2.5–3.5 was optimistic: normalization, the answer chain and
update behaviour were under-counted), plus 1–2 days for the Install Tool first screens (D13-3) and the curated site
now in scope (D13-2): about **4.5–6.5 weeks**. **Re-estimated after P13-0** (2026-11-20): P13a–f are 19–27
working days, about **4–5.5 weeks** from now; the dispatcher drops the worker lifecycle from P13d.

### 13.9 Decisions by Maik (2026-11-19)

| # | Decision |
|---|---|
| **D13-1** Store distribution | Workflow artifacts of the snapshot workflow; publishing goes through the existing release gate (13.4). |
| **D13-2** Demo content | Both in v1: styleguide trees and a curated `.t3d` site (13.2); P13f is part of the phase. |
| **D13-3** Install Tool modules | Record their first screen; keys and normalization cover the Install Tool URL space (13.3). |
| **D13-4** Trademark | No problem for Maik; factual use (13.5). |
| **D13-5** Embedding | Same origin is allowed: the homepage embeds the demo on its own origin, so 13 can read `top.TYPO3` (G12). |

---

## Review

Fresh-eyes review (coder, 2026-11-16) against Maik's binding decisions, the brief, the core clones @13/@14 and a re-run of `spikes/frame/`. Fixes applied in place are tagged `[review]` above.

**Spot-checked claims (source):** `BackendController` top-frame label files (@13 l.144–149, @14 l.156–161) ✅; `addInlineLanguageLabelFile` not deprecated @14 (`PageRenderer.php:821`) ✅; Fluid 5 `.html` fallback (Feature-108166) ✅; styleguide exact core pin (13.4.39 / 14.3.11) ✅; `setup --driver/--server-type` @13+@14 ✅; `data-modules-information` (`ModuleMenuSidebarComponent.php:59` + `ModuleMenu.fluid.html:12` @14) ✅; bootstrap Contrib core @13 / backend @14 ✅; `~labels/` imports in `file-storage-tree-container.js` @14 ✅; backend module pages use `includeAllImports()` (`ModuleTemplate.php:165` @14), so `tags` in `JavaScriptModules.php` don't matter for module pages ✅. Frame spike re-run: wizard from the iframe renders in the top frame @14 ✅; the page tree on initial load @14 failed ❌ (see S3).

**Binding decisions:** name, standalone npm, 13+14, GPL-2.0-or-later, TS sources shipped, frame in 1.0, snapshot job in the same repo, agent-first layer: all met. The only deviation was the R1 fallback (dropping TS sources), now fixed.

### Blocker (all fixed in place)
- **B1 Fluid-lite whitelisted ViewHelper syntax that throws in real Fluid**, which breaks the "ports unchanged" core promise. `f:be.pageRenderer` has no `addInlineLanguageLabelFile` argument in 13 or 14; `f:link.action` throws outside Extbase, and the recipes are non-Extbase; `editRecord` is `be:link.editRecord` (needs `xmlns:be`), not `f:be.link.editRecord`; `f:translate domain` is undeclared @13; a short `f:translate` key needs `extensionName` outside Extbase. Fixed in 3.5 + port-check errors (6.1). Rule for implementation: every Fluid-lite ViewHelper argument list is copied from the `registerArgument()` calls of **both** versions, and anything else throws.
- **B2 The sync fetch command fails.** `git sparse-checkout set` with file paths aborts in cone mode (reproduced, git 2.47). Fixed in 2.1, with `theme_camino` fonts added for the OFL text.
- **B3 R1 fallback contradicted "TS sources shipped".** Fixed: prune assets and catalog first, then raise the budget.

### Should
- **S1 Release mechanics (fixed in 1.1/1.3):** the bot's release commit touches human-owned `package.json`/`CHANGELOG.md`; a bot patch release could ship unreleased features from `main` (now: bot publishes only if everything since the last tag is bot commits); `package.json#typo3` is set at publish time, never committed; `GITHUB_TOKEN` pushes don't trigger `ci.yml`, so sync runs its own checks and calls release in-run.
- **S2 Catalog consistency (fixed in 1.3/5.1):** pin + catalog in one commit, publish checks catalog version == pin; weekly snapshot is verify-only; double crawl only for verify runs; PRs touching `snapshot/**` get a verify run with a diff artifact; a local docker runner so nobody needs CI to see a catalog diff.
- **S3 G8 is overstated (fixed in §9):** at 1400×800, @14 doesn't mount the page tree on initial load of a module with `navigationComponentId` (only after a menu click; @13 does), and the `modulegroup-web` icon renders as `?` @14. Phase 4's deep-link acceptance depends on this. Add an @14 initial-mount Playwright check to the G8 proof before P4.
- **S4 Browser binary (fixed in 6.1):** `playwright-core` ships no Chromium; `shot` must detect one or print the install command.
- **S5 Phase 1 is big for an MVP.** It holds sync, server, two adapters, Fluid-lite with loops, mocks, two recipes, four CLI commands and port-check. Suggest P1a = `wizard` recipe in module-only mode with `new`/`serve`/`shot` (the modal + wizard use case), and P1b = `module` recipe, `smoke`, `port-check`. P1a's acceptance stays item 1 + item 3 of the current P1 list. Not applied: it changes the roadmap shape, so it's Maik's call (D3).
- **S6 FormEngine (phase 5) before 1.0 isn't required by any decision**, and it carries the heaviest unproven gate (G3) plus the compose/nearest-match machinery. 1.0 = frame + module pages (the decision) is reachable with P0–P4 + P6 (recipes 1–3, 6), and G5 could use recipes 1+2 instead of 1+4. Not applied: D2.
- **S7 `php-parser` (glayzzle)** is the single parser dependency for every config read. G10 should also record its maintenance status and PHP 8 syntax coverage (`::class`, attributes in files it may meet). The regex fallback is fine for `JavaScriptModules.php` but not for TCA (phase 5), which is one more reason for S6.

### Nit
- Font path corrected to `Fonts/OpenSans/…` @14 (fixed in 2.5).
- The adapter "no new code paths for 15.x" claim was narrowed: shell templates stay per major (fixed in 3.2).
- `sources/<ext>/` is keyed by the TS directory name (`rte-ckeditor`, `indexed-search`, `sys-note`), not the ext key; name it `sources/<ts-dir>/` when implementing.
- `[as-built]` `tsc` does not bundle, so `php-parser` stays a runtime `dependency` with its own license file. Original note: if a bundler bundles runtime deps into `dist/cli.js`, their license headers have to survive (BSD-3 `php-parser`); simpler to keep them as `dependencies`.
- The catalog browser page (`/_catalog`) duplicates `tbp catalog --show` for agents. Defer it until a human asks.

### Decisions for Maik
`[as-built]` Answered on 2026-11-16 with the recommended options (D1 accepted, D2 after 1.0, D3 P1a/P1b, D4 bot-only-commits rule + manual approval for tool releases, D5 corrected whitelist, Q4 repo now / npm later, Q5 package only); see "Decisions by Maik" at the top. S5 and S6 are applied in section 8, S7 in section 9 (G10).
- **D1 Versioning model (plan Q2):** I recommend accepting tool semver + both majors in one tarball. Branch-per-major can't ship tool fixes between TYPO3 tags.
- **D2 FormEngine scope (S6):** move phase 5 after 1.0 (recommended) or keep it as a 1.0 requirement?
- **D3 MVP split (S5):** P1a wizard-only first (recommended)?
- **D4 Publishing gate (plan Q1)** with the S1 rule: auto-publish bot syncs only when nothing but bot commits are unreleased, or require environment approval for every publish?
- **D5 Fluid-lite scope (plan Q3):** the corrected whitelist with `f:for`/`f:if` (recommended: the `module` recipe's table needs a loop) or the smaller fallback?
- Plan Q4 (repo/npm name reservation) and Q5 (skill distribution) stay open as written.

Verdict: needs Maik decision. `[as-built]` Decided on 2026-11-16 (see the top of this plan).
