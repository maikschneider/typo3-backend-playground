import { escapeHtml } from '../html.ts';
import type { SiteConfig } from './export.ts';

/**
 * `_playground/embed.js`: a homepage on the export's origin loads it before its `<iframe data-tbp-demo>`. TYPO3 13's
 * backend reads `top.TYPO3` (`viewport.ts`), and in an iframe `top` is the homepage: its `window.TYPO3` forwards to the
 * demo frame. A cross-origin homepage can't offer that (G12: 0/7 steps on 13), so the demo embeds on its own origin.
 * A homepage with its own `TYPO3` global keeps it, and 13 doesn't run framed there.
 */
export const embedScript = `(() => {
  if (Object.prototype.hasOwnProperty.call(window, 'TYPO3')) {
    console.warn('[tbp embed] this page has its own TYPO3 global: TYPO3 13 does not run in the demo frame');
    return;
  }
  const demo = () => document.querySelector('iframe[data-tbp-demo]')?.contentWindow ?? null;
  Object.defineProperty(window, 'TYPO3', {
    configurable: true,
    get: () => demo()?.TYPO3,
    set: (value) => {
      const frame = demo();
      if (frame) frame.TYPO3 = value;
    },
  });
})();
`;

/** `embed.html`: the homepage pattern, one frame per major (`?major=13`), the way a product page embeds the demo. */
export function embedPage(site: SiteConfig, base: string): string {
  const majors = site.majors.map(String);
  const links = majors.map((major) => `<a href="?major=${major}" data-major="${major}">TYPO3 ${major}</a>`).join(' ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(site.name)} · embedded</title>
<style>
body{margin:0;font:14px/1.5 system-ui,sans-serif}
nav{display:flex;gap:1rem;padding:.5rem 1rem}
nav a[aria-current]{font-weight:600}
iframe{display:block;border:0;width:100%;height:calc(100vh - 2.5rem)}
</style>
<!-- before the iframe: TYPO3 13 reads top.TYPO3 -->
<script src="${base}_playground/embed.js"></script>
</head>
<body>
<nav>${links}</nav>
<iframe data-tbp-demo title="${escapeHtml(site.name)}"></iframe>
<script>
(() => {
  const majors = ${JSON.stringify(majors)};
  const wanted = new URLSearchParams(location.search).get('major');
  const major = majors.includes(wanted) ? wanted : majors[majors.length - 1];
  document.querySelector('[data-major="' + major + '"]')?.setAttribute('aria-current', 'page');
  document.querySelector('iframe[data-tbp-demo]').src = ${JSON.stringify(base)} + major + '/typo3/';
})();
</script>
</body>
</html>
`;
}
