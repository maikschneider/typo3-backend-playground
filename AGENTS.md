# AGENTS.md

## What this is

`typo3-backend-playground` (`tbp`) lets you prototype TYPO3 13.4 and 14.3 backend modules with the real compiled core CSS and JavaScript, without PHP. A prototype project holds the extension in `packages/<ext_key>/`, laid out exactly as it will ship, plus sample data and AJAX mocks in `playground/`. When the prototype is done, `packages/<ext_key>/` is copied into a TYPO3 project unchanged; only the PHP stubs in `Classes/` get real logic.

## Quick start

```sh
tbp new demo --recipe wizard --ext acme/demo   # recipes: wizard, wizard-form, module, ajax-action, lit-element, formengine-element
cd demo
tbp serve                                      # http://127.0.0.1:8080/<13|14>/typo3/module/<path>, reloads on save
tbp shot web_demo --click '#open-wizard' --wait '.modal-multi-step-wizard' --typo3 13,14
tbp port-check                                 # static checks: does packages/ run unchanged in TYPO3?
tbp catalog modal size                         # markup recorded in real TYPO3; --show <id> prints it
```

With the package installed in a project (`npm install typo3-backend-playground`), run `npx tbp …`.

`shot` writes `shots/<module-id>-v13.png` and `-v14.png` and exits non-zero on a console error (failed requests included) or a missing `--wait` selector. `--click`, `--fill '<selector>=<value>'` (also picks a `<select>` option), `--check` and `--wait` run in the order given, so form states need no scenario: `tbp shot web_demo --click '#open-wizard' --wait '#demo-title' --fill '#demo-title=Summer party' --click 'button[name="next"]' --typo3 13,14`. `--color-scheme light,dark` takes one screenshot per scheme (`shots/<module-id>-dark-v13.png`). It needs a Chromium: a cached Playwright Chromium is found automatically, otherwise run `npx playwright-core install chromium` once. `port-check` exits non-zero on errors and names file, line and TYPO3 version; it checks imports, routes and mocks, the PHP stubs behind every route, labels, icons, frame hacks, hard-coded URLs, inline scripts and Fluid arguments per version. `tbp smoke` checks the package's core assets on both versions; it needs no project. `tbp catalog` searches the markup recorded in real TYPO3 13 and 14 (styleguide components, backend frame, docheader); copy from it instead of guessing core markup.

## Backend frame

Use `tbp serve --frame` or `tbp shot <module-id> --frame --typo3 13,14` to open modules inside the recorded backend frame. Standalone mode remains the default. Framed screenshots are named `shots/<module-id>-frame-v13.png` and `-v14.png`; click and wait selectors search the module iframe and then the top frame (modals and notifications).

The module menu combines recorded core modules with the project's `Modules.php`. Modules inherit their parent's navigation component unless `inheritNavigationComponentFromMainModule` is false (as in the wizard recipe). The module recipe inherits the page tree. Tree selection passes `id=` to the module; reload and browser back/forward preserve the deep link. Set `startModule` in `playground.json` to choose the initial module.

The page tree uses recorded styleguide pages. Override it with `playground/page-tree.json`, an array of core tree nodes (`identifier`, `parentIdentifier`, `name`, `depth`, `stateIdentifier`, `icon`, `hasChildren`, `expanded`); copy the shape from `catalog/v13/frame/page-tree-data.json` or its v14 equivalent. Tree data is sample data, not TYPO3 records. Drag/drop and context actions are disabled; core modules show placeholders, live search is disabled, and unsupported backend actions answer 501. There is no PHP, login or persistence behind the frame.

## Click dummies

A click dummy is the prototype as a static site: viewers open a URL and click through the backend, guided by a tour, without Node or an install.

```sh
tbp export --base /my-repo/ --out site --serve   # writes site/, then serves it at http://127.0.0.1:8080/my-repo/
tbp shot --scenario plan-an-event --typo3 13,14  # one PNG per tour step: shots/plan-an-event-v13-01.png, …
```

