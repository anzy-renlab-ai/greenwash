---
name: greenwash
description: Catch fake, hollow, self-mocked, or zombie-green tests written by AI coding agents. Use before declaring tests "passing", when reviewing AI-generated PRs, or when the user asks to audit, polygraph, or verify test quality ("are these tests real?", "check for fake tests", "run greenwash", "prove tests work").
---

# greenwash — Test Honesty Polygraph

When asked to verify test quality, audit a PR's tests, or before claiming a task's tests pass, run `greenwash` to prove the tests actually verify behavior rather than greenwashing the build.

## Commands

Run from the repository root (install via `npx greenwash` or `greenwash` if installed globally):

1. **Audit your current git diff for test cheating (fast, <100ms)**:
   ```bash
   greenwash diff .
   ```
   Catches deleted tests, newly added `.skip` / `@pytest.mark.skip` / `t.Skip`, weakened assertions (`toEqual` → `toBeDefined`), commented-out assertions, and CI bypasses (`|| true`, `continue-on-error: true`, `@ts-nocheck`).

2. **Static AST & structural scan of all test files (<200ms)**:
   ```bash
   greenwash scan . --verbose
   ```
   Catches zero-assertion tests, tautologies (`expect(true).toBe(true)`, `assert x == x`), swallowed exceptions (`catch {}` / `except: pass`), self-mocking, hollow existence-only checks, bare mock-only checks, duplicate tests, and production `NODE_ENV === 'test'` cheats.

3. **Sniper Mutation Proving (2–10s, isolated temp sandbox — never modifies working tree)**:
   ```bash
   greenwash prove . --diff-only --max-mutants 12
   ```
   Sabotages changed production lines (flips `if` conditions, comparison operators, boolean returns, return values) in a temp copy and runs the real test command. Any surviving mutant is a **PROVEN `zombie-green`** gap: the code was broken and the test suite still passed.

4. **Generate a shareable forensic HTML report**:
   ```bash
   greenwash prove . --html greenwash-report.html
   ```

## Operating Protocol

- Never silence a `greenwash` finding by skipping tests, adding comments, or weakening matchers.
- Fix every **PROVEN** finding before reporting completion:
  - `zombie-green`: add a test case that explicitly asserts the behavior broken by the surviving mutant diff, then re-run `greenwash prove` to confirm the mutant is killed.
  - `zero-assert` / `hollow-assert`: assert concrete return values, error messages, or observable state transitions.
  - `self-mock`: remove the mock on the module under test and mock only external I/O boundaries.
  - `diff-*`: restore deleted/skipped tests and fix the underlying production bug instead.
