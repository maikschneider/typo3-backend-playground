# typo3-backend-playground: architecture plan

> Plan only. Implement phase by phase (section 8); every phase names the gates it depends on (section 9).

**Goal:** an npm package that lets agents and humans prototype TYPO3 13/14 backend UIs with the real compiled core CSS/JS, no PHP at runtime, laid out so the prototype's files copy into a TYPO3 extension unchanged.

**Architecture in one paragraph:** the prototype is a mini extension tree (`packages/<ext_key>/`, same layout as `EXT:`). A small Node server reads the same PHP config files the extension will ship (`JavaScriptModules.php`, `Backend/Modules.php`, `Backend/AjaxRoutes.php`, `Icons.php`), builds the import map and `TYPO3.settings` the way core does, serves the core assets of the selected TYPO3 version, renders templates with a strict Fluid subset, and answers AJAX routes from mock files. A per-version adapter covers the differences (labels, settings, shell markup). PHP-rendered markup (backend frame, FormEngine, ViewHelper output) is never re-implemented by hand: a CI job boots a real TYPO3 + EXT:styleguide, records it, and the playground replays the recordings.

**Tech stack:** TypeScript (tool code, built with bun to Node-compatible ESM, Node ≥ 22), `node:http` (no framework, no Vite), `playwright-core` (shots, smoke, crawler), `php-parser` (reads PHP array configs, no PHP needed), GitHub Actions (sync, snapshot, release, npm trusted publishing). PHP only appears in the CI snapshot job.

**Evidence base:** research brief `~/research/2026-11-typo3-backend-prototyping.md` (abbreviated "brief §n"), spike `~/research/2026-11-typo3-backend-prototyping-spike/`, core clones `~/research/t915/{t13,t14}` = tags v13.4.39 / v14.3.11 (abbreviated `@13`/`@14`, paths relative to `typo3/sysext/`), and a new frame spike in this repo (`spikes/frame/`, run in this planning task, see G8).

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
| TYPO3 ↔ tool mapping | `package.json#typo3` = `{"13": "13.4.39", "14": "14.3.11"}`, written at build time; also printed by `serve`/`shot`, and listed in every GitHub release note. Need an older patch? Install the tool version whose release note lists it. |
| dist-tags | `latest` only. TYPO3 `main` (15-dev) isn't published: a nightly CI smoke against `main` gives early warning (section 7). Once 15.0.0 is tagged, `"15"` goes into `typo3-versions.json` → minor release. |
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
├── recipes/                      # HAND-WRITTEN prototype templates (section 6.2)
├── catalog/                      # BOT-OWNED recordings from the snapshot job
│   ├── v13/ …
│   └── v14/ …
├── snapshot/                     # CI-only: TYPO3 instance + crawler (section 5)
│   ├── instance/composer.json    # typo3/cms-* + cms-styleguide pinned by the workflow
│   ├── instance/router.php       # php -S router (CI only)
│   ├── fixture_ext/              # tiny extension: docheader buttons, module with known markup (contract fixtures)
│   └── crawl.ts                  # Playwright: login, visit, record, normalize
├── skills/typo3-backend-playground/SKILL.md
├── AGENTS.md  README.md  CHANGELOG.md  LICENSE.txt
├── tests/                        # unit (bun test) + e2e (playwright-core)
├── spikes/                       # throwaway evidence (frame spike); never shipped
├── .github/workflows/            # ci.yml, sync.yml, snapshot.yml, release.yml, nightly-main.yml
└── dist/                         # gitignored build output (shipped)
    ├── cli.js …                  # bundled tool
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
- **Catalog diffs are reviewable.** Committing recordings shows exactly what changed in core markup between patches, which is also a useful signal for Maik's other extensions.

### 1.4 Licensing in the package

`license: GPL-2.0-or-later`. `LICENSE.txt` is core's GPL text. Each `dist/typo3/vNN/THIRD-PARTY-NOTICES.md` is generated at sync (section 2.5). The README states that prototypes importing core modules form a combined GPL work when *distributed* (brief §7); local scratch has no obligation.

---

## 2. Sync pipeline (pin → `dist/typo3/vNN`)

One TS entry point, `src/sync/index.ts <major>`, runs both locally (`bun run sync 14`) and in CI. Steps per major:

