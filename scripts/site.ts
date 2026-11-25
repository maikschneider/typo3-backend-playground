import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { exportSite } from '../src/export/export.ts';
import { normalizeBase } from '../src/export/rebase.ts';
import { serveStatic } from '../src/export/static-server.ts';
import { type Major, packageRoot, parseMajors } from '../src/paths.ts';
import { Project } from '../src/project/project.ts';
import { openReplayBundle } from '../src/replay/bundle.ts';
import { ReplaySource } from '../src/replay/source.ts';

/**
 * The project website (`.github/workflows/pages.yml`): `site/` (landing page), the screenshots from `docs/assets/`,
 * and the export of `examples/showcase` below `demo/`. `demo/v<major>/` starts the tour on that TYPO3 version. With
 * `--replay` (a bundle, `replay-v<major>.tar.gz` or a folder of them, PLAN.md 13.6) the recorded TYPO3 backend joins
 * it below `backend/<major>/typo3/` (`examples/backend`, a project without modules): a second export, so the tour
 * keeps its own page tree and the recording answers exactly what the replay contract checks. Without a recording of
 * a version (or one of another core than the synced one), the landing page links only the others.
 *
 *   npm run site -- [--base /typo3-backend-playground/] [--out .cache/site] [--typo3 13,14] [--replay <bundle>]
 *                   [--serve] [--port 8080]
 */

export const tour = 'plan-an-event';

export interface SiteOptions {
  out: string;
  base: string;
  majors: Major[];
  /** Replay bundle, archive or folder of archives (`openReplayBundle`) */
  replay?: string;
}

/** Refuses to empty a folder that isn't an earlier site build. */
function prepareOut(out: string): void {
  if (existsSync(out) && readdirSync(out).length > 0) {
    if (!existsSync(join(out, 'demo/_playground/runtime.js'))) {
      throw new Error(`${out} is not empty and is not an earlier site build; remove it or choose another --out`);
    }
    rmSync(out, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
}

/**
 * The landing page's backend section (`<!-- backend -->…<!-- /backend -->`): its `<!-- backend-links -->` become a
 * link per exported version (newest first), or the section goes when none was exported.
 */
function landing(file: string, majors: Major[]): void {
  const html = readFileSync(file, 'utf8');
  const section = /<!-- backend -->([\s\S]*?)<!-- \/backend -->\n?/g;
  const links = [...majors]
    .sort((a, b) => b - a)
    .map((major) => `<a href="backend/${major}/typo3/">TYPO3 ${major}</a>`)
    .join(' · ');
  writeFileSync(
    file,
    html.replace(section, (_, inner: string) =>
      majors.length > 0 ? inner.replace('<!-- backend-links -->', links) : '',
    ),
  );
}

export async function buildSite(options: SiteOptions): Promise<void> {
  const out = resolve(options.out);
  const base = normalizeBase(options.base);
  // Opened (and an archive checked) before the old build is removed
  const bundle = options.replay ? openReplayBundle(resolve(options.replay)) : null;
  try {
    prepareOut(out);
    cpSync(join(packageRoot, 'site'), out, { recursive: true });
    cpSync(join(packageRoot, 'docs/assets'), join(out, 'assets'), { recursive: true });
    const result = await exportSite(new Project(join(packageRoot, 'examples/showcase')), {
      out: join(out, 'demo'),
      base: `${base}demo/`,
      majors: options.majors,
    });
    for (const warning of result.warnings) console.warn(`warning: ${warning}`);
    // An optional part: a recording of another core than the synced one (a pin change before its replay contract
    // ran) leaves that version's backend out instead of failing the site
    const recorded = bundle
      ? options.majors.filter((major) => {
          if (!ReplaySource.exists(bundle.dir, major)) return false;
          const mismatch = ReplaySource.mismatch(bundle.dir, major);
          if (mismatch) console.warn(`warning: ${mismatch}; the site leaves it out`);
          return mismatch === null;
        })
      : [];
    if (bundle && recorded.length > 0) {
      const backend = await exportSite(new Project(join(packageRoot, 'examples/backend')), {
        out: join(out, 'backend'),
        base: `${base}backend/`,
        majors: recorded,
        replay: bundle.dir,
      });
      for (const warning of backend.warnings) console.warn(`warning: ${warning}`);
    }
    if (bundle && recorded.length < options.majors.length) {
      const missing = options.majors.filter((major) => !recorded.includes(major));
      console.warn(
        `warning: no usable recording of TYPO3 ${missing.join(', ')}: the landing page links only the others`,
      );
    }
    landing(join(out, 'index.html'), recorded);
  } finally {
    bundle?.dispose();
  }
  for (const major of options.majors) {
    const target = `../${major}/typo3/?tour=${tour}`;
    mkdirSync(join(out, `demo/v${major}`), { recursive: true });
    writeFileSync(
      join(out, `demo/v${major}/index.html`),
      `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>TYPO3 ${major} demo</title>
<link rel="icon" href="../../favicon.svg" type="image/svg+xml">
<meta http-equiv="refresh" content="0; url=${target}">
</head>
<body><p><a href="${target}">Open the TYPO3 ${major} demo</a></p></body>
</html>
`,
    );
  }
  // Pages deployed from a branch run Jekyll, which drops `_playground/`, `_t3/` and `_ext/` without this file.
  writeFileSync(join(out, '.nojekyll'), '');
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      base: { type: 'string', default: '/typo3-backend-playground/' },
      out: { type: 'string', default: '.cache/site' },
      typo3: { type: 'string', default: '13,14' },
      serve: { type: 'boolean', default: false },
      port: { type: 'string', default: '8080' },
      replay: { type: 'string' },
    },
  });
  const options: SiteOptions = {
    out: values.out,
    base: normalizeBase(values.base),
    majors: parseMajors(values.typo3),
    ...(values.replay ? { replay: values.replay } : {}),
  };
  await buildSite(options);
  console.log(`Site in ${resolve(options.out)} for ${options.base}`);
  if (values.serve) {
    const server = await serveStatic(options.out, options.base, { port: Number(values.port), host: '127.0.0.1' });
    console.log(`Serving ${server.url}${options.base} (Ctrl+C stops)`);
  }
}