- `export` writes the backend frame, every module page, the core assets and the mocks to `--out` (emptied first). It runs from any static web server (GitHub Pages, Netlify, `python3 -m http.server`), not from `file://`. `--base` is the URL path it is served from (default `/`). Mocks run in the browser; the export ships no PHP, templates, xlf or page JSON.
- Demo state: `playground/state.json` is the start state. An `.mjs` mock gets it as the second argument and may change it: `export default (request, state) => ({ body })`. An export keeps it per browser tab, `tbp serve` in memory until it stops. "Reset demo" restores the start. Pages are rendered once, so data that changes has to come from an AJAX route.
- Scenarios: `playground/scenarios/<name>.json` is `{"title", "steps": [{"title", "text", "module", "params", "actions", "highlight"}]}`; the first step needs a `module`. Actions: `{"click": sel}`, `{"fill": sel, "value": "…"}` (also for `<select>`), `{"check": sel}`, `{"wait": sel}`; selectors are looked up in the module iframe, then in the top frame, not inside shadow roots. Next continues from the current screen; Back, reloads and deep links (`/<13|14>/typo3/?tour=<name>&step=<n>`) replay from step 1 on a fresh demo state. Keys: → and ← (PageDown, PageUp), `h` hides the overlay.
- The badge "Prototype · sample data" is on by default; `"badge"` in `playground.json` changes the text or hides it (`false`). The presenter lives outside the TYPO3 markup and adds nothing to `packages/`.
- `examples/showcase` in the package is a complete click dummy: a module whose list loads through AJAX, a wizard with real form fields (text, date, select, switch) that creates a record into the demo state, the page tree, and a tour. Its wizard validates each step like the `wizard-form` recipe, which is the same interaction without the page tree, ready to `tbp new`.

## Edit forms

`tbp serve` answers core's `record_edit` route (`/<13|14>/typo3/record/edit?edit[<table>][<uid>]=edit`, `…[<pid>]=new`) with an edit form composed from `packages/*/Configuration/TCA/<table>.php`, and core's `form-engine.js` runs on it: tabs, required fields (field and tab marked, save blocked) and change tracking. Link to it with `be:link.newRecord` and `be:link.editRecord`.

- Every field row is real TYPO3 markup, recorded per TYPO3 version from a fixture table: `input`, `text`, `check` (`checkboxToggle`), `select` (`selectSingle`), `datetime` and `link`. `number`, `email`, `password`, `color`, `slug`, `uuid` (as `input`) and `radio` (as `select`) use the nearest row; other types are skipped. A panel above the form lists every nearest match and skip; look the real markup up with `tbp catalog formengine <type>`.
- Compose takes the label, description, `required`, `max`, `items` and the value; other config keys are listed as differences. `showitem` of the first `types` entry gives the fields and `--div--` tabs; palettes, `Overrides/`, `columnsOverrides`, flex, inline and file fields are not composed.
- Save posts `data[<table>][<uid>][<field>]` into the demo state (`records.<table>.<uid>` in `playground/state.json`, values as strings) and reloads the form, which shows what was posted; "Save and close" goes back to `returnUrl`. A new record gets the next free uid. There is no DataHandler: no record validation beyond FormEngine's, no relations, no history.
- Custom elements: register the node in `ext_localconf.php` (`$GLOBALS['TYPO3_CONF_VARS']['SYS']['formEngine']['nodeRegistry'][<timestamp>] = ['nodeName' => …, 'priority' => …, 'class' => …::class]`) and use its `renderType` in the TCA. `playground/elements/<renderType>.json` says what its `render()` does: `template` (Fluid, variables `id`, `name`, `value`, `label`, `config`), `javaScriptModules` and `labelFiles`. The playground wraps it in the recorded field row with label and description, like `renderLabel()` and `renderFieldInformation()`. The `formengine-element` recipe has a star rating element and its PHP.
- A custom element keeps its value in a hidden input named `{name}` with `data-formengine-validation-rules`; dispatch `change` on it after every change, so FormEngine marks the field as changed.
- `tbp shot '/record/edit?edit[<table>][<uid>]=edit' --typo3 13,14` screenshots a form (`shots/record-edit-<table>-<uid>-v13.png`); in the frame, open it from the module with `--click`. Edit forms need `tbp serve`: `export` doesn't include them.

