// Sniper Mutation Prover — injects surgical, syntax-safe kill-shot mutations into an
// isolated temporary copy of the repo (NEVER touches the user's working tree!), runs
// the project's real test suite, and catches ZOMBIE-GREEN code where tests pass even
// when production logic is deliberately broken.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFinding } from './rules.mjs';
import { detectLanguage, isTestFile } from './scanner.mjs';

const SYMLINK_DIRS = new Set([
  'node_modules',
  '.venv',
  'venv',
  'env',
  'target',
  '.git',
  'vendor',
  '.next',
  '.turbo',
]);

const SKIP_COPY_DIRS = new Set([
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.cache',
  'coverage',
  '.greenwash-tmp',
]);

/**
 * Auto-detect a runnable test command for JS/TS, Python, or Go repositories.
 */
export function detectTestCommand(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const script = pkg?.scripts?.test;
      if (script && !/no test specified/i.test(script)) {
        return { cmd: 'npm test --silent', runner: 'npm' };
      }
    } catch {
      // ignore malformed package.json
    }
  }

  // Go project
  if (fs.existsSync(path.join(rootDir, 'go.mod'))) {
    return { cmd: 'go test ./...', runner: 'go' };
  }

  // Python project
  const hasPyFiles =
    fs.existsSync(path.join(rootDir, 'pyproject.toml')) ||
    fs.existsSync(path.join(rootDir, 'pytest.ini')) ||
    fs.existsSync(path.join(rootDir, 'setup.py')) ||
    fs.readdirSync(rootDir).some((f) => /^test_.*\.py$|_test\.py$/.test(f)) ||
    fs.existsSync(path.join(rootDir, 'tests'));

  if (hasPyFiles) {
    const hasPytest = spawnSync('pytest', ['--version'], { stdio: 'ignore' }).status === 0;
    if (hasPytest) return { cmd: 'pytest -q', runner: 'pytest' };
    return { cmd: 'python3 -m unittest discover -q', runner: 'unittest' };
  }

  // Bare node --test
  if (fs.existsSync(path.join(rootDir, 'test'))) {
    return { cmd: 'node --test', runner: 'node:test' };
  }

  return null;
}

/**
 * Generate surgical, syntax-safe single-line mutations for a source file.
 */
