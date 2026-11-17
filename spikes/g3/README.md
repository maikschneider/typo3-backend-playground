# FormEngine runtime spike (throwaway, gate G3)

Evidence for PLAN.md section 9 (G3). Not product code.

```
node spikes/g3/boot.ts 14                  # styleguide instance (Docker), left running; state-v14.json (0600)
node spikes/g3/record-real.ts 14           # raw record_edit documents + what the real form does (rec-v14/)
node spikes/g3/playground.ts 14 [table]    # the recorded document served by the playground (spike-v14/)
node spikes/g3/boot.ts 14 stop
```

`record-real.ts` logs in, reads the `record_edit` token from a list module link (the route answers 302 to the login without one), saves the raw edit documents of `tx_styleguide_required`, `_elements_basic` and `_elements_select`, then clears the required `input_1` (tab 2) in the real frame and saves.

`playground.ts` serves the recorded `<body>` through `tbp serve` on a module page's head (import map, core CSS, `TYPO3.settings`, head modules), adds the recorded inline settings and labels (`FormEngine.formName`, `DateConfiguration` @14 / `DateTimePicker` @13, the `FormEngine.*` label array @13) and the recorded `java-script-item-handler.js` instructions (`form-engine.js` `initialize`, element modules), normalized like the catalog. A Playwright route answers `record/edit` (GET: the page, POST: captured).

Result on 13.4.39 and 14.3.11 (`tx_styleguide_required`), identical to the real backend:

| Check | 13 | 14 |
|---|---|---|
| `TYPO3.FormEngine` initialized | yes | yes |
| tab switch (`[role=tab]` → `.tab-pane.active`) | yes | yes |
| clearing a required field: `.has-error` on the field, `has-validation-error` on its tab's `.nav-item` | yes | yes |
| `change` event on the form and `t3-formengine-postfieldvalidation` | yes | yes |
| hidden `data[…]` field follows the visible input | yes | yes |
| Save with an invalid field: core alert modal, no request | yes (label from `TYPO3.lang['FormEngine.fieldsMissing']`) | yes (`~labels/core.core`) |
| Save when valid: multipart POST to `record/edit` with every `data[…]` field, `doSave=1`, `_savedok=1` | yes | yes |

Console: no page errors on the required form. Requests the forms make that the playground doesn't answer: `record_tree_data` (select trees), `codeeditor_*` (t3editor), styleguide's own icons and `fileadmin/` images. `link_browser`/`wizard_element_browser` only on click.
