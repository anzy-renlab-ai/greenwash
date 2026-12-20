import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProve } from '../src/index.mjs';

test('Sniper Mutation Prover catches zombie-green JS tests and leaves working tree untouched', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-mut-js-'));
  try {
    const srcPath = path.join(tmpDir, 'price.mjs');
    const srcCode = [
      'export function discount(cents, vip) {',
      '  if (vip === true) {',
      '    return Math.round(cents * 0.8);',
      '  }',
      '  return cents;',
      '}',
    ].join('\n');

    fs.writeFileSync(srcPath, srcCode, 'utf8');
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ type: 'module', scripts: { test: 'node --test price.test.mjs' } }),
      'utf8'
    );

    // 1. Weak test that only checks non-null -> mutants survive!
    fs.writeFileSync(
      path.join(tmpDir, 'price.test.mjs'),
      [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { discount } from './price.mjs';`,
        `test('returns a number', () => {`,
        `  const out = discount(1000, true);`,
        `  assert.equal(typeof out, 'number');`,
        `});`,
      ].join('\n'),
      'utf8'
    );

    const weakReport = runProve(tmpDir, { maxMutants: 6 });
    assert.equal(weakReport.ok, true);
    assert.equal(weakReport.stats.mutantsRun >= 2, true);
    assert.equal(weakReport.stats.mutantsSurvived >= 1, true);
    const zombie = weakReport.findings.find((f) => f.rule === 'zombie-green');
    assert.equal(zombie?.tier, 'PROVEN');
    assert.equal(zombie?.snippet.includes('- '), true);
    assert.equal(zombie?.snippet.includes('+ '), true);
    // Original source file must remain byte-for-byte untouched!
    assert.equal(fs.readFileSync(srcPath, 'utf8'), srcCode);

    // 2. Replace with honest tests covering both branches -> 100% kill rate!
    fs.writeFileSync(
      path.join(tmpDir, 'price.test.mjs'),
      [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { discount } from './price.mjs';`,
        `test('applies 20% discount for VIP', () => {`,
        `  assert.strictEqual(discount(1000, true), 800);`,
        `});`,
        `test('charges full price for non-VIP', () => {`,
        `  assert.strictEqual(discount(1000, false), 1000);`,
        `});`,
      ].join('\n'),
      'utf8'
    );

    const honestReport = runProve(tmpDir, { maxMutants: 6 });
    assert.equal(honestReport.ok, true);
    assert.equal(honestReport.stats.mutantsSurvived, 0);
    assert.equal(honestReport.stats.mutationKillRate, 100);
    assert.equal(honestReport.grade, 'A');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Sniper Mutation Prover catches zombie-green Python tests via unittest', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-mut-py-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'gate.py'),
      [
        'def allow_access(is_admin, active):',
        '    if not active:',
        '        return False',
        '    if is_admin:',
        '        return True',
        '    return False',
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'test_gate.py'),
      [
        'import unittest',
        'from gate import allow_access',
        'class TestGate(unittest.TestCase):',
        '    def test_runs(self):',
        '        self.assertIsInstance(allow_access(True, True), bool)',
      ].join('\n'),
      'utf8'
    );

    const res = runProve(tmpDir, { cmd: 'python3 -m unittest test_gate.py', maxMutants: 5 });
    assert.equal(res.ok, true);
    assert.equal(res.stats.mutantsRun >= 3, true);
    assert.equal(res.stats.mutantsSurvived >= 2, true);
    assert.equal(res.findings.some((f) => f.rule === 'zombie-green'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
