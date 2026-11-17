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

/** Rendered button HTML per `ButtonBar` group, like `ButtonBar::getButtons()`. */
export type ButtonGroups = string[][];

export interface DocHeaderData {
  breadcrumb: { label: string; nodes: BreadcrumbNode[] } | null;
  buttons: { left: ButtonGroups; right: ButtonGroups };
}

/** What the shell needs to know about the current module to add core's automatic docheader parts. */
export interface DocHeaderContext {
  moduleIdentifier: string;
  moduleTitle: string;
  moduleIcon: string | null;
  /** URL of the current request (reload button, breadcrumb link) */
  url: string;
  /** `LLL:EXT:…:id` → label */
  label: (reference: string) => string;
  /** small icon markup */
  icon: (identifier: string) => string;
}

export interface ModuleLayoutParts {
  moduleName: string;
  docHeader: DocHeaderData;
  before: string;
  content: string;
  after: string;
}
