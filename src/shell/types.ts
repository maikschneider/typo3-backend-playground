/** Data the per-version shell templates render, prepared by the adapter from the prototype. */

/** One node of `<typo3-breadcrumb nodes>` (`BreadcrumbNode` @14). */
export interface BreadcrumbNode {
  identifier: string;
  label: string;
  icon: string | null;
  iconOverlay: string | null;
  url: string | null;
  forceShowIcon: boolean;
}

/** A rendered docheader button and where `ButtonBar::addButton()` puts it. */
export interface PlacedButton {
  position: 'left' | 'right';
  group: number;
  html: string;
}

/** Rendered button HTML per `ButtonBar` group, like `ButtonBar::getButtons()`. */
export type ButtonGroups = string[][];

export interface DocHeaderData {
  breadcrumb: { label: string; nodes: BreadcrumbNode[] } | null;
  buttons: PlacedButton[];
}

/** What the shell needs to know about the current module to add core's automatic docheader parts. */
export interface DocHeaderContext {
  moduleIdentifier: string;
  moduleTitle: string;
  moduleIcon: string | null;
  /** URL of the current request (reload button, breadcrumb link) */
  url: string;
  /** The module's navigation component is the page tree */
  pageTree: boolean;
  /** `$GLOBALS['TYPO3_CONF_VARS']['SYS']['sitename']`; the playground uses the project name, like the frame */
  siteName: string;
  /** `LLL:EXT:…:id` → label */
  label: (reference: string) => string;
  /** small icon markup */
  icon: (identifier: string) => string;
}

export interface ModuleLayoutParts {
  moduleName: string;
  docHeader: DocHeaderData;
  /** Rendered `<f:flashMessages>` output, empty without messages */
  flashMessages: string;
  before: string;
  content: string;
  after: string;
}

/**
 * `ButtonBar::getButtons()`: buttons per position, groups sorted by number (`ksort`), buttons
 * of one group in the order they were added.
 */
export function groupButtons(buttons: PlacedButton[]): { left: ButtonGroups; right: ButtonGroups } {
  const grouped = (position: 'left' | 'right') => {
    const groups = new Map<number, string[]>();
    for (const button of buttons.filter((candidate) => candidate.position === position)) {
      groups.set(button.group, [...(groups.get(button.group) ?? []), button.html]);
    }
    return [...groups.entries()].sort(([a], [b]) => a - b).map(([, html]) => html);
  };
  return { left: grouped('left'), right: grouped('right') };
}
