import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Major, typo3Dir } from '../paths.ts';
import type { Extension } from '../project/project.ts';
import { type IconSource, iconMarkup } from '../shell/icon.ts';

interface Registered {
  icon: IconSource;
  bidi: boolean;
  /** SVG file of an extension icon, for `alternativeMarkupIdentifier="inline"` */
  svgFile: string | null;
}

/** Icon registry: core's `icons.json` plus the prototype's `Configuration/Icons.php`. */
export class Icons {
  private readonly icons = new Map<string, Registered>();
  private readonly aliases = new Map<string, string>();
  private readonly major: Major;

  constructor(major: Major, extensions: Extension[], publicUrl: (path: string) => string) {
    this.major = major;
    const base = `/_t3/${major}/public/core/Icons/T3Icons/`;
    const json = JSON.parse(readFileSync(join(typo3Dir(major), 'public/core/Icons/T3Icons/icons.json'), 'utf8')) as {
      icons: Record<string, { sprite: string; bidi?: boolean }>;
      aliases?: Record<string, string>;
    };
    for (const [identifier, icon] of Object.entries(json.icons)) {
      this.icons.set(identifier, { icon: { sprite: base + icon.sprite }, bidi: icon.bidi === true, svgFile: null });
    }
    for (const [alias, identifier] of Object.entries(json.aliases ?? {})) this.aliases.set(alias, identifier);
    const extensionDirs = new Map(extensions.map((extension) => [extension.extKey, extension.dir]));
    const file = (path: string) => {
      const match = /^EXT:([a-z0-9_]+)\/(.+\.svg)$/.exec(path);
      const dir = match ? extensionDirs.get(match[1] ?? '') : undefined;
      return dir === undefined ? null : join(dir, match?.[2] ?? '');
    };
    for (const extension of extensions) {
      for (const [identifier, config] of Object.entries(extension.icons)) {
        const options = config as { source?: unknown; sprite?: unknown };
        if (typeof options.source === 'string') {
          const icon = { source: publicUrl(options.source) };
          this.icons.set(identifier, { icon, bidi: false, svgFile: file(options.source) });
        } else if (typeof options.sprite === 'string') {
          this.icons.set(identifier, { icon: { sprite: publicUrl(options.sprite) }, bidi: false, svgFile: null });
        } else {
          throw new Error(`Configuration/Icons.php of ${extension.extKey}: "${identifier}" needs "source" or "sprite"`);
        }
      }
    }
  }

  /** Whether the identifier is registered (or an alias); unregistered icons render as `default-not-found`. */
  has(identifier: string): boolean {
    return this.icons.has(identifier) || this.aliases.has(identifier);
  }

  /** `IconRegistry::registerAlias()` copies the target's configuration, so an alias keeps its own identifier. */
  private resolve(identifier: string): [string, Registered] {
    const icon = this.icons.get(identifier) ?? this.icons.get(this.aliases.get(identifier) ?? identifier);
    if (icon) return [identifier, icon];
    const fallback = this.icons.get('default-not-found');
    if (!fallback) throw new Error('icons.json has no default-not-found icon');
    return ['default-not-found', fallback];
  }

  /**
   * `inline` = `alternativeMarkupIdentifier="inline"`: an SVG file icon is inlined
   * (`AbstractSvgIconProvider::getInlineSvg()`), a sprite icon keeps its `<use>` markup.
   */
  markup(
    identifier: string,
    size: string,
    overlay: string | null,
    state: string,
    title: string | null,
    inline = false,
  ): string {
    const [id, registered] = this.resolve(identifier);
    const overlayIcon = overlay ? this.resolve(overlay) : null;
    const icon: IconSource =
      inline && registered.svgFile ? { inline: inlineSvg(registered.svgFile, this.major) } : registered.icon;
    return iconMarkup({
      identifier: id,
      icon,
      size,
      state,
      title,
      bidi: registered.bidi,
      overlay: overlayIcon ? { identifier: overlayIcon[0], icon: overlayIcon[1].icon } : null,
    });
  }
}

/**
 * The `<svg>` element of an icon file: 13 (`AbstractSvgIconProvider::getInlineSvg()`) drops scripts and the XML
 * prolog, 14 (`SvgDocumentService::toInlineMarkup()`) also comments and the `xmlns` attributes.
 */
function inlineSvg(file: string, major: Major): string {
  const svg = readFileSync(file, 'utf8')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/^[\s\S]*?(?=<svg\b)/, '')
    .trim();
  if (major < 14) return svg;
  return svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^<svg\b[^>]*>/, (tag) => tag.replace(/\s+xmlns(:\w+)?="[^"]*"/g, ''));
}
