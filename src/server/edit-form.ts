import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalogFile } from '../adapters/index.ts';
import { createPageRendererState, type FluidEnvironment, FluidLite, type Value } from '../fluid-lite/render.ts';
import { escapeHtml } from '../html.ts';
import { type ElementNode, find, findAll, type HtmlNode, hasClass, parseHtml, renderHtml } from '../html-tree.ts';
import type { PhpMap, PhpValue } from '../project/php-config.ts';
import { ProjectError } from '../project/project.ts';
import { type PageContext, pageDocument, templatePath, topFrameLabels } from './module-page.ts';

/**
 * Edit forms (PLAN.md 5.3, gate G3): `/<major>/typo3/record/edit` composed from the prototype's TCA
 * (`Configuration/TCA/<table>.php`) and the edit form the snapshot job recorded for the compose fixture
 * (`catalog/vNN/formengine/fixture/`, `snapshot/fixture`). Core's FormEngine JavaScript runs on it: tabs,
 * validation, change events and the save request. Values come from the demo state (`records.<table>.<uid>`).
 */

/** The recorded fixture: table, record and the labels the recording contains. */
const fixture = {
  table: 'tx_tbpfixture_item',
  uid: '4711',
  title: 'First item',
  tableTitle: 'Fixture item',
  icon: '/_ext/tbp_fixture/Icons/Extension.svg',
  /** Site name of the snapshot instance (docheader path @13, breadcrumb @14) */
  siteName: 'TYPO3 playground snapshot',
};

/** The recorded fixture row each supported TCA type is composed from (`snapshot/fixture` TCA). */
const fixtureFields: Record<string, { field: string; config: PhpMap }> = {
  input: { field: 'title', config: { type: 'input', max: 100, required: true } },
  text: { field: 'description', config: { type: 'text' } },
  check: { field: 'featured', config: { type: 'check', renderType: 'checkboxToggle' } },
  select: { field: 'category', config: { type: 'select', renderType: 'selectSingle' } },
  datetime: { field: 'release', config: { type: 'datetime', format: 'date' } },
  link: { field: 'link', config: { type: 'link', allowedTypes: ['page', 'url'] } },
};

/** Types without a recorded row of their own that look like one of the composed types. */
const nearestTypes: Record<string, string> = {
  number: 'input',
  email: 'input',
  password: 'input',
  color: 'input',
  slug: 'input',
  uuid: 'input',
  radio: 'select',
};

/** Config keys compose substitutes or that only change behavior FormEngine handles the same way. */
const substitutedKeys = new Set(['type', 'renderType', 'items', 'default', 'required', 'max', 'eval']);

export interface EditRequest {
  table: string;
  /** Record uid, or the page id for `new` */
  uid: string;
  command: 'edit' | 'new';
  returnUrl: string | null;
}

/** A path on the playground, else null (`GeneralUtility::sanitizeLocalUrl()` drops URLs to other hosts). */
export function localUrl(url: string | null | undefined): string | null {
  return url && /^\/(?![/\\])/.test(url) ? url : null;
}

/** `edit[<table>][<uid>]=edit|new` and `returnUrl` of a `record_edit` URL. */
export function parseEditRequest(query: URLSearchParams): EditRequest {
  for (const [key, value] of query) {
    const match = /^edit\[([a-z0-9_]+)\]\[([^\]]+)\]$/.exec(key);
    if (match && (value === 'edit' || value === 'new')) {
      return {
        table: match[1] ?? '',
        uid: match[2] ?? '',
        command: value,
        returnUrl: localUrl(query.get('returnUrl')),
      };
    }
  }
  throw new ProjectError('record/edit needs edit[<table>][<uid>]=edit or edit[<table>][<pid>]=new');
}

export type RecordValues = Record<string, string>;