### 2.1 Fetch

Partial clone, so nothing larger than needed is downloaded:

```
git clone --depth 1 --filter=blob:none --sparse --branch v14.3.11 https://github.com/TYPO3/typo3.git .cache/typo3-v14.3.11
git sparse-checkout set Build/Sources/TypeScript Build/package.json LICENSE.txt \
  typo3/sysext/{core,backend,filelist}/{Resources/Public,Resources/Private/Language,Configuration} \
  typo3/sysext/backend/Classes/Controller/BackendController.php
```

Cached under `.cache/` (gitignored), keyed by tag. One source supplies assets, TS sources, labels and the Contrib versions. The brief's option B is narrowed by the sparse set; split-repo zipballs were rejected because TS sources only exist in the monorepo.

**Sysext scope:** `core`, `backend`, `filelist`. `filelist` is in because `@typo3/backend/tree/file-storage-tree-container.js` imports `@typo3/filelist/…` (one of the two failing imports in the brief's smoke). The scope is a list in `src/sync/config.ts`, so adding `dashboard`/`form` later is a one-line change plus the size check. `rte_ckeditor` (4.7 MB) is out: RTE fields stay static markup.

### 2.2 Copy and prune

- `public/<ext>/` ← `typo3/sysext/<ext>/Resources/Public/**`, minus `Icons/T3Icons/svgs/**` (3.2–3.9 MB; `sprites/` + `icons.json` are enough for `<use>` rendering, brief §1) and minus anything matched by `src/sync/prune.ts`. Prune rules are a short list with a comment per rule.
- `sources/<ext>/` ← `Build/Sources/TypeScript/<ext>/**` for **all** sysexts (decision 4; 3.9 MB @13 / 4.9 MB @14 raw).
- Compiled JS keeps its GPL headers, and nothing is re-minified or rewritten.

### 2.3 Generate

| Output | How | Per-version notes |
|---|---|---|
| `importmap.json` | Evaluate each sysext's `Configuration/JavaScriptModules.php` with the PHP-array evaluator (G10; the spike's regex is the fallback). Emit **prefix entries only** (`"@typo3/backend/": "/_t3/14/public/backend/JavaScript/"`). Browsers resolve trailing-slash prefixes natively, so no per-file enumeration and no `?bust=` (brief §3, verified in spike). Honor `exclude`/named Contrib entries and override order like `ImportMap::resolveImport` (later package wins). | `bootstrap` lives in core Contrib @13 and in backend Contrib @14 (brief §1); handled automatically because it's read from the PHP files. `VIRTUAL:labels/` → `"~labels/": "/_t3/14/labels/"` only if present (14.2+). |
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

### 2.5 Third-party notices (gate G7)

- Contrib libraries: names and versions come from `Build/package.json` of the same tag, and licenses from `npm view <name>@<version> license` in CI. An unknown or non-allow-listed license (allow-list: MIT, BSD-2/3-Clause, Apache-2.0, ISC, OFL-1.1) **fails the sync**, so a new dependency forces a look.
- Fonts: @14 ships `backend/Resources/Public/Fonts/open-sans-latin-wdth-{normal,italic}.woff2`; the same family's OFL-1.1 text is in `theme_camino/Resources/Public/Fonts/open-sans-LICENSE` @14 (verified). @13 ships `Fonts/SourceSans/`, whose license still has to be verified (G7). The OFL text is included in the notices.
- Icons: TYPO3.Icons is MIT (brief §7, `@typo3/icons` npm).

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

A module page gets, in this order: `backend.css`, the import map (core + prototype), `TYPO3` settings, then module scripts. The adapter decides the per-version parts. **Adapters key on detected features from `manifest.json`, not on the major number**, so a 15.x or a 14.0 build picks the right behavior without new code paths:

