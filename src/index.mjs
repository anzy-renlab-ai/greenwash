// Public orchestration API for greenwash.

import fs from 'node:fs';
import path from 'node:path';
import { computeScore, RULES } from './rules.mjs';
import { collectFiles } from './scanner.mjs';
import { analyzeJsTsFile } from './analyzers/js-ts.mjs';
import { analyzePythonFiles } from './analyzers/python.mjs';
import { analyzeGoFile } from './analyzers/go.mjs';
import { analyzeSourceCheats } from './analyzers/source-cheat.mjs';
import { analyzeUnifiedDiff, getGitDiff } from './diff-audit.mjs';
import { proveMutations } from './mutator.mjs';

export const VERSION = '1.0.0';
export { RULES, computeScore };

export function scanRepo(targetPath = '.', options = {}) {
  const start = Date.now();
  const { rootDir, testFiles, sourceFiles } = collectFiles(targetPath, options);
  const findings = [];
  let totalTests = 0;

  const pyTestFiles = [];

  for (const tf of testFiles) {
    if (tf.language === 'python') {
      pyTestFiles.push(tf);
      continue;
    }
    let src;
    try {
      src = fs.readFileSync(tf.absPath, 'utf8');
    } catch {
      continue;
    }
    if (tf.language === 'js' || tf.language === 'ts') {
      const res = analyzeJsTsFile(tf.relPath, src, tf.language);
      totalTests += res.totalTests;
      findings.push(...res.findings);
    } else if (tf.language === 'go') {
      const res = analyzeGoFile(tf.relPath, src);
      totalTests += res.totalTests;
      findings.push(...res.findings);
    }
  }

  if (pyTestFiles.length > 0) {
    const pyRes = analyzePythonFiles(pyTestFiles);
    totalTests += pyRes.totalTests;
    findings.push(...pyRes.findings);
  }

  // Scan production source files for test-environment cheating
  for (const sf of sourceFiles) {
    let src;
    try {
      src = fs.readFileSync(sf.absPath, 'utf8');
    } catch {
      continue;
    }
    findings.push(...analyzeSourceCheats(sf.relPath, src, sf.language));
  }

  const provenFindings = findings.filter((f) => f.tier === 'PROVEN').length;
  const suspiciousFindings = findings.filter((f) => f.tier === 'SUSPICIOUS').length;
  const affectedTests = new Set(findings.filter((f) => f.testName && !f.testName.startsWith('(')).map((f) => `${f.file}::${f.testName}`)).size;
  const { score, grade } = computeScore({ findings, totalTests });

  return {
    version: VERSION,
    root: rootDir,
    mode: 'scan',
    durationMs: Date.now() - start,
    stats: {
      filesScanned: testFiles.length + sourceFiles.length,
      testFiles: testFiles.length,
      sourceFiles: sourceFiles.length,
      totalTests,
      suspiciousTests: affectedTests,
      provenFindings,
      suspiciousFindings,
      mutantsRun: 0,
      mutantsKilled: 0,
      mutantsSurvived: 0,
      mutantsTimedOut: 0,
      mutationKillRate: null,
    },
    score,
    grade,
    findings,
    mutants: [],
  };
}