/** `records.<table>.<uid>` of the demo state (`playground/state.json`), created on first use; values as strings. */
export function recordsOf(state: Record<string, unknown>): Record<string, Record<string, RecordValues>> {
  if (typeof state.records !== 'object' || state.records === null) state.records = {};
  const records = state.records as Record<string, Record<string, Record<string, unknown>>>;
  for (const rows of Object.values(records)) {
    for (const [uid, row] of Object.entries(rows)) {
      rows[uid] = Object.fromEntries(Object.entries(row).map(([field, value]) => [field, String(value ?? '')]));
    }
  }
  return records as Record<string, Record<string, RecordValues>>;
}

export interface EditFormOptions {
  request: EditRequest;
  /** Stored values of the record (edit), null for a new record */
  values: RecordValues | null;
  /** `data[…]` fields of the last save, shown in a playground panel */
  posted: RecordValues | null;
  dev: boolean;
}

interface Recorded {
  document: HtmlNode[];
  head: { settings: Record<string, unknown>; lang: Record<string, string>; instructions: unknown[] };
}

function recorded(context: PageContext, name: string): Recorded {
  return {
    document: parseHtml(catalogFile(context.major, `formengine/fixture/${name}.html`)),
    head: JSON.parse(catalogFile(context.major, `formengine/fixture/${name}.json`)) as Recorded['head'],
  };
}

const text = (value: string): HtmlNode => ({ type: 'text', value });

function clone<T extends HtmlNode>(node: T): T {
  if (node.type === 'text') return { ...node };
  return { ...node, attributes: new Map(node.attributes), children: node.children.map(clone) } as T;
}

/** Applies `replace` to every attribute value and text node below `nodes`. */
function replaceStrings(nodes: HtmlNode[], replace: (value: string) => string): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      node.value = replace(node.value);
      continue;
    }
    for (const [name, value] of node.attributes) node.attributes.set(name, replace(value));
    replaceStrings(node.children, replace);
  }
}

const isMap = (value: PhpValue | undefined): value is PhpMap =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !('className' in value);

const hash = (value: string, length = 22) => createHash('md5').update(value).digest('hex').slice(0, length);

/** One field of the form as `showitem` lists it. */
interface ShowItem {
  field: string;
  label: string | null;
}

/** `types[…].showitem` split into tabs (`--div--`); palettes become single rows. */
function showItems(tca: PhpMap, table: string): { label: string | null; items: ShowItem[] }[] {
  // `'0' => […]` is a list for the PHP evaluator
  const types = Array.isArray(tca.types) ? tca.types : isMap(tca.types) ? Object.values(tca.types) : [];
  const type = (types[0] ?? {}) as PhpMap;
  if (typeof type.showitem !== 'string') throw new ProjectError(`TCA of ${table} has no types[…][showitem]`);
  const palettes = isMap(tca.palettes) ? tca.palettes : {};
  const tabs: { label: string | null; items: ShowItem[] }[] = [];
  const current = () => {
    if (tabs.length === 0) tabs.push({ label: null, items: [] });
    return tabs[tabs.length - 1] as { label: string | null; items: ShowItem[] };
  };
  const add = (showitem: string, inPalette: boolean) => {
    for (const part of showitem.split(',')) {
      const [name = '', label = '', palette = ''] = part.split(';').map((piece) => piece.trim());
      if (name === '' || name === '--linebreak--') continue;
      if (name === '--div--' && !inPalette) tabs.push({ label, items: [] });
      else if (name === '--palette--') {
        const showitemOfPalette = (palettes[palette] as PhpMap | undefined)?.showitem;
        if (typeof showitemOfPalette === 'string') add(showitemOfPalette, true);
      } else current().items.push({ field: name, label: label === '' ? null : label });
    }
  };
  add(type.showitem, false);
  return tabs;
}

