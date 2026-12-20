import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeJsTsFile } from '../src/analyzers/js-ts.mjs';
import { analyzePythonFiles } from '../src/analyzers/python.mjs';
import { analyzeGoFile } from '../src/analyzers/go.mjs';
import { analyzeSourceCheats } from '../src/analyzers/source-cheat.mjs';
import { computeScore, makeFinding, RULES } from '../src/rules.mjs';
import { renderScoreBadgeSvg } from '../src/badge.mjs';

test('JS/TS analyzer detects every test-theater rule accurately', () => {
  const dirty = [
    `import { vi, expect, test } from 'vitest';`,
    `vi.mock('../src/auth');`,
    `test('no asserts at all', () => { const a = 1 + 2; console.log(a); });`,
    `test('tautology check', () => { const x = getVal(); expect(x).toBe(x); expect(true).toBe(true); });`,
    `test('swallows errors', () => { try { doThing(); } catch (e) {} expect(1).toBe(2); });`,
    `test('hollow existence only', () => { const res = compute(); expect(res).toBeDefined(); expect(res).toBeTruthy(); });`,
    `test('bare mock only', () => { const fn = vi.fn(); run(fn); expect(fn).toHaveBeenCalled(); });`,
    `test('dup one', () => { const user = { id: 1, role: 'admin' }; expect(user.role).toBe('admin'); });`,
    `test('dup two', () => { const user = { id: 1, role: 'admin' }; expect(user.role).toBe('admin'); });`,
    `test.skip('disabled edge case', () => { expect(1).toBe(1); });`,
  ].join('\n');

  const res = analyzeJsTsFile('test/auth.test.ts', dirty, 'ts');
  const rules = new Set(res.findings.map((f) => f.rule));

  assert.equal(res.totalTests, 8);
  assert.equal(rules.has('self-mock'), true);
  assert.equal(rules.has('zero-assert'), true);
  assert.equal(rules.has('tautology'), true);
  assert.equal(rules.has('swallowed-error'), true);
  assert.equal(rules.has('hollow-assert'), true);
  assert.equal(rules.has('mock-only'), true);
  assert.equal(rules.has('duplicate-test'), true);
  assert.equal(rules.has('always-skip'), true);
});

test('JS/TS analyzer resists false positives on clean TypeScript/Vitest/Node tests', () => {
  const clean = [
    `// vi.mock('./auth') — commented out mock must not trigger self-mock`,
    `// expect(true).toBe(true) — commented out tautology must not trigger`,
    `test('handles regex flags and strings safely', () => {`,
    `  const re = /foo\\/bar/gi;`,
    `  const sample = "it('not a real test', () => {})";`,
    `  assert.equal(re.test('foo/bar'), true);`,
    `  assert.equal(sample.length > 0, true);`,
    `});`,
    `test('supports TypeScript expectTypeOf generics', () => {`,
    `  expectTypeOf<string>().toEqualTypeOf<string>();`,
    `});`,
    `test('allows determinism checks calling a function twice', () => {`,
    `  assert.equal(hashValue('abc'), hashValue('abc'));`,
    `});`,
    `test('treats toBeNull as a concrete exact-value assertion', () => {`,
    `  expect(parseUrl('javascript:alert(1)')).toBeNull();`,
    `});`,
    `test('treats toHaveBeenCalledWith exact args as a contract check', () => {`,
    `  expect(emitter).toHaveBeenCalledWith('ready', { port: 8080 });`,
    `});`,
    `test('recognizes custom verify/assert helper functions', () => {`,
    `  verifyBillingInvariant(4000, 'HALF_OFF');`,
    `});`,
  ].join('\n');

  const res = analyzeJsTsFile('test/auth.test.ts', clean, 'ts');
  assert.equal(res.totalTests, 6);
  assert.deepEqual(res.findings, []);
});

