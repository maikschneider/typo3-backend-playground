import { escapeHtml } from '../html.ts';

/**
 * `core:icon` markup, identical in 13.4.39 and 14.3.11 (`Icon::wrappedIcon()`,
 * `SvgSpriteIconProvider`, `SvgIconProvider`/`BitmapIconProvider`).
 */

/** `inline` is SVG source (`alternativeMarkupIdentifier="inline"`). */
export type IconSource = { sprite: string } | { source: string } | { inline: string };

const dimensions: Record<string, number> = { small: 16, default: 32, medium: 32, large: 48, mega: 64, overlay: 16 };

export function iconInner(icon: IconSource, size: string): string {
  if ('inline' in icon) return icon.inline;
  if ('sprite' in icon) return `<svg class="icon-color"><use xlink:href="${escapeHtml(icon.sprite)}" /></svg>`;
  const px = dimensions[size] ?? 16;
  return `<img src="${escapeHtml(icon.source)}" width="${px}" height="${px}" alt="" />`;
}

export function iconMarkup(options: {
  identifier: string;
  icon: IconSource;
  size: string;
  state: string;
  title: string | null;
  bidi: boolean;
  overlay: { identifier: string; icon: IconSource } | null;
}): string {
  const classes = ['t3js-icon', 'icon', `icon-size-${options.size}`, `icon-state-${escapeHtml(options.state)}`];
  // IconSize::from() throws on anything else
  if (!(options.size in dimensions)) throw new Error(`Unknown icon size "${options.size}"`);
  classes.push(`icon-${escapeHtml(options.identifier)}`);
  if (options.bidi) classes.push('icon-bidi');
  const title = options.title ? ` title="${escapeHtml(options.title)}"` : '';
  const overlay = options.overlay
    ? `<span class="icon-overlay icon-${escapeHtml(options.overlay.identifier)}">${iconInner(options.overlay.icon, 'overlay')}</span>`
    : '';
  return [
    `<span${title} class="${classes.join(' ')}" data-identifier="${escapeHtml(options.identifier)}" aria-hidden="true">`,
    '\t<span class="icon-markup">',
    iconInner(options.icon, options.size),
    '\t</span>',
    `\t${overlay}`,
    '</span>',
  ].join('\n');
}
