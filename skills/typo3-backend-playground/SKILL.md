---
name: typo3-backend-playground
description: Use when designing or prototyping a TYPO3 13/14 backend UI before writing the extension.
---

# TYPO3 backend playground (`tbp`)

Prototype TYPO3 13.4 and 14.3 backend modules, modals, wizards and web components with the real compiled core CSS and JavaScript, without PHP. The prototype is laid out as the extension it becomes: `packages/<ext_key>/` is copied into TYPO3 unchanged, only the PHP stubs in `Classes/` get real logic.

## When to use

- A new backend module, a modal or multi-step wizard, an AJAX action, or a lit web component for the TYPO3 backend.
- You want screenshots of TYPO3 13 and 14 side by side before writing PHP.
- A click dummy: a static site with a guided tour that shows a backend workflow before it is built (pitches, demos).
- A TCA edit form or a custom FormEngine element (`renderType`): `tbp serve` composes core's edit form from `Configuration/TCA/<table>.php` with recorded field rows, and `form-engine.js` validates, switches tabs and saves into the demo state.
- Not for frontend plugins, inline/file relations, or anything that needs real records or DataHandler.

## Quick start

```sh
tbp new demo --recipe wizard --ext acme/demo
cd demo
tbp serve                      # prints one URL per TYPO3 version and module; reloads on save
tbp shot web_demo --click '#open-wizard' --wait '.modal-multi-step-wizard' --typo3 13,14
tbp port-check
```

`tbp shot` needs a Chromium. A cached Playwright Chromium is found automatically; otherwise run `npx playwright-core install chromium` once. With the package installed locally, run `npx tbp …`. The project's `AGENTS.md` (written by `tbp new`; in the package: `recipes/_project/guide.md`) has the full rules; read it first.

## Recipes

Pick the closest one; each is a complete project with a `PORTING.md`. `web_<key>` is the module identifier `tbp new` prints: the extension key without underscores (`acme/newsletter_wizard` → `web_newsletterwizard`); selectors use the key with dashes (`newsletter-wizard`).

| Recipe | Problem | Key files | Shot to start from |
|---|---|---|---|
| `wizard` | button → `MultiStepWizard` (name, options, summary, processing) → AJAX save → notification; a second button resets after `Modal.confirm` | `Resources/Public/JavaScript/wizard.js`, `Templates/Wizard/Index.html` | `tbp shot web_<key> --click '#open-wizard' --wait '.modal-multi-step-wizard'` |
| `wizard-form` | docheader button → `MultiStepWizard` with text, date, select and switch; per-step validation ("Next" locked while invalid) → summary → AJAX create validated again by mock and PHP → notification → list reloads from the demo state | `event-wizard.js`, `event-list.js`, `playground/mocks/<key>_create.mjs`, `Classes/Controller/EventAjaxController.php` | `tbp shot web_<key> --click '.t3js-<key-with-dashes>-new' --wait '#<key-with-dashes>-title[data-ready]' --fill '#<key-with-dashes>-title='` |
| `module` | docheader buttons, flash messages, a table, create in `Modal.advanced`, delete after `Modal.confirm` | `imports.js`, `Templates/Imports/Index.html`, `playground/pages/<module>.json` | `tbp shot web_<key>` |
| `ajax-action` | a button per row → `AjaxRequest` with a spinner → success/warning notification | `warmup.js`, `Templates/CacheWarmup/Index.html` | `tbp shot web_<key> --click 'tr[data-site="main"] button' --wait '.alert-success'` |
| `formengine-element` | a custom FormEngine element (star rating, `renderType` `starRating`) in core's edit form of the extension's own table; a module links to "New product"; required title, tabs, save into the demo state | `star-rating.js`, `Templates/FormEngine/StarRating.html`, `Classes/Form/Element/StarRatingElement.php`, `ext_localconf.php`, `Configuration/TCA/<table>.php`, `playground/elements/starRating.json` | `tbp shot web_<key> --click '#<key-with-dashes>-new' --wait '<key-with-dashes>-stars button'` |
| `lit-element` | a lit web component (light DOM, reactive properties, core progress bar) that saves through AJAX | `checklist.js`, `Templates/Checklist/Index.html` | `tbp shot web_<key> --click '#<key-with-dashes>-item-2' --click '#<key-with-dashes>-item-3' --wait '.alert-success'` |

