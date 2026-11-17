# Porting the module prototype

`packages/module_demo/` is the extension. Everything below `playground/` is sample data for the playground and is never ported.

## Copy

Copy `packages/module_demo/` into your TYPO3 project (for example `packages/module_demo/`) and require it:

```sh
composer config repositories.local path 'packages/*'
composer require acme/module-demo:@dev
vendor/bin/typo3 extension:setup
```

Templates (`Resources/Private/Templates/*.html`), JavaScript (`Resources/Public/JavaScript/*.js`), labels (`Resources/Private/Language/*.xlf`) and `Configuration/*.php` are used unchanged.

## Write

The PHP in `Classes/Controller/` already works; replace the sample data with your own logic.

| Playground | PHP in `ImportController::indexAction()` |
|---|---|
| `playground/pages/web_moduledemo.json` → `"template": "Imports/Index"` | `$view->renderResponse('Imports/Index')` |
| `… → "variables"` | `$view->assign('imports', …)` |
| `… → "labelFiles"` | `$this->pageRenderer->addInlineLanguageLabelFile('EXT:module_demo/Resources/Private/Language/locallang.xlf')` |
| `… → "docHeader.buttons"` | one `LinkButton`/`InputButton` per entry, added with `$buttonBar->addButton($button, <position>, <group>)` (table below) |
| `… → "flashMessages"` | `$view->addFlashMessage($message, $title, ContextualFeedbackSeverity::<SEVERITY>, false)` |
| `playground/mocks/module_demo_create.mjs`, `module_demo_delete.mjs` → returned `body` | `ImportAjaxController::createAction()`, `deleteAction()` return the same JSON with `JsonResponse` |

Docheader button keys:

| JSON key | `LinkButton` / `InputButton` call |
|---|---|
| `"type": "link"` / `"input"` | `GeneralUtility::makeInstance(LinkButton::class)` / `InputButton::class` (`ButtonBar::makeLinkButton()` is deprecated in 14) |
| `"position"`, `"group"` | `$buttonBar->addButton($button, ButtonBar::BUTTON_POSITION_LEFT\|RIGHT, $group)` |
| `"title"` | `->setTitle($languageService->sL('LLL:…'))` |
| `"icon"` | `->setIcon($iconFactory->getIcon('<identifier>', IconSize::SMALL))` |
| `"showLabelText"` | `->setShowLabelText(true)` |
| `"classes"`, `"dataAttributes"`, `"disabled"` | `->setClasses()`, `->setDataAttributes()`, `->setDisabled()` |
| link: `"href"`, `"role"` | `->setHref()`, `->setRole()` |
| input: `"name"`, `"value"`, `"form"` | `->setName()`, `->setValue()`, `->setForm()` |

Core throws on a link button without href, title or icon, and on an input button without name, value, title or icon; the playground does the same.

Other button types (the playground renders them like core; `snapshot/fixture` in the playground repository has one of each in PHP and JSON):

| JSON | PHP |
|---|---|
| `"type": "generic"` with `"tag"`, `"label"`, `"title"`, `"href"`, `"attributes"` | `GeneralUtility::makeInstance(GenericButton::class)->setTag()->setLabel()->setTitle()->setHref()->setAttributes()`; needs label and icon; `"disabled"` only in 14 |
| `"type": "dropdown"` with `"label"`, `"title"`, `"items"` | `GeneralUtility::makeInstance(DropDownButton::class)->setLabel()->addItem()`; needs label, items and icon or `showLabelText`; `"showActiveLabelText"` only in 14 |
| item `"type": "item"` / `"radio"` / `"toggle"` / `"divider"` / `"header"` with `"label"`, `"title"`, `"href"`, `"icon"`, `"active"`, `"tag"`, `"attributes"` | `DropDownItem` / `DropDownRadio` / `DropDownToggle` / `DropDownDivider` / `DropDownHeader::class` with the matching setters |
| `"type": "fullyRendered"` with `"html"` | `GeneralUtility::makeInstance(FullyRenderedButton::class)->setHtmlSource()` |

## Register

| What | File | TYPO3 13 | TYPO3 14 |
|---|---|---|---|
| Module | `Configuration/Backend/Modules.php` | as is | as is (`parent => 'web'` is an alias of `content`) |
| AJAX routes | `Configuration/Backend/AjaxRoutes.php` | as is | as is |
| JS import map | `Configuration/JavaScriptModules.php` | as is | as is |
| Module icon | `Configuration/Icons.php` | as is | as is |
| Docheader | buttons from the controller | buttons only | core adds the breadcrumb and a reload button (right, group 90) |
| Labels for JS | `addInlineLanguageLabelFile()` → `TYPO3.lang` | required | works; a 14-only extension can import `~labels/module_demo.messages` instead |
| Template name | `Imports/Index.html` | required | works; a 14-only extension may rename it to `Index.fluid.html` |

`Configuration/Services.yaml` makes the controllers autowired services.

## Remove

`playground/`, `playground.json` and `shots/` stay behind.

## Verify

Run `tbp port-check` first; it must report no errors. Then open the module **Web > Imports** (TYPO3 14: **Content > Imports**), create an import, delete the failed one and compare with `tbp shot web_moduledemo --typo3 13,14`. The browser console must stay clean.
