import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluatePhpConfig, PhpClassConstant, UnsupportedPhpError } from '../../src/project/php-config.ts';

const evaluate = (body: string, head = '') => evaluatePhpConfig(`<?php\n${head}\nreturn ${body};\n`, 'Test.php');

describe('evaluatePhpConfig: literals', () => {
  it('evaluates scalars', () => {
    assert.deepEqual(
      evaluate(`['a' => 'x', 'b' => "y", 'c' => 1, 'd' => -2, 'e' => 1.5, 'f' => true, 'g' => false, 'h' => null]`),
      {
        a: 'x',
        b: 'y',
        c: 1,
        d: -2,
        e: 1.5,
        f: true,
        g: false,
        h: null,
      },
    );
  });

  it('parses PHP integer notations', () => {
    assert.deepEqual(evaluate('[0x1F, 0b101, 0o17, 017, 1_000]'), [31, 5, 15, 15, 1000]);
  });

  it('unescapes quoted strings like PHP', () => {
    assert.deepEqual(evaluate(String.raw`['it\'s', 'back\\slash', 'no\n', "tab\t", "quote\""]`), [
      "it's",
      'back\\slash',
      'no\\n',
      'tab\t',
      'quote"',
    ]);
  });

  it('concatenates strings and integers', () => {
    assert.equal(evaluate(`'EXT:my_ext/' . 'Resources/' . 2`), 'EXT:my_ext/Resources/2');
  });

  it('returns lists as arrays and keyed arrays as objects, in source order', () => {
    const value = evaluate(`['z' => 1, 'a' => ['x', 'y'], 'm' => []]`);
    assert.deepEqual(value, { z: 1, a: ['x', 'y'], m: [] });
    assert.deepEqual(Object.keys(value as object), ['z', 'a', 'm']);
  });

  it('treats explicit sequential integer keys and numeric strings as a list', () => {
    assert.deepEqual(evaluate(`[0 => 'a', '1' => 'b', 'c']`), ['a', 'b', 'c']);
  });

  it('keeps the first position and the last value of a duplicate key', () => {
    const value = evaluate(`['a' => 1, 'b' => 2, 'a' => 3]`);
    assert.deepEqual(Object.entries(value as object), [
      ['a', 3],
      ['b', 2],
    ]);
  });
});

describe('evaluatePhpConfig: class names and constants', () => {
  const head = 'declare(strict_types=1);\nuse Acme\\Demo\\Controller;\nuse Acme\\Demo\\Type\\Mode as DemoMode;';

  it('resolves ::class through use statements and aliases', () => {
    assert.deepEqual(
      evaluate(`[Controller\\AjaxController::class, DemoMode::class, \\Foo\\Bar::class, Baz::class]`, head),
      ['Acme\\Demo\\Controller\\AjaxController', 'Acme\\Demo\\Type\\Mode', 'Foo\\Bar', 'Baz'],
    );
  });

  it('builds route targets', () => {
    assert.equal(
      evaluate(`Controller\\AjaxController::class . '::saveAction'`, head),
      'Acme\\Demo\\Controller\\AjaxController::saveAction',
    );
  });

  it('keeps class constants and enum values symbolic', () => {
    const value = evaluate(`[DemoMode::Wide, DemoMode::Wide->value, DemoMode::Wide->name]`, head) as unknown[];
    assert.deepEqual(value[0], new PhpClassConstant('Acme\\Demo\\Type\\Mode', 'Wide'));
    assert.deepEqual(value[1], new PhpClassConstant('Acme\\Demo\\Type\\Mode', 'Wide', true));
    assert.equal(value[2], 'Wide');
    assert.equal(
      JSON.stringify(value),
      '["Acme\\\\Demo\\\\Type\\\\Mode::Wide","Acme\\\\Demo\\\\Type\\\\Mode::Wide->value","Wide"]',
    );
  });
});

describe('evaluatePhpConfig: rejects non-literal PHP', () => {
  const rejects = (code: string, message: RegExp) =>
    assert.throws(
      () => evaluatePhpConfig(code, 'Configuration/Backend/Modules.php'),
      (error: unknown) => {
        assert.ok(error instanceof UnsupportedPhpError);
        assert.match(error.message, message);
        return true;
      },
    );

  for (const [name, expression, kind] of [
    ['function calls', `['a' => strtolower('X')]`, 'call'],
    ['variables', `['a' => $foo]`, 'variable'],
    ['magic constants', `['a' => __DIR__ . '/x']`, 'magic'],
    ['interpolated strings', `['a' => "x{$foo}"]`, 'encapsed'],
    ['global constants', `['a' => PHP_EOL]`, 'name'],
    ['arithmetic', `['a' => 1 + 2]`, 'operator \\+'],
    ['self references', `['a' => self::FOO]`, 'class reference self'],
    ['spreads', `[...$a]`, 'by-reference or unpacked'],
    ['reordering integer keys', `[2 => 'a', 1 => 'b']`, 'array mixing integer keys'],
    ['integer keys next to string keys', `['a', 'b' => 'c']`, 'array mixing integer keys'],
  ]) {
    it(`rejects ${name} with file and line`, () => {
      rejects(`<?php\n\nreturn [\n  'x' => ${expression},\n];\n`, new RegExp(`Modules\\.php:4 \\(${kind}`));
    });
  }

  it('rejects statements other than declare, use and return', () => {
    rejects(`<?php\ndefined('TYPO3') or die();\nreturn [];\n`, /Modules\.php:2/);
    rejects(`<?php\nuse function strlen;\nreturn [];\n`, /Modules\.php:2 \(usegroup\)/);
    rejects(`<?php\nreturn [];\necho 'x';\n`, /statement after return/);
  });

  it('requires a return statement', () => {
    rejects(`<?php\n$a = [];\n`, /Modules\.php:2 \(expressionstatement\)/);
    rejects(`<?php\n`, /No return statement/);
  });

  it('reports parse errors with the file name', () => {
    rejects(`<?php\nreturn [;\n`, /Cannot parse Configuration\/Backend\/Modules\.php: /);
  });
});
