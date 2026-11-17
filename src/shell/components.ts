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
