import { escapeHtml } from '../html.ts';
import type { Major } from '../paths.ts';

/**
 * Markup of the PHP components a controller adds to a module page: docheader buttons
 * (`backend/Classes/Template/Components/Buttons/{Link,Input}Button.php`) and flash messages
 * (`core/Classes/Messaging/Renderer/BootstrapRenderer.php`), v13.4.39 and v14.3.11.
 */

export interface ButtonProperties {
  title: string;
  /** Rendered icon markup (`IconFactory::getIcon($identifier, IconSize::SMALL)->render()`) */
  icon: string;
  showLabelText: boolean;
  classes: string;
  dataAttributes: Record<string, string>;
  disabled: boolean;
}

/** `GeneralUtility::implodeAttributes($attributes, true)`: escaped, first name wins, empty values dropped. */
function attributes(list: [string, string][]): string {
  const seen = new Map<string, string>();
  for (const [name, value] of list) {
    const key = name.toLowerCase();
    if (!seen.has(key)) seen.set(key, value);
  }
  return [...seen]
    .filter(([, value]) => value !== '')
    .map(([name, value]) => `${name}="${escapeHtml(value)}"`)
    .join(' ');
}

const data = (properties: ButtonProperties): [string, string][] =>
  Object.entries(properties.dataAttributes).map(([name, value]) => [`data-${name}`, value]);

const label = (properties: ButtonProperties) => (properties.showLabelText ? escapeHtml(` ${properties.title}`) : '');

/** `LinkButton::render()`; @14 a disabled link also leaves the tab order. */
export function linkButton(major: Major, properties: ButtonProperties & { href: string; role: string }): string {
  const list: [string, string][] = [
    ['role', properties.role],
    ['href', properties.href],
    ['class', `btn btn-sm btn-default ${properties.classes}${properties.disabled ? ' disabled' : ''}`],
    ['title', properties.title],
    ...data(properties),
  ];
  if (properties.disabled) {
    if (major >= 14) list.push(['tabindex', '-1']);
    list.push(['aria-disabled', 'true']);
  }
  return `<a ${attributes(list)}>${properties.icon}${label(properties)}</a>`;
}

/** `InputButton::render()` */
export function inputButton(properties: ButtonProperties & { name: string; value: string; form: string }): string {
  const list: [string, string][] = [
    ['name', properties.name],
    ['class', `btn btn-sm btn-default ${properties.classes}`],
    ['value', properties.value],
    ['title', properties.title],
    ['form', properties.form.trim()],
  ];
  if (properties.disabled) list.push(['disabled', 'disabled']);
  list.push(...data(properties));
  return `<button ${attributes(list)}>${properties.icon}${label(properties)}</button>`;
}

/** A PHP array as `implodeAttributes()` gets it: assigning an existing key keeps its position. */
function phpArray(initial: Record<string, string>) {
  const map = new Map(Object.entries(initial));
  return {
    set: (name: string, value: string) => map.set(name, value),
    setDefault: (name: string, value: string) => (map.has(name) ? map : map.set(name, value)),
    get: (name: string) => map.get(name),
    render: () => attributes([...map]),
  };
}

export interface GenericButtonProperties {
  tag: string;
  label: string;
  /** `setTitle()`; `getTitle()` falls back to the label */
  title: string | null;
  href: string;
  icon: string;
  showLabelText: boolean;
  classes: string;
  attributes: Record<string, string>;
  /** 14 only */
  disabled: boolean;
}

/** `GenericButton::render()`; @14 a `<button>` gets `type="button"` and it can be disabled. */
export function genericButton(major: Major, properties: GenericButtonProperties): string {
  const list = phpArray(properties.attributes);
  if (major >= 14 && properties.tag === 'button') list.setDefault('type', 'button');
  list.set('class', `btn btn-sm btn-default ${properties.classes}`.trimEnd());
  if (properties.href !== '') list.set('href', properties.href);
  const title = properties.title ?? properties.label;
  if (title !== '') list.set('title', title);
  if (major >= 14 && properties.disabled) list.set('disabled', 'disabled');
  const text = properties.showLabelText ? escapeHtml(properties.label) : '';
  return `<${properties.tag} ${list.render()}>${properties.icon}${text}</${properties.tag}>`;
}

/** `FullyRenderedButton::render()` */
export function fullyRenderedButton(html: string): string {
  return `<span class="btn btn-sm btn-default">${html}</span>`;
}

export interface DropDownItemProperties {
  type: 'item' | 'radio' | 'toggle' | 'divider' | 'header';
  tag: string;
  label: string;
  title: string | null;
  href: string;
  /** Rendered icon markup, empty without icon */
  icon: string;
  active: boolean;
  attributes: Record<string, string>;
}

