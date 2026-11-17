# Prototype project (typo3-backend-playground)

This folder is a TYPO3 backend prototype. `packages/<ext_key>/` **is** the extension: it is copied into a TYPO3 13/14 project unchanged. `playground/` holds sample data and mocks and is never ported.

## Loop

```sh
tbp serve                               # http://127.0.0.1:8080, reloads on save
tbp shot <module-id> --typo3 13,14      # shots/<module-id>-v13.png, -v14.png, console log
```

`shot` exits non-zero on console errors. Look at both PNGs before calling a change done.

## Rules

- Write the extension as it will ship: templates in `Resources/Private/Templates/*.html` (Fluid-lite, see below), JS as plain ES modules in `Resources/Public/JavaScript/`, labels in `Resources/Private/Language/*.xlf`.
- Import only bare specifiers (`@typo3/backend/modal.js`, `@vendor/ext/foo.js`). Every own prefix must be registered in `Configuration/JavaScriptModules.php`.
- Never write `top.`, `parent.` or `window.TYPO3 =` and never hard-code `/_t3/`, `/_ext/` or `/typo3/` URLs. AJAX URLs come from `TYPO3.settings.ajaxUrls.<route id>`.
- Every route in `Configuration/Backend/AjaxRoutes.php` needs a mock in `playground/mocks/<route id>.json` or `.mjs`; every mock needs a route.
- Module sample data (template, variables, label files) lives in `playground/pages/<module id>.json`. Each key mirrors a controller call (`renderResponse()`, `assign()`, `addInlineLanguageLabelFile()`); keep the PHP stub in `Classes/` in sync.
- Look up core APIs in the TS sources of the package (`node_modules/typo3-backend-playground/dist/typo3/v13|v14/sources/`); the compiled JS is minified.

## Fluid-lite

Templates use a strict Fluid subset so they port unchanged: `f:layout name="Module"`, `f:section`, `f:render`, `{var}`, `{var -> f:format.raw()}`, `f:for`, `f:if` (`{var}`, `!{var}`, `{var} == 'literal'`), `f:translate` (full `LLL:EXT:` keys, or `extensionName`), `core:icon`, `f:uri.resource`, `f:be.pageRenderer`, `f:asset.module`, `f:be.infobox`, `f:be.link`, `be:link.editRecord` (declare `xmlns:be`). An argument the targeted TYPO3 version doesn't register throws, like real Fluid; any other ViewHelper renders as a red `[unsupported]` badge.

## Wizard gotchas

- Pass slide content to `MultiStepWizard.addSlide()` as DOM nodes; a string is inserted as text.
- Set `MultiStepWizard.setup.forceSelection = false` (the property, not `set('forceSelection')`), or call `unlockNextStep()` per slide; otherwise "Next" stays disabled.
- Don't import `@typo3/backend/java-script-module-import-event-handler.js`: the backend frame (and the playground) loads it.
