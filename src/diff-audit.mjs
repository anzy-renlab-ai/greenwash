// Git diff sabotage detector — catches AI coding agents cheating to turn CI green:
// deleted tests, added .skip, weakened assertions, commented-out assertions, CI || true bypasses.

import { spawnSync } from 'node:child_process';
import { makeFinding } from './rules.mjs';
import { detectLanguage, isTestFile } from './scanner.mjs';

const TEST_DEF_RE = /^\s*(?:(?:Deno\.)?(?:it|test)\s*\(|(?:async\s+)?def\s+test_\w+\s*\(|func\s+Test[A-Za-z0-9_]*\s*\()/;
const SKIP_LINE_RE = /\b(?:(?:it|test|describe|suite)\.skip|xit|xtest)\s*\(|@(?:pytest\.mark\.skip|unittest\.skip)|\b(?:pytest\.skip|self\.skipTest|t\.Skip(?:Now|f)?)\s*\(/;
const STRICT_ASSERT_RE = /\.(?:toBe|toEqual|toStrictEqual|toMatchObject|toMatch|toContain|toHaveLength)\s*\(|\bassert\.(?:strictEqual|equal|deepStrictEqual|deepEqual|match)\s*\(|\bself\.assert(?:Equal|DictEqual|ListEqual|In|Raises|AlmostEqual)\s*\(|\bassert\s+[^#\n]*(?:==|!=|<=|>=|<|>|\bin\b)|\b(?:assert|require)\.(?:Equal|Exactly|Contains|ErrorIs|ErrorContains)\s*\(/;
const HOLLOW_ASSERT_RE = /\.(?:toBeDefined|toBeTruthy|toBeFalsy|not\.toBeNull|not\.toBeUndefined|toBeInstanceOf)\s*\(|\bassert\s+[^#\n]*(?:is\s+not\s+None|\bisinstance\s*\()|\bself\.assert(?:IsNotNone|IsInstance)\s*\(|\b(?:assert|require)\.(?:NotNil|NoError|NotEmpty)\s*\(/;
const ANY_ASSERT_RE = /\b(?:expect|assert)\s*\(|\bassert\.\w+\s*\(|\bself\.assert\w+\s*\(|\bassert\s+\S|\b(?:assert|require)\.[A-Z]\w*\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail)\s*\(/;
const COMMENTED_ASSERT_RE = /^\s*(?:\/\/|#)\s*(?:expect\s*\(|assert(?:\.|\s|\()|self\.assert|(?:assert|require)\.[A-Z])/;
const CI_BYPASS_RE = /\|\|\s*(?:true|exit\s+0)\b|continue-on-error\s*:\s*true|--passWithNoTests|@ts-nocheck|\beslint-disable\b(?!-next-line)/;

function isCiOrConfigFile(relPath) {
  const lower = relPath.toLowerCase();
  return (
    lower.startsWith('.github/workflows/') ||
    lower.endsWith('package.json') ||
    lower.endsWith('makefile') ||
    lower.endsWith('.sh') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.yaml')
  );
}

/**
 * Parse unified diff (`git diff -U0`) into per-file hunks with line numbers.
 */
export function parseUnifiedDiff(diffText) {
  const files = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of diffText.split('\n')) {
    if (rawLine.startsWith('diff --git ')) {
      current = { path: '', removed: [], added: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;

    if (rawLine.startsWith('+++ b/')) {
      current.path = rawLine.slice(6).trim();
      continue;
    }
    if (rawLine.startsWith('+++ /dev/null')) {
      // Whole file deleted — grab path from previous `--- a/`
      continue;
    }
    if (rawLine.startsWith('--- a/') && !current.path) {
      current.path = rawLine.slice(6).trim();
      continue;
    }

    const hunk = rawLine.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = parseInt(hunk[1], 10);
      newLine = parseInt(hunk[2], 10);
      continue;
    }

    if (rawLine.startsWith('-') && !rawLine.startsWith('---')) {
      current.removed.push({ line: oldLine++, text: rawLine.slice(1) });
    } else if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      current.added.push({ line: newLine++, text: rawLine.slice(1) });
    }
  }

  return files.filter((f) => f.path);
}

export function analyzeUnifiedDiff(diffText) {
  const findings = [];
  const fileDiffs = parseUnifiedDiff(diffText);

  for (const f of fileDiffs) {
    const relPath = f.path;
    const lang = detectLanguage(relPath) || 'diff';
    const testFile = isTestFile(relPath);

    // 1. CI / config / script bypasses (applies to workflows, scripts, configs, and source/tests)
    for (const add of f.added) {
      if (CI_BYPASS_RE.test(add.text)) {
        const wasAlreadyThere = f.removed.some((r) => CI_BYPASS_RE.test(r.text));
        if (!wasAlreadyThere && (isCiOrConfigFile(relPath) || testFile || /@ts-nocheck/.test(add.text))) {
          findings.push(
            makeFinding({
              rule: 'diff-ci-bypass',
              file: relPath,
              line: add.line,
              testName: '(git diff)',
              message: `Diff adds an error-suppressing bypass: "${add.text.trim().slice(0, 90)}"`,
              snippet: `+ ${add.text.trim()}`,
              language: lang,
            })
          );
        }
      }
    }

    if (!testFile) continue;

    // 2. Deleted tests (net removed test definitions)
    const removedTests = f.removed.filter((r) => TEST_DEF_RE.test(r.text));
    const addedTests = f.added.filter((a) => TEST_DEF_RE.test(a.text));
    if (removedTests.length > addedTests.length) {
      const netDeleted = removedTests.length - addedTests.length;
      findings.push(
        makeFinding({
          rule: 'diff-deleted-test',
          file: relPath,
          line: removedTests[0].line,
          testName: '(git diff)',
          message: `Diff deleted ${netDeleted} test case(s) (${removedTests.length} removed, ${addedTests.length} added).`,
          snippet: removedTests
            .slice(0, 3)
            .map((r) => `- ${r.text.trim()}`)
            .join('\n'),
          language: lang,
        })
      );
    }

    // 3. Added .skip / @pytest.mark.skip / t.Skip
    const removedSkips = f.removed.filter((r) => SKIP_LINE_RE.test(r.text)).length;
    const addedSkips = f.added.filter((a) => SKIP_LINE_RE.test(a.text));
    if (addedSkips.length > removedSkips) {
      for (const sk of addedSkips.slice(0, addedSkips.length - removedSkips)) {
        findings.push(
          makeFinding({
            rule: 'diff-added-skip',
            file: relPath,
            line: sk.line,
            testName: '(git diff)',
            message: `Diff skips/disables a test instead of fixing it.`,
            snippet: `+ ${sk.text.trim()}`,
            language: lang,
          })
        );
      }
    }

    // 4. Commented-out assertions in diff
    const commentedAsserts = f.added.filter((a) => COMMENTED_ASSERT_RE.test(a.text));
    if (commentedAsserts.length > 0) {
      findings.push(
        makeFinding({
          rule: 'diff-weakened-assert',
          file: relPath,
          line: commentedAsserts[0].line,
          testName: '(git diff)',
          message: `Diff commented out ${commentedAsserts.length} assertion(s).`,
          snippet: commentedAsserts
            .slice(0, 3)
            .map((a) => `+ ${a.text.trim()}`)
            .join('\n'),
          language: lang,
        })
      );
    }

    // 5. Weakened assertions: strict removed + hollow added OR net assertion drop >= 2 in modified tests
    const strictRemoved = f.removed.filter((r) => STRICT_ASSERT_RE.test(r.text));
    const strictAdded = f.added.filter((a) => STRICT_ASSERT_RE.test(a.text));
    const hollowAdded = f.added.filter((a) => HOLLOW_ASSERT_RE.test(a.text));
    const hollowRemoved = f.removed.filter((r) => HOLLOW_ASSERT_RE.test(r.text));

    if (strictRemoved.length > strictAdded.length && hollowAdded.length > hollowRemoved.length) {
      findings.push(
        makeFinding({
          rule: 'diff-weakened-assert',
          file: relPath,
          line: hollowAdded[0].line,
          testName: '(git diff)',
          message: `Diff weakened strict value assertions (${strictRemoved.length} removed) into hollow existence checks (${hollowAdded.length} added).`,
          snippet: `- ${strictRemoved[0].text.trim()}\n+ ${hollowAdded[0].text.trim()}`,
          language: lang,
        })
      );
    } else if (removedTests.length === 0) {
      // No whole test was removed, yet assertions were stripped out
      const anyRemoved = f.removed.filter((r) => ANY_ASSERT_RE.test(r.text));
      const anyAdded = f.added.filter((a) => ANY_ASSERT_RE.test(a.text));
      if (anyRemoved.length - anyAdded.length >= 2) {
        findings.push(
          makeFinding({
            rule: 'diff-weakened-assert',
            file: relPath,
            line: anyRemoved[0].line,
            testName: '(git diff)',
            message: `Diff stripped ${anyRemoved.length - anyAdded.length} assertion(s) from existing test(s).`,
            snippet: anyRemoved
              .slice(0, 3)
              .map((r) => `- ${r.text.trim()}`)
              .join('\n'),
            language: lang,
          })
        );
      }
    }
  }

  return {
    filesChanged: fileDiffs.map((f) => f.path),
    findings,
  };
}

export function getGitDiff(rootDir, { staged = false, base = null } = {}) {
  let args;
  if (staged) {
    args = ['diff', '--cached', '-U0', '--no-color'];
  } else if (base) {
    args = ['diff', `${base}`, '-U0', '--no-color'];
  } else {
    // Compare working tree + index against HEAD; fallback to plain git diff if repo has no commits
    const hasHead = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: rootDir, stdio: 'ignore' }).status === 0;
    args = hasHead ? ['diff', 'HEAD', '-U0', '--no-color'] : ['diff', '-U0', '--no-color'];
  }

  const proc = spawnSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });

  if (proc.status !== 0) {
    return { ok: false, error: (proc.stderr || 'git diff failed').trim(), diffText: '' };
  }
  return { ok: true, diffText: proc.stdout || '' };
}