## Folders

| Path | Ported? | Contents |
|---|---|---|
| `packages/<ext_key>/` | yes, unchanged | `composer.json`, `ext_localconf.php` (only the FormEngine `nodeRegistry` is read), `Configuration/` (`Backend/Modules.php`, `Backend/AjaxRoutes.php`, `JavaScriptModules.php`, `Icons.php`, `Services.yaml`, `TCA/<table>.php`), `Resources/Private/Templates/`, `Resources/Private/Language/*.xlf`, `Resources/Public/JavaScript/*.js`, PHP stubs in `Classes/` |
| `playground/pages/<module-id>.json` | no | what the controller would do: `template`, `variables` (`assign()`), `labelFiles` (`addInlineLanguageLabelFile()`), `docHeader.buttons` (`ButtonBar::addButton()`), `flashMessages` (`addFlashMessage()`) |
| `playground/mocks/<route-id>.json` / `.mjs` | no | AJAX responses, one per route in `AjaxRoutes.php` |
| `playground/elements/<renderType>.json` | no | what a custom FormEngine element's `render()` does: `template`, `javaScriptModules`, `labelFiles` |
| `playground/state.json`, `playground/scenarios/<name>.json`, `playground/page-tree.json` | no | demo state, guided tours and page tree of a click dummy |
| `playground.json` | no | project settings (`typo3` majors, `startModule`, `badge`, `colorScheme`) |
| `PORTING.md` | no | how to install the extension in TYPO3 |

Never edit the package's `dist/` (core assets).

## Rules

- PHP config files (`Modules.php`, `AjaxRoutes.php`, `JavaScriptModules.php`, `Icons.php`, `TCA/<table>.php`) must be plain `return [...]` arrays of literals and `::class` constants; the playground reads them without PHP.
- Import only bare specifiers (`@typo3/backend/modal.js`, `@acme/demo/wizard.js`). Every own prefix is registered in `Configuration/JavaScriptModules.php`.
- Never write `top.`, `parent.` or `window.TYPO3 =`, never hard-code `/_t3/`, `/_ext/` or `/typo3/` URLs, and never put an inline `<script>` in a template. AJAX URLs come from `TYPO3.settings.ajaxUrls.<route id>`.
- Every route in `AjaxRoutes.php` needs a mock and every mock needs a route, and its `target` needs the class and method in `Classes/`. Keep `ajax_` out of route identifiers (and so out of extension keys): TYPO3 13 removes every `ajax_` from them in `TYPO3.settings.ajaxUrls`. A route without a mock answers 501. A mock is a JSON body, an envelope `{status, headers, body, delay}`, or an `.mjs` module exporting `(request, state) => envelope` (`state`: see "Click dummies").
- Labels live in xlf. Templates use full `LLL:EXT:` keys (or `extensionName`); JS reads `TYPO3.lang['<key>']` from the files listed in `labelFiles`, which works on 13 and 14. Write the key literally so `port-check` can check it. `~labels/<ext>.<domain>` imports are 14-only.
- Docheader buttons and flash messages come from the controller, so they live in the page JSON, not in the template. Button types: `link`, `input`, `generic`, `dropdown` (items `item`, `radio`, `toggle`, `divider`, `header`) and `fullyRendered`. A link button needs `href`, `title` and `icon`, an input button `name`, `value`, `title` and `icon`, a generic button `label` and `icon`, a dropdown `label`, `items` and `icon` or `showLabelText`; core throws otherwise, and so does the playground. The module recipe's `PORTING.md` maps every key to its PHP call.
- Keep the PHP stubs in sync with the page JSON and the mocks: they are what gets ported.
- `tbp new` renames keys and identifiers only; rewrite the recipe's human labels (module title, headings) in the xlf files.
- Look up core APIs in the TypeScript sources, `dist/typo3/v13/sources/` and `dist/typo3/v14/sources/` inside the package (`tbp --help` prints both paths). The compiled JS is minified.

