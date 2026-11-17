# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/) for the tool (PLAN.md 1.1).

## [Unreleased]

### Added

- Edit forms: `serve` answers `record/edit` (`edit[<table>][<uid>]=edit|new`) with a form composed from `Configuration/TCA/<table>.php` and field rows recorded in real TYPO3 13 and 14 (`input`, `text`, `check`, `select`, `datetime`, `link`; nearest matches and skips listed in a panel); core's `form-engine.js` validates, switches tabs and saves into the demo state (`records.<table>.<uid>`). `be:link.newRecord` and `be:link.editRecord` link to it; `shot '/record/edit?…'` screenshots it.
- Custom FormEngine elements: `nodeRegistry` entries in `ext_localconf.php` and `playground/elements/<renderType>.json` (template, JavaScript modules, label files); `port-check` checks the element class, its sample data and composes every table.
- Recipe `formengine-element`: a star rating element in the edit form of the extension's own table, with `AbstractFormElement` class, TCA and `PORTING.md`; in the port test on real TYPO3 13 and 14.
- Snapshot: `record_edit` recordings of the fixture table `tx_tbpfixture_item` (new and edit) and per-field fragments of `tx_styleguide_elements_basic`/`_select` (`tbp catalog formengine <type>`), and an edit form contract test.

- Recipe `wizard-form`: a docheader button opens a `MultiStepWizard` with a text field, a date, a select and a switch; each step unlocks "Next" only while its fields are valid (core `.has-error`/`.is-invalid`), the summary posts to an AJAX route whose mock and PHP stub validate the same rules, and the list reloads from the demo state. In the port test on real TYPO3 13 and 14.
- Guide and skill: "Build a new interaction", from the catalog to `port-check`.
- `"colorScheme"` in `playground.json` (`auto`, `light`, `dark`): `serve` and `export` set `data-color-scheme` on module pages and the frame like TYPO3 13 and 14; `shot --color-scheme light,dark` takes one screenshot per scheme.
- `shot --fill '<selector>=<value>'` (also for `<select>`) and `--check <selector>`; `--click`, `--fill`, `--check` and `--wait` run in the given order, `--wait` may repeat.
- `port-check` warns on computed `TYPO3.lang[…]` keys, which it can't check.
- `sync` refuses tags older than 13.4.20 and 14.0.0 (`minimumTags`) and tags of another major.
- Project website: `site/` landing page plus the `examples/showcase` click dummy for TYPO3 13 and 14 (`npm run site`), built as a GitHub Pages artifact by `pages.yml`; the deploy job is off until `PAGES_ENABLED` is set.
- `npm run docs:shots`: regenerates the README and website screenshots in `docs/assets/`.
- README rewritten for GitHub: use cases with screenshots, quick start, how it works, supported versions, limits.
- CLI command `export`: the project as a static click dummy (backend frame, module pages, core assets, mocks answered in the browser) for any static web server, below a `--base` path; `--serve` previews it.
- Demo state: `playground/state.json`, passed to `.mjs` mocks as a second argument; kept per browser tab in exports and in memory by `serve`, with a "Reset demo" button and a "Prototype · sample data" badge (`badge` in `playground.json`) in exports.
- Scenarios (`playground/scenarios/<name>.json`): guided tours with a presenter overlay outside the TYPO3 markup (next/back, keys, deep link per step), and `shot --scenario` for one PNG per step.
- `examples/showcase`: a click dummy with a module, a wizard that creates events, the page tree and a tour, exported and run by the e2e tests on 13 and 14.
- `port-check` checks the PHP stubs behind every module and AJAX route (class file and method), icon identifiers and `Icons.php` sources, `data-bs-content` modal triggers on TYPO3 14 and AJAX route identifiers that TYPO3 13 mangles (`ajax_`).
- Recipe `lit-element`: a lit web component in the light DOM with core's progress bar that saves its state through an AJAX route, with `PORTING.md`.
- Port test (`npm run port-test`, job in `snapshot.yml`): installs every recipe unchanged into real TYPO3 13 and 14, compares each module page with the playground render and runs the recipe flows of the e2e tests in the real backend.
- Companion skill for coding agents in `skills/typo3-backend-playground/SKILL.md`, shipped in the package.
- `tbp --help` prints where the core TypeScript sources are.
- `docs/port-trial.md`: the manual fresh-agent port trial; `docs/maintaining.md`: maintainer documentation moved out of the README.
- Opt-in backend frame (`serve --frame`, `shot --frame`): recorded topbar, module menu with prototype modules, live page tree, module iframe, deep links and browser history, core module placeholders and frame smoke on both majors.
- Menu contract and frame navigation browser tests for TYPO3 13 and 14.
- Repository skeleton: npm package `typo3-backend-playground` (bins `typo3-backend-playground` and `tbp`, CLI stub), TypeScript, Biome, `node:test`.
- PHP config evaluator (`src/project/php-config.ts`) that reads `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php` without PHP.
- `npm run sync`: builds `dist/typo3/v13` and `v14` (core assets, TS sources, import map, label modules, `TYPO3.lang` JSON, manifest) from the tags pinned in `typo3-versions.json`.
- Module-only playground server with per-version adapters, module layout and docheader for 13.4 and 14.3, Fluid-lite templates, AJAX mocks and live reload.
- CLI commands `new`, `serve` and `shot`.
- Recipe `wizard` (module → multi-step wizard → AJAX save → notification) with `PORTING.md`.
- Docheader buttons (`LinkButton`, `InputButton`) and flash messages from `playground/pages/<module>.json`, rendered per TYPO3 version.
- Recipe `module` (docheader buttons, flash messages, a table, create in a modal form, delete after confirm, AJAX mocks) with `PORTING.md`.
- CLI command `smoke`: imports every core module and runs modal, notification, icon and wizard on TYPO3 13 and 14.
- CLI command `port-check`: static checks that `packages/` runs unchanged in TYPO3 (imports, routes and mocks, labels, frame hacks, hard-coded URLs, inline scripts, Fluid arguments).
- Recipe `ajax-action` (a button per row → `AjaxRequest` with a spinner → success or warning notification) with `PORTING.md`.
- `npm run sync -- <major> --ref <tag|branch>` builds another TYPO3 tag or branch into a major's slot without changing the pin.
- CI workflow (typecheck and lint, unit, smoke, recipe e2e on 13 and 14) and a manually triggered smoke and recipe e2e against TYPO3 `main` (no schedule until TYPO3 15 support is decided).
- `npm run sync` writes `THIRD-PARTY-NOTICES.md` per TYPO3 version and fails on a bundled library whose license is not allow-listed.
- Sync workflow and `npm run sync:bot`: daily, pins the newest TYPO3 patch tags, syncs, runs smoke and commits the pin as the bot; manual runs take a `tag` and are dry runs by default. Nothing is published.
- Snapshot job (`npm run snapshot`, `snapshot.yml`): installs the pinned TYPO3 with styleguide and a contract fixture extension, locally in a container or on CI, and records the backend frame, its settings, module menu and page tree, the fixture module and the styleguide components into `catalog/v13` and `v14`. Two runs give a byte-identical catalog.
- CLI command `catalog`: searches the recorded markup and prints a fragment.
- Docheader buttons of type `generic` (`GenericButton`), `dropdown` (`DropDownButton` with item, radio, toggle, divider and header items) and `fullyRendered` (`FullyRenderedButton`).
- Contract tests: the fixture module page renders exactly like the recording of real TYPO3 13 and 14 (module layout, docheader, flash messages, icons, infoboxes, head modules).
- Release workflow and `npm run release`: manual releases with dist-tag `latest` through npm trusted publishing, and a bot patch release from the sync workflow only when every commit since the last release is a bot commit. Both stay switched off until the one-time setup in the README is done.

