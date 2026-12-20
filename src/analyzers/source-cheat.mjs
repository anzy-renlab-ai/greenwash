// Production source-code cheating detector.
// Flags blatant test-environment branching in non-test source files that returns canned values
// while stripping comments first and ignoring config/logger/bootstrap files.

import { makeFinding } from '../rules.mjs';

const EXEMPT_FILE_RE = /(?:^|\/)(?:config|settings|env|logger|logging|telemetry|setup|bootstrap|conftest|jest\.config|vitest\.config)\b/i;

function stripCommentsPreserveLines(src, language) {
  if (language === 'python') {
    return src.replace(/(^|\s)#[^\n]*/g, (m, pre) => pre + ' '.repeat(m.length - pre.length));
  }
  // JS / TS / Go: strip // line comments and /* */ block comments while preserving quotes & newlines
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      out += ch;
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i] + src[i + 1];
          i += 2;
        } else {
          out += src[i++];
        }
      }
      if (i < n) out += src[i++];
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

const ENV_CHEAT_PATTERNS = [
  {
    lang: new Set(['js', 'ts']),
    re: /if\s*\(\s*(?:process\.env\.(?:NODE_ENV|VITEST|JEST_WORKER_ID)|import\.meta\.env\.MODE)\s*(?:===|==)\s*['"`]test['"`]\s*\)\s*(?:\{\s*)?return\b[^\n]{0,120}/g,
  },
  {
    lang: new Set(['js', 'ts']),
    re: /if\s*\(\s*process\.env\.(?:VITEST|JEST_WORKER_ID|PYTEST_CURRENT_TEST)\s*\)\s*(?:\{\s*)?return\b[^\n]{0,120}/g,
  },
  {
    lang: new Set(['python']),
    re: /if\s+(?:os\.environ\.get\(\s*['"](?:PYTEST_CURRENT_TEST|TESTING)['"]\s*\)|['"]pytest['"]\s+in\s+sys\.modules)\s*:\s*\n\s+return\b[^\n]{0,120}/g,
  },
];

function lineNumberAt(src, index) {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i++) {
    if (src[i] === '\n') line++;
  }
  return line;
}

export function analyzeSourceCheats(relPath, src, language) {
  if (EXEMPT_FILE_RE.test(relPath)) return [];
  const cleaned = stripCommentsPreserveLines(src, language);
  const findings = [];
  for (const pat of ENV_CHEAT_PATTERNS) {
    if (!pat.lang.has(language)) continue;
    pat.re.lastIndex = 0;
    let m;
    while ((m = pat.re.exec(cleaned)) !== null) {
      findings.push(
        makeFinding({
          rule: 'env-cheat',
          file: relPath,
          line: lineNumberAt(src, m.index),
          testName: '(production code)',
          message: `Production code checks test environment and returns a special-cased value.`,
          snippet: m[0].trim().replace(/\s+/g, ' ').slice(0, 140),
          language,
        })
      );
    }
  }
  return findings;
}