## Fluid-lite

Templates are rendered by a strict Fluid subset so they port unchanged:

- `<f:layout name="Module" />`, `f:section`, `f:render` (sections and partials)
- `{var}`, `{var.sub}`, `{var -> f:format.raw()}`, `f:for`, `f:if` with `{var}`, `!{var}` or `{var} == 'literal'` (`f:then`/`f:else`)
- `f:translate` (full `LLL:EXT:` key or `key` + `extensionName`), `core:icon`, `f:uri.resource`, `f:be.pageRenderer`, `f:asset.module`, `f:be.infobox`, `f:be.link`, `be:link.editRecord` and `be:link.newRecord` (declare `xmlns:be`; they link to the composed edit form)

An argument the targeted TYPO3 version doesn't register throws, as in real Fluid (example: `f:translate domain` doesn't exist in 13). Any other ViewHelper renders as a red `[unsupported]` badge. Name templates `*.html`: 13 only finds `.html`, 14 finds both.

## Version matrix

| | TYPO3 13.4 | TYPO3 14.3 |
|---|---|---|
| Module parent `web` | Web | alias of `content` (Content) |
| Docheader | buttons bar only | breadcrumb + reload button (right, group 90) added by core |
| Flash messages | top of the module body | inside `.typo3-messages-container` |
| Theme / font | `data-theme="auto"`, Source Sans | `data-theme="fresh"`, Open Sans |
| JS labels | `TYPO3.lang` via `labelFiles` | same, plus `~labels/` |
| `f:translate domain` | throws | works |
| `.t3js-modal-trigger` content | `data-content` or `data-bs-content` | `data-content` only |
| `TYPO3.settings.ajaxUrls` key | route identifier without any `ajax_` | route identifier |
| Breadcrumb of a page tree module | none | module (`?id=0`) + page tree root (site name; the playground shows the project name) |
| Bootstrap `.progress` | styled | unstyled: use `<typo3-backend-progress-bar>` (both) |
| Edit form header | `Edit <table> "<title>" on …`, description inside the field item | record title plus a `recordidentity` line, description after the label |
| Datetime value in the form | `2027-01-01T00:00:00+00:00` (`date('c')`) | `2027-01-01T00:00:00` |
| Color scheme | `"colorScheme"` in `playground.json`: `auto` (default, follows the browser), `light`, `dark` → `data-color-scheme` | same |

## Build a new interaction

Core has no ready component for most new interactions (a modal with a validated multi-step form, say). Compose one from core parts:

1. Search the catalog: `tbp catalog input`, `tbp catalog select`, `tbp catalog modal`; `--show <id>` prints the markup with its states (`components/input/state`).
2. Pick the core component that carries it: `@typo3/backend/multi-step-wizard.js` for steps, `@typo3/backend/modal.js` for one dialog, `@typo3/backend/notification.js` for feedback. Read its TypeScript in `dist/typo3/v13/sources/` and `v14/sources/` and compare both.
3. Compose from the closest recipe (`wizard-form` for a form wizard) and keep its layout: slides as DOM nodes, labels in xlf, AJAX through a route and its mock.
4. Validate twice: per step in the browser (see "Wizard gotchas"), and in the mock with the same rules and a 400 that names the invalid fields. The PHP stub copies the mock's rules and response shape.
5. Shoot every state on both versions, then look at every PNG: `tbp shot <module-id> --click '<open>' --wait '#<field>[data-ready]' --fill '#<field>=' --typo3 13,14` for the invalid step, then the summary and the saved list, with `--color-scheme light,dark` and `--out shots/<state>` per state.
6. `tbp port-check` must report no errors; then port with `PORTING.md`.

