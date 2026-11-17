import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseFill } from '../../src/cli/shot.ts';

describe('shot --fill', () => {
  it('splits at the first = outside brackets and quotes', () => {
    assert.deepEqual(parseFill('#title=Summer party'), { fill: '#title', value: 'Summer party' });
    assert.deepEqual(parseFill('input[name="a=b"]=x=y'), { fill: 'input[name="a=b"]', value: 'x=y' });
    assert.deepEqual(parseFill('#date='), { fill: '#date', value: '' });
    assert.throws(() => parseFill('#title'), /--fill needs <selector>=<value>/);
  });
});
