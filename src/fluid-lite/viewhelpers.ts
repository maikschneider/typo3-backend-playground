import type { Major } from '../paths.ts';

/**
 * The ViewHelpers Fluid-lite supports (PLAN.md 3.5, decision D5). Argument lists are copied from the
 * `registerArgument()` calls of TYPO3 13.4.39 (typo3fluid/fluid 4.6.1) and 14.3.11 (fluid 5.3.2).
 * An argument a version doesn't register throws, like real Fluid.
 */

type Since = Major;

export interface ViewHelperDefinition {
  /** argument name → first major that registers it */
  arguments: Record<string, Since>;
  required?: string[];
  /** Tag-based ViewHelpers accept any other argument as a tag attribute. */
  tagBased?: boolean;
  /** Output is not escaped (`escapeOutput = false`). */
  raw?: boolean;
}

const all = <T extends string>(...names: T[]): Record<T, Since> =>
  Object.fromEntries(names.map((name) => [name, 13])) as Record<T, Since>;

export const viewHelpers: Record<string, ViewHelperDefinition> = {
  'f:layout': { arguments: all('name') },
  'f:section': { arguments: all('name'), required: ['name'], raw: true },
  'f:render': {
    arguments: all('section', 'partial', 'delegate', 'arguments', 'optional', 'default', 'contentAs'),
    raw: true,
  },
  'f:for': { arguments: all('each', 'as', 'key', 'reverse', 'iteration'), required: ['each', 'as'], raw: true },
  'f:if': { arguments: all('condition', 'then', 'else'), raw: true },
  'f:then': { arguments: {}, raw: true },
  'f:else': { arguments: all('if'), raw: true },
  'f:format.raw': { arguments: all('value'), raw: true },
  'f:translate': {
    arguments: { ...all('key', 'id', 'default', 'arguments', 'extensionName', 'languageKey'), domain: 14 },
  },
  'f:be.pageRenderer': {
    arguments: all(
      'pageTitle',
      'includeCssFiles',
      'includeJsFiles',
      'addJsInlineLabels',
      'includeJavaScriptModules',
      'addInlineSettings',
    ),
  },
  'f:asset.module': { arguments: all('identifier'), required: ['identifier'] },
  'f:uri.resource': { arguments: { ...all('path', 'extensionName', 'absolute', 'useCacheBusting'), resource: 14 } },
  'f:be.infobox': { arguments: all('message', 'title', 'state', 'iconName', 'disableIcon'), raw: true },
  'f:be.link': {
    arguments: all('route', 'parameters', 'referenceType', 'additionalAttributes', 'data', 'aria'),
    tagBased: true,
    raw: true,
  },
  'core:icon': {
    arguments: all('identifier', 'size', 'overlay', 'state', 'alternativeMarkupIdentifier', 'title'),
    required: ['identifier'],
    raw: true,
  },
  'be:link.editRecord': {
    arguments: {
      ...all('uid', 'table', 'fields', 'returnUrl', 'additionalAttributes', 'data', 'aria'),
      module: 14,
      contextual: 14,
    },
    required: ['uid', 'table'],
    tagBased: true,
    raw: true,
  },
  'be:link.newRecord': {
    arguments: {
      ...all('uid', 'pid', 'table', 'returnUrl', 'defaultValues', 'additionalAttributes', 'data', 'aria'),
      module: 14,
    },
    required: ['table'],
    tagBased: true,
    raw: true,
  },
};

/** Namespace URIs Fluid-lite knows. `f` and `core` are global in TYPO3; `be` must be declared. */
export const namespaceUris: Record<string, string> = {
  'http://typo3.org/ns/TYPO3/CMS/Fluid/ViewHelpers': 'f',
  'http://typo3.org/ns/TYPO3/CMS/Core/ViewHelpers': 'core',
  'http://typo3.org/ns/TYPO3/CMS/Backend/ViewHelpers': 'be',
};

export const globalNamespaces = ['f', 'core'];

/** Arguments of `name` that `major` does not register, or null if the ViewHelper itself is unknown. */
export function unknownArguments(name: string, args: string[], major: Major): string[] | null {
  const definition = viewHelpers[name];
  if (definition === undefined) return null;
  if (definition.tagBased) {
    // Unregistered arguments of tag-based ViewHelpers become tag attributes (Fluid 4+).
    return [];
  }
  return args.filter((arg) => (definition.arguments[arg] ?? Number.POSITIVE_INFINITY) > major);
}
