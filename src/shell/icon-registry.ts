import { type IconSource, iconMarkup } from './icon.ts';

/** What `IconRegistry` knows about an icon; JSON-serializable, so an export can ship it to the browser. */
export interface IconRegistryData {
  icons: Record<string, { icon: IconSource; bidi: boolean }>;
  aliases: Record<string, string>;
}

/** `IconFactory::getIcon()` without PHP: the markup of a registered icon (browser-safe, used by `serve` and exports). */
export class IconRegistry {
  readonly data: IconRegistryData;

  constructor(data: IconRegistryData) {
    this.data = data;
  }

  /** Whether the identifier is registered (or an alias); unregistered icons render as `default-not-found`. */
  has(identifier: string): boolean {
    return identifier in this.data.icons || identifier in this.data.aliases;
  }

  /** `IconRegistry::registerAlias()` copies the target's configuration, so an alias keeps its own identifier. */
  resolve(identifier: string): [string, { icon: IconSource; bidi: boolean }] {
    const icon = this.data.icons[identifier] ?? this.data.icons[this.data.aliases[identifier] ?? identifier];
    if (icon) return [identifier, icon];
    const fallback = this.data.icons['default-not-found'];
    if (!fallback) throw new Error('The icon registry has no default-not-found icon');
    return ['default-not-found', fallback];
  }

  /** `source` replaces the registered markup source (an inlined SVG file, see `Icons`). */
  markup(
    identifier: string,
    size: string,
    overlay: string | null,
    state: string,
    title: string | null,
    source?: IconSource,
  ): string {
    const [id, registered] = this.resolve(identifier);
    const overlayIcon = overlay ? this.resolve(overlay) : null;
    return iconMarkup({
      identifier: id,
      icon: source ?? registered.icon,
      size,
      state,
      title,
      bidi: registered.bidi,
      overlay: overlayIcon ? { identifier: overlayIcon[0], icon: overlayIcon[1].icon } : null,
    });
  }
}

/** The `icons` AJAX route's `icon` parameter: `[identifier, size, overlay, state]` as JSON (`Icons.getIcon()`). */
export function iconRequest(raw: string | null | undefined): [string, string, string | null, string] {
  const [icon = '', size = 'small', overlay = null, state = 'default'] = JSON.parse(raw ?? '[]') as (string | null)[];
  return [icon ?? '', size || 'small', overlay || null, state || 'default'];
}
