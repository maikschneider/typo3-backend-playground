import { escapeHtml } from '../html.ts';

/**
 * The module menu, mirroring `backend/Resources/Private/Partials/Backend/ModuleMenu.html` (v13.4.39) and
 * `ModuleMenu.fluid.html` (v14.3.11); both versions render the same markup.
 */

/** One entry of `data-modules-information` (`ModuleMenuSidebarComponent` @14, `BackendController` @13). */
export interface ModuleInformation {
  name: string;
  aliases: string[];
  component: string;
  navigationComponentId: string;
  parent: string;
  link: string;
}

/** A module as the menu partial gets it (`ModuleInterface`). */
export interface MenuModule {
  identifier: string;
  /** Translated title */
  title: string;
  iconIdentifier: string;
  /** `f:be.uri(route: module.identifier)` when the module `shouldBeLinked`, else null */
  link: string | null;
  collapsed: boolean;
  subModules: MenuModule[];
}

export interface ModuleMenuContext {
  /** `modulemenu.label` of `EXT:backend/Resources/Private/Language/locallang.xlf` */
  label: string;
  /** `<core:icon size="medium" identifier="…" alternativeMarkupIdentifier="inline" />` */
  icon: (identifier: string) => string;
}

export function moduleMenu(
  modules: MenuModule[],
  information: Record<string, ModuleInformation>,
  context: ModuleMenuContext,
): string {
  const label = escapeHtml(context.label);
  const menubar =
    modules.length === 0
      ? ''
      : `<ul role="menubar" aria-orientation="vertical" aria-label="${label}" class="modulemenu-group-container">
${modules.map((module, index) => menubarItem(module, index === 0, context)).join('\n')}
</ul>`;
  return `<nav class="modulemenu" data-role="modulemenu" id="modulemenu" data-modulemenu aria-label="${label}" data-modules-information="${escapeHtml(JSON.stringify(information))}">
${menubar}
</nav>`;
}

function menubarItem(module: MenuModule, first: boolean, context: ModuleMenuContext): string {
  const group = module.subModules.length > 0;
  const groupClass = group
    ? ` class="modulemenu-group modulemenu-group-${module.collapsed ? 'collapsed' : 'expanded'}"`
    : '';
  return `<li role="presentation" data-modulemenu-level="1"${groupClass}>
${button(module, group, first ? '0' : '-1', context)}
${group ? menu(module, context) : ''}
</li>`;
}

function menu(parent: MenuModule, context: ModuleMenuContext): string {
  const label = parent.title ? ` aria-label="${escapeHtml(parent.title)}"` : '';
  return `<ul id="modulemenu-group-${escapeHtml(parent.identifier)}" role="menu" aria-orientation="vertical"${label} class="modulemenu-group-container collapse ${parent.collapsed ? '' : 'show'}">
${parent.subModules
  .map(
    (module) => `<li role="presentation" data-modulemenu-level="2">
${button(module, false, '-1', context)}
</li>`,
  )
  .join('\n')}
</ul>`;
}

function button(module: MenuModule, showChildren: boolean, tabIndex: string, context: ModuleMenuContext): string {
  const tag = module.link === null ? 'button' : 'a';
  const identifier = escapeHtml(module.identifier);
  const target =
    module.link === null
      ? 'type="button"'
      : `href="${escapeHtml(module.link)}" data-moduleroute-identifier="${identifier}"`;
  const children = showChildren
    ? ` aria-controls="modulemenu-group-${identifier}" aria-haspopup="menu" aria-expanded="${module.collapsed ? 'false' : 'true'}"`
    : '';
  return `<${tag} ${target} role="menuitem" title="${escapeHtml(module.title)}" class="modulemenu-action" tabindex="${tabIndex}" data-modulemenu-identifier="${identifier}" data-modulemenu-collapsible="${showChildren ? 'true' : 'false'}"${children}>
<span class="modulemenu-icon" aria-hidden="true">${context.icon(module.iconIdentifier)}</span>
<span class="modulemenu-name">${escapeHtml(module.title)}</span>
<span class="modulemenu-indicator" aria-hidden="true"></span>
</${tag}>`;
}
