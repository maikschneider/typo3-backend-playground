# typo3-backend-playground

Prototype TYPO3 13 and 14 backend UIs (modules, modals, wizards) with the real compiled core CSS and JavaScript, without PHP at runtime. Prototype files are laid out like an extension, so they copy into a TYPO3 extension unchanged.

> **Status: pre-release, nothing usable yet.** The package is not published. The design and roadmap are in [PLAN.md](PLAN.md).

## Development

Requires Node ≥ 22.18. No PHP, Composer or bun needed.

```sh
npm install
npm run check   # typecheck + lint + unit tests
npm run build   # src/ → dist/
```

`npm run g10 -- <typo3-checkout>…` evaluates every core `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php` of a TYPO3 monorepo checkout with the PHP config evaluator.

## License

GPL-2.0-or-later, see [LICENSE.txt](LICENSE.txt).
