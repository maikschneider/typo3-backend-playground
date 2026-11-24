import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { pageTitles } from '../../snapshot/replay/profile.ts';

interface DemoPage {
  title: string;
  fields?: Record<string, unknown>;
  content?: { CType: string; images?: string[]; pages?: string }[];
  children?: DemoPage[];
}

const demo = join(import.meta.dirname, '..', '..', 'snapshot', 'replay', 'demo');
const site = JSON.parse(readFileSync(join(demo, 'site.json'), 'utf8')) as {
  site: { identifier: string; base: string };
  template: { constants: string };
  pages: DemoPage[];
  groups: { title: string }[];
  users: { username: string; group: string }[];
};
const flat = (pages: DemoPage[]): DemoPage[] => pages.flatMap((page) => [page, ...flat(page.children ?? [])]);

describe('replay: the curated demo site', () => {
  const pages = flat(site.pages);

  it('has one root with the walk plan pages, each title once', () => {
    assert.equal(site.pages.length, 1);
    assert.equal(site.pages[0]?.title, pageTitles.curatedRoot);
    const titles = pages.map((page) => page.title);
    assert.equal(new Set(titles).size, titles.length, 'demoPages() looks pages up by title');
    for (const title of pageTitles.curated) assert.ok(titles.includes(title), title);
  });

  it('uses fluid_styled_content types and only committed images', () => {
    const types = new Set(['text', 'textmedia', 'textpic', 'bullets', 'table', 'header', 'menu_subpages']);
    for (const content of pages.flatMap((page) => page.content ?? [])) {
      assert.ok(types.has(content.CType), content.CType);
      for (const image of content.images ?? []) assert.ok(existsSync(join(demo, 'images', image)), image);
      // demo.php puts pictures into `image` (textpic) or `assets` (textmedia) and refuses any other type
      if (content.images?.length) assert.ok(['textmedia', 'textpic'].includes(content.CType), content.CType);
      if (content.pages !== undefined) assert.equal(content.pages, 'self');
    }
  });

  it('serves below its own base, beside the playground and styleguide paths', () => {
    assert.match(site.site.base, /^\/[a-z0-9-]+\/$/);
    assert.notEqual(site.site.base, '/typo3/');
    // the footer links the imprint by path: it must follow the base
    assert.match(site.template.constants, new RegExp(`site\\.imprint = ${site.site.base}imprint$`, 'm'));
    assert.deepEqual(
      site.users.map((user) => user.group).filter((group) => !site.groups.some((entry) => entry.title === group)),
      [],
    );
  });
});
