# Porting the lit element prototype

`packages/lit_element_demo/` is the extension. Everything below `playground/` is sample data for the playground and is never ported.

## Copy

Copy `packages/lit_element_demo/` into your TYPO3 project (for example `packages/lit_element_demo/`) and require it:

```sh
composer config repositories.local path 'packages/*'
composer require acme/lit-element-demo:@dev
vendor/bin/typo3 extension:setup
```

Templates (`Resources/Private/Templates/*.html`), JavaScript (`Resources/Public/JavaScript/*.js`), labels (`Resources/Private/Language/*.xlf`) and `Configuration/*.php` are used unchanged.

## Write

The PHP in `Classes/Controller/` already works; replace the sample data with your own logic.

| Playground | PHP |
|---|---|
| `playground/pages/web_litelementdemo.json` → `"template": "Checklist/Index"` | `$view->renderResponse('Checklist/Index')` in `ChecklistController::indexAction()` |
| `… → "variables"` → `itemsJson` | `$view->assign('itemsJson', json_encode($items, JSON_THROW_ON_ERROR))`; Fluid escapes it into the `items` attribute and lit parses it (`type: Array`) |
| `… → "labelFiles"` | `$this->pageRenderer->addInlineLanguageLabelFile('EXT:lit_element_demo/Resources/Private/Language/locallang.xlf')` |
| `playground/mocks/lit_element_demo_toggle.mjs` → returned `body` | `ChecklistAjaxController::toggleAction()` returns the same JSON with `JsonResponse` |

The element replaces an item with the `item` of the response body. Any HTTP error status shows an error notification and resets the checkbox. Keep that contract when the controller gets real logic.

## Register

| What | File | TYPO3 13 | TYPO3 14 |
|---|---|---|---|
| Module | `Configuration/Backend/Modules.php` | as is | as is (`parent => 'web'` is an alias of `content`) |
| AJAX route | `Configuration/Backend/AjaxRoutes.php` | as is | as is |
| JS import map | `Configuration/JavaScriptModules.php` (`lit` comes from core's import map) | as is | as is |
| Module icon | `Configuration/Icons.php` | as is | as is |
| Labels for JS | `addInlineLanguageLabelFile()` → `TYPO3.lang` | required | works; a 14-only extension can import `~labels/lit_element_demo.messages` instead |
| Template name | `Checklist/Index.html` | required | works; a 14-only extension may rename it to `Index.fluid.html` |

`Configuration/Services.yaml` makes the controllers autowired services. The JavaScript is plain ES2022 without decorators (`static properties`), so it runs without a build step; a TypeScript build with decorators works the same once its output lands in `Resources/Public/JavaScript/`.

## Remove

`playground/`, `playground.json` and `shots/` stay behind.

## Verify

Run `tbp port-check` first; it must report no errors. Then open the module **Web > Release checklist** (TYPO3 14: **Content > Release checklist**), tick the two open items and compare with `tbp shot web_litelementdemo --click '#lit-element-demo-item-2' --click '#lit-element-demo-item-3' --wait '.alert-success' --typo3 13,14`. The browser console must stay clean.