### Changed

- `tbp <command> --help` (and `-h`) prints the help; an unknown command lists the commands and an unknown option points to `--help`, both with exit code 2.
- The package leaves out the maintainer-only sync code (`dist/sync`).
- The package ships `docs/assets`, `docs/maintaining.md` and `docs/port-trial.md` (the README links them), and no longer the repository's `AGENTS.md`; the agent rules are `recipes/_project/guide.md`, which `tbp new` writes into every project.
- `smoke` runs on the module recipe, skips the wizard check when the synced TYPO3 has no `MultiStepWizard` (TYPO3 `main`) and names failed requests and a catalog recorded from another tag.
- `tbp new` prints the module URL and says that the recipe's labels keep their wording.
- The showcase wizard validates each step ("Next" stays locked until title and date are valid), and its tour waits for the step to listen.
- The project guide and skill cover per-step wizard validation, 13's late first slide callback, form field markup, native date inputs and the showcase as the starting point for wizards with inputs.
- The `ajax-action` recipe's extension key is `warmup_demo`: `ajax_action_demo` broke its AJAX route on TYPO3 13.
- The README is a short introduction; development, sync, snapshot, port test and publishing are in `docs/maintaining.md`.
- Module pages get the `TYPO3.settings` recorded in real TYPO3 instead of a hand-written minimum. Core AJAX routes point to `/<major>/typo3/ajax/_core/<id>`; the playground answers `icons` and `usersettings_process`, every other core route with 501.
- The sync bot records changed majors into the catalog in the same commit as the pin, and a release refuses a catalog of another TYPO3 version.

### Fixed

- Fluid-lite escapes variables in `f:if` `then`/`else` and in the `f:be.infobox` message like Fluid; literal text and `f:format.raw` stay raw.
- Icon markup rejects sizes that `IconSize` doesn't know (an icon request with markup as size was reflected unescaped) and escapes the identifier.
- `serve` and `export --serve` answer a malformed URL (`%E0`) with 400; the static server crashed on it. The `serve` index page escapes the project name.
- Exports keep a malformed form body as text like `serve` instead of failing the mock.
- Module pages and the frame load only the core modules the synced tag ships: one missing head module (e.g. `module-docheader.js` before 14.2) stopped every module script on older minors.
- The license gate accepts 13.4.0 and 14.0 to 14.2 (`Contrib/` files under their old names, `@ckeditor/*` dependencies of `rte_ckeditor`).
- The smoke reads the wizard's label source from the manifest (`~labels/` exists from 14.2) and waits for the modal before closing it.
- The wizard recipe and the showcase write `TYPO3.lang` keys literally, so `port-check` checks them.
- `TYPO3.settings.ajaxUrls` keys on TYPO3 13 drop every `ajax_` of the route identifier, like core's `PageRenderer`.
- The TYPO3 14 breadcrumb of a module with page tree links the module with `id=0` and shows the page tree root, like core.
- Icon markup keeps the identifier of an icon alias (e.g. `actions-document-save`) like TYPO3's `IconRegistry`, instead of the alias target.
- A tour `fill` action leaves the field again, so → / ← / h work on the step that filled it.
- Fluid-lite error messages count lines of the template file, including the removed `<html>` wrapper.
- Fluid-lite finds `*.fluid.html` templates, layouts and partials on TYPO3 14, preferred over `*.html` like Fluid 5.
