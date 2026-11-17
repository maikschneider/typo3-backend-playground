# Porting the wizard prototype

`packages/wizard_demo/` is the extension. Everything below `playground/` is sample data for the playground and is never ported.

## Copy

Copy `packages/wizard_demo/` into your TYPO3 project (for example `packages/wizard_demo/`) and require it:

```sh
composer config repositories.local path 'packages/*'
composer require acme/wizard-demo:@dev
vendor/bin/typo3 extension:setup
```

Templates (`Resources/Private/Templates/*.html`), JavaScript (`Resources/Public/JavaScript/*.js`), labels (`Resources/Private/Language/*.xlf`) and `Configuration/*.php` are used unchanged.

## Write

The PHP in `Classes/Controller/` already works; replace the sample data with your own logic.

| Playground | PHP |
|---|---|
| `playground/pages/web_wizarddemo.json` → `"template": "Wizard/Index"` | `$view->renderResponse('Wizard/Index')` in `WizardController::indexAction()` |
| `… → "variables"` | `$view->assign('recentRuns', …)` |
| `… → "labelFiles"` | `$this->pageRenderer->addInlineLanguageLabelFile('EXT:wizard_demo/Resources/Private/Language/locallang.xlf')` |
| `playground/mocks/wizard_demo_save.mjs` → returned `body` | `WizardAjaxController::saveAction()` returns the same JSON with `JsonResponse` |

## Register

| What | File | TYPO3 13 | TYPO3 14 |
|---|---|---|---|
| Module | `Configuration/Backend/Modules.php` | as is | as is (`parent => 'web'` is an alias of `content`) |
| AJAX route | `Configuration/Backend/AjaxRoutes.php` | as is | as is |
| JS import map | `Configuration/JavaScriptModules.php` | as is | as is |
| Module icon | `Configuration/Icons.php` | as is | as is |
| Labels for JS | `addInlineLanguageLabelFile()` → `TYPO3.lang` | required | works; a 14-only extension can import `~labels/wizard_demo.messages` instead |
| Template name | `Wizard/Index.html` | required | works; a 14-only extension may rename it to `Index.fluid.html` |

`Configuration/Services.yaml` makes the controllers autowired services.

## Remove

`playground/`, `playground.json` and `shots/` stay behind.

## Verify

Run `tbp port-check` first; it must report no errors. Then open the module **Web > Wizard demo** (TYPO3 14: **Content > Wizard demo**), run the wizard and compare with `tbp shot web_wizarddemo --click '#open-wizard' --wait '.modal-multi-step-wizard'`. The browser console must stay clean.

## TYPO3 15

TYPO3 15 removes `@typo3/backend/multi-step-wizard.js` without a replacement (`Breaking-109998-RemovedJQuery.rst`). This extension runs on TYPO3 13 and 14; a TYPO3 15 version needs its own wizard.