export function generateMutantsForSource(relPath, src, language) {
  const lines = src.split('\n');
  const mutants = [];
  let inBlockComment = false;
  let pyTripleDelim = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (language === 'js' || language === 'ts' || language === 'go') {
      if (inBlockComment) {
        if (trimmed.includes('*/')) inBlockComment = false;
        continue;
      }
      if (trimmed.startsWith('/*')) {
        if (!trimmed.includes('*/')) inBlockComment = true;
        continue;
      }
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('import ') || trimmed.startsWith('export type ') || trimmed.startsWith('interface ') || trimmed.startsWith('type ') || trimmed.startsWith('package ')) {
        continue;
      }
    } else if (language === 'python') {
      if (pyTripleDelim) {
        if (trimmed.includes(pyTripleDelim)) pyTripleDelim = null;
        continue;
      }
      if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
        const delim = trimmed.slice(0, 3);
        // Single-line docstring has opening and closing delimiter on same line
        if (trimmed.indexOf(delim, 3) === -1) pyTripleDelim = delim;
        continue;
      }
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('import ') || trimmed.startsWith('from ') || trimmed.startsWith('@')) {
        continue;
      }
    }

    const pushMutant = (op, mutatedLine) => {
      if (mutatedLine === line) return;
      mutants.push({
        file: relPath,
        line: i + 1,
        operator: op,
        language,
        originalLine: line,
        mutatedLine,
        apply(content) {
          const copy = content.split('\n');
          copy[i] = mutatedLine;
          return copy.join('\n');
        },
      });
    };

    // Operator 1: Flip boolean returns (`return true` <-> `return false`)
    if (language === 'js' || language === 'ts' || language === 'go') {
      if (/\breturn\s+true\b/.test(line)) {
        pushMutant('FLIP_BOOL', line.replace(/\breturn\s+true\b/, 'return false'));
        continue;
      }
      if (/\breturn\s+false\b/.test(line)) {
        pushMutant('FLIP_BOOL', line.replace(/\breturn\s+false\b/, 'return true'));
        continue;
      }
    } else if (language === 'python') {
      if (/\breturn\s+True\b/.test(line)) {
        pushMutant('FLIP_BOOL', line.replace(/\breturn\s+True\b/, 'return False'));
        continue;
      }
      if (/\breturn\s+False\b/.test(line)) {
        pushMutant('FLIP_BOOL', line.replace(/\breturn\s+False\b/, 'return True'));
        continue;
      }
    }

    // Operator 2: Negate `if` condition
    if (language === 'js' || language === 'ts') {
      const ifM = line.match(/^(\s*if\s*\()(.+)(\)\s*\{?\s*)$/);
      if (ifM && !ifM[2].includes('//')) {
        pushMutant('NEGATE_IF', `${ifM[1]}!(${ifM[2]})${ifM[3]}`);
        continue;
      }
    } else if (language === 'python') {
      const ifM = line.match(/^(\s*if\s+)([^#]+)(:\s*(?:#.*)?)$/);
      if (ifM && !/^\s*if\s+__name__\s*==/.test(line)) {
        pushMutant('NEGATE_IF', `${ifM[1]}not (${ifM[2].trim()})${ifM[3]}`);
        continue;
      }
    } else if (language === 'go') {
      const ifM = line.match(/^(\s*if\s+)([^{;]+)(\s*\{\s*)$/);
      if (ifM) {
        pushMutant('NEGATE_IF', `${ifM[1]}!(${ifM[2].trim()})${ifM[3]}`);
        continue;
      }
    }

    // Operator 3: Flip comparison / logical operator on non-if expression lines
    // Mask string literals first so operators inside prose strings (e.g. 'added || true') are never mutated.
    const lineNoStrings = line.replace(/'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|`(?:\\.|[^`])*`/g, (m) => ' '.repeat(m.length));
    const comparisons = [
      ['===', '!=='],
      ['!==', '==='],
      ['>=', '<'],
      ['<=', '>'],
      ['==', '!='],
      ['!=', '=='],
      ['&&', '||'],
      ['||', '&&'],
    ];
    let matchedOp = false;
    if (language !== 'python' && !trimmed.includes('=>') && !trimmed.startsWith('const ') && !trimmed.startsWith('let ')) {
      for (const [a, b] of comparisons) {
        const opPos = lineNoStrings.indexOf(` ${a} `);
        if (opPos !== -1) {
          pushMutant('FLIP_OP', line.slice(0, opPos) + ` ${b} ` + line.slice(opPos + a.length + 2));
          matchedOp = true;
          break;
        }
      }
    } else if (language === 'python') {
      for (const [a, b] of [
        ['==', '!='],
        ['!=', '=='],
        ['>=', '<'],
        ['<=', '>'],
        [' and ', ' or '],
        [' or ', ' and '],
        [' is None', ' is not None'],
        [' is not None', ' is None'],
      ]) {
        const opPos = lineNoStrings.indexOf(a);
        if (opPos !== -1) {
          pushMutant('FLIP_OP', line.slice(0, opPos) + b + line.slice(opPos + a.length));
          matchedOp = true;
          break;
        }
      }
    }
    if (matchedOp) continue;

    // Operator 4: Sabotage single-line value return (replace return expression with null / None)
    if (language === 'js' || language === 'ts') {
      const retM = line.match(/^(\s*return\s+)([^;{}\n]+?)(;?\s*)$/);
      if (retM) {
        const expr = retM[2].trim();
        if (
          expr &&
          !/^(?:null|undefined|false|0|''|""|\[\]|\{\})$/.test(expr) &&
          !expr.endsWith('(') &&
          !expr.endsWith('[') &&
          !expr.endsWith('{') &&
          !expr.endsWith(',') &&
          !expr.endsWith('+') &&
          !expr.endsWith('?') &&
          !expr.endsWith(':') &&
          (expr.split('(').length === expr.split(')').length) &&
          (expr.split('[').length === expr.split(']').length)
        ) {
          pushMutant('SABOTAGE_RETURN', `${retM[1]}null${retM[3]}`);
        }
      }
    } else if (language === 'python') {
      const retM = line.match(/^(\s*return\s+)([^#\n]+?)(\s*(?:#.*)?)$/);
      if (retM) {
        const expr = retM[2].trim();
        if (
          expr &&
          !/^(?:None|False|0|''|""|\[\]|\{\})$/.test(expr) &&
          !expr.endsWith('(') &&
          !expr.endsWith('[') &&
          !expr.endsWith('{') &&
          !expr.endsWith('\\') &&
          (expr.split('(').length === expr.split(')').length) &&
          (expr.split('[').length === expr.split(']').length)
        ) {
          pushMutant('SABOTAGE_RETURN', `${retM[1]}None${retM[3]}`);
        }
      }
    }
  }

  return mutants;
}

/**
 * Copy repo into an isolated temp directory, symlinking heavy dependency directories
 * (node_modules, .venv, target, .git) for instant setup without ever mutating originals.
 */
function createSandbox(rootDir) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'greenwash-prove-'));

  function copyRecursive(srcDir, dstDir) {
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const ent of entries) {
      const srcPath = path.join(srcDir, ent.name);
      const dstPath = path.join(dstDir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_COPY_DIRS.has(ent.name)) continue;
        if (SYMLINK_DIRS.has(ent.name)) {
          fs.symlinkSync(srcPath, dstPath, 'dir');
          continue;
        }
        fs.mkdirSync(dstPath, { recursive: true });
        copyRecursive(srcPath, dstPath);
      } else if (ent.isSymbolicLink()) {
        try {
          const target = fs.readlinkSync(srcPath);
          fs.symlinkSync(target, dstPath);
        } catch {
          // skip broken symlinks
        }
      } else if (ent.isFile()) {
        fs.copyFileSync(srcPath, dstPath);
      }
    }
  }

  copyRecursive(rootDir, tmpDir);
  return tmpDir;
}

function runCommandInSandbox(cmd, cwd, timeoutMs) {
  const start = Date.now();
  // Strip parent test-runner env markers so nested `node --test` / jest / vitest / pytest
  // runs as a true standalone process and accurately propagates non-zero exit codes.
  const cleanEnv = { ...process.env, CI: 'true', FORCE_COLOR: '0' };
  delete cleanEnv.NODE_TEST_CONTEXT;
  delete cleanEnv.VITEST;
  delete cleanEnv.JEST_WORKER_ID;
  delete cleanEnv.PYTEST_CURRENT_TEST;
  const proc = spawnSync(cmd, {
    cwd,
    shell: true,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    env: cleanEnv,
  });
  return {
    status: proc.status,
    timedOut: proc.error?.code === 'ETIMEDOUT' || proc.signal === 'SIGTERM',
    durationMs: Date.now() - start,
    output: ((proc.stdout || '') + '\n' + (proc.stderr || '')).trim(),
  };
}

/**
 * Evenly sample up to `maxMutants` mutants across files so a single large file
 * doesn't hog the entire budget.
 */
function selectMutants(perFileMutants, maxMutants) {
  const queues = perFileMutants.filter((q) => q.length > 0).map((q) => [...q]);
  const selected = [];
  let idx = 0;
  while (selected.length < maxMutants && queues.length > 0) {
    const q = queues[idx % queues.length];
    selected.push(q.shift());
    if (q.length === 0) {
      queues.splice(idx % queues.length, 1);
    } else {
      idx++;
    }
  }
  return selected;
}

export function proveMutations(rootDir, options = {}) {
  const absRoot = path.resolve(rootDir);
  const maxMutants = options.maxMutants ?? 16;
  const detected = options.cmd ? { cmd: options.cmd, runner: 'custom' } : detectTestCommand(absRoot);

  if (!detected) {
    return {
      ok: false,
      error: 'Could not auto-detect a test command. Pass --cmd "<your test command>".',
      findings: [],
      mutants: [],
      stats: { mutantsRun: 0, mutantsKilled: 0, mutantsSurvived: 0, mutantsTimedOut: 0, mutationKillRate: null },
    };
  }

  // Determine target source files
  let targetFiles = options.sourceFiles || [];
  if (options.changedFiles && options.changedFiles.length > 0) {
    const changedSet = new Set(options.changedFiles);
    const filtered = targetFiles.filter((f) => changedSet.has(f.relPath));
    if (filtered.length > 0) targetFiles = filtered;
  }

  const perFile = [];
  for (const f of targetFiles) {
    if (isTestFile(f.relPath)) continue;
    const lang = f.language || detectLanguage(f.absPath);
    if (!lang) continue;
    let src;
    try {
      src = fs.readFileSync(f.absPath, 'utf8');
    } catch {
      continue;
    }
    const list = generateMutantsForSource(f.relPath, src, lang);
    if (list.length > 0) perFile.push(list);
  }

  const selected = selectMutants(perFile, maxMutants);
  if (selected.length === 0) {
    return {
      ok: true,
      cmd: detected.cmd,
      baselineMs: 0,
      findings: [],
      mutants: [],
      stats: { mutantsRun: 0, mutantsKilled: 0, mutantsSurvived: 0, mutantsTimedOut: 0, mutationKillRate: null },
    };
  }

  const sandboxDir = createSandbox(absRoot);
  const cleanup = () => {
    try {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  };
  const onSig = () => {
    cleanup();
    process.exit(130);
  };
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);

  try {
    // 1. Baseline check
    const baseline = runCommandInSandbox(detected.cmd, sandboxDir, options.baselineTimeoutMs ?? 60_000);
    if (baseline.status !== 0) {
      return {
        ok: false,
        cmd: detected.cmd,
        error: `Baseline test command "${detected.cmd}" failed (exit ${baseline.status}). Fix failing tests before running mutation proving.`,
        baselineOutput: baseline.output.slice(0, 800),
        findings: [],
        mutants: [],
        stats: { mutantsRun: 0, mutantsKilled: 0, mutantsSurvived: 0, mutantsTimedOut: 0, mutationKillRate: null },
      };
    }

    const mutantTimeout = options.mutantTimeoutMs ?? Math.max(8_000, baseline.durationMs * 4);
    const findings = [];
    const results = [];
    let killed = 0;
    let survived = 0;
    let timedOut = 0;

    for (const mut of selected) {
      const targetPath = path.join(sandboxDir, mut.file);
      const originalContent = fs.readFileSync(targetPath, 'utf8');
      const mutatedContent = mut.apply(originalContent);

      fs.writeFileSync(targetPath, mutatedContent, 'utf8');
      const run = runCommandInSandbox(detected.cmd, sandboxDir, mutantTimeout);
      fs.writeFileSync(targetPath, originalContent, 'utf8');

      let outcome;
      if (run.timedOut) {
        outcome = 'TIMEOUT';
        timedOut++;
        killed++;
      } else if (run.status !== 0) {
        outcome = 'KILLED';
        killed++;
      } else {
        outcome = 'SURVIVED';
        survived++;
        const diffSnippet = `- ${mut.originalLine.trim()}\n+ ${mut.mutatedLine.trim()}`;
        findings.push(
          makeFinding({
            rule: 'zombie-green',
            file: mut.file,
            line: mut.line,
            testName: `(${mut.operator})`,
            message: `Sabotaged line ${mut.line} (${mut.operator}) and "${detected.cmd}" STILL PASSED.`,
            snippet: diffSnippet,
            language: mut.language,
          })
        );
      }

      results.push({
        file: mut.file,
        line: mut.line,
        operator: mut.operator,
        outcome,
        durationMs: run.durationMs,
        originalLine: mut.originalLine.trim(),
        mutatedLine: mut.mutatedLine.trim(),
      });
    }

    const total = results.length;
    const killRate = total > 0 ? Math.round((killed / total) * 100) : null;

    return {
      ok: true,
      cmd: detected.cmd,
      baselineMs: baseline.durationMs,
      findings,
      mutants: results,
      stats: {
        mutantsRun: total,
        mutantsKilled: killed,
        mutantsSurvived: survived,
        mutantsTimedOut: timedOut,
        mutationKillRate: killRate,
      },
    };
  } finally {
    process.removeListener('SIGINT', onSig);
    process.removeListener('SIGTERM', onSig);
    cleanup();
  }
}