`tbp new` renames every spelling of the recipe's extension key: `--ext acme/demo` gives module `web_demo`, JS prefix `@acme/demo/`, ids and CSS classes `demo-…`, label keys `demo.…`. Human labels (module title, headings) keep the recipe's wording; rewrite them in the xlf files.

A modal or wizard with real form fields: start from `wizard-form`, not `wizard`. A field of a TCA record: start from `formengine-element`.

## Edit forms

- URL: `/<13|14>/typo3/record/edit?edit[<table>][<uid>]=edit` (or `[<pid>]=new`); link with `be:link.newRecord`/`be:link.editRecord`. `tbp shot '/record/edit?edit[<table>][1]=edit' --typo3 13,14` screenshots it.
- Composed field types: `input`, `text`, `check`, `select` (`selectSingle`), `datetime`, `link`; `number`/`email`/… use the nearest row, others are skipped. The panel above the form names every nearest match and skip.
- Custom element: `nodeRegistry` entry in `ext_localconf.php` + `renderType` in the TCA + `playground/elements/<renderType>.json` (`template`, `javaScriptModules`, `labelFiles`). Keep the value in a hidden input `name="{name}"` with `data-formengine-validation-rules` and dispatch `change` on it.
- Records live in `playground/state.json` under `records.<table>.<uid>` (strings). No DataHandler, no relations; `export` skips edit forms.

## Build a new interaction

Core has no component for most new interactions. Compose one: search the catalog (`tbp catalog input`, `select`, `modal`, `--show <id>` for states) → pick the core component that carries it (`MultiStepWizard`, `Modal`, `Notification`; read its TypeScript for 13 and 14) → compose from the closest recipe → validate per step in the browser and again in the mock (same rules, 400 naming the fields; the PHP stub copies both) → `tbp shot` every state with `--fill`/`--wait`, light and dark → `tbp port-check`. The guide's "Build a new interaction" has the commands.

## Click dummies

```sh
tbp export --base /my-repo/ --out site --serve   # static site: frame, module pages, core assets, mocks in the browser
tbp shot --scenario <name> --typo3 13,14         # one PNG per tour step (slides)
```

- The site runs from any static web server below `--base`, not from `file://`.
- `playground/state.json` is the demo state; `.mjs` mocks get it as the second argument (`(request, state) => ({ body })`) and may change it. Load data that changes through an AJAX route: pages are rendered once.
- `playground/scenarios/<name>.json`: `{"title", "steps": [{"title", "text", "module", "params", "actions", "highlight"}]}`, actions `click`, `fill` + `value`, `check`, `wait` (module iframe first, then the top frame; no shadow roots). Deep link: `/<13|14>/typo3/?tour=<name>&step=<n>`.
- Core's page tree selects a node only on a click with `detail` 1: the tour's `click` sends that. Use the tree search (`#toolbarSearch`) to reveal a node; toggles depend on the stored expand state.
- Start from `examples/showcase` in the package (module + wizard + page tree + tour).

## Copy core markup instead of guessing

```sh
tbp catalog progress           # fragments whose id or title contain every word, per version
tbp catalog --show components/progress-indicators/value --typo3 14
```

The catalog holds markup recorded in real TYPO3 13 and 14: styleguide components, the backend frame, the docheader. Look up core JavaScript APIs in the TypeScript sources shipped in the package; `tbp --help` prints their directories (`…/dist/typo3/v13/sources/`, `…/v14/sources/`, one folder per system extension). The compiled JS is minified.

## Version matrix

| | TYPO3 13.4 | TYPO3 14.3 |
|---|---|---|
| Module parent `web` | Web | alias of `content` (Content) |
| Docheader | buttons bar only | breadcrumb + reload button added by core |
| Modals | Bootstrap modal in `typo3-backend-modal` | native `<dialog>` in `typo3-backend-modal` |
| JS labels | `TYPO3.lang` via `labelFiles` | same, plus `~labels/<ext>.<domain>` imports |
| `f:translate domain` | throws | works |
| `.t3js-modal-trigger` content | `data-content` or `data-bs-content` | `data-content` only (`port-check` errors) |
| Edit form | header `Edit <table> "<title>" on …`; field description inside the field item; datetime value with offset | record title + `recordidentity`; description after the label; datetime without offset |
| `TYPO3.settings.ajaxUrls` key | route identifier without any `ajax_` (`port-check` errors) | route identifier |
| Breadcrumb of a page tree module | none | module + page tree root |
| Bootstrap `.progress` | styled | unstyled: use `<typo3-backend-progress-bar>` |
| Template names | `*.html` only | `*.html` and `*.fluid.html` |
| Theme | `data-theme="auto"`, Source Sans | `data-theme="fresh"`, Open Sans |
| Color scheme | `"colorScheme"` in `playground.json` (`auto`, `light`, `dark`); `shot --color-scheme light,dark` | same |

