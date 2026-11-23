#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { exportSite } from '../export/export.ts';
import { normalizeBase } from '../export/rebase.ts';
import { serveStatic } from '../export/static-server.ts';
import { majors, parseMajors, typo3Dir } from '../paths.ts';
import { portCheck, reportPortCheck } from '../port-check/index.ts';
import { type ColorScheme, colorSchemes, Project } from '../project/project.ts';
import { openReplayBundle } from '../replay/bundle.ts';
import { startServer } from '../server/server.ts';
import { NoBrowserError } from './browser.ts';
import { reportCatalog } from './catalog.ts';
import { createProject, listRecipes, parseExtensionArgument } from './new.ts';
import { parseViewport, reportShot, type ShotResult, shot, shotActions, shotScenario } from './shot.ts';
import { reportSmoke, smoke } from './smoke.ts';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const usage = `typo3-backend-playground ${version}

Usage: typo3-backend-playground <command> [options]   (alias: tbp)

Commands:
  new <dir> --recipe <name> --ext <vendor/ext_key> [--typo3 13,14]
      Create a prototype project from a recipe (${listRecipes().join(', ')}).
  serve [--port 8080] [--host 127.0.0.1] [--frame] [--replay <bundle>]
      Serve the project in the current directory; reloads the browser on file changes.
      --frame opens modules inside the backend frame at /<13|14>/typo3/. Standalone is the default.
      --replay <bundle> answers core modules, frame and page tree from a recorded TYPO3 backend
      (a bundle directory, a replay-v<major>.tar.gz, or a directory of those archives)
      (<bundle>/v<13|14>/store and public, see docs/maintaining.md) instead of placeholders; implies --frame.
  shot <module-id|path> [--typo3 13,14] [--frame] [--click <selector>]... [--fill <selector>=<value>]...
       [--check <selector>]... [--wait <selector>]... [--color-scheme light,dark] [--viewport 1400x900] [--out shots]
      One screenshot per TYPO3 version. Exits non-zero on console errors or a missing --wait selector.
      --click, --fill (also picks a <select> option), --check and --wait run in the given order.
      --frame shows the module inside the backend frame (menu, page tree); the selectors then
      look in the module first, then in the top frame (modals).
      --color-scheme takes one screenshot per scheme (auto, light, dark) and adds it to the file name.
  shot --scenario <name> [--typo3 13,14] [--color-scheme light,dark] [--viewport 1400x900] [--out shots]
      One screenshot per step of playground/scenarios/<name>.json (slides), taken from an export.
  export [--typo3 13,14] [--base /] [--out site] [--replay <bundle>] [--serve] [--port 8080] [--host 127.0.0.1]
      Writes a static click dummy: the backend frame, every module page, core assets and the mocks,
      answered in the browser. Runs from any static web server; --base is the URL path it is served
      from (e.g. /my-repo/ on GitHub Pages). --serve serves it afterwards. --replay <bundle> exports
      a recorded TYPO3 backend (core modules, page tree) with the project's modules in it.
  smoke [--typo3 13,14]
      Checks the bundled core assets: imports every core module, runs modal, notification, icon and
      wizard, and expects a clean console. Needs no project.
  port-check [--typo3 13,14]
      Static checks that packages/ runs unchanged in TYPO3: imports, routes and mocks, PHP stubs,
      labels, icons, frame hacks, inline scripts, hard-coded URLs, Fluid arguments, modal triggers.
      Exits non-zero on errors.
  catalog [words...] [--typo3 13,14] [--show <id>]
      Search the markup recorded in real TYPO3 (styleguide components, docheader, backend frame);
      --show prints one fragment. Needs no project.

Options:
  --version       Print the version
  --help, -h      Print this help (also after a command)

Core TypeScript sources (look up APIs here; the compiled JS is minified):
${majors.map((major) => `  TYPO3 ${major}: ${join(typo3Dir(major), 'sources')}`).join('\n')}`;

