# typo3-backend-playground

Prototype TYPO3 13 and 14 backend UIs (modules, modals, wizards) with the real compiled core CSS and JavaScript, without PHP at runtime. Prototype files are laid out like an extension, so they copy into a TYPO3 extension unchanged.

> **Status: pre-release.** The package is not published yet. Module-only mode, the `wizard` and `module` recipes, `smoke` and `port-check` work (phase 1b); the design and roadmap are in [PLAN.md](PLAN.md).

## Quick start (from a checkout)

```sh
npm install
npm run sync 13 14                      # fetch the pinned TYPO3 tags → dist/typo3/v13, v14
npm run build
npx playwright-core install chromium    # only if no Playwright Chromium is cached yet
alias tbp="node $PWD/dist/cli/index.js"

cd .. && tbp new demo --recipe wizard --ext acme/demo
cd demo
tbp serve                               # http://127.0.0.1:8080/14/typo3/module/web/demo
tbp shot web_demo --click '#open-wizard' --wait '.modal-multi-step-wizard' --typo3 13,14
tbp port-check                          # does packages/demo run unchanged in TYPO3?
```

Recipes: `wizard` (modal → multi-step wizard → AJAX save → notification) and `module` (docheader buttons, flash messages, a table, create and delete through modals and AJAX). `tbp smoke` checks the bundled core assets of both TYPO3 versions; it needs no project.

`tbp` is also the bin alias of the installed package. A project's own `AGENTS.md` covers the rules for writing prototypes; each recipe's `PORTING.md` shows how to move `packages/<ext>` into a real TYPO3 project.

## Development

Requires Node ≥ 22.18. No PHP, Composer or bun needed.

```sh
npm run check      # typecheck + lint + unit tests
npm run test:e2e   # recipe click-through and smoke on TYPO3 13 and 14 (needs synced assets + Chromium)
npm run build      # src/ → dist/
```

`npm run sync <major>…` clones the tag pinned in `typo3-versions.json` sparsely into `.cache/` and builds `dist/typo3/v<major>`; `--source <checkout>` uses an existing TYPO3 checkout at that tag instead (one major per call).

`npm run g10 -- <typo3-checkout>…` evaluates every core `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php` of a TYPO3 monorepo checkout with the PHP config evaluator.

## License

GPL-2.0-or-later, see [LICENSE.txt](LICENSE.txt).