## Modal gotchas

- Modals and notifications opened from a module render in the top frame of the real backend. Pass modal content (and wizard slides) as DOM nodes or a lit template; a string is shown as text.
- `Modal.advanced()`/`Modal.confirm()` button triggers get `(event, modal)`; close with `modal.hideModal()`.

## Lit element gotchas

- Render into the light DOM (`createRenderRoot() { return this; }`) so the backend CSS styles the element; the shadow DOM gets none of it.
- Plain JavaScript has no decorators: declare `static properties`. `lit`, `lit/directives/*` and core elements (`@typo3/backend/element/*`) come from core's import map.
- Pass server data as a JSON attribute (`items="{itemsJson}"`, the controller assigns `json_encode()`), and bind form state with `live()` when a failed request has to reset it.

## Forms

- Copy field markup from `tbp catalog` (`tbp catalog select`, `--show components/select/state` for the error state): `.form-group`, `.form-label`, `.form-control`/`.form-select`, `.form-check.form-switch`; mark errors with `.has-error` on `.form-group` and `.is-invalid` on the field.
- A native `<input type="date">` is fine for a plain date: its value is always `Y-m-d` on 13 and 14. Core's date picker (`@typo3/backend/date-time-picker.js`) has no recipe or catalog fragment, and is untested in a wizard, whose modal renders in the top frame.

## Wizard gotchas

- Pass slide content to `MultiStepWizard.addSlide()` as DOM nodes; a string is inserted as text.
- "Next" starts disabled on every slide (`MultiStepWizard.setup.forceSelection`, true by default; set the property, not `set('forceSelection', …)`). Unlock it per slide, or set it to `false` for a wizard without validation.
- Validate per step: keep `forceSelection` (true, the default), and in each slide's callback (the 6th `addSlide()` argument, run on every visit) unlock "Next" only while the fields are valid; slides without fields (the summary too) call `unlockNextStep()` in theirs. Assign `oninput` instead of adding listeners, so they don't pile up on revisits:
  ```js
  MultiStepWizard.addSlide('basics', title, slide, SeverityEnum.info, step, () => {
    const validate = () => {
      const valid = titleInput.value.trim() !== '';
      titleInput.closest('.form-group').classList.toggle('has-error', !valid);
      valid ? MultiStepWizard.unlockNextStep() : MultiStepWizard.lockNextStep();
    };
    titleInput.oninput = validate;
    titleInput.dataset.ready = '';
    validate();
  });
  ```
  The `wizard-form` recipe does this for a text field, a date, a select and a switch, shows errors only once a field was changed, and validates the same rules in its mock and PHP stub.
- 13 runs the first slide's callback after the modal has faded in (`typo3-modal-shown`), 14 right away. `.carousel-item.active` matches before that on 13, so a `--fill` or scenario `fill` can land before the callback listens. Let the callback set a marker (`data-ready` above) and wait for it.
- Don't import `@typo3/backend/java-script-module-import-event-handler.js`. The backend frame loads it, and so does the playground; without it the wizard's progress tracker is missing.
- TYPO3 15 removes `MultiStepWizard` without a replacement; a wizard prototype ports to 13 and 14 only.

## Done means

- `tbp port-check` reports no errors.
- `tbp shot <module-id> --typo3 13,14` exits 0 for every state you changed: `--click`, `--fill`, `--check` and `--wait` reach modals, validation errors and the saved state. Add `--color-scheme light,dark` when the UI has its own colors.
- You looked at every PNG.
- The PHP stubs, page JSON and mocks agree; a custom FormEngine element's class renders what its `playground/elements/<renderType>.json` describes.
- For a click dummy: `tbp shot --scenario <name> --typo3 13,14` exits 0 and you looked at every slide.

## Working on this repository

