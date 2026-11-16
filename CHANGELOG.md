# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/) for the tool (PLAN.md 1.1).

## [Unreleased]

### Added

- Repository skeleton: npm package `typo3-backend-playground` (bins `typo3-backend-playground` and `tbp`, CLI stub), TypeScript, Biome, `node:test`.
- PHP config evaluator (`src/project/php-config.ts`) that reads `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php` without PHP.
