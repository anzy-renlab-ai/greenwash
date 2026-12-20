// Python test analyzer bridge — runs bundled stdlib Python AST analyzer in a single batch
// for compiler-accurate analysis, with a pure-JS fallback if python3 is unavailable.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFinding } from '../rules.mjs';

const AST_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'python-ast.py');

function fallbackAnalyzePythonFile(relPath, absPath) {
  const src = fs.readFileSync(absPath, 'utf8');
  const lines = src.split('\n');
  const findings = [];
  let totalTests = 0;

  for (let i = 0; i < lines.length; i++) {
    const defMatch = lines[i].match(/^(\s*)(?:async\s+)?def\s+(test_\w+)\s*\(/);
    if (!defMatch) continue;
    totalTests++;
    const indent = defMatch[1].length;
    const name = defMatch[2];
    const bodyLines = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() && l.search(/\S/) <= indent) break;
      bodyLines.push(l);
    }
    const body = bodyLines.join('\n');
    if (/\bassert\s+True\b/.test(body)) {
      findings.push(makeFinding({ rule: 'tautology', file: relPath, line: i + 1, testName: name, message: `Tautological "assert True" in "${name}".`, snippet: lines[i].trim(), language: 'python' }));
    }
    if (!/\bassert\b|self\.assert|pytest\.raises|assert_called/.test(body)) {
      findings.push(makeFinding({ rule: 'zero-assert', file: relPath, line: i + 1, testName: name, message: `Test "${name}" executes with zero assertions.`, snippet: lines[i].trim(), language: 'python' }));
    }
  }
  return { totalTests, findings };
}

export function analyzePythonFiles(files) {
  if (!files || files.length === 0) return { totalTests: 0, findings: [] };

  const payload = JSON.stringify(files.map((f) => ({ relPath: f.relPath, absPath: f.absPath })));
  const proc = spawnSync('python3', [AST_SCRIPT], {
    input: payload,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
  });

  if (proc.status === 0 && proc.stdout) {
    try {
      const parsed = JSON.parse(proc.stdout);
      const normalizedFindings = (parsed.findings || []).map((f) => makeFinding(f));
      return {
        totalTests: parsed.totalTests || 0,
        findings: normalizedFindings,
      };
    } catch {
      // fall through to JS fallback
    }
  }

  let totalTests = 0;
  const findings = [];
  for (const f of files) {
    const res = fallbackAnalyzePythonFile(f.relPath, f.absPath);
    totalTests += res.totalTests;
    findings.push(...res.findings);
  }
  return { totalTests, findings };
}