/** Field rows of the recorded fixture (`formengine/fixture/<field>.html` + `.json`). */
function fixtureRow(context: PageContext, field: string): { row: ElementNode; instructions: unknown[] } {
  const row = find(parseHtml(catalogFile(context.major, `formengine/fixture/${field}.html`)), () => true);
  if (!row) throw new Error(`catalog/v${context.major}/formengine/fixture/${field}.html is empty`);
  const meta = JSON.parse(catalogFile(context.major, `formengine/fixture/${field}.json`)) as {
    instructions: unknown[];
  };
  return { row, instructions: meta.instructions };
}

export interface ComposedForm {
  html: string;
  notices: string[];
  warnings: string[];
}

export async function renderEditForm(context: PageContext, options: EditFormOptions): Promise<ComposedForm> {
  const { request } = options;
  const tables = await context.project.tables();
  const tca = tables[request.table];
  if (!tca) {
    throw new ProjectError(
      `No TCA for ${request.table}: add Configuration/TCA/${request.table}.php to an extension in packages/`,
    );
  }
  const ctrl = isMap(tca.ctrl) ? tca.ctrl : {};
  const columns = isMap(tca.columns) ? tca.columns : {};
  const sL = (value: unknown, where: string): string => {
    if (typeof value !== 'string') return '';
    const match = /^LLL:(EXT:[^:]+):(.+)$/.exec(value);
    if (!match) return value;
    const label = context.labels.label(match[1] ?? '', match[2] ?? '');
    if (label === null) throw new ProjectError(`${where}: label ${value} not found`);
    return label;
  };
  const tableTitle = sL(ctrl.title, `TCA ${request.table} ctrl.title`) || request.table;
  const values: RecordValues = { ...(options.values ?? {}) };
  if (request.command === 'new') {
    for (const [field, column] of Object.entries(columns)) {
      const value = isMap(column) && isMap(column.config) ? column.config.default : undefined;
      if (value !== undefined && value !== null && typeof value !== 'object') values[field] = String(value);
    }
  }
  // A new record gets a NEW id like `StringUtility::getUniqueId('NEW')`; its form posts under that id
  const uid = request.command === 'new' ? `NEW${hash(`${request.table}:${request.uid}`, 13)}` : request.uid;
  const labelField = typeof ctrl.label === 'string' ? ctrl.label : '';
  const recordTitle =
    values[labelField] ||
    sL('LLL:EXT:core/Resources/Private/Language/locallang_core.xlf:labels.no_title', 'record title');

  const { document, head } = recorded(context, request.command);
  // Record identity: fixture table, uid, titles and icon become the prototype's
  // The snapshot numbers uniqids per file, so the new form's body and head name the recorded NEW id differently
  const recordedUids = request.command === 'new' ? recordedNewIds(document, head) : [fixture.uid];
  const iconUrl =
    typeof ctrl.iconfile === 'string'
      ? context.publicUrl(ctrl.iconfile)
      : `/_t3/${context.major}/public/core/Icons/T3Icons/svgs/mimetypes/mimetypes-x-content-text.svg`;
  // Functions as replacements: a record title may contain `$&`
  const identity = (value: string) =>
    value
      .replaceAll(fixture.table, () => request.table)
      .replace(new RegExp(`(?<![0-9a-zA-Z])(?:${recordedUids.join('|')})(?![0-9a-zA-Z])`, 'g'), () => uid)
      .replaceAll(fixture.title, () => recordTitle)
      .replaceAll(fixture.tableTitle, () => tableTitle)
      .replaceAll(fixture.icon, () => iconUrl)
      .replaceAll(fixture.siteName, () => context.project.config().name);
  replaceStrings(document, identity);
  // The form goes back to where it was opened from (core: `returnUrl`, else the default module)
  if (request.returnUrl !== null) {
    for (const input of findAll(
      document,
      (node) => node.name === 'input' && node.attributes.get('name') === 'returnUrl',
    )) {
      input.attributes.set('value', request.returnUrl);
    }
    const form = find(document, (node) => node.name === 'form' && node.attributes.get('name') === 'editform');
    form?.attributes.set(
      'action',
      `/${context.major}/typo3/record/edit?${new URLSearchParams({ [`edit[${request.table}][${request.uid}]`]: request.command, returnUrl: request.returnUrl })}`,
    );
  }

  const notices: string[] = [];
  const warnings: string[] = [];
  const instructions: unknown[] = [];
  const labelFiles: string[] = [];
  const tabList = find(document, (node) => node.attributes.get('role') === 'tablist');
  const tabContent = find(document, (node) => hasClass(node, 'tab-content'));
  if (!tabList || !tabContent) throw new Error(`catalog/v${context.major}/formengine/fixture: no tabs recorded`);
  const recordedTabs = tabList.children.filter((node): node is ElementNode => node.type === 'element');
  const recordedPanes = tabContent.children.filter((node): node is ElementNode => node.type === 'element');
  const [firstTab, otherTab] = recordedTabs;
  const [firstPane, otherPane] = recordedPanes;
  if (!firstTab || !otherTab || !firstPane || !otherPane)
    throw new Error('The recorded fixture form has fewer than two tabs');
  const recordedTabId = /DTM-[^-"\s]+/.exec(firstPane.attributes.get('id') ?? '')?.[0] ?? '';
  const tabId = `DTM-${hash(`${request.table}:${uid}`, 32)}`;
  const fieldset = find([firstPane], (node) => node.name === 'fieldset' && hasClass(node, 'form-section'));
  if (!fieldset) throw new Error('The recorded fixture form has no fieldset.form-section');
  const placement = descriptionPlacement(context);

  tabList.attributes.set('id', `tabs-${tabId}`);
  tabList.children = [];
  tabContent.children = [];
  const tabs = showItems(tca, request.table);
  tabs.forEach((tab, index) => {
    const label =
      sL(tab.label, `TCA ${request.table} showitem`) ||
      sL('LLL:EXT:core/Resources/Private/Language/Form/locallang_tabs.xlf:general', 'tab');
    const tabNode = clone(index === 0 ? firstTab : otherTab);
    const pane = clone(index === 0 ? firstPane : otherPane);
    const id = `${tabId}-${index + 1}`;
    replaceStrings([tabNode, pane], (value) =>
      value.replace(new RegExp(`${recordedTabId.replace(/[{}]/g, '\\$&')}-\\d+`, 'g'), id),
    );
    const button = find([tabNode], (node) => node.name === 'button');
    if (button) button.children = [text(label)];
    const heading = find([pane], (node) => node.name === 'h2');
    pane.children = heading ? [{ ...heading, children: [text(label)] }] : [];
    for (const item of tab.items) {
      const row = composeRow(context, {
        table: request.table,
        uid,
        item,
        column: columns[item.field],
        value: values[item.field] ?? '',
        sL,
        placement,
        notices,
        warnings,
        instructions,
        labelFiles,
      });
      if (row) pane.children.push({ ...clone(fieldset), children: [row] });
    }
    tabList.children.push(tabNode);
    tabContent.children.push(pane);
  });
  if (tabs.length === 1 && tabs[0]?.label === null)
    notices.push('showitem has no --div--: the fields are shown on one tab');

  // The recorded instructions without the fixture's field instructions, then the composed fields' ones
  const fieldInstructions = new Set(
    Object.values(fixtureFields).flatMap(({ field }) =>
      fixtureRow(context, field).instructions.map((item) => JSON.stringify(item)),
    ),
  );
  const pageInstructions = head.instructions
    .filter(
      (item) =>
        !fieldInstructions.has(
          recordedUids.reduce((text, id) => text.replaceAll(id, fixture.uid), JSON.stringify(item)),
        ),
    )
    .map((item) => JSON.parse(identity(JSON.stringify(item))) as unknown);

  const panel = playgroundPanel(context, notices, options.posted);
  const form = find(document, (node) => node.name === 'form' && node.attributes.get('name') === 'editform');
  const formParent = form && find(document, (node) => node.children.includes(form));
  if (form && formParent && panel)
    formParent.children.splice(formParent.children.indexOf(form), 0, ...parseHtml(panel));

  const lang = { ...topFrameLabels(context, labelFiles), ...head.lang };
  const html = await pageDocument(context, {
    title: request.command === 'new' ? tableTitle : `${recordTitle} · ${tableTitle} · #${uid}`,
    body: renderHtml(document),
    lang,
    settings: head.settings,
    modules: [],
    instructions: [...pageInstructions, ...instructions],
    dev: options.dev,
  });
  return { html, notices, warnings };
}

/** The NEW ids of the recorded new form (`data[tx_tbpfixture_item][NEW…]`) in its markup and its instructions. */
function recordedNewIds(document: HtmlNode[], head: Recorded['head']): string[] {
  const pattern = /data\[[a-z_]+\]\[(NEW[0-9a-z]+)\]/;
  const field = find(document, (node) => pattern.test(node.attributes?.get('name') ?? ''));
  const body = pattern.exec(field?.attributes.get('name') ?? '')?.[1];
  if (!body) throw new Error('The recorded new form has no field named data[<table>][NEW…]');
  const instructions = /"(NEW[0-9a-z]+)"/.exec(JSON.stringify(head.instructions))?.[1];
  return instructions && instructions !== body ? [body, instructions] : [body];
}

/**
 * Where a field description goes: 14 renders it after the label (`AbstractFormElement::renderLabel()`), 13 as field
 * information inside `.formengine-field-item` (`TcaDescription`). Read from the recorded fixture title row.
 */
function descriptionPlacement(context: PageContext): { node: ElementNode; insideItem: boolean } {
  const { row } = fixtureRow(context, fixtureFields.input?.field ?? 'title');
  const node = find([row], (child) => hasClass(child, 'form-description'));
  if (!node) throw new Error('The recorded fixture title row has no .form-description');
  return { node, insideItem: !row.children.includes(node) };
}

interface RowOptions {
  table: string;
  uid: string;
  item: ShowItem;
  column: PhpValue | undefined;
  value: string;
  sL: (value: unknown, where: string) => string;
  /** Where a description goes (see `descriptionPlacement()`) */
  placement: { node: ElementNode; insideItem: boolean };
  notices: string[];
  warnings: string[];
  instructions: unknown[];
  labelFiles: string[];
}

function composeRow(context: PageContext, options: RowOptions): ElementNode | null {
  const { table, uid, item, value, notices } = options;
  const field = item.field;
  if (!isMap(options.column) || !isMap(options.column.config)) {
    notices.push(`${field}: not in the TCA columns of ${table}, skipped`);
    return null;
  }
  const column = options.column;
  const config = options.column.config;
  const type = String(config.type ?? '');
  const renderType = typeof config.renderType === 'string' ? config.renderType : null;
  const label = options.sL(item.label ?? column.label, `TCA ${table}.${field} label`) || field;
  const description = options.sL(column.description, `TCA ${table}.${field} description`);
  const custom = renderType ? customNode(context, renderType) : null;
  if (custom) return customRow(context, { ...options, label, description, config, renderType: renderType ?? '' });

  const baseType = fixtureFields[type] ? type : nearestTypes[type];
  const base = baseType ? fixtureFields[baseType] : undefined;
  if (!baseType || !base) {
    notices.push(
      `${field} (${type}${renderType ? `/${renderType}` : ''}): no recorded row to compose from, skipped. Look it up: tbp catalog formengine ${type}`,
    );
    return null;
  }
  // Keys the prototype sets differently; the fixture leaves everything else at the core default
  const differences = Object.keys(config).filter(
    (key) => !substitutedKeys.has(key) && JSON.stringify(config[key]) !== JSON.stringify(base.config[key]),
  );
  const baseRenderType = typeof base.config.renderType === 'string' ? base.config.renderType : null;
  if (type !== baseType || (renderType ?? baseRenderType) !== baseRenderType) {
    differences.unshift(type !== baseType ? 'type' : 'renderType');
  }
  if (differences.length > 0) {
    notices.push(
      `${field}: nearest match ${[baseType, baseRenderType].filter(Boolean).join('/')} (differs in ${differences.join(', ')})`,
    );
  }

  const { row, instructions } = fixtureRow(context, base.field);
  const ids = new Map<string, string>();
  const rename = (recorded: string) => {
    if (!ids.has(recorded)) ids.set(recorded, hash(`${table}:${uid}:${field}:${recorded}`, 13));
    return ids.get(recorded) ?? recorded;
  };
  const substitute = (input: string) =>
    input
      .replaceAll(`data[${fixture.table}][${fixture.uid}][${base.field}]`, `data[${table}][${uid}][${field}]`)
      .replaceAll(
        `data%5B${fixture.table}%5D%5B${fixture.uid}%5D%5B${base.field}%5D`,
        encodeURIComponent(`data[${table}][${uid}][${field}]`),
      )
      .replaceAll(`"fieldName":"${base.field}"`, `"fieldName":"${field}"`)
      .replaceAll(`P%5Bfield%5D=${base.field}`, `P%5Bfield%5D=${field}`)
      .replaceAll(`P%5Btable%5D=${fixture.table}`, `P%5Btable%5D=${table}`)
      .replaceAll(`P%5Buid%5D=${fixture.uid}`, `P%5Buid%5D=${uid}`)
      .replaceAll(`"tableName":"${fixture.table}"`, `"tableName":"${table}"`)
      .replaceAll(`"identifier":"${fixture.uid}"`, `"identifier":"${uid}"`)
      .replace(/uniqid\d{4}/g, rename);
  replaceStrings([row], substitute);
  for (const instruction of instructions)
    options.instructions.push(JSON.parse(substitute(JSON.stringify(instruction))) as unknown);

  // Label (also the hidden label of a toggle) and description
  const baseLabel = find([row], (node) => hasClass(node, 't3js-formengine-label'));
  const recordedLabel = baseLabel ? textOf(baseLabel) : '';
  replaceText(row, recordedLabel, label);
  for (const node of findAll([row], (child) => hasClass(child, 'form-description'))) removeNode(row, node);
  if (description !== '') insertDescription(row, options.placement, description);

  // Validation: FormEngine reads the rules from the field
  const required = config.required === true;
  for (const node of findAll([row], (child) => child.attributes.has('data-formengine-validation-rules'))) {
    const rules = JSON.parse(node.attributes.get('data-formengine-validation-rules') ?? '[]') as { type: string }[];
    const others = rules.filter((rule) => rule.type !== 'required');
    if (['input', 'text', 'link', 'datetime'].includes(baseType)) {
      node.attributes.set(
        'data-formengine-validation-rules',
        JSON.stringify(required ? [{ type: 'required' }, ...others] : others),
      );
    }
  }
  if (baseType === 'input') {
    const visible = find([row], (node) => node.attributes.has('data-formengine-input-name'));
    if (typeof config.max === 'number') visible?.attributes.set('maxlength', String(config.max));
    else visible?.attributes.delete('maxlength');
  }

  setValue(row, baseType, datetimeValue(row, baseType, value), config, options.sL, `TCA ${table}.${field}`);
  return row;
}

/**
 * 13 renders a datetime row value as `date('c')` (`DatabaseRowDateTimeFields`), with the offset of the server (the
 * snapshot instance runs in UTC), 14 without one: the recorded value tells which. `row` still holds it.
 */
function datetimeValue(row: ElementNode, type: string, value: string): string {
  if (type !== 'datetime' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value)) return value;
  const hidden = find(
    [row],
    (node) =>
      node.name === 'input' &&
      node.attributes.get('type') === 'hidden' &&
      (node.attributes.get('name') ?? '').startsWith('data['),
  );
  const offset = /[+-]\d\d:\d\d$/.exec(hidden?.attributes.get('value') ?? '')?.[0] ?? '';
  return `${value}${offset}`;
}

