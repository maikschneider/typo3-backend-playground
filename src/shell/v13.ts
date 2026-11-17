import { escapeHtml } from '../html.ts';
import { type ButtonGroups, type DocHeaderData, groupButtons, type ModuleLayoutParts } from './types.ts';

/**
 * Module layout and docheader of TYPO3 13.4, mirroring `backend/Resources/Private/Layouts/Module.html`,
 * `Partials/DocHeader.html` and `Partials/ButtonBar.html` (v13.4.39). Docheader menus are not supported yet.
 */

/** `DocHeaderComponent` @13 adds no buttons or breadcrumb on its own. */
export function docHeaderDefaults(): DocHeaderData {
  return { breadcrumb: null, buttons: [] };
}

/** `Partials/ButtonBar.html` */
function buttonBar(groups: ButtonGroups): string {
  const rendered = groups
    .map((group) =>
      group.length > 1
        ? `<div class="btn-group" role="group" aria-label="">\n${group.join('\n')}\n</div>`
        : (group[0] ?? ''),
    )
    .join('\n');
  return `<div class="btn-toolbar" role="toolbar" aria-label="">
    ${rendered}
</div>
`;
}

export function docHeader(data: DocHeaderData): string {
  const buttons = groupButtons(data.buttons);
  return `<div class="module-loading-indicator"></div>
<div class="module-docheader t3js-module-docheader">
    <div class="module-docheader-bar module-docheader-bar-navigation t3js-module-docheader-bar t3js-module-docheader-bar-navigation">
        <div class="module-docheader-bar-column-left">
        </div>
        <div class="module-docheader-bar-column-right">
        </div>
    </div>
    <div class="module-docheader-bar module-docheader-bar-buttons t3js-module-docheader-bar t3js-module-docheader-bar-buttons">
        <div class="module-docheader-bar-column-left">
            ${buttonBar(buttons.left)}
        </div>
        <div class="module-docheader-bar-column-right">
            ${buttonBar(buttons.right)}
        </div>
    </div>
</div>`;
}

export function moduleLayout(parts: ModuleLayoutParts): string {
  return `${parts.before}
<div class="module " data-module-id="" data-module-name="${escapeHtml(parts.moduleName)}">
    ${docHeader(parts.docHeader)}
    <div class="module-body t3js-module-body">
        ${parts.flashMessages}
        ${parts.content}
    </div>
</div>
${parts.after}`;
}

/** `ModuleTemplate::renderContent()` @13 */
export const headModules = [
  'bootstrap',
  '@typo3/backend/context-help.js',
  '@typo3/backend/global-event-handler.js',
  '@typo3/backend/key-bindings.js',
  '@typo3/backend/action-dispatcher.js',
  '@typo3/backend/element/immediate-action-element.js',
  '@typo3/backend/hotkeys.js',
];

/** `PageRenderer` html tag @13 for a user without theme settings (`uc.theme` defaults to `auto`). */
export const htmlAttributes = { lang: 'en', 'data-theme': 'auto' };
