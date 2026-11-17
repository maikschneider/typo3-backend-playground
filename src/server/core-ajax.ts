/**
 * Answers of the core AJAX routes the backend frame calls: page tree (`Page/TreeController`), context menu and
 * bookmarks (14). Browser-safe: `tbp serve` and exported sites (PLAN.md 11.6) give the same answers.
 */

export interface PageTreeNode {
  identifier: string;
  parentIdentifier: string;
  name: string;
  [key: string]: unknown;
}

export interface CoreAjaxData {
  pageTree(): PageTreeNode[];
  /** `page_tree_configuration` as the frame needs it (URLs with token, no drag and drop) */
  pageTreeConfiguration(): Record<string, unknown>;
  /** What the frame's `bookmark-store` instruction was initialized with */
  bookmarks(): { bookmarks: unknown; groups: unknown };
}

/** JSON answer of a core route; undefined = not available in the playground. */
export function coreAjaxJson(identifier: string, query: URLSearchParams, data: CoreAjaxData): unknown | undefined {
  const ancestors = (all: PageTreeNode[], id: string): string[] => {
    const node = all.find((candidate) => candidate.identifier === id);
    return node && node.identifier !== '0' ? [...ancestors(all, node.parentIdentifier), node.identifier] : ['0'];
  };
  switch (identifier) {
    case 'page_tree_configuration':
      return data.pageTreeConfiguration();
    case 'page_tree_data': {
      const parent = query.get('parent');
      const all = data.pageTree();
      if (parent === null) return all;
      return all.filter((node) => node.identifier !== parent && ancestors(all, node.identifier).includes(parent));
    }
    case 'page_tree_rootline':
      return { rootline: ancestors(data.pageTree(), query.get('identifier') ?? '0') };
    case 'page_tree_filter': {
      const term = (query.get('q') ?? '').toLowerCase();
      const all = data.pageTree();
      const matches = new Set(
        all.filter((node) => node.name.toLowerCase().includes(term)).flatMap((node) => ancestors(all, node.identifier)),
      );
      return all.filter((node) => matches.has(node.identifier));
    }
    case 'bookmark_list':
      // BookmarkController::listAction()
      return { success: true, ...data.bookmarks() };
    case 'contextmenu':
    case 'contextmenu_clipboard':
      // No context menu items (PLAN.md 4.2): core shows nothing for an empty answer
      return {};
    default:
      return undefined;
  }
}