function setValue(
  row: ElementNode,
  type: string,
  value: string,
  config: PhpMap,
  sL: RowOptions['sL'],
  where: string,
): void {
  const hidden = find(
    [row],
    (node) =>
      node.name === 'input' &&
      node.attributes.get('type') === 'hidden' &&
      (node.attributes.get('name') ?? '').startsWith('data['),
  );
  switch (type) {
    case 'input':
    case 'datetime':
      hidden?.attributes.set('value', value);
      break;
    case 'link': {
      hidden?.attributes.set('value', value);
      const explanation = find([row], (node) => hasClass(node, 't3js-form-field-link-explanation'));
      explanation?.attributes.set('value', value);
      explanation?.attributes.set('title', value);
      break;
    }
    case 'text': {
      const textarea = find([row], (node) => node.name === 'textarea');
      // The browser drops the first newline after <textarea>, as core's markup has one
      if (textarea) textarea.children = [text(`\n${value}`)];
      break;
    }
    case 'check': {
      const checked = value !== '' && value !== '0';
      const checkbox = find([row], (node) => node.name === 'input' && node.attributes.get('type') === 'checkbox');
      if (checked) checkbox?.attributes.set('checked', 'checked');
      else checkbox?.attributes.delete('checked');
      hidden?.attributes.set('value', checked ? '1' : '0');
      break;
    }
    case 'select': {
      const select = find([row], (node) => node.name === 'select');
      const template = select ? find(select.children, (node) => node.name === 'option') : null;
      if (!select || !template) break;
      const items = Array.isArray(config.items) ? config.items : [];
      select.children = items.map((item, index) => {
        const entry = isMap(item) ? item : {};
        const optionValue = String(Array.isArray(item) ? (item[1] ?? '') : (entry.value ?? ''));
        const option = clone(template);
        option.attributes.set('value', optionValue);
        if (optionValue === value) option.attributes.set('selected', 'selected');
        else option.attributes.delete('selected');
        option.children = [text(sL(Array.isArray(item) ? item[0] : entry.label, `${where} items[${index}]`))];
        return option;
      });
      break;
    }
  }
}

