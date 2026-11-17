# Porting the FormEngine element prototype

`packages/rating_demo/` is the extension. Everything below `playground/` is sample data for the playground and is never ported.

## Copy

Copy `packages/rating_demo/` into your TYPO3 project (for example `packages/rating_demo/`) and require it:

```sh
composer config repositories.local path 'packages/*'
composer require acme/rating-demo:@dev
vendor/bin/typo3 extension:setup
```

`extension:setup` creates the table `tx_ratingdemo_product` from the TCA (TYPO3 13 and 14 add the columns of `input`, `number`, `text`, `select`, `datetime` and `check` fields themselves; no `ext_tables.sql`). Templates, JavaScript, labels, `Configuration/` and `ext_localconf.php` are used unchanged.

## Write

The PHP in `Classes/` already works.

| Playground | PHP |
|---|---|
| `playground/elements/starRating.json` → `"template": "FormEngine/StarRating"` | `StarRatingElement::render()` renders `EXT:rating_demo/Resources/Private/Templates/FormEngine/StarRating.html` with `ViewFactoryInterface` |
| template variables `id`, `name`, `value`, `label`, `config` (the playground passes the same five) | `$view->assignMultiple()` in `render()`, from `$this->data['parameterArray']` |
| `… → "javaScriptModules"` | `$resultArray['javaScriptModules'][] = JavaScriptModuleInstruction::create('@acme/rating-demo/star-rating.js')` |
| `… → "labelFiles"` | `$resultArray['additionalInlineLanguageLabelFiles'][] = 'EXT:rating_demo/Resources/Private/Language/locallang.xlf'` |
| label and description around the template | `$this->renderLabel($fieldId)` and `renderFieldInformation()`, like core's elements |
| `playground/state.json` → `records.tx_ratingdemo_product` | the records in the database; the playground's save stores the posted `data[…]` there |
| `playground/pages/web_ratingdemo.json` | `ProductController::indexAction()` |

The element is a `<rating-demo-stars>` custom element in the light DOM. It writes the value into the hidden input that FormEngine posts and dispatches `change` on it; the input has `data-formengine-validation-rules`, so FormEngine validates it and marks the field as changed (closing the form then asks to save).

## Register

| What | File | TYPO3 13 | TYPO3 14 |
|---|---|---|---|
| FormEngine element | `ext_localconf.php`: `$GLOBALS['TYPO3_CONF_VARS']['SYS']['formEngine']['nodeRegistry'][<timestamp>]` with `nodeName`, `priority`, `class` | as is | as is |
| Element in a field | TCA `'renderType' => 'starRating'` (`Configuration/TCA/tx_ratingdemo_product.php`) | as is | as is |
| Element service | `Configuration/Services.yaml` (autowired; core makes every `NodeInterface` public and not shared) | as is | as is |
| Module | `Configuration/Backend/Modules.php` | as is | as is (`parent => 'web'` is an alias of `content`) |
| JS import map | `Configuration/JavaScriptModules.php` | as is | as is |
| Module icon | `Configuration/Icons.php` | as is | as is |
| Template names | `Products/Index.html`, `FormEngine/StarRating.html` | required | works; a 14-only extension may rename them to `.fluid.html` |

To use the element on an existing table instead, add the column with `'renderType' => 'starRating'` in `Configuration/TCA/Overrides/<table>.php`. The playground composes forms from `Configuration/TCA/<table>.php` only.

## Remove

`playground/`, `playground.json` and `shots/` stay behind.

## Verify

Run `tbp port-check` first; it must report no errors. Then open the module **Web > Products** (TYPO3 14: **Content > Products**), click **New product**, enter a title, click the fourth star and save. The form reloads with four stars and the title, as in `tbp shot /record/edit?edit[tx_ratingdemo_product][1]=edit --typo3 13,14`. The browser console must stay clean.
