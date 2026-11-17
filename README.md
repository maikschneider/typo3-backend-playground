# typo3-backend-playground

[![CI](https://github.com/maikschneider/typo3-backend-playground/actions/workflows/ci.yml/badge.svg)](https://github.com/maikschneider/typo3-backend-playground/actions/workflows/ci.yml)

**Prototype TYPO3 13 and 14 backend modules with the real core CSS and JavaScript, without PHP.** When the prototype works, its extension folder goes into TYPO3 unchanged.

**Live demo:** not online yet. The website with the demo is built by [`pages.yml`](https://github.com/maikschneider/typo3-backend-playground/blob/main/.github/workflows/pages.yml); hosting is still open.

| TYPO3 14 | TYPO3 13 |
|---|---|
| ![A multi-step wizard in the TYPO3 14 backend, rendered by the playground](docs/assets/hero-wizard-v14.png) | ![The same wizard in the TYPO3 13 backend](docs/assets/hero-wizard-v13.png) |

> **Status: pre-release.** Not on npm yet. Design and roadmap: [PLAN.md](https://github.com/maikschneider/typo3-backend-playground/blob/main/PLAN.md).

## Who it's for

- **Coding agents** (the main audience): write a module, take a screenshot per TYPO3 version, get a non-zero exit code on any console error. Every project ships an `AGENTS.md`, and a [companion skill](skills/typo3-backend-playground/SKILL.md) covers the rules.
- **Developers**: try a backend UI in seconds. No DDEV, database or login; the browser reloads on save.
- **Pitches**: export a click dummy with a guided tour to any static host, before the PHP exists.

## Quick start

Once published, this will start with `npx typo3-backend-playground new demo --recipe wizard --ext acme/demo`. **Until then, run it from a checkout:**

```sh
git clone https://github.com/maikschneider/typo3-backend-playground.git
cd typo3-backend-playground
npm install
npm run sync 13 14                      # fetch the pinned TYPO3 13 and 14 assets → dist/typo3/
npm run build
npx playwright-core install chromium    # only if no Playwright Chromium is cached yet
alias tbp="node $PWD/dist/cli/index.js"

cd .. && tbp new demo --recipe wizard --ext acme/demo
cd demo
tbp serve                               # http://127.0.0.1:8080/14/typo3/module/web/demo, reloads on save
tbp shot web_demo --click '#open-wizard' --wait '.modal-multi-step-wizard' --typo3 13,14
tbp port-check                          # does packages/demo run unchanged in TYPO3?
```

In a project that installs the package locally (`npm install typo3-backend-playground`), run it as `npx tbp`. `tbp --help` lists every command and option. A project holds the extension in `packages/<ext_key>/`, laid out as it will ship, and sample data and AJAX mocks in `playground/`. Recipes for `tbp new`: `wizard`, `wizard-form`, `module`, `ajax-action`, `lit-element` and `formengine-element`, each with a `PORTING.md`.

## Use cases

### Prototype a backend module

`tbp new <dir> --recipe module --ext <vendor/ext_key>`: docheader buttons, flash messages, a table and the page tree. `tbp serve --frame` and `tbp shot <module-id> --frame` show it inside the backend frame recorded in real TYPO3 (topbar, module menu, page tree, deep links).

![The module recipe in the TYPO3 14 backend frame](docs/assets/module-v14.png)

### Modals and wizards

Core `Modal` and `MultiStepWizard`, opened in the top frame as in the real backend. `--recipe wizard` goes from the module to a wizard, an AJAX save and a notification; `--recipe module` creates and deletes through modals. `--recipe wizard-form` is a wizard with real form fields (text, date, select, switch) that validates each step before "Next" unlocks, validates again in its mock and PHP stub, and adds the saved row to the list. `tbp shot --fill '<selector>=<value>' --check <selector>` screenshots validated form states.

![A modal form over the module recipe in TYPO3 13](docs/assets/modal-v13.png)

### AJAX actions

`--recipe ajax-action`: a button per row calls a route from `AjaxRoutes.php` with a spinner and a notification. A mock in `playground/mocks/` answers each route: JSON, or JavaScript with state, delays and errors.

![A success notification after an AJAX action in TYPO3 14](docs/assets/ajax-action-v14.png)

### Lit elements

`--recipe lit-element`: a web component with core's `lit` and backend elements from the import map, saving through AJAX.

![A lit checklist with core's progress bar in TYPO3 13](docs/assets/lit-element-v13.png)

### Edit forms and custom FormEngine elements

`tbp serve` answers core's `record_edit` route with an edit form composed from the extension's `Configuration/TCA/<table>.php`, made of field rows recorded in real TYPO3, and core's `form-engine.js` runs on it: tabs, required fields, change tracking, save into the demo state. `--recipe formengine-element` adds a custom element (`renderType`) with its `AbstractFormElement` class.

![A custom star rating element in core's edit form in TYPO3 14](docs/assets/formengine-element-v14.png)

### Click dummies with a guided tour

`tbp export --base /my-repo/ --out site` writes a static site for any static host (GitHub Pages, Netlify, `python3 -m http.server`): the backend frame, the module pages and the mocks, answered in the browser, with demo state and a "Reset demo" button. Scenarios in `playground/scenarios/` add a guided tour, and `tbp shot --scenario <name> --typo3 13,14` turns it into slides. [`examples/showcase`](examples/showcase) is a complete example; it is also the live demo.

![The showcase tour at its wizard step in TYPO3 14](docs/assets/tour-v14.png)

### Port to a real extension

`tbp port-check` finds what wouldn't run in TYPO3 (imports, routes and mocks, PHP stubs, labels, icons, Fluid arguments per version) and names file, line and TYPO3 version. Then copy `packages/<ext_key>/` into a TYPO3 project; only the PHP stubs in `Classes/` need real logic, as the recipe's `PORTING.md` describes. CI proves it: the [port test](docs/maintaining.md#port-test) installs every recipe unchanged into real TYPO3 13 and 14 and clicks through it.

![The module recipe installed unchanged in a real TYPO3 14](docs/assets/port-test-real-v14.png)

## For agents

- `tbp shot` exits non-zero on a console error, a failed request or a missing `--wait` selector; `tbp port-check` exits non-zero on errors.
- `tbp catalog modal size` searches the markup recorded in real TYPO3 13 and 14 (styleguide components, backend frame, docheader); `--show <id>` prints one fragment. Copy instead of guessing.
- `tbp new` writes an `AGENTS.md` with the rules, the version matrix and the pitfalls into every project.
- The companion skill ships in the package. Copy it into your agent's skills directory, e.g. `cp -r skills/typo3-backend-playground ~/.claude/skills/`.
- `tbp smoke` checks the bundled core assets of both versions; `tbp --help` prints where the core TypeScript sources are, to look up APIs.

## How it works

- **Real core assets**: the compiled CSS and JavaScript of the pinned TYPO3 tags, unpatched, synced from the TYPO3 repository.
- **Import map**: core's and the extension's `JavaScriptModules.php` become the import map, so bare imports such as `@typo3/backend/modal.js` resolve as in TYPO3.
- **Recorded markup**: a snapshot job records the backend frame, docheader and components in real TYPO3, and contract tests compare the playground with the recording.
- **Fluid-lite**: a strict Fluid subset renders the templates; it throws on ViewHelper arguments the TYPO3 version doesn't know.
- **Mocks**: one file per AJAX route in `playground/mocks/` stands in for the PHP controller, and `playground/pages/<module>.json` holds what the controller would assign.

## Supported versions

| | TYPO3 13 | TYPO3 14 |
|---|---|---|
| Pinned version | 13.4 LTS | 14.3 |
| Patch updates | sync bot | sync bot |
| Theme, font | `auto`, Source Sans | `fresh`, Open Sans |
| Module parent `web` | Web | alias of Content |
| Oldest supported tag | 13.4.20 | 14.0.0 |
| Dark mode | yes | yes |

`"colorScheme": "dark"` (or `light`, default `auto`) in `playground.json` switches the color scheme; `tbp shot --color-scheme light,dark` takes one screenshot per scheme. The project `AGENTS.md` has the full version matrix.

## Limits

- No PHP at runtime: controllers are stubs, data is sample data, and there is no login or persistence. Core modules show placeholders; live search, context menus and drag and drop are disabled.
- Edit forms compose six recorded field types (plus nearest matches) from `Configuration/TCA/<table>.php`; no palettes, inline or file relations, no DataHandler, and `export` skips them.
- TYPO3 15 support is open: core main removed `MultiStepWizard` (see PLAN.md, "v15 readiness").

## Documentation

- [Project guide](recipes/_project/guide.md): the rules for writing prototypes; `tbp new` writes it into every project as `AGENTS.md`.
- [Companion skill](skills/typo3-backend-playground/SKILL.md) for coding agents.
- [docs/maintaining.md](docs/maintaining.md): toolchain, TYPO3 sync, snapshot and catalog, port test, website, publishing.
- [CHANGELOG.md](CHANGELOG.md)

## License

GPL-2.0-or-later, see [LICENSE.txt](LICENSE.txt). The package bundles TYPO3 core assets (GPL-2.0-or-later) and the third-party libraries listed in `dist/typo3/v13/THIRD-PARTY-NOTICES.md` and `dist/typo3/v14/THIRD-PARTY-NOTICES.md`. A prototype that imports core JavaScript forms a combined work with it. That matters only when you distribute the prototype, which then is GPL-2.0-or-later like any TYPO3 extension; local prototypes carry no obligation.
