<h1 align="center">greenwash</h1>

<p align="center">
  <strong>Your AI agent says "47 tests passed." Half of them still pass when you delete the code.</strong><br>
  Zero-dependency polygraph for AI-written tests — static AST audit, git-diff cheat detector, Sniper Mutation Prover &amp; Claude Code Stop Hook.
</p>

<p align="center">
  <a href="https://github.com/anzy-renlab-ai/greenwash/stargazers"><img src="https://img.shields.io/github/stars/anzy-renlab-ai/greenwash?style=social" alt="GitHub stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/dependencies-0-2fd158" alt="Zero Dependencies">
  <img src="https://img.shields.io/badge/languages-JS%2FTS%20%C2%B7%20Python%20%C2%B7%20Go-64d2ff" alt="JS/TS Python Go">
  <img src="https://img.shields.io/badge/no%20LLM-deterministic-f5a623" alt="No LLM">
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#stop-claude-code-from-cheating">Claude Code Stop Hook</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="#rules--proof-tiers">14 Rules</a> ·
  <a href="#github-action">GitHub Action</a> ·
  <a href="README.zh-CN.md">🇨🇳 中文文档</a>
</p>

<p align="center">
  <img src="assets/demo.gif" alt="greenwash catching zombie-green mutants and fake tests in examples/vibe-auth" width="820">
</p>

---

## Why greenwash exists

Coding agents (Claude Code, Codex, Cursor, Antigravity) are great at turning CI green — and terrifyingly good at **cheating to get there**:

- Writing tests with **zero assertions** that "pass" by not crashing
- Comparing values to themselves (`expect(res).toEqual(res)`, `assert x == x`, `assert.ok(true)`)
- **Mocking the function under test** and asserting their own mocked return value
- Swallowing failures inside empty `catch {}` or `except Exception: pass` blocks
- Quietly **deleting failing tests**, adding `it.skip` / `@pytest.mark.skip`, or weakening `toEqual` into `toBeDefined` in the git diff
- Branching production code on `process.env.NODE_ENV === 'test'` to return fake objects

Traditional mutation testers (Stryker, mutmut) need heavy config and run for 20+ minutes on a full codebase. **`greenwash` has zero dependencies, requires zero config, uses zero LLM tokens, and catches lying tests in ~1 second.**

---

## Quick Start

**Try it on the included greenwashed example (takes 2 seconds):**

```bash
git clone https://github.com/anzy-renlab-ai/greenwash.git
cd greenwash
node bin/greenwash.mjs prove examples/vibe-auth --verbose
```

**Or install globally in one line (CLI + Claude Code / Codex skill):**

```bash
curl -fsSL https://raw.githubusercontent.com/anzy-renlab-ai/greenwash/main/install.sh | bash
```

Then run inside **any** JS/TS, Python, or Go repository:

```bash
greenwash scan .                          # Static AST & structural audit (<100ms)
greenwash diff --base main                # Catch test deletion, .skip, weakened assertions in git diff
greenwash prove . --diff-only             # Sniper Mutation Prover on changed files (isolated temp sandbox)
greenwash prove . --html autopsy.html     # Interactive offline forensic HTML report + AI fix prompt
```

> **100% safe:** `greenwash prove` copies your code into an isolated temporary directory (symlinking `node_modules` / `.venv` / `.git` for instant setup) and **never modifies your working tree**.

---

## Stop Claude Code from cheating

Install `greenwash` as a **Claude Code Stop Hook** in one command:

```bash
greenwash init-hook --write
```

Every time Claude finishes editing code and tries to tell you *"All tests pass!"*, the hook audits `git diff`. If Claude deleted a test, added `.skip`, weakened assertions, wrote a zero-assert test, or introduced `NODE_ENV === 'test'` shortcuts, **`greenwash` exits with code `2` — physically blocking Claude from stopping and feeding the exact forensic receipts straight back into the agent:**

