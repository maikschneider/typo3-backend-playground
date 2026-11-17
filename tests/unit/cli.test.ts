import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { packageRoot } from '../../src/paths.ts';

const tbp = (...args: string[]) =>
  spawnSync(process.execPath, [join(packageRoot, 'src/cli/index.ts'), ...args], { encoding: 'utf8' });

describe('cli: usage', () => {
  it('prints the help for --help and -h, also after a command', () => {
    for (const args of [[], ['--help'], ['-h'], ['serve', '--help'], ['shot', 'web_demo', '-h']]) {
      const run = tbp(...args);
      assert.equal(run.status, 0, args.join(' '));
      assert.match(run.stdout, /^Usage: typo3-backend-playground <command>/m);
    }
  });

  it('names the commands for an unknown command and points to the help for an unknown option', () => {
    const command = tbp('serv');
    assert.equal(command.status, 2);
    assert.match(command.stderr, /Unknown command "serv"\. Commands: new, serve, shot/);
    const option = tbp('shot', 'web_demo', '--bogus');
    assert.equal(option.status, 2);
    assert.match(option.stderr, /Unknown option '--bogus'[\s\S]*Run tbp --help/);
  });
});
