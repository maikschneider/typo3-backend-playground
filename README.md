# typo3-backend-playground

Prototype TYPO3 13 and 14 backend UIs (modules, modals, wizards, web components) with the real compiled core CSS and JavaScript, without PHP at runtime. Prototype files are laid out like an extension, so they copy into a TYPO3 extension unchanged.

> **Status: pre-release.** The package is not published yet. The design and roadmap are in [PLAN.md](PLAN.md).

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
tbp catalog modal size                  # markup recorded in real TYPO3; --show <id> prints one fragment
```

`tbp` is also the bin alias of the installed package. `tbp --help` lists every command and option.

## What you get

- **Recipes** for `tbp new`: `wizard` (modal → multi-step wizard → AJAX save → notification), `module` (docheader buttons, flash messages, a table, create and delete through modals and AJAX), `ajax-action` (a button per row → `AjaxRequest` with a spinner → notification) and `lit-element` (a lit web component that saves through AJAX). Each has a `PORTING.md`.
- **`tbp serve`, `tbp shot`**: the module standalone or, with `--frame`, inside the recorded backend frame. `shot` writes one PNG per TYPO3 version and fails on a console error.
- **`tbp port-check`**: static checks that `packages/` runs unchanged in TYPO3 13 and 14 (imports, routes and mocks, PHP stubs, labels, icons, Fluid arguments per version, frame hacks).
- **`tbp catalog`**: markup recorded in real TYPO3 13 and 14 (styleguide components, backend frame, docheader), to copy instead of guessing. Needs no project.
- **`tbp smoke`**: checks the bundled core assets of both versions. Needs no project.

Every project gets an `AGENTS.md` with the rules for writing prototypes. The port itself is tested: CI installs every recipe into real TYPO3 13 and 14 and runs it there ([port test](docs/maintaining.md#port-test)).

## Agent skill

The package ships a companion skill for coding agents, `skills/typo3-backend-playground/SKILL.md`: when to use the playground, the recipes, catalog lookup, the version matrix, the verification loop, the porting checklist and pitfalls. Install it by copying the folder into your agent's skills directory, for example:

```sh
cp -r skills/typo3-backend-playground ~/.claude/skills/
```

## Backend frame

`tbp serve --frame` and `tbp shot <module-id> --frame --typo3 13,14` open modules inside the backend frame recorded in real TYPO3: topbar, module menu with the prototype's modules, page tree with recorded styleguide pages (override with `playground/page-tree.json`), deep links and browser history. There is no PHP, login or persistence behind it; core modules show placeholders, and live search, context menus and drag/drop are disabled. The project's `AGENTS.md` has the details.

## Click dummies

`tbp export --base /my-repo/ --out site` turns a prototype into a static site that runs from any static web server, for example GitHub Pages: the backend frame, the module pages and the mocks, answered in the browser, with a small demo state and a "Reset demo" button. Scenarios in `playground/scenarios/` add a guided tour (text and highlight per step, deep link per step), and `tbp shot --scenario <name> --typo3 13,14` turns a tour into one PNG per step. `examples/showcase` is a complete example. The project's `AGENTS.md` has the format.

## Development

Toolchain, TYPO3 sync, snapshot job and catalog, port test and publishing: [docs/maintaining.md](docs/maintaining.md).

## License

GPL-2.0-or-later, see [LICENSE.txt](LICENSE.txt). The package bundles TYPO3 core assets (GPL-2.0-or-later) and the third-party libraries listed in `dist/typo3/v13/THIRD-PARTY-NOTICES.md` and `dist/typo3/v14/THIRD-PARTY-NOTICES.md`. A prototype that imports core JavaScript forms a combined work with it. That matters only when you distribute the prototype, which then is GPL-2.0-or-later like any TYPO3 extension; local prototypes carry no obligation.
