# AGENTS.md

Rules for agents working **on this repository**. The user-facing agent guide (quick start, recipes, porting) replaces this stub in phase 1a (PLAN.md 6.3).

- Source of truth: `PLAN.md`. Keep it as-built: mark deviations with `[as-built]`.
- Toolchain: Node ≥ 22.18, npm, `tsc`, `node:test`, Biome. No bun, no PHP. TS sources run directly (`node file.ts`); imports use `.ts` extensions.
- Before every commit: `npm run check` (typecheck + lint + unit) green on the final tree. New tests must fail without the code they cover.
- Conventional Commits. One PR per phase, base `main`.
- Never publish to npm, push tags or create releases. `package.json` stays `"private": true` until Maik approves the first release.
- Bot-owned paths (from phase 2/3): `typo3-versions.json`, `catalog/**`. Never hand-edit them.
- `tests/fixtures/**` are verbatim core files (GPL) from the tag in their path. `tests/oracle/**` is copied spike code. Both are excluded from linting; don't reformat them.
- PHP config files are read by `src/project/php-config.ts`, which accepts literals only (PLAN.md 3.6).
