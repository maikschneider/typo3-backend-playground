import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Major, typo3Dir } from '../paths.ts';
import { findLabelDomains } from '../project/label-domains.ts';
import type { Extension } from '../project/project.ts';
import { readXlf } from '../project/xlf.ts';

const languageDir = 'Resources/Private/Language/';

/** Label lookup across the prototype's extensions (xlf) and the bundled sysexts (JSON from the sync). */
export class Labels {
  readonly major: Major;
  readonly extensions: Map<string, Extension>;

  constructor(major: Major, extensions: Extension[]) {
    this.major = major;
    this.extensions = new Map(extensions.map((extension) => [extension.extKey, extension]));
  }

  /** All labels of `EXT:<ext>/<path>.xlf`, or null if the file is unknown. */
  file(reference: string): Record<string, string> | null {
    const match = /^EXT:([a-z0-9_]+)\/(.+\.xlf)$/.exec(reference);
    if (!match) return null;
    const [, extKey = '', path = ''] = match;
    const extension = this.extensions.get(extKey);
    if (extension) {
      const file = join(extension.dir, path);
      return existsSync(file) ? readXlf(file) : null;
    }
    if (!path.startsWith(languageDir)) return null;
    const json = join(this.langDir(extKey), path.slice(languageDir.length).replace(/\.xlf$/, '.json'));
    return existsSync(json) ? (JSON.parse(readFileSync(json, 'utf8')) as Record<string, string>) : null;
  }

  /** All labels of a translation domain (`backend.layout`), or null if unknown. */
  domain(domain: string): Record<string, string> | null {
    const extKey = domain.split('.')[0] ?? '';
    const extension = this.extensions.get(extKey);
    if (extension) {
      const file = findLabelDomains(extension.dir, extKey).get(domain);
      return file ? readXlf(join(extension.dir, file)) : null;
    }
    const file = findLabelDomains(this.langDir(extKey), extKey, [[this.langDir(extKey), languageDir]], '.json').get(
      domain,
    );
    return file
      ? (JSON.parse(readFileSync(join(this.langDir(extKey), file.slice(languageDir.length)), 'utf8')) as Record<
          string,
          string
        >)
      : null;
  }

  label(source: string, id: string): string | null {
    const labels = source.startsWith('EXT:') ? this.file(source) : this.domain(source);
    return labels?.[id] ?? null;
  }

  private langDir(extKey: string): string {
    return join(typo3Dir(this.major), 'lang', extKey);
  }
}
