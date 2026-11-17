/**
 * `--base` for exported sites (PLAN.md 11.4): every URL the playground generates is root-relative and starts with
 * one of these prefixes, the recorded frame included. `rebase()` puts the base path in front of them and gives
 * page routes a trailing slash, because a static host serves `<route>/index.html` for `<route>/`.
 */
const playgroundUrl = /(?<=^|["'(=\s,;])\/(_t3\/|_ext\/|_playground\/|(?:13|14)\/typo3(?![\w-]))([^"'\s?#&)<>]*)/g;

/** `/` or `/sub/path/`: the URL path an exported site is served from. */
export function normalizeBase(base: string): string {
  if (!base.startsWith('/')) throw new Error(`--base must start with "/", got "${base}"`);
  return base.endsWith('/') ? base : `${base}/`;
}

export function rebase(text: string, base: string): string {
  return text.replace(playgroundUrl, (_match, root: string, rest: string) => {
    let path = root + rest;
    const page = /^1[34]\/typo3/.test(root) && !rest.startsWith('/ajax/');
    if (page && !path.endsWith('/') && !/\.\w+$/.test(path)) path += '/';
    return base + path;
  });
}