/** `DropDownItem`, `DropDownRadio`, `DropDownToggle`, `DropDownDivider` and `DropDownHeader::render()` */
export function dropDownItem(major: Major, item: DropDownItemProperties, icon: (identifier: string) => string): string {
  if (item.type === 'divider') return '<hr class="dropdown-divider">';
  if (item.type === 'header') return `<h6 class="dropdown-header">${escapeHtml(item.label.trim())}</h6>`;
  // AbstractDropDownItem::getAttributesString()
  const list = phpArray(item.attributes);
  if (item.type === 'toggle') list.set('data-dropdowntoggle-status', item.active ? 'active' : 'inactive');
  if (major >= 14 && item.tag === 'button') list.setDefault('type', 'button');
  list.set(
    'class',
    major >= 14
      ? `dropdown-item dropdown-item-spaced ${list.get('class') ?? ''}`.trimEnd()
      : 'dropdown-item dropdown-item-spaced',
  );
  if (item.active) list.set('aria-selected', 'true');
  if (item.href !== '') list.set('href', item.href);
  const title = item.title ?? item.label;
  if (title !== '') list.set('title', title);
  let prefix = '';
  if (item.type === 'radio') {
    prefix = item.active ? `<span class="text-primary">${icon('actions-dot')}</span>` : icon('empty-empty');
  } else if (item.type === 'toggle') {
    prefix = '<span class="dropdown-item-status"></span>';
  }
  return `<${item.tag} ${list.render()}>${prefix}${item.icon}${escapeHtml(item.label)}</${item.tag}>`;
}

export interface DropDownButtonProperties {
  label: string;
  title: string | null;
  icon: string;
  showLabelText: boolean;
  /** 14 only */
  showActiveLabelText: boolean;
  disabled: boolean;
  items: DropDownItemProperties[];
}

/** `DropDownButton::render()`: the first active radio item provides the icon (and @14 optionally the label). */
export function dropDownButton(
  major: Major,
  properties: DropDownButtonProperties,
  icon: (identifier: string) => string,
): string {
  const active = properties.items.find((item) => item.type === 'radio' && item.active) ?? null;
  const buttonIcon = active !== null && active.icon !== '' ? active.icon : properties.icon;
  const title = properties.title ?? properties.label;
  const items = properties.items.map((item) => `<li>${dropDownItem(major, item, icon)}</li>`).join('');
  const list: [string, string][] = [
    ['type', 'button'],
    ['class', 'btn btn-sm btn-default dropdown-toggle'],
    ['data-bs-toggle', 'dropdown'],
    ['aria-expanded', 'false'],
  ];
  if (major < 14) {
    if (title !== '') list.push(['title', title]);
    if (properties.disabled) list.push(['disabled', 'disabled']);
    const text = properties.showLabelText ? escapeHtml(` ${properties.label}`) : '';
    return `<div class="btn-group"><button ${attributes(list)}>${buttonIcon}${text}</button><ul class="dropdown-menu">${items}
            </ul>
        </div>`;
  }
  if (properties.disabled) list.push(['disabled', 'disabled']);
  const showActive = active !== null && properties.showActiveLabelText;
  let text = '';
  if (properties.showLabelText) {
    text = showActive
      ? `<span class="visually-hidden">${escapeHtml(properties.label)}:</span> ${escapeHtml(active.label)}`
      : escapeHtml(properties.label);
  } else {
    // core escapes these once more than other attributes
    const ariaLabel = showActive ? escapeHtml(`${title}: ${active.label}`) : title;
    list.push(['aria-label', ariaLabel], ['title', ariaLabel]);
  }
  const content = buttonIcon + (buttonIcon !== '' && text !== '' ? ' ' : '') + text;
  return `<div class="btn-group"><button ${attributes(list)}>${content}</button><ul class="dropdown-menu">${items}</ul></div>`;
}

/** `ContextualFeedbackSeverity` cases, keyed like the enum (lowercase). */
export const severities = {
  notice: { value: -2, cssClass: 'notice', icon: 'actions-lightbulb' },
  info: { value: -1, cssClass: 'info', icon: 'actions-info' },
  ok: { value: 0, cssClass: 'success', icon: 'actions-check' },
  warning: { value: 1, cssClass: 'warning', icon: 'actions-exclamation' },
  error: { value: 2, cssClass: 'danger', icon: 'actions-close' },
} as const;

export type Severity = keyof typeof severities;

export interface FlashMessage {
  severity: Severity;
  title: string;
  message: string;
}

/** `BootstrapRenderer::render()`; @14 adds `aria-live`. */
export function flashMessages(major: Major, messages: FlashMessage[], icon: (identifier: string) => string): string {
  if (messages.length === 0) return '';
  const markup = [major >= 14 ? '<div class="typo3-messages" aria-live="assertive">' : '<div class="typo3-messages">'];
  for (const message of messages) {
    const severity = severities[message.severity];
    markup.push(
      `<div class="alert alert-${severity.cssClass}">`,
      '  <div class="alert-inner">',
      '    <div class="alert-icon">',
      '      <span class="icon-emphasized">',
      icon(severity.icon),
      '      </span>',
      '    </div>',
      '    <div class="alert-content">',
    );
    if (message.title !== '') markup.push(`      <div class="alert-title">${escapeHtml(message.title)}</div>`);
    markup.push(
      `      <p class="alert-message">${escapeHtml(message.message)}</p>`,
      '    </div>',
      '  </div>',
      '</div>',
    );
  }
  markup.push('</div>');
  return markup.join('');
}
