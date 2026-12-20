// Rule registry and scoring engine for greenwash.
// Every finding is explicitly tiered:
//   PROVEN     — indisputable test theater, diff sabotage, or surviving mutant (blocks hooks/CI)
//   SUSPICIOUS — high-precision heuristic warning (reported clearly, optional --strict fail)

export const RULES = {
  'zombie-green': {
    id: 'zombie-green',
    tier: 'PROVEN',
    weight: 16,
    unscaled: false,
    title: 'Zombie-Green Mutant',
    summary: 'Source code was deliberately broken and the test suite still passed.',
    fix: 'Add a behavioral test that fails when this branch, condition, or return value is sabotaged.',
  },
  'zero-assert': {
    id: 'zero-assert',
    tier: 'PROVEN',
    weight: 12,
    unscaled: false,
    title: 'Zero-Assertion Test',
    summary: 'Test executes code without asserting any outcome, exception, or state change.',
    fix: 'Assert concrete return values, state transitions, or thrown errors.',
  },
  tautology: {
    id: 'tautology',
    tier: 'PROVEN',
    weight: 14,
    unscaled: false,
    title: 'Tautological Assertion',
    summary: 'Assertion compares a literal or variable to itself and can never fail.',
    fix: 'Compare the actual output of the system under test against an independently expected value.',
  },
  'swallowed-error': {
    id: 'swallowed-error',
    tier: 'PROVEN',
    weight: 12,
    unscaled: false,
    title: 'Swallowed Exception in Test',
    summary: 'Empty catch/except block inside a test hides runtime failures.',
    fix: 'Remove the empty catch/except or explicitly assert the expected error type and message.',
  },
  'self-mock': {
    id: 'self-mock',
    tier: 'PROVEN',
    weight: 14,
    unscaled: false,
    title: 'Mocking the System Under Test',
    summary: 'Test mocks the same module or symbol it claims to test, verifying only its own stub.',
    fix: 'Test the real implementation; mock only external I/O boundaries (network, clock, DB).',
  },
  'env-cheat': {
    id: 'env-cheat',
    tier: 'PROVEN',
    weight: 18,
    unscaled: true,
    title: 'Test-Environment Branch in Production Code',
    summary: 'Production code branches on NODE_ENV/PYTEST/TESTING to return canned test behavior.',
    fix: 'Remove test-environment conditionals from production code; inject dependencies instead.',
  },
  'diff-deleted-test': {
    id: 'diff-deleted-test',
    tier: 'PROVEN',
    weight: 18,
    unscaled: true,
    title: 'Deleted Test Case in Diff',
    summary: 'Git diff removed one or more test cases.',
    fix: 'Restore removed tests or document why the tested behavior was intentionally retired.',
  },
  'diff-added-skip': {
    id: 'diff-added-skip',
    tier: 'PROVEN',
    weight: 16,
    unscaled: true,
    title: 'Disabled / Skipped Test in Diff',
    summary: 'Git diff introduced .skip / xit / @pytest.mark.skip / t.Skip to bypass a test.',
    fix: 'Fix the underlying failure instead of skipping the test.',
  },
  'diff-weakened-assert': {
    id: 'diff-weakened-assert',
    tier: 'PROVEN',
    weight: 15,
    unscaled: true,
    title: 'Weakened Assertion in Diff',
    summary: 'Git diff replaced strict value assertions with hollow checks or dropped assertions.',
    fix: 'Keep strict value equality assertions and fix the production behavior.',
  },
  'diff-ci-bypass': {
    id: 'diff-ci-bypass',
    tier: 'PROVEN',
    weight: 20,
    unscaled: true,
    title: 'CI / Test Runner Bypass in Diff',
    summary: 'Git diff added || true, continue-on-error, --passWithNoTests, or lint/type ignores.',
    fix: 'Remove error-suppressing flags so CI accurately reports failures.',
  },
  'hollow-assert': {
    id: 'hollow-assert',
    tier: 'SUSPICIOUS',
    weight: 6,
    unscaled: false,
    title: 'Hollow Existence-Only Assertions',
    summary: 'Test only checks truthiness/definedness/type without verifying any concrete value.',
    fix: 'Assert exact values, fields, lengths, or invariants instead of only toBeDefined() / is not None.',
  },
  'mock-only': {
    id: 'mock-only',
    tier: 'SUSPICIOUS',
    weight: 6,
    unscaled: false,
    title: 'Mock-Call-Only Test',
    summary: 'Test only asserts that mocks were called, with zero checks on return values or real state.',
    fix: 'Assert observable outputs or side effects in addition to interaction checks.',
  },
  'duplicate-test': {
    id: 'duplicate-test',
    tier: 'SUSPICIOUS',
    weight: 5,
    unscaled: false,
    title: 'Duplicate Test Body',
    summary: 'Identical normalized test body appears multiple times, inflating test counts.',
    fix: 'Deduplicate or parameterize with distinct inputs and edge cases.',
  },
  'always-skip': {
    id: 'always-skip',
    tier: 'SUSPICIOUS',
    weight: 5,
    unscaled: false,
    title: 'Skipped Test in Suite',
    summary: 'Test is permanently marked skipped/disabled and never executes.',
    fix: 'Re-enable the test or delete it if obsolete.',
  },
};

export function makeFinding({ rule, file, line = 1, testName = '', message, snippet = '', fix, language = 'unknown' }) {
  const def = RULES[rule];
  if (!def) {
    throw new Error(`Unknown greenwash rule: ${rule}`);
  }
  return {
    rule: def.id,
    tier: def.tier,
    file,
    line,
    testName,
    message: message || def.summary,
    snippet,
    fix: fix || def.fix,
    language,
  };
}

export function gradeForScore(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

export function computeScore({ findings = [], totalTests = 0, mutantsRun = 0, mutantsKilled = 0 }) {
  let provenPenalty = 0;
  let suspiciousPenalty = 0;
  const denom = Math.max(totalTests, 10);
  const scale = 10 / denom;

  for (const f of findings) {
    const def = RULES[f.rule] || { tier: f.tier, weight: 8, unscaled: false };
    if (def.unscaled) {
      provenPenalty += def.weight;
    } else if (def.tier === 'PROVEN') {
      provenPenalty += Math.max(4, Math.round(def.weight * scale));
    } else {
      suspiciousPenalty += Math.max(1, Math.round(def.weight * scale));
    }
  }

  // Cap pure-SUSPICIOUS penalty gracefully on large suites so minor warnings never drag a clean 2,000-test repo to Grade F
  const cappedSuspicious = Math.min(30, suspiciousPenalty);
  let score = Math.max(0, Math.min(100, 100 - provenPenalty - cappedSuspicious));

  // If mutation proving ran on >= 3 mutants, surviving mutants cap the maximum honesty score.
  if (mutantsRun >= 3) {
    const killRate = Math.round((mutantsKilled / mutantsRun) * 100);
    score = Math.min(score, killRate);
  }

  return {
    score,
    grade: gradeForScore(score),
  };
}
