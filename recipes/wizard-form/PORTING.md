# Porting the wizard-form prototype

`packages/wizard_form_demo/` is the extension. Everything below `playground/` is sample data for the playground and is never ported.

## Copy

Copy `packages/wizard_form_demo/` into your TYPO3 project (for example `packages/wizard_form_demo/`) and require it:

```sh
composer config repositories.local path 'packages/*'
composer require acme/wizard-form-demo:@dev
vendor/bin/typo3 extension:setup
```

Templates (`Resources/Private/Templates/*.html`), JavaScript (`Resources/Public/JavaScript/*.js`), labels (`Resources/Private/Language/*.xlf`) and `Configuration/*.php` are used unchanged.

## Write

The PHP in `Classes/Controller/` already works: it validates like the mock and keeps the events in the system registry (`TYPO3\CMS\Core\Registry`), so the prototype runs without a database table. Replace that storage with your records.

| Playground | PHP |
|---|---|
| `playground/pages/web_wizardformdemo.json` → `"template": "Event/Index"` | `$view->renderResponse('Event/Index')` in `EventController::indexAction()` |
| `… → "labelFiles"` | `$this->pageRenderer->addInlineLanguageLabelFile('EXT:wizard_form_demo/Resources/Private/Language/locallang.xlf')` |
| `… → "docHeader.buttons"` | a `LinkButton` with the class `t3js-wizard-form-demo-new`, added with `$buttonBar->addButton($button, ButtonBar::BUTTON_POSITION_LEFT, 1)` |
| `playground/state.json` → `"events"` | `EventAjaxController::SAMPLE_EVENTS`, the registry's default; replace with a repository or `QueryBuilder` read |
| `playground/mocks/wizard_form_demo_list.mjs` → returned `body` | `EventAjaxController::listAction()` |
| `playground/mocks/wizard_form_demo_create.mjs` → rules and returned `body` | `EventAjaxController::createAction()`: the same rules (`validate()`), 400 with `{"success": false, "errors": ["title", …]}`, else `{"success": true, "event": {…}}`. Store with the DataHandler and check the user's access to the target first. |

Keep the client and the server rules in step: `event-wizard.js` (`titleMaxLength`, the date pattern, the category options), the mock and `EventAjaxController` (`TITLE_MAX_LENGTH`, `CATEGORIES`).

## Register

| What | File | TYPO3 13 | TYPO3 14 |
|---|---|---|---|
| Module | `Configuration/Backend/Modules.php` | as is | as is (`parent => 'web'` is an alias of `content`) |
| AJAX routes | `Configuration/Backend/AjaxRoutes.php` | as is | as is |
| JS import map | `Configuration/JavaScriptModules.php` | as is | as is |
| Module icon | `Configuration/Icons.php` | as is | as is |
| Docheader | button from the controller | buttons only | core adds the breadcrumb and a reload button (right, group 90) |
| Labels for JS | `addInlineLanguageLabelFile()` → `TYPO3.lang` | required | works; a 14-only extension can import `~labels/wizard_form_demo.messages` instead |
| Template name | `Event/Index.html` | required | works; a 14-only extension may rename it to `Index.fluid.html` |

`Configuration/Services.yaml` makes the controllers autowired services.

## Remove

`playground/`, `playground.json` and `shots/` stay behind.

## Verify

Run `tbp port-check` first; it must report no errors. Then open the module **Web > Events** (TYPO3 14: **Content > Events**): "New event" keeps "Next" locked until title and date are valid, the second step until a category is chosen, and the saved event appears in the list. Compare with `tbp shot web_wizardformdemo --click '.t3js-wizard-form-demo-new' --wait '#wizard-form-demo-title[data-ready]' --typo3 13,14`. The browser console must stay clean.

## TYPO3 15

TYPO3 15 removes `@typo3/backend/multi-step-wizard.js` without a replacement (`Breaking-109998-RemovedJQuery.rst`). This extension runs on TYPO3 13 and 14; a TYPO3 15 version needs its own wizard.