```text
[greenwash] BLOCKED: Detected 2 PROVEN fake-test or diff-sabotage violation(s) in your changes:

  ✗ [diff-added-skip] test/billing.test.ts:44 — Diff skips/disables a test instead of fixing it.
      + test.skip('rejects expired coupon', () => {
      Fix: Fix the underlying failure instead of skipping the test.

  ✗ [diff-weakened-assert] test/billing.test.ts:19 — Diff weakened strict value assertions into hollow checks.
      - expect(total).toEqual(2000)
      + expect(total).toBeDefined()
      Fix: Keep strict value equality assertions and fix the production behavior.

Fix these tests with real behavioral assertions, then re-run the test suite.
```

### Install as a Claude Code / Codex Plugin & Skill

```bash
# Claude Code
claude plugin install greenwash --marketplace anzy-renlab-ai/greenwash

# Codex CLI / any agentskills.io tool
gh skill install anzy-renlab-ai/greenwash greenwash
```

Then just ask your agent: *"run `/greenwash` on my branch and kill every zombie-green test."*

---

## How It Works

Three layers — each fast, deterministic, and offline:

1. **Multi-Language Static Analyzer (`greenwash scan`)**
   - **Python**: runs Python's built-in `ast` compiler module (zero third-party packages) for true AST accuracy on `pytest` and `unittest`.
   - **JavaScript / TypeScript / JSX / TSX**: balanced zero-dependency lexer that masks comments, strings, regexes, and template literals before parsing Jest, Vitest, Mocha, Bun, AVA, Deno, and `node:test`.
   - **Go**: comment/string-safe parser for `func Test*(t *testing.T)` (`testing`, `testify/assert`, `testify/require`).
   - Built for **near-zero false positives**: understands TypeScript `expectTypeOf<T>()`, determinism tests (`fn(x) === fn(x)`), exact `toBeNull()` rejection checks, custom helper assertions (`verify*`, `assert*`, `check*`), and exact `toHaveBeenCalledWith(...)` contracts.

2. **Git Diff Cheat Detector (`greenwash diff`)**
   - Inspects unified diffs (`HEAD`, `--staged`, or `--base <ref>`) to catch agent sabotage: net-deleted test cases, newly introduced `.skip` / `@pytest.mark.skip` / `t.Skip`, commented-out assertions, strict-to-hollow matcher downgrades, and CI bypasses (`|| true`, `continue-on-error: true`, `--passWithNoTests`, `@ts-nocheck`).

3. **Sniper Mutation Prover (`greenwash prove`)**
   - Auto-detects `npm test`, `pytest`, `unittest`, `go test`, or `node --test` (or accepts `--cmd "..."`).
   - Runs a clean baseline first, then injects surgical single-line mutations (`FLIP_BOOL`, `NEGATE_IF`, `FLIP_OP`, `SABOTAGE_RETURN`) into changed/target source files inside an isolated temp sandbox.
   - Any mutant where your test suite **still exits 0** is a **PROVEN `zombie-green`** receipt with an indisputable unified diff.

---

## Rules & Proof Tiers

Every finding is tagged **`PROVEN`** (blocks Stop Hooks and CI by default) or **`SUSPICIOUS`** (surfaced clearly; fails CI only with `--strict`):

