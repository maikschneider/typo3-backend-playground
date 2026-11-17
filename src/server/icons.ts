import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Major, typo3Dir } from '../paths.ts';
import type { Extension } from '../project/project.ts';
import { IconRegistry, type IconRegistryData } from '../shell/icon-registry.ts';

/** Icon registry: core's `icons.json` plus the prototype's `Configuration/Icons.php`. */
export class Icons {
  readonly registry: IconRegistry;
  /** SVG file of an extension icon, for `alternativeMarkupIdentifier="inline"` */
  private readonly svgFiles = new Map<string, string>();
  private readonly major: Major;

  constructor(major: Major, extensions: Extension[], publicUrl: (path: string) => string) {
    this.major = major;
    const base = `/_t3/${major}/public/core/Icons/T3Icons/`;
    const json = JSON.parse(readFileSync(join(typo3Dir(major), 'public/core/Icons/T3Icons/icons.json'), 'utf8')) as {
      icons: Record<string, { sprite: string; bidi?: boolean }>;
      aliases?: Record<string, string>;
    };
    const data: IconRegistryData = { icons: {}, aliases: { ...json.aliases } };
    for (const [identifier, icon] of Object.entries(json.icons)) {
      data.icons[identifier] = { icon: { sprite: base + icon.sprite }, bidi: icon.bidi === true };
    }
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
          data.icons[identifier] = { icon: { source: publicUrl(options.source) }, bidi: false };
          const svgFile = file(options.source);
          if (svgFile) this.svgFiles.set(identifier, svgFile);
        } else if (typeof options.sprite === 'string') {
          data.icons[identifier] = { icon: { sprite: publicUrl(options.sprite) }, bidi: false };
        } else {
          throw new Error(`Configuration/Icons.php of ${extension.extKey}: "${identifier}" needs "source" or "sprite"`);
        }
      }
    }
    // IconRegistry::registerTCAIcons(): a table's `ctrl.iconfile` is its record icon
    for (const extension of extensions) {
      for (const [table, tca] of Object.entries(extension.tca)) {
        const iconfile = (tca.ctrl as { iconfile?: unknown } | undefined)?.iconfile;
        if (typeof iconfile !== 'string') continue;
        data.icons[`tcarecords-${table}-default`] = { icon: { source: publicUrl(iconfile) }, bidi: false };
        const svgFile = file(iconfile);
        if (svgFile) this.svgFiles.set(`tcarecords-${table}-default`, svgFile);
      }
    }
    this.registry = new IconRegistry(data);
  }

  has(identifier: string): boolean {
    return this.registry.has(identifier);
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
    const [id] = this.registry.resolve(identifier);
    const svgFile = inline
      ? (this.svgFiles.get(id) ?? this.svgFiles.get(this.registry.data.aliases[id] ?? ''))
      : undefined;
    const source = svgFile ? { inline: inlineSvg(svgFile, this.major) } : undefined;
    return this.registry.markup(identifier, size, overlay, state, title, source);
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