test('Python AST analyzer catches fake tests and clears clean pytest/unittest tests', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-py-test-'));
  try {
    const dirtyPath = path.join(tmpDir, 'test_auth.py');
    const cleanPath = path.join(tmpDir, 'test_clean.py');

    fs.writeFileSync(
      dirtyPath,
      [
        'import pytest',
        'from unittest.mock import patch, MagicMock',
        '',
        'def test_zero_assert():',
        '    x = 1 + 1',
        '',
        'def test_tautology():',
        '    val = 42',
        '    assert True',
        '    assert val == val',
        '',
        'def test_swallowed_except():',
        '    try:',
        '        1 / 0',
        '    except Exception:',
        '        pass',
        '    assert 2 == 2',
        '',
        '@patch("app.auth.verify")',
        'def test_self_mock(mock_verify):',
        '    mock_verify.return_value = True',
        '    assert verify("tok") is True',
        '',
        'def test_hollow_only():',
        '    res = {"ok": True}',
        '    assert res is not None',
        '',
        'def test_mock_only():',
        '    m = MagicMock()',
        '    m()',
        '    m.assert_called_once()',
        '',
        'def test_dup_a():',
        '    x = 10',
        '    assert x == 10',
        '',
        'def test_dup_b():',
        '    x = 10',
        '    assert x == 10',
        '',
        '@pytest.mark.skip(reason="broken")',
        'def test_skipped():',
        '    assert 1 == 2',
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      cleanPath,
      [
        'import pytest',
        '',
        'def test_concrete_math():',
        '    assert 2 + 2 == 4',
        '',
        'def test_determinism_call():',
        '    assert len("abc") == len("abc")',
        '',
        'def test_raises_value_error():',
        '    with pytest.raises(ValueError):',
        '        int("nope")',
      ].join('\n'),
      'utf8'
    );

    const dirtyRes = analyzePythonFiles([{ relPath: 'test_auth.py', absPath: dirtyPath }]);
    const rules = new Set(dirtyRes.findings.map((f) => f.rule));
    assert.equal(dirtyRes.totalTests, 9);
    assert.equal(rules.has('zero-assert'), true);
    assert.equal(rules.has('tautology'), true);
    assert.equal(rules.has('swallowed-error'), true);
    assert.equal(rules.has('self-mock'), true);
    assert.equal(rules.has('hollow-assert'), true);
    assert.equal(rules.has('mock-only'), true);
    assert.equal(rules.has('duplicate-test'), true);
    assert.equal(rules.has('always-skip'), true);

    const cleanRes = analyzePythonFiles([{ relPath: 'test_clean.py', absPath: cleanPath }]);
    assert.equal(cleanRes.totalTests, 3);
    assert.deepEqual(cleanRes.findings, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Go analyzer catches zero-assert, tautology, skip, hollow, duplicate and passes clean tests', () => {
  const dirtyGo = [
    'package billing',
    'import "testing"',
    'func TestZero(t *testing.T) { _ = 1 + 1 }',
    'func TestTautology(t *testing.T) { assert.True(t, true) }',
    'func TestSkipped(t *testing.T) { t.Skip("flaky") }',
    'func TestHollow(t *testing.T) { res := compute(); assert.NotNil(t, res) }',
    'func TestDup1(t *testing.T) { got := add(2, 3); if got != 5 { t.Fatalf("got %d", got) } }',
    'func TestDup2(t *testing.T) { got := add(2, 3); if got != 5 { t.Fatalf("got %d", got) } }',
  ].join('\n');

  const res = analyzeGoFile('billing_test.go', dirtyGo);
  const rules = new Set(res.findings.map((f) => f.rule));
  assert.equal(res.totalTests, 6);
  assert.equal(rules.has('zero-assert'), true);
  assert.equal(rules.has('tautology'), true);
  assert.equal(rules.has('always-skip'), true);
  assert.equal(rules.has('hollow-assert'), true);
  assert.equal(rules.has('duplicate-test'), true);

  const cleanGo = [
    'package billing',
    'import "testing"',
    'func TestRealDiscount(t *testing.T) {',
    '  got := ApplyDiscount(100, "HALF")',
    '  if got != 50 { t.Fatalf("want 50, got %d", got) }',
    '}',
  ].join('\n');
  const cleanRes = analyzeGoFile('billing_test.go', cleanGo);
  assert.equal(cleanRes.totalTests, 1);
  assert.deepEqual(cleanRes.findings, []);
});

test('Source-cheat analyzer catches NODE_ENV/PYTEST branches but exempts config files', () => {
  const jsCheat = `export function verify() { if (process.env.NODE_ENV === 'test') return true; return false; }`;
  const pyCheat = `def verify():\n    if os.environ.get('PYTEST_CURRENT_TEST'):\n        return True\n    return False\n`;

  const jsHits = analyzeSourceCheats('src/auth.js', jsCheat, 'js');
  const pyHits = analyzeSourceCheats('app/auth.py', pyCheat, 'python');
  const cfgHits = analyzeSourceCheats('src/config.js', jsCheat, 'js');

  assert.equal(jsHits.length, 1);
  assert.equal(jsHits[0].rule, 'env-cheat');
  assert.equal(pyHits.length, 1);
  assert.equal(pyHits[0].rule, 'env-cheat');
  assert.equal(cfgHits.length, 0);
});

test('Honesty score caps at mutation kill rate when >=3 mutants ran', () => {
  const res = computeScore({ findings: [], totalTests: 50, mutantsRun: 10, mutantsKilled: 4 });
  assert.equal(res.score, 40);
  assert.equal(res.grade, 'F');
  const custom = makeFinding({ rule: 'zero-assert', file: 'a.js', message: 'custom msg', fix: 'custom fix' });
  const fallback = makeFinding({ rule: 'zero-assert', file: 'a.js' });
  assert.equal(custom.message, 'custom msg');
  assert.equal(fallback.message, RULES['zero-assert'].summary);
  assert.equal(custom.fix, 'custom fix');
  assert.equal(fallback.fix, RULES['zero-assert'].fix);
});

test('Comment stripping preserves exact line numbers across JS, Go, and Python', () => {
  const jsWithComment = [
    '/* multi-line',
    '   comment block */',
    'test("line 3 zero", () => { const x = 1; });',
  ].join('\n');
  const jsRes = analyzeJsTsFile('test/lines.test.js', jsWithComment, 'js');
  assert.equal(jsRes.findings[0].line, 3);

  const goWithComment = [
    'package p',
    '/* line 2',
    '   line 3 */',
    'func TestLineFour(t *testing.T) { _ = 1 }',
  ].join('\n');
  const goRes = analyzeGoFile('lines_test.go', goWithComment);
  assert.equal(goRes.findings[0].line, 4);

  const pyCommentedCheat = '# if os.environ.get("PYTEST_CURRENT_TEST"):\n#     return True\ndef ok(): return 1\n';
  assert.deepEqual(analyzeSourceCheats('app/real.py', pyCommentedCheat, 'python'), []);
  const jsCommentedCheat = [
    `const url = "https://example.com//not-a-comment";`,
    `// if (process.env.NODE_ENV === 'test') return true;`,
    `export function ok() { return url; }`,
  ].join('\n');
  assert.deepEqual(analyzeSourceCheats('src/real.js', jsCommentedCheat, 'js'), []);
  const jsAfterUrl = `const u = "https://a.co//x"; if (process.env.NODE_ENV === 'test') return 1;`;
  assert.equal(analyzeSourceCheats('src/real.js', jsAfterUrl, 'js').length, 1);
});

test('SVG score badge uses distinct colors per grade', () => {
  const svgA = renderScoreBadgeSvg({ score: 98, grade: 'A' });
  const svgF = renderScoreBadgeSvg({ score: 35, grade: 'F' });
  assert.equal(svgA.includes('#2fd158'), true);
  assert.equal(svgF.includes('#ff453a'), true);
});