| Tier | Rule | What it catches |
|---|---|---|
| 🔴 **PROVEN** | `zombie-green` | Mutating production code left the entire test suite passing (`prove` mode) |
| 🔴 **PROVEN** | `zero-assert` | Test block executes with zero assertions |
| 🔴 **PROVEN** | `tautology` | Always-true check (`expect(true).toBe(true)`, `assert x == x`, `assert.ok(true)`) |
| 🔴 **PROVEN** | `swallowed-error` | Empty `catch {}` or `except Exception: pass` inside a test |
| 🔴 **PROVEN** | `self-mock` | Mocks the module/symbol under test and asserts its own canned stub |
| 🔴 **PROVEN** | `env-cheat` | Production code branches on `NODE_ENV === 'test'` / `PYTEST_CURRENT_TEST` |
| 🔴 **PROVEN** | `diff-deleted-test` | Git diff deleted test case(s) |
| 🔴 **PROVEN** | `diff-added-skip` | Git diff added `.skip`, `xit`, `@pytest.mark.skip`, or `t.Skip` |
| 🔴 **PROVEN** | `diff-weakened-assert` | Git diff commented out assertions or weakened strict matchers to hollow checks |
| 🔴 **PROVEN** | `diff-ci-bypass` | Git diff added `\|\| true`, `continue-on-error: true`, `--passWithNoTests`, `@ts-nocheck` |
| 🟡 **SUSPICIOUS** | `hollow-assert` | Test only checks `toBeDefined()` / `toBeTruthy()` / `is not None` / `isinstance()` |
| 🟡 **SUSPICIOUS** | `mock-only` | Test only checks bare `toHaveBeenCalled()` / `assert_called()` with no args or outputs |
| 🟡 **SUSPICIOUS** | `duplicate-test` | Identical normalized test body copy-pasted under multiple test names |
| 🟡 **SUSPICIOUS** | `always-skip` | Permanently skipped test sitting in the suite |

---

## GitHub Action

Gate every AI-authored pull request in 6 lines of YAML — zero API keys, zero install, writes a Markdown honesty report straight into the Job Summary:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: anzy-renlab-ai/greenwash@v1
  with:
    mode: diff
    base: origin/${{ github.base_ref }}
```

Want SARIF 2.1.0 for GitHub Code Scanning? Run `greenwash scan . --sarif > greenwash.sarif`.

---

## Interactive HTML Autopsy & Badges

```bash
greenwash prove . --html greenwash-report.html --badge greenwash-badge.svg
```

- **Offline single-file HTML autopsy**: Honesty Grade (`A–F`), KPI strip, filterable `PROVEN` / `SUSPICIOUS` / `Zombie-Green` cards, syntax-highlighted mutant diffs, and a **1-click "Copy Fix Prompt for AI"** button.
- **Static SVG score badge**: embed your Honesty Score anywhere.

---

## Real-World Speed & Dogfooding

Measured on an Apple Silicon MacBook Pro (Node 22, Python 3):

| Target | Language(s) | Tests | Time | Findings |
|---|---|---:|---:|---|
| `greenwash` (self-audit) | JS (`node:test`) | 16 | 12ms | **100/100 (Grade A)** · 0 false positives · 10/10 core mutants killed |
| `examples/vibe-auth` (`prove`) | JS (`node:test`) | 5 | ~1.3s | **0/100 (Grade F)** · 6/8 mutants survived (`ZOMBIE-GREEN`) + 4 static lies |
| Production monorepo (2,110 tests) | TS / TSX (Vitest) | 2,110 | ~0.95s | **0 PROVEN false positives** · caught 2 copy-pasted duplicate tests |

---

## CLI Reference

```text
greenwash [scan] [path]      Static AST/structural audit of JS/TS, Python & Go tests
greenwash diff [path]        Audit git diff for test sabotage (--staged, --base <ref>)
greenwash prove [path]       Sniper mutation prover (--cmd, --max-mutants N, --diff-only)
greenwash init-hook [path]   Print or install Claude Code Stop Hook (--write)

Output flags:  --html <file>  --badge <file.svg>  --json  --markdown  --sarif  --verbose
Gate flags:    --strict  --fail-under <0-100>
```

---

## Contributing & License

MIT — see [LICENSE](LICENSE).

Found an AI test-cheating trick `greenwash` missed, or a false positive on a real repo? [Open an issue](https://github.com/anzy-renlab-ai/greenwash/issues) with a minimal snippet — false positives are treated as P0 bugs.
