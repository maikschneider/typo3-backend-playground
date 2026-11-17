# Porting the AJAX action prototype

`packages/ajax_action_demo/` is the extension. Everything below `playground/` is sample data for the playground and is never ported.

## Copy

Copy `packages/ajax_action_demo/` into your TYPO3 project (for example `packages/ajax_action_demo/`) and require it:

```sh
composer config repositories.local path 'packages/*'
composer require acme/ajax-action-demo:@dev
vendor/bin/typo3 extension:setup
```

Templates (`Resources/Private/Templates/*.html`), JavaScript (`Resources/Public/JavaScript/*.js`), labels (`Resources/Private/Language/*.xlf`) and `Configuration/*.php` are used unchanged.

## Write

The PHP in `Classes/Controller/` already works; replace the sample data with your own logic.

| Playground | PHP |
|---|---|
| `playground/pages/web_ajaxactiondemo.json` → `"template": "CacheWarmup/Index"` | `$view->renderResponse('CacheWarmup/Index')` in `CacheWarmupController::indexAction()` |
| `… → "variables"` | `$view->assign('sites', …)` |
| `… → "labelFiles"` | `$this->pageRenderer->addInlineLanguageLabelFile('EXT:ajax_action_demo/Resources/Private/Language/locallang.xlf')` |
| `playground/mocks/ajax_action_demo_warmup.mjs` → returned `body` | `CacheWarmupAjaxController::warmupAction()` returns the same JSON with `JsonResponse` |

The JavaScript reads `success` from the response body: `false` shows a warning, an HTTP error status shows an error notification. Keep that contract when the controller gets real logic.

## Register

| What | File | TYPO3 13 | TYPO3 14 |
|---|---|---|---|
| Module | `Configuration/Backend/Modules.php` | as is | as is (`parent => 'web'` is an alias of `content`) |
| AJAX route | `Configuration/Backend/AjaxRoutes.php` | as is | as is |
| JS import map | `Configuration/JavaScriptModules.php` | as is | as is |
| Module icon | `Configuration/Icons.php` | as is | as is |
| Labels for JS | `addInlineLanguageLabelFile()` → `TYPO3.lang` | required | works; a 14-only extension can import `~labels/ajax_action_demo.messages` instead |
| Template name | `CacheWarmup/Index.html` | required | works; a 14-only extension may rename it to `Index.fluid.html` |

`Configuration/Services.yaml` makes the controllers autowired services.

## Remove

`playground/`, `playground.json` and `shots/` stay behind.

## Verify

Run `tbp port-check` first; it must report no errors. Then open the module **Web > Cache warmup** (TYPO3 14: **Content > Cache warmup**), warm up "Main site" and "Archive" and compare with `tbp shot web_ajaxactiondemo --click 'tr[data-site="main"] button' --wait '.alert-success' --typo3 13,14`. The browser console must stay clean.
