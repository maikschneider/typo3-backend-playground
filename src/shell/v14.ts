import { escapeHtml } from '../html.ts';
import { linkButton } from './components.ts';
import {
  type ButtonGroups,
  type DocHeaderContext,
  type DocHeaderData,
  groupButtons,
  type ModuleLayoutParts,
} from './types.ts';

/**
 * Module layout and docheader of TYPO3 14.3, mirroring `backend/Resources/Private/Layouts/Module.fluid.html`
 * and `Partials/DocHeader.fluid.html` (v14.3.11). The language selector is not supported yet.
 */

/**
 * What `DocHeaderComponent::docHeaderContent()` adds on its own @14: the module breadcrumb
 * (`Breadcrumb::getBreadcrumb()` without a context) and the reload button (`ComponentFactory::createReloadButton()`,
 * right group 90 in `addAutomaticButtons()`). Without a context, `NullContextBreadcrumbProvider::generate()` links
 * a page tree module with `id=0` and appends the page tree root (site name, `apps-pagetree-root`).
 */
export function docHeaderDefaults(context: DocHeaderContext): DocHeaderData {
  const reload = linkButton(14, {
    href: context.url,
    role: 'button',
    title: context.label('LLL:EXT:core/Resources/Private/Language/locallang_core.xlf:labels.reload'),
    icon: context.icon('actions-refresh'),
    showLabelText: false,
    classes: '',
    dataAttributes: {},
    disabled: false,
  });
  return {
    breadcrumb: {
      label: context.label('LLL:EXT:backend/Resources/Private/Language/locallang_layout.xlf:breadcrumb'),
      nodes: [
        {
          identifier: context.moduleIdentifier,
          label: context.moduleTitle,
          icon: context.moduleIcon,
          iconOverlay: null,
          url: context.pageTree ? `${context.url}?id=0` : context.url,
          forceShowIcon: true,
        },
        ...(context.pageTree
          ? [
              {
                identifier: '0',
                label: context.siteName,
                icon: 'apps-pagetree-root',
                iconOverlay: null,
                url: null,
                forceShowIcon: false,
              },
            ]
          : []),
      ],
    },
    buttons: [{ position: 'right', group: 90, html: reload }],
  };
}

/** The `buttonbar` section of `DocHeader.fluid.html` */
function buttonBar(groups: ButtonGroups): string {
  if (groups.length === 0) return '';
  const rendered = groups
    .map((group) =>
      group.length > 1
        ? `<div class="btn-group" role="group" aria-label="">\n${group.join('\n')}\n</div>`
        : (group[0] ?? ''),
    )
    .join('\n');
  return `<div class="btn-toolbar" role="toolbar" aria-label="">
    ${rendered}
</div>`;
}

/** `{… -> f:format.json()}`: `json_encode()` escapes slashes. */
function json(value: unknown): string {
  return JSON.stringify(value).replaceAll('/', '\\/');
}

export function docHeader(data: DocHeaderData): string {
  const breadcrumb = data.breadcrumb
    ? `<typo3-breadcrumb
                    label='${escapeHtml(data.breadcrumb.label)}'
                    nodes='${escapeHtml(json(data.breadcrumb.nodes))}'
                ></typo3-breadcrumb>`
    : '';
  const { left, right } = groupButtons(data.buttons);
  const buttons =
    left.length > 0 || right.length > 0
      ? `<div class="module-docheader module-docheader-buttons t3js-module-docheader-buttons">
            <div class="module-docheader-column module-docheader-column-grow">
                ${buttonBar(left)}
            </div>
            <div class="module-docheader-column">
                ${buttonBar(right)}
            </div>
        </div>`
      : '';
  return `<div class="module-loading-indicator"></div>
<div class="module-docheader-wrapper">
    <div class="module-docheader module-docheader-navigation t3js-module-docheader-navigation">
        <div class="module-docheader-column">
            <typo3-backend-content-navigation-toggle
                class="btn btn-sm btn-icon btn-default btn-borderless"
                action="expand"
                hidden
            >
            </typo3-backend-content-navigation-toggle>
        </div>
        <div class="module-docheader-column module-docheader-column-breadcrumb">
            ${breadcrumb}
        </div>
        <div class="module-docheader-column">
        </div>
    </div>
    ${buttons}
</div>`;
}

export function moduleLayout(parts: ModuleLayoutParts): string {
  return `${parts.before}
<div class="module module-layout-wide " data-module-id="" data-module-name="${escapeHtml(parts.moduleName)}">
    ${docHeader(parts.docHeader)}
    <div class="module-body t3js-module-body">
        <div class="module-body-container t3js-module-body-container">
            <div class="typo3-messages-container" role="alert">
                ${parts.flashMessages}
            </div>
            ${parts.content}
        </div>
    </div>
</div>
${parts.after}`;
}

/** `ModuleTemplate::renderContent()` @14, plus the modules `DocHeader.fluid.html` loads */
export const headModules = [
  'bootstrap',
  '@typo3/backend/dropdown.js',
  '@typo3/backend/context-help.js',
  '@typo3/backend/global-event-handler.js',
  '@typo3/backend/action-dispatcher.js',
  '@typo3/backend/element/immediate-action-element.js',
  '@typo3/backend/hotkeys.js',
  '@typo3/backend/module-docheader.js',
  '@typo3/backend/viewport/content-navigation-toggle.js',
  '@typo3/backend/element/breadcrumb.js',
];

/** `PageRenderer::getThemeAndColorSchemeHtmlTagAttributes()` @14 for a user without theme settings. */
export const htmlAttributes = { lang: 'en', 'data-theme': 'fresh' };