function textOf(node: HtmlNode): string {
  if (node.type === 'text') return node.value;
  return node.children.map(textOf).join('').replace(/\s+/g, ' ').trim();
}

function replaceText(root: ElementNode, from: string, to: string): void {
  if (from === '') return;
  replaceStrings([root], (value) => (value.trim() === from ? value.replace(from, () => to) : value));
}

function removeNode(root: ElementNode, target: ElementNode): void {
  for (const node of findAll([root], () => true)) {
    const index = node.children.indexOf(target);
    if (index >= 0) node.children.splice(index, 1);
  }
}

function insertDescription(
  row: ElementNode,
  placement: { node: ElementNode; insideItem: boolean },
  description: string,
): void {
  // nl2br(htmlspecialchars()) like core
  const node: ElementNode = {
    ...clone(placement.node),
    children: description
      .split('\n')
      .flatMap((line, index) =>
        index === 0
          ? [text(line)]
          : [{ type: 'element', name: 'br', attributes: new Map(), children: [] } as ElementNode, text(line)],
      ),
  };
  if (placement.insideItem) {
    const item = find([row], (child) => hasClass(child, 'formengine-field-item'));
    item?.children.unshift(node);
    return;
  }
  const label = row.children.findIndex((child) => child.type === 'element' && hasClass(child, 't3js-formengine-label'));
  row.children.splice(label + 1, 0, node);
}