| Concern | v13 adapter | v14 adapter | Source of truth |
|---|---|---|---|
| `TYPO3.settings` base | hand-written minimum (spike) until phase 3; then **recorded** top-frame and module-frame settings from the real backend, with URLs rewritten to playground routes | same | `catalog/vNN/frame/settings.*.json` (phase 3) |
| Labels for core JS | `TYPO3.lang` ← `manifest.topFrameLabelFiles` (in module-only mode injected into the page itself, because then the page is `top`) | `~labels/` map entry; plus `TYPO3.lang` for the same files, because core still fills it | `BackendController.php`, `JavaScriptModules.php` |
| Labels for prototype JS | `TYPO3.lang` ← files listed in `playground/pages/<module>.json#labelFiles` (mirrors the PHP `addInlineLanguageLabelFile` call) | same, **plus** `~labels/<ext_key>.<domain>` generated from the prototype xlf | prototype xlf |
| `topLevelModuleImport` | in module-only mode, inject `@typo3/backend/java-script-module-import-event-handler.js` (otherwise the wizard's progress tracker fails, brief §2); in frame mode the frame loads it, as core's `Main.html` does | same | `Main(.fluid).html` asset list |
| Shell markup | module layout + docheader templates @13 | @14 (`module-docheader-wrapper`, `typo3-breadcrumb`, `typo3-messages-container`, brief §4) | `src/shell/v13|v14/*.ts`, contract-tested (G6) |
| Icon markup | `core:icon` output @13 | @14 | contract-tested against recorded output |

The adapter interface has about 8 methods (`settings()`, `labelsFor()`, `headModules()`, `moduleLayout()`, `docHeader()`, `moduleMenu()`, `iconMarkup()`, `frame()`). Each method is a small function that a junior can diff against the core template it mirrors, which is linked in a comment.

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

**Naming:** templates use `.html`, because Fluid 5 in v14 prefers `*.fluid.html` but falls back to `.html` (Changelog 14.0 `Feature-108166`, read @14), and v13 doesn't know `.fluid.html`. Only an extension that targets 14+ exclusively should rename them (port-check prints this as a hint).

**Docheader and module data** live in `playground/pages/*.json`, because in real TYPO3 they come from PHP (`ModuleTemplate`, `ButtonBar`), not from the template. Each JSON key maps 1:1 to a `ButtonBar`/`ModuleTemplate` call listed in the module recipe's `PORTING.md` (e.g. `{"type": "link", "icon": "actions-plus", "title": "LLL:…", "position": "left", "group": 1}` → `$buttonBar->makeLinkButton()->setIcon(...)…`). The playground renders them with the per-version docheader template.

### 3.5 Template engine: Fluid-lite (strict subset)

There are two engines, each with one job:

- **Shell (layout, docheader, module menu, frame pieces):** plain TS template-literal functions in `src/shell/v13|v14/`. Each mirrors one core template file and has a contract test (G6).
- **Prototype templates:** Fluid-lite, a strict, whitelist-only Fluid renderer, so the template file ports unchanged.

| Supported (v1) | Notes |
|---|---|
| `<f:layout name="Module" />`, `<f:section>`, `<f:render section|partial arguments>` | `Module` layout = per-version shell; own layouts/partials resolved from the ext tree |
| `{var}`, `{var.path}`, `{var -> f:format.raw()}` | escaped by default, like Fluid |
| `<f:for each as key iteration>`, `<f:if condition>` + `f:then`/`f:else` | condition = truthiness, `!`, `==`/`!=` against literals only |
| `<f:translate key|id domain extensionName arguments>` and inline `{f:translate(...)}` | `LLL:EXT:` keys, `domain` (v14), extension-relative keys |
| `<core:icon identifier size overlay state>` | per-version markup |
| `<f:uri.resource path="EXT:…">` | → `/_ext/…` |
| `<f:be.pageRenderer includeJavaScriptModules="{0:'@acme/…'}" addInlineLanguageLabelFile=…>`, `<f:asset.module identifier>` | → `<script type="module">` / `TYPO3.lang` |
| `<f:be.infobox>`, `<f:be.link.editRecord>`, `<f:link.action>` (href `#`) | the ones recipes need; markup recorded in the catalog |

Anything else renders as a visible red `[unsupported: f:foo]` badge and shows up as a `port-check` **info** line (it's still valid Fluid in real TYPO3). That keeps the parser small, and no ViewHelper semantics are silently invented. Parity with real Fluid is gate **G9**, proven by rendering the recipe templates in the snapshot TYPO3 and diffing normalized DOM.

### 3.6 PHP config evaluator

`src/project/php-config.ts` parses `return [...]` files with `php-parser` (npm, pure JS) and evaluates **literals only**: strings, ints, bools, null, nested arrays, `Foo::class` → FQCN string, `'a' . 'b'`, and `__DIR__`-free paths. Anything else throws `Unsupported PHP in Configuration/Backend/Modules.php:12 (function call) – keep config files literal`. The same evaluator reads core's `JavaScriptModules.php` at sync time. This is gate **G10**, which also verifies the `php-parser` license at implementation time.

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
5. `bun snapshot/crawl.ts <major>` (Playwright): log in, then visit and record into `catalog/vNN/`:
   - `frame/`: `/typo3/main` scaffold HTML, top-frame `TYPO3.settings`, the module-menu model (`data-modules-information` + menu tree), and responses of `page_tree_configuration` / `page_tree_data` (network capture).
   - `module/`: module layout + docheader of `fixture_ext` (one button of every `ButtonBar` type, a dropdown menu, breadcrumb, flash messages of every severity), plus `core:icon` output samples.
   - `components/`: every styleguide Components page, split into one fragment per `<h2>` section of `.styleguide-content` (the templates are structured that way, e.g. `Components/Modal.fluid.html`).
   - `formengine/`: `record_edit` for styleguide records `tx_styleguide_elements_basic|_select|_group|_rte|_t3editor|_slugs|flex|inline_*`, one fragment per field (`.form-section` row) and per container (tab, palette, inline).
   - `port/`: each recipe module rendered by real TYPO3 (G5/G9 input).
6. **Normalize** (`snapshot/normalize.ts`): strip tokens, `returnUrl` and `?bust=`; rewrite asset URLs to `/_t3/NN/public/…`; replace generated IDs (`formengine-*`, `t3js-*` uniq ids, `md5` hashes) with stable ones derived from table/field; drop timestamps (styleguide data uses fixed values where possible; the rest are normalized), and sort attributes. Then run the crawl **twice** and fail if the two outputs differ (G4).
7. Upload `catalog/vNN` as an artifact. The calling workflow commits it.

Expected runtime is about 8–15 minutes per version (unproven, G4). The job runs on pin change (from `sync.yml`), weekly, and manually. It does **not** run on every PR (PRs reuse the committed catalog).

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

### 5.3 Edit-form compose (phase 5, depends on G3)

The agent writes the **real TCA** it intends to ship (`packages/my_ext/Configuration/TCA/tx_myext_item.php`). Then `/14/typo3/record/edit/tx_myext_item` composes:

1. Evaluate the TCA (php-config evaluator; TCA files are literal arrays as long as they don't call `LLL` helpers; `ExtensionManagementUtility` calls in Overrides are out of scope and listed as unsupported).
2. For each column in `types[…].showitem` order, pick the catalog fragment with the same `type`+`renderType` and the most matching flags.
3. Substitute only what is safe to substitute: label (from xlf), field name/`data-formengine-input-name`, description, default value, required marker. Everything else stays as recorded.
4. Wrap the result in the recorded `EditDocument`/tabs/palette containers.
5. Show a **"nearest match" notice** per field (`input.text used for eval=email: differs in eval`), so nobody mistakes a mockup for a pixel-exact render.

The custom element recipe uses the same wrapper: the field row frame is recorded, the inner element is the agent's own markup + JS, and a form submit is intercepted to show the posted `data[table][uid][field]` values in a panel.

---

## 6. Agent layer

### 6.1 CLI (`typo3-backend-playground`, alias `tbp`)

| Command | Does | Exit code |
|---|---|---|
| `new <dir> --recipe <name> --ext vendor/ext_key [--typo3 13,14]` | Copies the recipe, renames ext key / namespace / module identifiers / label keys | 0 |
| `serve [--port 8080] [--open]` | Dev server for all majors in `playground.json` | n/a |
| `shot <module-id\|path> [--typo3 13,14] [--frame] [--click sel]… [--wait sel] [--viewport 1400x900] [--out shots/]` | One PNG per version plus `shots/<name>.console.json` | ≠0 on console errors or a missing `--wait` selector |
| `port-check [--typo3 13,14]` | Static checks (below) | ≠0 on errors |
| `catalog [query] [--typo3 14] [--show id]` | Search `index.json`; `--show` prints HTML + TCA + meta | 0 |
| `smoke [--typo3 …]` | Section 2.4 (CI, also useful after upgrading the tool) | ≠0 on failure |

`port-check` rules (error = blocks the port, warn = probably wrong, info = FYI):

- **error:** an `@vendor/…` import that isn't covered by `JavaScriptModules.php`; a declared AJAX route without a mock, or a mock without a route; a label key used in a template/JS/`Modules.php` that's missing in the xlf; an inline `<script>` in templates; a hard-coded `/_t3/`, `/_ext/` or `/typo3/` URL; `top.`, `parent.` or `window.TYPO3 =` in prototype JS; an explicit import of `java-script-module-import-event-handler.js` (core's frame loads it); a non-literal PHP config.
- **warn:** a `TYPO3.lang[...]` key from a file not listed in `labelFiles`; `~labels/` used while `typo3` includes 13 (`~labels/` is 14.2+ only); wizard slide content passed as a string (brief §2 gotcha); a template not named `.html`.
- **info:** a Fluid-lite unsupported ViewHelper; the `.fluid.html` rename hint for 14-only extensions.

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

---

## 7. Testing strategy

| Layer | What | Where | Blocks |
|---|---|---|---|
| Unit (`bun test`) | php-config evaluator (core `JavaScriptModules.php`/`Modules.php` @13/@14 as fixtures), import-map merge order, label domain mapper (all 23 v14 core domains from brief §3), xlf parser, Fluid-lite (golden files), mock contract, port-check rules | `tests/unit` | PR |
| Contract | `src/shell/v13|v14` templates vs `catalog/vNN/module|frame` recordings (normalized DOM equality); icon markup vs recorded `core:icon` | `tests/contract` | PR + sync |
| Smoke | section 2.4, per bundled major | `tbp smoke` | publish |
| Recipe e2e | `new` each recipe into a temp dir → `serve` → Playwright clicks the main flow (wizard: open, Next ×2, finish, notification visible) on 13 and 14 → `shot` PNGs uploaded as CI artifacts (no pixel diffing: too flaky across font rendering; DOM assertions + clean console instead) | `tests/e2e` | PR |
| Port test (G5/G9) | snapshot job: recipe extensions installed in real TYPO3 13/14 → module opens, no JS errors, normalized `.module-body` DOM equals the playground render of the same template/data | `snapshot.yml` | sync + weekly |
| Nightly main | sync + smoke against TYPO3 `main` (15-dev), not published, failure = red badge | `nightly-main.yml` | nothing (early warning) |

Repo rule (from conventions): new tests must fail without the code they cover, and CI runs `bun run check` (typecheck + lint + unit) fresh on the final tree.

---

## 8. Phased roadmap

Nothing is pushed or published without Maik's OK. "Publish" below means *after* that OK.

### Phase 0: groundwork (no product code)
- Create the repo skeleton: `package.json`, `tsconfig`, bun scripts, `LICENSE.txt`, README stub, `.gitignore` (`dist/`, `.cache/`).
- Prove **G10** (php-config evaluator on core `JavaScriptModules.php` @13/@14 + `Modules.php` + `AjaxRoutes.php`, license check of `php-parser`).
- **Acceptance:** `bun test` green with G10 fixtures; evaluator output for core `JavaScriptModules.php` equals the spike's regex output for both tags.
- **Depends on:** nothing.

### Phase 1: MVP, the modal + wizard use case
- `src/sync` for local use (2.1–2.3, no notices yet) → `dist/typo3/v13|v14`.
- Server (3.1), adapters v13/v14 with **hand-written** settings (the spike's set), module page renderer, hand-written module layout + docheader templates per version, Fluid-lite (3.5), mocks (3.3).
- Recipes `wizard` and `module` (page tree off), CLI `new`, `serve`, `shot`, `smoke`, a basic `port-check` (imports, routes ↔ mocks, labels).
- Draft `AGENTS.md`.
- **Acceptance:**
  1. `tbp new demo --recipe wizard --ext acme/demo && cd demo && tbp shot web_demo --click '#open-wizard' --wait '.modal' --typo3 13,14` gives two PNGs with the wizard open and a clean console on both.
  2. Smoke green for both versions.
  3. **Manual G5-lite:** `packages/demo` copied into a DDEV TYPO3 13.4 and 14.3 (Maik's existing setup or a throwaway) → `extension:setup` → the module opens and the wizard runs the same, with no edits to the copied files except the PHP stubs.
  4. `port-check` clean.
- **Depends on:** G1 (manual part already proven in the brief), G9 (manual check in step 3: if a template needs edits to render in real Fluid, Fluid-lite gets fixed or narrowed before phase 2), G10.

### Phase 2: CI, sync bot, release pipeline
- `ci.yml` (check, unit, smoke, recipe e2e); `sync.yml` (daily: new tag → pin → build → smoke → commit → release patch); `release.yml` (manual: bump + publish with provenance via npm trusted publishing, same mechanism as `typo3-typescript-sources`); notices (2.5); `nightly-main.yml`.
- Recipe `ajax-action`.
- **Acceptance:** a dry run where the sync workflow, fed a manual `tag` input of the previous patch (e.g. v14.3.10), produces the expected one-line pin diff and a green smoke; a deliberately broken shim (test branch) blocks publish; the first `0.1.0` is published **after Maik's OK**; `npm view typo3-backend-playground typo3` shows both pins.
- **Depends on:** G1 (automated), G2, G7, R1.

### Phase 3: snapshot job, catalog and recorded shell
- `snapshot/` instance + crawler + normalizer; recording of frame, module, components, settings; the adapters switch from hand-written to recorded `TYPO3.settings`; contract tests for docheader/layout/icon; CLI `catalog`; catalog browser page.
- **Acceptance:** the snapshot job is green for 13 and 14 within the agreed time budget; two consecutive runs give a byte-identical `catalog/`; contract tests green; the module recipe's docheader in the playground equals real TYPO3 for every `ButtonBar` type in `fixture_ext`.
- **Depends on:** G4, G6.

### Phase 4: full backend frame (needed for 1.0)
- Frame renderer from the recorded scaffold (4.2/4.3), module menu from recorded model + prototype `Modules.php`, page tree with recorded data, deep links, core-module placeholder pages, `shot --frame`, frame smoke.
- **Acceptance:** `shot web_demo --frame --typo3 13,14` shows topbar, menu with the prototype module active, page tree with styleguide pages and the module in the iframe, with a clean console on both; clicking a tree node reloads the module with `id=`; the browser reload on the deep link restores the same state; the menu contract test is green.
- **Depends on:** G8 (core proven; remaining items listed in section 9), phase 3 recordings. **Fallback if recordings slip:** ship the frame with hand-written per-version scaffold templates (the spike shows they work) and mark the topbar/toolbar as simplified in `AGENTS.md`.

### Phase 5: FormEngine (custom element + edit-form mockups)
- Recipe `formengine-element`; edit-form compose (5.3); FormEngine JS initialization on composed forms.
- **Acceptance:** the custom element recipe shows its field in a recorded field row with working JS, and the submit panel shows the posted value on 13 and 14; compose renders a 6-field TCA (input, textarea, check, select single, datetime, link) with nearest-match notices; with G3 green, FormEngine validation marks a required empty field and its tab.
- **Depends on:** G3. **Fallback:** static markup only, plus the custom element's own JS; `AGENTS.md` says FormEngine JS isn't initialized.

### Phase 6: agent polish → 1.0.0
- Full `port-check` rule set; companion skill; recipe `lit-element`; automated port test (G5) in `snapshot.yml`; README (slim) + CHANGELOG.
- **Acceptance:** a **fresh agent run** (no context but the skill) takes the wizard and the custom-element recipes from `new` to an installed extension in real TYPO3 13 and 14 without human edits to template/JS files; the automated port test is green; 1.0.0 is published after Maik's OK.
- **Depends on:** G5.

---

## 9. Spike gates

Proven = evidence exists today. No phase starts work that depends on an unproven gate without first running its proof.

| Gate | Must prove | Status | Minimal proof | Fallback | Needed by |
|---|---|---|---|---|---|
| **G1** sync + smoke | the build from a pinned tag produces a working `dist/typo3/vNN` for 13 and 14; smoke passes headless | **manually proven** (brief spike: import-all + wizard/modal/notification/icons on 13.4.39 and 14.3.11); automation open | `bun run sync 13 && bun run sync 14 && tbp smoke` locally, then in CI | pin the last good tag per major; publish blocked | P1 (manual), P2 (CI) |
| **G2** shim stable across minors | smoke green on 13.4.0, 13.4.20, 14.0.0, 14.2.0 (`~labels/` boundary) and `main` | open | `sync.yml` with manual `tag` input, smoke only | per-feature adapter switches (already the design); worst case a minor-specific branch inside the adapter | P2 |
| **G3** FormEngine runtime | `form-engine.js` initialized on recorded edit-form markup: validation, tabs, field change events, without PHP; list the minimum stub routes | open (imports only, brief §2) | a composed form with one required input + one tab; trigger validation | static markup + the custom element's own JS only | P5 |
| **G4** snapshot pipeline | TYPO3 + styleguide + Playwright on GitHub Actions in ≤ 15 min per version; two runs diff-clean | open (never run; no PHP on this host) | the job for 14 only, run twice | hand-curated fragments for the ~15 most common fields and the frame, committed once per minor | P3 |
| **G5** port | a fresh agent ports recipes 1+4 into real TYPO3 13/14 without template/JS edits | open | P1 manual (wizard), P6 automated | improve `PORTING.md`/`port-check`; generators for repeated gaps | P1 (lite), P6 |
| **G6** shell parity | module layout, docheader and icon templates equal real output per version | open | contract test against `fixture_ext` recordings | use recorded docheader HTML per button combination instead of templates | P3 |
| **G7** legal | Contrib license list complete and allowed; Open Sans OFL (@14: verified via `theme_camino/…/open-sans-LICENSE`); Source Sans license @13; GPL notice for prototypes. Trademark: **settled by Maik** (name accepted) | partly verified | sync fails on unknown license; read SourceSans license | drop the fonts → system font stack | P2 |
| **G8** frame live (new) | core frame JS works with playground markup + JSON | **proven** for menu → router → iframe, page tree with mock JSON, wizard from iframe in top frame, 13.4.39 + 14.3.11, clean console (`spikes/frame/`). **Open:** the recorded real scaffold (topbar/toolbar markup) with the same JS; deep-link reload + back/forward; switching between modules with and without a navigation component | add a recorded scaffold to the spike in P3; Playwright test for deep link/back | hand-written scaffold (the spike version) + simplified toolbar | P4 |
| **G9** Fluid-lite parity (new) | recipe templates render the same in Fluid-lite and real Fluid (normalized DOM) | open | P1: manual in DDEV; P3+: automated in the snapshot job | narrow the subset to layout/section/translate/icon and write sample data literally in templates | P1 |
| **G10** PHP config evaluator (new) | `php-parser` reads core `JavaScriptModules.php` @13/@14 and recipe `Modules.php`/`AjaxRoutes.php`/TCA; license OK | open | unit test in P0 | the spike's regex parser + a "canonical form" port-check rule | P0 |
| **R1** size | tarball ≤ 6 MB, unpacked ≤ 30 MB | estimated (section 1.1) | `npm pack --dry-run` in P2 | ship TS sources for core+backend only; other sysexts' sources behind a `--with-sources` sync flag | P2 |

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
1. **Publishing gate:** may the sync bot publish TYPO3-patch releases automatically after green smoke + snapshot (as `typo3-typescript-sources` does), or should every publish wait for a GitHub environment approval by you? *Default if no answer: auto for bot patch syncs, manual approval for tool releases.*
2. **Versioning model:** OK with tool semver + both majors in one tarball (section 1.1) instead of the brief's per-major dist-tags? It's the one structural choice that's expensive to reverse after 1.0.
3. **Fluid-lite scope:** is the whitelist subset with loops/conditions (3.5) acceptable, or do you prefer the fallback (labels/icons/layout only, sample data written literally) to keep the parser even smaller?
4. **Repo and name reservation:** when should the GitHub repo `maikschneider/typo3-backend-playground` be created and the npm name reserved (both free per the brief's 2026-11-16 check)? Reserving means publishing a placeholder `0.0.0`, which needs your OK.
5. **Skill distribution:** ship the companion skill only inside the package, or also add it to your agent skill set / a public skills repo?
