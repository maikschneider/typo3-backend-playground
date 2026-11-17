# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/) for the tool (PLAN.md 1.1).

## [Unreleased]

### Added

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

- Module pages get the `TYPO3.settings` recorded in real TYPO3 instead of a hand-written minimum. Core AJAX routes point to `/<major>/typo3/ajax/_core/<id>`; the playground answers `icons` and `usersettings_process`, every other core route with 501.
- The sync bot records changed majors into the catalog in the same commit as the pin, and a release refuses a catalog of another TYPO3 version.

### Fixed

- Icon markup keeps the identifier of an icon alias (e.g. `actions-document-save`) like TYPO3's `IconRegistry`, instead of the alias target.

- Fluid-lite error messages count lines of the template file, including the removed `<html>` wrapper.
- Fluid-lite finds `*.fluid.html` templates, layouts and partials on TYPO3 14, preferred over `*.html` like Fluid 5.