function parseColorSchemes(value: string): ColorScheme[] {
  return value.split(',').map((part) => {
    const scheme = part.trim() as ColorScheme;
    if (!colorSchemes.includes(scheme)) {
      throw new Error(`Unknown color scheme "${part}", use ${colorSchemes.join(', ')}`);
    }
    return scheme;
  });
}

const commands = ['new', 'serve', 'shot', 'export', 'smoke', 'port-check', 'catalog'];

const isHelp = (argument: string) => argument === '--help' || argument === '-h';

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === '--version') {
    console.log(version);
    return 0;
  }
  if (command === undefined || ['--help', '-h', 'help'].includes(command) || rest.some(isHelp)) {
    console.log(usage);
    return 0;
  }

  if (command === 'new') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { recipe: { type: 'string' }, ext: { type: 'string' }, typo3: { type: 'string' } },
    });
    const [target] = positionals;
    if (!target || !values.recipe || !values.ext) {
      console.error('Usage: tbp new <dir> --recipe <name> --ext <vendor/ext_key> [--typo3 13,14]');
      return 2;
    }
    const startModule = createProject({
      target: resolve(target),
      recipe: values.recipe,
      extension: parseExtensionArgument(values.ext),
      typo3: values.typo3 ? parseMajors(values.typo3) : undefined,
    });
    const project = new Project(resolve(target));
    const module = (await project.modules()).find((candidate) => candidate.identifier === startModule);
    const { typo3 } = project.config();
    console.log(`Created ${target} from the "${values.recipe}" recipe.

  cd ${target}
  tbp serve                         # http://127.0.0.1:8080/${typo3[0]}/typo3${module?.path ?? '/'}
  tbp shot ${startModule} --typo3 ${typo3.join(',')}

packages/ is the extension, playground/ is sample data that is never ported (see PORTING.md).
Only keys and identifiers were renamed: rewrite the recipe's labels (module title, headings) in the xlf files.`);
    return 0;
  }

  if (command === 'serve') {
    const { values } = parseArgs({
      args: rest,
      options: {
        port: { type: 'string', default: '8080' },
        host: { type: 'string', default: '127.0.0.1' },
        frame: { type: 'boolean', default: false },
        replay: { type: 'string' },
      },
    });
    const project = Project.find(process.cwd());
    const bundle = values.replay ? openReplayBundle(resolve(values.replay)) : null;
    // The unpacked copy of an archive goes with the process, however it ends
    if (bundle) process.once('exit', bundle.dispose);
    const server = await startServer(project, {
      port: Number(values.port),
      host: values.host,
      dev: true,
      frame: values.frame,
      ...(bundle ? { replay: bundle.dir } : {}),
      log: (message) => console.log(message),
    }).catch((error: unknown) => {
      bundle?.dispose();
      throw error;
    });
    const modules = await project.modules();
    console.log(`Serving ${project.root} at ${server.url}`);
    for (const major of project.config().typo3) {
      if (values.frame || values.replay) console.log(`  TYPO3 ${major} backend: ${server.url}/${major}/typo3/`);
      for (const module of modules) console.log(`  TYPO3 ${major}: ${server.url}/${major}/typo3${module.path}`);
    }
    await new Promise<void>((done) => {
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
      process.once('SIGHUP', done);
    });
    await server.close();
    bundle?.dispose();
    return 0;
  }

  if (command === 'shot') {
    const { values, positionals, tokens } = parseArgs({
      args: rest,
      allowPositionals: true,
      tokens: true,
      options: {
        typo3: { type: 'string' },
        click: { type: 'string', multiple: true, default: [] },
        fill: { type: 'string', multiple: true, default: [] },
        check: { type: 'string', multiple: true, default: [] },
        wait: { type: 'string', multiple: true, default: [] },
        'color-scheme': { type: 'string' },
        viewport: { type: 'string', default: '1400x900' },
        out: { type: 'string', default: 'shots' },
        frame: { type: 'boolean', default: false },
        scenario: { type: 'string' },
      },
    });
    const [target] = positionals;
    const actions = shotActions(tokens);
    const schemes = values['color-scheme'] === undefined ? [undefined] : parseColorSchemes(values['color-scheme']);
    const results: ShotResult[] = [];
    if (values.scenario !== undefined) {
      const project = Project.find(process.cwd());
      for (const colorScheme of schemes) {
        results.push(
          ...(await shotScenario(project, {
            scenario: values.scenario,
            majors: values.typo3 ? parseMajors(values.typo3) : project.config().typo3,
            viewport: parseViewport(values.viewport),
            out: resolve(values.out),
            colorScheme,
          })),
        );
      }
      return reportShot(results, process.cwd()) ? 0 : 1;
    }
    if (!target) {
      console.error(
        'Usage: tbp shot <module-id|path> [--typo3 13,14] [--frame] [--click|--check <selector>]... [--fill <selector>=<value>]... [--wait <selector>]',
      );
      return 2;
    }
    const project = Project.find(process.cwd());
    for (const colorScheme of schemes) {
      results.push(
        ...(await shot(project, {
          target,
          majors: values.typo3 ? parseMajors(values.typo3) : project.config().typo3,
          actions,
          viewport: parseViewport(values.viewport),
          out: resolve(values.out),
          settleMs: 600,
          frame: values.frame,
          colorScheme,
        })),
      );
    }
    return reportShot(results, process.cwd()) ? 0 : 1;
  }

  if (command === 'export') {
    const { values } = parseArgs({
      args: rest,
      options: {
        typo3: { type: 'string' },
        base: { type: 'string', default: '/' },
        out: { type: 'string', default: 'site' },
        serve: { type: 'boolean', default: false },
        port: { type: 'string', default: '8080' },
        host: { type: 'string', default: '127.0.0.1' },
        replay: { type: 'string' },
      },
    });
    const project = Project.find(process.cwd());
    const majorList = values.typo3 ? parseMajors(values.typo3) : project.config().typo3;
    const base = normalizeBase(values.base);
    const bundle = values.replay ? openReplayBundle(resolve(values.replay)) : null;
    const result = await exportSite(project, {
      out: resolve(values.out),
      base,
      majors: majorList,
      replay: bundle?.dir,
    }).finally(() => bundle?.dispose());
    for (const warning of result.warnings) console.log(`warning: ${warning}`);
    console.log(`Exported ${result.files} files to ${values.out} (base ${base})`);
    if (!values.serve) return 0;
    const server = await serveStatic(resolve(values.out), base, { port: Number(values.port), host: values.host });
    for (const major of majorList) console.log(`  TYPO3 ${major}: ${server.url}${base}${major}/typo3/`);
    await new Promise<void>((done) => {
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
    });
    await server.close();
    return 0;
  }

  if (command === 'smoke') {
    const { values } = parseArgs({ args: rest, options: { typo3: { type: 'string', default: majors.join(',') } } });
    return reportSmoke(await smoke(parseMajors(values.typo3))) ? 0 : 1;
  }

  if (command === 'port-check') {
    const { values } = parseArgs({ args: rest, options: { typo3: { type: 'string' } } });
    const project = Project.find(process.cwd());
    const targets = values.typo3 ? parseMajors(values.typo3) : project.config().typo3;
    return reportPortCheck(await portCheck(project, targets)) ? 0 : 1;
  }

  if (command === 'catalog') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { typo3: { type: 'string', default: majors.join(',') }, show: { type: 'string' } },
    });
    return reportCatalog({
      query: positionals.join(' '),
      show: values.show ?? null,
      majors: parseMajors(values.typo3),
    });
  }

  console.error(`Unknown command "${command}". Commands: ${commands.join(', ')}. Run tbp --help.`);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof NoBrowserError) {
      console.error(error.message);
      process.exitCode = 3;
      return;
    }
    // node:util parseArgs: an unknown option, a missing value or a stray positional
    const usageError = (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS_') === true;
    console.error(`Error: ${(error as Error).message}${usageError ? '\nRun tbp --help for the options.' : ''}`);
    process.exitCode = usageError ? 2 : 1;
  },
);