## Verification loop

1. Edit `packages/<ext>/` (templates, JS, xlf) and the sample data in `playground/`.
2. `tbp port-check`: no errors. It checks imports, routes and mocks, PHP stubs (`Class::method` of every route), labels, icons, frame hacks, hard-coded URLs, inline scripts, Fluid arguments per version and v14 modal triggers.
3. `tbp shot <module-id> --typo3 13,14` for every state you changed. `--click`, `--fill '<selector>=<value>'`, `--check` and `--wait` run in the given order and reach modals, validation errors and saved states; `--frame` shows the module in the backend frame with menu and page tree; `--color-scheme light,dark` adds a dark shot. It exits non-zero on a console error or failed request.
4. Look at every PNG in `shots/`. Fix, repeat.
5. Keep the PHP stubs, the page JSON and the mocks in sync: the stubs are what gets ported.
6. Click dummies: `tbp shot --scenario <name> --typo3 13,14` exits 0; look at every slide.

## Porting checklist

Follow the recipe's `PORTING.md`. In short:

1. `tbp port-check` is clean.
2. Copy `packages/<ext>/` into the TYPO3 project, `composer config repositories.local path 'packages/*'`, `composer require <vendor>/<ext>:@dev`, `vendor/bin/typo3 extension:setup`.
3. Replace the sample data in the PHP stubs with real logic; keep the JSON shapes the mocks define.
4. `playground/`, `playground.json`, `shots/` stay behind.
5. Open the module in TYPO3 13 and 14 and compare with the shots; the console must stay clean.

## Known gaps

- No PHP: controllers, AJAX routes and data come from `playground/pages/*.json` and `playground/mocks/`.
- Edit forms compose six recorded field types (plus nearest matches) from `Configuration/TCA/<table>.php`; no palettes, inline or file relations, no DataHandler, and `export` skips them.
- The backend frame has no login, toolbar actions, context menus, live search or drag/drop; core modules show placeholders.
- Fluid-lite supports a fixed ViewHelper list (see `AGENTS.md`); anything else renders a red `[unsupported]` badge.

## Pitfalls

- Modals and notifications render in the top frame of the real backend. Pass modal and wizard slide content as DOM nodes or a lit template; a string is shown as text.
- Never write `top.`, `parent.` or `window.TYPO3 =`, never hard-code `/typo3/` URLs (use `TYPO3.settings.ajaxUrls.<route id>`), never put an inline `<script>` in a template (CSP).
- Write `TYPO3.lang['<key>']` with a literal key and list the xlf in `labelFiles`; `port-check` can't check computed keys.
- `MultiStepWizard`: "Next" starts disabled (`setup.forceSelection`, the property). To validate per step, keep it and lock/unlock "Next" in each slide's callback, as `wizard-form` does; set it to `false` only for a wizard without validation. Don't import `java-script-module-import-event-handler.js`. On 13 the first slide's callback runs after the modal fade: let it set a marker (`data-ready`) and `--wait` for that before `--fill`. TYPO3 15 removes `MultiStepWizard`.
- Lit elements: render into the light DOM (`createRenderRoot() { return this; }`) so the backend CSS applies; use `static properties` (no decorators without a build step); bind form state with `live()` when a failed request has to reset it.
- Datetime values written by your own JS: TYPO3 13 and 14 parse ISO strings differently. A native `<input type="date">` (value always `Y-m-d`) is fine for a plain date; core's date picker has no recipe or catalog fragment.
- Keep `ajax_` out of AJAX route identifiers and therefore out of extension keys: TYPO3 13 strips every `ajax_` when it builds `TYPO3.settings.ajaxUrls`, and the JS then reads `undefined`.
- Docheader buttons belong in the page JSON (the controller adds them), not in the template; core throws on a link button without `href`, `title` and `icon`.
