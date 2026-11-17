import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Major, typo3Dir } from '../paths.ts';
import type { Extension } from '../project/project.ts';
import { type IconSource, iconMarkup } from '../shell/icon.ts';

interface Registered {
  icon: IconSource;
  bidi: boolean;
}

/** Icon registry: core's `icons.json` plus the prototype's `Configuration/Icons.php`. */
export class Icons {
  private readonly icons = new Map<string, Registered>();
  private readonly aliases = new Map<string, string>();

  constructor(major: Major, extensions: Extension[], publicUrl: (path: string) => string) {
    const base = `/_t3/${major}/public/core/Icons/T3Icons/`;
    const json = JSON.parse(readFileSync(join(typo3Dir(major), 'public/core/Icons/T3Icons/icons.json'), 'utf8')) as {
      icons: Record<string, { sprite: string; bidi?: boolean }>;
      aliases?: Record<string, string>;
    };
    for (const [identifier, icon] of Object.entries(json.icons)) {
      this.icons.set(identifier, { icon: { sprite: base + icon.sprite }, bidi: icon.bidi === true });
    }
    for (const [alias, identifier] of Object.entries(json.aliases ?? {})) this.aliases.set(alias, identifier);
    for (const extension of extensions) {
      for (const [identifier, config] of Object.entries(extension.icons)) {
        const options = config as { source?: unknown; sprite?: unknown };
        if (typeof options.source === 'string') {
          this.icons.set(identifier, { icon: { source: publicUrl(options.source) }, bidi: false });
        } else if (typeof options.sprite === 'string') {
          this.icons.set(identifier, { icon: { sprite: publicUrl(options.sprite) }, bidi: false });
        } else {
          throw new Error(`Configuration/Icons.php of ${extension.extKey}: "${identifier}" needs "source" or "sprite"`);
        }
      }
    }
  }

  /** `IconRegistry::registerAlias()` copies the target's configuration, so an alias keeps its own identifier. */
  private resolve(identifier: string): [string, Registered] {
    const icon = this.icons.get(identifier) ?? this.icons.get(this.aliases.get(identifier) ?? identifier);
    if (icon) return [identifier, icon];
    const fallback = this.icons.get('default-not-found');
    if (!fallback) throw new Error('icons.json has no default-not-found icon');
    return ['default-not-found', fallback];
  }

  markup(identifier: string, size: string, overlay: string | null, state: string, title: string | null): string {
    const [id, icon] = this.resolve(identifier);
    const overlayIcon = overlay ? this.resolve(overlay) : null;
    return iconMarkup({
      identifier: id,
      icon: icon.icon,
      size,
      state,
      title,
      bidi: icon.bidi,
      overlay: overlayIcon ? { identifier: overlayIcon[0], icon: overlayIcon[1].icon } : null,
    });
  }
}