function customNode(context: PageContext, renderType: string) {
  return (
    context.extensions
      .flatMap((extension) => extension.formEngineNodes)
      .filter((node) => node.nodeName === renderType)
      .sort((a, b) => b.priority - a.priority)[0] ?? null
  );
}

/**
 * A custom element's row: the container's `.form-group` around what the element's `render()` returns, which the
 * recipe's PHP class builds as `renderLabel()` + `<div class="formengine-field-item …">` + field information +
 * the element's Fluid template (`playground/elements/<renderType>.json`).
 */
function customRow(
  context: PageContext,
  options: RowOptions & { label: string; description: string; config: PhpMap; renderType: string },
): ElementNode {
  const { table, uid, item, renderType } = options;
  const element = context.project.element(renderType);
  const node = customNode(context, renderType);
  const privateDir = join(node?.extension.dir ?? '', 'Resources/Private');
  const templateFile = templatePath(join(privateDir, 'Templates'), element.template, context.major);
  if (templateFile === null) {
    throw new ProjectError(
      `Template ${join(privateDir, 'Templates', element.template)}.html not found (playground/elements/${renderType}.json "template")`,
    );
  }
  const id = `formengine-${renderType.toLowerCase()}-${hash(`${table}:${uid}:${item.field}`, 13)}`;
  const variables: Record<string, Value> = {
    id,
    name: `data[${table}][${uid}][${item.field}]`,
    value: options.value,
    label: options.label,
    config: options.config as Value,
  };
  const pageRenderer = createPageRendererState();
  const env: FluidEnvironment = {
    major: context.major,
    label: (source, key) => context.labels.label(source, key),
    icon: (identifier, size, overlay, state, title) => context.icons.markup(identifier, size, overlay, state, title),
    publicUrl: context.publicUrl,
    template: (kind, name) => {
      const file = templatePath(join(privateDir, kind), name, context.major);
      return file === null ? null : { source: readFileSync(file, 'utf8'), file };
    },
    moduleLayout: () => {
      throw new ProjectError(`${templateFile}: a FormEngine element template has no module layout`);
    },
    pageRenderer,
    unsupported: new Set(),
    warnings: options.warnings,
  };
  const html = new FluidLite(env).render(readFileSync(templateFile, 'utf8'), templateFile, variables);
  options.labelFiles.push(...(element.labelFiles ?? []));
  for (const module of element.javaScriptModules ?? []) {
    options.instructions.push({
      type: 'javaScriptModuleInstruction',
      payload: { name: module, exportName: null, flags: 2, items: [] },
    });
  }
  const { row } = fixtureRow(context, fixtureFields.input?.field ?? 'title');
  const label = find(row.children, (child) => child.type === 'element' && hasClass(child, 't3js-formengine-label'));
  const group: ElementNode = { ...clone(row), children: [] };
  if (label) {
    const labelNode = clone(label);
    labelNode.attributes.set('for', id);
    labelNode.children = [text(options.label)];
    group.children.push(labelNode);
  }
  group.children.push(...parseHtml(`<div class="formengine-field-item t3js-formengine-field-item">${html}</div>`));
  if (options.description !== '') insertDescription(group, options.placement, options.description);
  return group;
}

/** Playground-only notes above the form: compose notices and the values of the last save. */
function playgroundPanel(context: PageContext, notices: string[], posted: RecordValues | null): string {
  const parts: string[] = [];
  if (posted) {
    const rows = Object.entries(posted)
      .map(
        ([name, value]) =>
          `<tr><th scope="row"><code>${escapeHtml(name)}</code></th><td>${escapeHtml(value)}</td></tr>`,
      )
      .join('');
    parts.push(
      `<p>Posted to <code>record/edit</code> and stored in the demo state:</p><table class="table table-sm">${rows}</table>`,
    );
  }
  if (notices.length > 0) {
    parts.push(
      `<p>Composed from recordings of TYPO3 ${escapeHtml(String(context.major))}:</p><ul>${notices.map((notice) => `<li>${escapeHtml(notice)}</li>`).join('')}</ul>`,
    );
  }
  if (parts.length === 0) return '';
  return `<div class="callout callout-info" data-tbp-panel><div class="callout-body">${parts.join('')}</div></div>`;
}
