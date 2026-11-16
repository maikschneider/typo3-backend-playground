#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const usage = `typo3-backend-playground ${version}

Usage: typo3-backend-playground <command>   (alias: tbp)

Commands arrive phase by phase (see PLAN.md section 8). Nothing is implemented yet.

Options:
  --version   Print the version
  --help      Print this help`;

const [command] = process.argv.slice(2);
if (command === '--version') {
  console.log(version);
} else if (command === undefined || command === '--help') {
  console.log(usage);
} else {
  console.error(`Unknown command: ${command}\n\n${usage}`);
  process.exitCode = 1;
}
