#!/usr/bin/env node
// Claude Code / Codex Stop Hook for greenwash.
// Automatically audits git diff before the coding agent is allowed to declare victory.
// Exit code 2 tells Claude Code to block stopping and feed stderr straight back to the agent!

import fs from 'node:fs';
import { auditDiff } from '../src/index.mjs';

function readStdinSync() {
  try {
    if (process.stdin.isTTY) return '';
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function main() {
  const raw = readStdinSync().trim();
  let hookInput = {};
  if (raw) {
    try {
      hookInput = JSON.parse(raw);
    } catch {
      hookInput = {};
    }
  }

  // Prevent infinite retry loops if Claude Code already re-entered Stop hook once
  if (hookInput.stop_hook_active === true) {
    process.exit(0);
  }

  const cwd = hookInput.cwd || process.cwd();
  const report = auditDiff(cwd);

  if (!report.ok) {
    // Not a git repo or git diff unavailable — never block legitimate work
    process.exit(0);
  }

  const proven = report.findings.filter((f) => f.tier === 'PROVEN');
  if (proven.length === 0) {
    process.exit(0);
  }

  const lines = [
    `[greenwash] BLOCKED: Detected ${proven.length} PROVEN fake-test or diff-sabotage violation(s) in your changes:`,
    '',
  ];
  for (const f of proven.slice(0, 12)) {
    lines.push(`  ✗ [${f.rule}] ${f.file}:${f.line} — ${f.message}`);
    if (f.snippet) {
      for (const s of f.snippet.split('\n').slice(0, 2)) {
        lines.push(`      ${s}`);
      }
    }
    lines.push(`      Fix: ${f.fix}`);
  }
  lines.push('');
  lines.push('Fix these tests with real behavioral assertions (do not skip, delete, weaken assertions, or mock the system under test), then re-run the test suite.');

  process.stderr.write(lines.join('\n') + '\n');
  process.exit(2);
}

main();
