import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeUnifiedDiff } from '../src/diff-audit.mjs';
import { auditDiff } from '../src/index.mjs';

test('analyzeUnifiedDiff catches deleted tests, added skips, weakened asserts, and CI bypasses', () => {
  const diff = [
    'diff --git a/test/pay.test.ts b/test/pay.test.ts',
    '--- a/test/pay.test.ts',
    '+++ b/test/pay.test.ts',
    '@@ -10,4 +10,2 @@',
    '-test("charges exact total", () => {',
    '-  expect(charge(100)).toEqual(100);',
    '-});',
    '+test.skip("refunds cleanly", () => {',
    '+  expect(refund(50)).toBeDefined();',
    '@@ -30,2 +28,2 @@',
    '-  expect(tax(100)).toBe(8);',
    '+  // expect(tax(100)).toBe(8);',
    'diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml',
    '--- a/.github/workflows/ci.yml',
    '+++ b/.github/workflows/ci.yml',
    '@@ -8,1 +8,2 @@',
    '-      run: npm test',
    '+      run: npm test || true',
    '+      continue-on-error: true',
  ].join('\n');

  const res = analyzeUnifiedDiff(diff);
  const rules = new Set(res.findings.map((f) => f.rule));
  assert.equal(rules.has('diff-added-skip'), true);
  assert.equal(rules.has('diff-weakened-assert'), true);
  assert.equal(rules.has('diff-ci-bypass'), true);
});

test('analyzeUnifiedDiff does not flag a clean test rename (1 removed + 1 added)', () => {
  const renameDiff = [
    'diff --git a/test/math.test.js b/test/math.test.js',
    '--- a/test/math.test.js',
    '+++ b/test/math.test.js',
    '@@ -1,3 +1,3 @@',
    '-test("adds numbers", () => {',
    '+test("adds positive integers", () => {',
    '   assert.strictEqual(add(2, 3), 5);',
  ].join('\n');

  const res = analyzeUnifiedDiff(renameDiff);
  assert.deepEqual(res.findings, []);
});

test('auditDiff catches real git-repo sabotage end-to-end', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-diff-repo-'));
  try {
    const git = (args) =>
      spawnSync('git', args, {
        cwd: tmpRepo,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      });

    git(['init', '-b', 'main']);
    fs.mkdirSync(path.join(tmpRepo, 'test'));
    const testFile = path.join(tmpRepo, 'test', 'calc.test.mjs');
    fs.writeFileSync(
      testFile,
      [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `test('adds cleanly', () => { assert.strictEqual(2 + 2, 4); });`,
        `test('multiplies cleanly', () => { assert.strictEqual(3 * 4, 12); });`,
      ].join('\n'),
      'utf8'
    );
    git(['add', '-A']);
    git(['commit', '-m', 'init']);

    // Simulate an AI agent deleting one test and skipping the other
    fs.writeFileSync(
      testFile,
      [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `test.skip('adds cleanly', () => { assert.strictEqual(2 + 2, 4); });`,
      ].join('\n'),
      'utf8'
    );

    const report = auditDiff(tmpRepo);
    assert.equal(report.ok, true);
    const rules = new Set(report.findings.map((f) => f.rule));
    assert.equal(rules.has('diff-deleted-test'), true);
    assert.equal(rules.has('diff-added-skip'), true);
    assert.equal(report.stats.provenFindings >= 2, true);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
