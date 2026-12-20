// Fast repository file walker & language classifier (zero dependencies).
// Respects common ignore directories and .gitignore top-level patterns.

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  'coverage',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.cache',
  '.turbo',
  '.vercel',
  '.greenwash-tmp',
  'examples',
]);

const JS_TS_EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx']);
const PY_EXTS = new Set(['.py']);
const GO_EXTS = new Set(['.go']);

export function detectLanguage(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.ts' || ext === '.mts' || ext === '.cts' || ext === '.tsx') return 'ts';
  if (JS_TS_EXTS.has(ext)) return 'js';
  if (PY_EXTS.has(ext)) return 'python';
  if (GO_EXTS.has(ext)) return 'go';
  return null;
}

export function isTestFile(relPath) {
  const normalized = relPath.split(path.sep).join('/');
  const base = path.basename(normalized).toLowerCase();
  const dirParts = normalized.toLowerCase().split('/').slice(0, -1);

  if (base.endsWith('.d.ts')) return false;
  // Skip fixture/testdata files that intentionally hold bad code samples.
  if (dirParts.some(p => p === 'fixtures' || p === '__fixtures__' || p === 'testdata')) {
    return false;
  }

  // Go tests
  if (base.endsWith('_test.go')) return true;

  // Python tests
  if (base.endsWith('.py')) {
    if (base.startsWith('test_') || base.endsWith('_test.py')) return true;
    if (dirParts.some(p => p === 'tests' || p === 'test') && base !== '__init__.py' && base !== 'conftest.py') {
      return true;
    }
    return false;
  }

  // JS/TS tests
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(base)) return true;
  if (/^test[-_].*\.[cm]?[jt]sx?$/.test(base)) return true;
  if (dirParts.some(p => p === '__tests__') && JS_TS_EXTS.has(path.extname(base))) return true;

  return false;
}

export function isFixturePath(relPath) {
  const parts = relPath.split(path.sep).join('/').toLowerCase().split('/');
  return parts.some(p => p === 'fixtures' || p === '__fixtures__' || p === 'testdata');
}

function loadSimpleGitignore(rootDir) {
  const giPath = path.join(rootDir, '.gitignore');
  const ignoredNames = new Set();
  if (!fs.existsSync(giPath)) return ignoredNames;
  try {
    const content = fs.readFileSync(giPath, 'utf8');
    for (const raw of content.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith('!')) continue;
      if (line.includes('*') || line.includes('?')) continue;
      const cleaned = line.replace(/^\/+|\/+$/g, '');
      if (cleaned && !cleaned.includes('/')) {
        ignoredNames.add(cleaned);
      }
    }
  } catch {
    // ignore unreadable .gitignore
  }
  return ignoredNames;
}

export function collectFiles(targetPath, options = {}) {
  const absTarget = path.resolve(targetPath);
  const stat = fs.statSync(absTarget);
  const maxFileBytes = options.maxFileBytes || 512 * 1024;
  const includeFixtures = Boolean(options.includeFixtures);

  if (stat.isFile()) {
    const rootDir = path.dirname(absTarget);
    const rel = path.basename(absTarget);
    const language = detectLanguage(absTarget);
    if (!language) return { rootDir, testFiles: [], sourceFiles: [] };
    const entry = { absPath: absTarget, relPath: rel, language };
    const asTest = options.forceTest || isTestFile(rel);
    return {
      rootDir,
      testFiles: asTest ? [entry] : [],
      sourceFiles: asTest ? [] : [entry],
    };
  }

  const rootDir = absTarget;
  const gitignoreNames = loadSimpleGitignore(rootDir);
  const testFiles = [];
  const sourceFiles = [];

  function walk(currentDir) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const name = ent.name;
      if (ent.isDirectory()) {
        if (DEFAULT_IGNORED_DIRS.has(name) || gitignoreNames.has(name)) continue;
        if (!includeFixtures && (name === 'fixtures' || name === '__fixtures__' || name === 'testdata')) continue;
        walk(path.join(currentDir, name));
        continue;
      }
      if (!ent.isFile()) continue;
      const absPath = path.join(currentDir, name);
      const language = detectLanguage(absPath);
      if (!language) continue;
      try {
        if (fs.statSync(absPath).size > maxFileBytes) continue;
      } catch {
        continue;
      }
      const relPath = path.relative(rootDir, absPath).split(path.sep).join('/');
      if (!includeFixtures && isFixturePath(relPath)) continue;
      const item = { absPath, relPath, language };
      if (isTestFile(relPath)) {
        testFiles.push(item);
      } else {
        sourceFiles.push(item);
      }
    }
  }

  walk(rootDir);
  return { rootDir, testFiles, sourceFiles };
}
