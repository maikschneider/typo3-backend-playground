# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/) for the tool (PLAN.md 1.1).

## [Unreleased]

### Added

- Repository skeleton: npm package `typo3-backend-playground` (bins `typo3-backend-playground` and `tbp`, CLI stub), TypeScript, Biome, `node:test`.
- PHP config evaluator (`src/project/php-config.ts`) that reads `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php` without PHP.
- `npm run sync`: builds `dist/typo3/v13` and `v14` (core assets, TS sources, import map, label modules, `TYPO3.lang` JSON, manifest) from the tags pinned in `typo3-versions.json`.
- Module-only playground server with per-version adapters, module layout and docheader for 13.4 and 14.3, Fluid-lite templates, AJAX mocks and live reload.
- CLI commands `new`, `serve` and `shot`.
- Recipe `wizard` (module → multi-step wizard → AJAX save → notification) with `PORTING.md`.
