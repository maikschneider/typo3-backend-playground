---
name: typo3-backend-playground
description: Use when designing or prototyping a TYPO3 13/14 backend UI before writing the extension.
---

# TYPO3 backend playground (`tbp`)

Prototype TYPO3 13.4 and 14.3 backend modules, modals, wizards and web components with the real compiled core CSS and JavaScript, without PHP. The prototype is laid out as the extension it becomes: `packages/<ext_key>/` is copied into TYPO3 unchanged, only the PHP stubs in `Classes/` get real logic.

## When to use

- A new backend module, a modal or multi-step wizard, an AJAX action, or a lit web component for the TYPO3 backend.
- You want screenshots of TYPO3 13 and 14 side by side before writing PHP.
- Not for FormEngine fields or TCA edit forms (not supported yet), frontend plugins, or anything that needs real records.

## Quick start

```sh
tbp new demo --recipe wizard --ext acme/demo
cd demo
tbp serve                      # prints one URL per TYPO3 version and module; reloads on save
tbp shot web_demo --click '#open-wizard' --wait '.modal-multi-step-wizard' --typo3 13,14
tbp port-check
```

`tbp shot` needs a Chromium. A cached Playwright Chromium is found automatically; otherwise run `npx playwright-core install chromium` once. The project's `AGENTS.md` (written by `tbp new`) has the full rules; read it first.

## Recipes

Pick the closest one; each is a complete project with a `PORTING.md`.

| Recipe | Problem | Key files | Shot to start from |
|---|---|---|---|
| `wizard` | button → `Modal.confirm` → `MultiStepWizard` (3 slides + summary) → AJAX save → notification | `Resources/Public/JavaScript/wizard.js`, `Templates/Wizard/Index.html` | `tbp shot web_<key> --click '#open-wizard' --wait '.modal-multi-step-wizard'` |
| `module` | docheader buttons, flash messages, a table, create in `Modal.advanced`, delete after `Modal.confirm` | `imports.js`, `Templates/Imports/Index.html`, `playground/pages/<module>.json` | `tbp shot web_<key>` |
| `ajax-action` | a button per row → `AjaxRequest` with a spinner → success/warning notification | `warmup.js`, `Templates/CacheWarmup/Index.html` | `tbp shot web_<key> --click 'tr[data-site="main"] button' --wait '.alert-success'` |
| `lit-element` | a lit web component (light DOM, reactive properties, core progress bar) that saves through AJAX | `checklist.js`, `Templates/Checklist/Index.html` | `tbp shot web_<key> --click '#<key-with-dashes>-item-2' --click '#<key-with-dashes>-item-3' --wait '.alert-success'` |

`tbp new` renames every spelling of the recipe's extension key: `--ext acme/demo` gives module `web_demo`, JS prefix `@acme/demo/`, ids and CSS classes `demo-…`, label keys `demo.…`.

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
| `TYPO3.settings.ajaxUrls` key | route identifier without any `ajax_` (`port-check` errors) | route identifier |
| Breadcrumb of a page tree module | none | module + page tree root |
| Bootstrap `.progress` | styled | unstyled: use `<typo3-backend-progress-bar>` |
| Template names | `*.html` only | `*.html` and `*.fluid.html` |
| Theme | `data-theme="auto"`, Source Sans | `data-theme="fresh"`, Open Sans |

## Verification loop

1. Edit `packages/<ext>/` (templates, JS, xlf) and the sample data in `playground/`.
2. `tbp port-check`: no errors. It checks imports, routes and mocks, PHP stubs (`Class::method` of every route), labels, icons, frame hacks, hard-coded URLs, inline scripts, Fluid arguments per version and v14 modal triggers.
3. `tbp shot <module-id> --typo3 13,14` for every state you changed (`--click` and `--wait` reach modals; `--frame` shows the module in the backend frame with menu and page tree). It exits non-zero on a console error or failed request.
4. Look at both PNGs in `shots/`. Fix, repeat.
5. Keep the PHP stubs, the page JSON and the mocks in sync: the stubs are what gets ported.

## Porting checklist

Follow the recipe's `PORTING.md`. In short:

1. `tbp port-check` is clean.
2. Copy `packages/<ext>/` into the TYPO3 project, `composer config repositories.local path 'packages/*'`, `composer require <vendor>/<ext>:@dev`, `vendor/bin/typo3 extension:setup`.
3. Replace the sample data in the PHP stubs with real logic; keep the JSON shapes the mocks define.
4. `playground/`, `playground.json`, `shots/` stay behind.
5. Open the module in TYPO3 13 and 14 and compare with the shots; the console must stay clean.

## Known gaps

- No PHP: controllers, AJAX routes and data come from `playground/pages/*.json` and `playground/mocks/`.
- FormEngine (custom fields, TCA edit forms) isn't supported yet.
- The backend frame has no login, toolbar actions, context menus, live search or drag/drop; core modules show placeholders.
- Fluid-lite supports a fixed ViewHelper list (see `AGENTS.md`); anything else renders a red `[unsupported]` badge.

## Pitfalls

- Modals and notifications render in the top frame of the real backend. Pass modal and wizard slide content as DOM nodes or a lit template; a string is shown as text.
- Never write `top.`, `parent.` or `window.TYPO3 =`, never hard-code `/typo3/` URLs (use `TYPO3.settings.ajaxUrls.<route id>`), never put an inline `<script>` in a template (CSP).
- Write `TYPO3.lang['<key>']` with a literal key and list the xlf in `labelFiles`; `port-check` can't check computed keys.
- `MultiStepWizard`: set `MultiStepWizard.setup.forceSelection = false` (the property) or call `unlockNextStep()`; don't import `java-script-module-import-event-handler.js`.
- Lit elements: render into the light DOM (`createRenderRoot() { return this; }`) so the backend CSS applies; use `static properties` (no decorators without a build step); bind form state with `live()` when a failed request has to reset it.
- Datetime values written by your own JS: TYPO3 13 and 14 parse ISO strings differently; prefer core's date picker.
- Keep `ajax_` out of AJAX route identifiers and therefore out of extension keys: TYPO3 13 strips every `ajax_` when it builds `TYPO3.settings.ajaxUrls`, and the JS then reads `undefined`.
- Docheader buttons belong in the page JSON (the controller adds them), not in the template; core throws on a link button without `href`, `title` and `icon`.