export function auditDiff(targetPath = '.', options = {}) {
  const start = Date.now();
  const rootDir = path.resolve(targetPath);
  const diffRes = options.diffText != null ? { ok: true, diffText: options.diffText } : getGitDiff(rootDir, options);

  if (!diffRes.ok) {
    return {
      ok: false,
      error: diffRes.error,
      version: VERSION,
      root: rootDir,
      mode: 'diff',
      durationMs: Date.now() - start,
      stats: { filesScanned: 0, testFiles: 0, sourceFiles: 0, totalTests: 0, suspiciousTests: 0, provenFindings: 0, suspiciousFindings: 0, mutantsRun: 0, mutantsKilled: 0, mutantsSurvived: 0, mutantsTimedOut: 0, mutationKillRate: null },
      score: 100,
      grade: 'A',
      findings: [],
      mutants: [],
    };
  }

  const diffAnalysis = analyzeUnifiedDiff(diffRes.diffText);
  const findings = [...diffAnalysis.findings];

  // Also run static analyzer on any modified test files that still exist on disk
  let totalTests = 0;
  let scannedFiles = 0;
  const changedPyTests = [];

  for (const rel of diffAnalysis.filesChanged) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    const { testFiles, sourceFiles } = collectFiles(abs, { includeFixtures: options.includeFixtures });
    for (const tf of testFiles) {
      scannedFiles++;
      if (tf.language === 'python') {
        changedPyTests.push({ ...tf, relPath: rel });
      } else {
        const src = fs.readFileSync(tf.absPath, 'utf8');
        const res = tf.language === 'go' ? analyzeGoFile(rel, src) : analyzeJsTsFile(rel, src, tf.language);
        totalTests += res.totalTests;
        findings.push(...res.findings);
      }
    }
    for (const sf of sourceFiles) {
      scannedFiles++;
      const src = fs.readFileSync(sf.absPath, 'utf8');
      findings.push(...analyzeSourceCheats(rel, src, sf.language));
    }
  }

  if (changedPyTests.length > 0) {
    const pyRes = analyzePythonFiles(changedPyTests);
    totalTests += pyRes.totalTests;
    findings.push(...pyRes.findings);
  }

  const provenFindings = findings.filter((f) => f.tier === 'PROVEN').length;
  const suspiciousFindings = findings.filter((f) => f.tier === 'SUSPICIOUS').length;
  const { score, grade } = computeScore({ findings, totalTests });

  return {
    ok: true,
    version: VERSION,
    root: rootDir,
    mode: 'diff',
    durationMs: Date.now() - start,
    filesChanged: diffAnalysis.filesChanged,
    stats: {
      filesScanned: scannedFiles || diffAnalysis.filesChanged.length,
      testFiles: changedPyTests.length,
      sourceFiles: 0,
      totalTests,
      suspiciousTests: new Set(findings.filter((f) => f.testName && !f.testName.startsWith('(')).map((f) => `${f.file}::${f.testName}`)).size,
      provenFindings,
      suspiciousFindings,
      mutantsRun: 0,
      mutantsKilled: 0,
      mutantsSurvived: 0,
      mutantsTimedOut: 0,
      mutationKillRate: null,
    },
    score,
    grade,
    findings,
    mutants: [],
  };
}

export function runProve(targetPath = '.', options = {}) {
  const start = Date.now();
  const baseReport = scanRepo(targetPath, options);
  const { rootDir, sourceFiles } = collectFiles(targetPath, options);

  let changedFiles = null;
  if (options.diffOnly) {
    const gd = getGitDiff(rootDir, options);
    if (gd.ok && gd.diffText) {
      changedFiles = analyzeUnifiedDiff(gd.diffText).filesChanged;
    }
  }
  if (options.files && options.files.length > 0) {
    changedFiles = options.files;
  }

  const mutRes = proveMutations(rootDir, {
    sourceFiles,
    changedFiles,
    cmd: options.cmd,
    maxMutants: options.maxMutants ?? 16,
    baselineTimeoutMs: options.baselineTimeoutMs,
    mutantTimeoutMs: options.mutantTimeoutMs,
  });

  if (!mutRes.ok) {
    return {
      ...baseReport,
      ok: false,
      mode: 'prove',
      error: mutRes.error,
      baselineOutput: mutRes.baselineOutput,
      durationMs: Date.now() - start,
    };
  }

  const findings = [...mutRes.findings, ...baseReport.findings];
  const provenFindings = findings.filter((f) => f.tier === 'PROVEN').length;
  const suspiciousFindings = findings.filter((f) => f.tier === 'SUSPICIOUS').length;
  const { score, grade } = computeScore({
    findings,
    totalTests: baseReport.stats.totalTests,
    mutantsRun: mutRes.stats.mutantsRun,
    mutantsKilled: mutRes.stats.mutantsKilled,
  });

  return {
    ...baseReport,
    ok: true,
    mode: 'prove',
    cmd: mutRes.cmd,
    baselineMs: mutRes.baselineMs,
    durationMs: Date.now() - start,
    stats: {
      ...baseReport.stats,
      provenFindings,
      suspiciousFindings,
      ...mutRes.stats,
    },
    score,
    grade,
    findings,
    mutants: mutRes.mutants,
  };
}