- Source of truth: `PLAN.md`. Keep it as-built: mark deviations with `[as-built]`.
- Toolchain: Node ≥ 22.18, npm, `tsc`, `node:test`, Biome, `playwright-core`. No bun, no PHP. TS sources run directly (`node file.ts`); imports use `.ts` extensions.
- `npm run sync 13 14` before anything that serves pages or runs the unit tests (`dist/typo3/` is not committed). `npm run test:e2e` clicks the wizard, wizard-form, module, ajax-action and lit-element recipes and runs `smoke` on both majors. CI (`.github/workflows/ci.yml`) runs `check:static`, `test`, `smoke` and `test:recipes:13`/`14`; change a gate in `package.json`, never only in the workflow.
- `npm run port-test -- <13|14> --docker` installs every recipe unchanged into real TYPO3 and runs the same flows as the recipe e2e (`tests/e2e/recipes/flows.ts`); `snapshot.yml` runs it on CI. A new recipe needs a flow there. Maintainer docs (sync, snapshot, port test, publishing) live in `docs/maintaining.md`; the README stays a short user intro.
- `skills/typo3-backend-playground/SKILL.md` is the companion skill that ships in the package; keep its commands and version matrix in sync with the CLI and the guide. `docs/port-trial.md` is the manual fresh-agent trial (G5).
- Before every commit: `npm run check` (typecheck + lint + unit) green on the final tree. New tests must fail without the code they cover.
- Every `port-check` rule has a seeded violation in `tests/unit/port-check.test.ts`; a new rule gets one too.
- Conventional Commits. One PR per phase, base `main`.
- Never publish to npm, push tags or create releases. `package.json` stays `"private": true` until Maik approves the first release.
- Bot-owned paths (from phase 2/3): `typo3-versions.json`, `catalog/**`. Never hand-edit them; `npm run snapshot -- <13|14>` re-records a version (add `--docker` without host PHP, `--verify` to compare only).
- `minimumTags` in `src/sync/config.ts` is the oldest tag per major that `sync` accepts (G2, PLAN.md 9). A tag in a major's slot needs its own catalog (`npm run snapshot`): the frame recorded for one minor doesn't fit another minor's JavaScript. Differences between minors key on `manifest.features` or on files the synced tag ships, not on the major number.
- `snapshot/fixture` is a playground project and the contract fixture extension at once: its PHP controller and `playground/pages/web_tbpfixture.json` describe the same page. Change both and re-record, then `tests/contract` must stay green on 13 and 14.
- Edit forms compose from the recorded form of the fixture table `tx_tbpfixture_item` (`snapshot/fixture/packages/tbp_fixture/Configuration/TCA/`, one field per composable type, record 4711 from `tbp-fixture:record --create`). `tests/contract/edit-form.test.ts` composes that table from its TCA and `playground/state.json` and compares it with the recorded form; change the TCA, the state and `fixtureFields` in `src/server/edit-form.ts` together and re-record.
- `tests/fixtures/**` are verbatim core files (GPL) from the tag in their path; `tests/data/**` is derived from a tag (see its README). `tests/oracle/**` is copied spike code. Fixtures and oracle are excluded from linting; don't reformat them. `tests/golden/**` are Fluid-lite goldens.
- Shell markup (`src/shell/v13.ts`, `v14.ts`, `components.ts`) mirrors core templates and classes of the pinned tags; quote what you mirror in the doc comment.
- `recipes/_project/guide.md` is the `AGENTS.md` that `tbp new` writes into every project; keep it in sync with the user-facing sections above.
- `examples/showcase` is a playground project, not a recipe: `tests/unit/port-check.test.ts` keeps it clean, and `tests/e2e/export/` runs its tour from a static export below a sub-path on 13 and 14. Change its scenario and those tests together.
- Browser code of exported sites lives in `src/client/` (DOM types only there); `src/export/browser-modules.ts` copies it with every module it imports, so it may import only relative, browser-safe modules (no `node:`). Logic that `serve` and exports share (icons, core AJAX answers, mock envelopes) stays in those browser-safe modules.
