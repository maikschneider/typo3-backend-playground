import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseArgs } from 'node:util';
import { parseFill, shotActions } from '../../src/cli/shot.ts';

describe('shot actions', () => {
  it('splits --fill at the first = outside brackets and quotes', () => {
    assert.deepEqual(parseFill('#title=Summer party'), { fill: '#title', value: 'Summer party' });
    assert.deepEqual(parseFill('input[name="a=b"]=x=y'), { fill: 'input[name="a=b"]', value: 'x=y' });
    assert.deepEqual(parseFill('#date='), { fill: '#date', value: '' });
    assert.throws(() => parseFill('#title'), /--fill needs <selector>=<value>/);
  });

  it('keeps --click, --wait, --fill and --check in command-line order', () => {
    const multiple = { type: 'string', multiple: true } as const;
    const { tokens } = parseArgs({
      args: ['web_x', '--click', '#open', '--wait', '#title[data-ready]', '--fill', '#title=A', '--check', '#notify'],
      allowPositionals: true,
      tokens: true,
      options: { click: multiple, wait: multiple, fill: multiple, check: multiple },
    });
    assert.deepEqual(shotActions(tokens), [
      { click: '#open' },
      { wait: '#title[data-ready]' },
      { fill: '#title', value: 'A' },
      { check: '#notify' },
    ]);
  });
});
