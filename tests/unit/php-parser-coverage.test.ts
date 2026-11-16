import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluatePhpConfig, UnsupportedPhpError } from '../../src/project/php-config.ts';

// Records which PHP 8 syntax php-parser accepts (gate G10). Config files may sit next to
// modern PHP; a newer syntax must give a clear error instead of a crash or a wrong value.
const parses = (code: string) => {
  try {
    evaluatePhpConfig(`<?php\n${code}\nreturn [];\n`, 'Syntax.php');
  } catch (error) {
    assert.ok(error instanceof UnsupportedPhpError);
    return !error.message.startsWith('Cannot parse');
  }
  return true;
};

describe('php-parser syntax coverage', () => {
  for (const [feature, code] of [
    ['named arguments (8.0)', 'foo(a: 1, b: 2);'],
    ['match (8.0)', '$x = match($a) { 1, 2 => "a", default => "b" };'],
    ['nullsafe operator (8.0)', '$a?->b?->c();'],
    ['attributes (8.0)', '#[AsEventListener(identifier: "x")] final class A { #[Required] public function b() {} }'],
    ['constructor promotion (8.0)', 'class A { public function __construct(private readonly int $a = 1) {} }'],
    ['enums (8.1)', 'enum Suit: string { case Hearts = "H"; }'],
    ['first-class callables (8.1)', '$f = strlen(...);'],
    ['new in initializers (8.1)', 'function a(Foo $b = new Foo()) {}'],
    ['readonly classes (8.2)', 'readonly class A {}'],
    ['DNF types (8.2)', 'function a((A&B)|null $b) {}'],
    ['typed class constants (8.3)', 'class A { const string B = "x"; }'],
    ['property hooks (8.4)', 'class A { public string $b { get => "x"; } }'],
    ['asymmetric visibility (8.4)', 'class A { public private(set) string $b; }'],
    ['new without parentheses (8.4)', '$a = new Foo()->bar();'],
  ]) {
    it(`parses ${feature}`, () => {
      assert.equal(parses(code as string), true);
    });
  }

  it('does not parse the pipe operator (8.5)', () => {
    assert.equal(parses('$a = "x" |> strlen(...);'), false);
  });
});
