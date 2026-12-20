// Zero-dependency balanced lexer & static test-theater analyzer for Go (*_test.go).

import { makeFinding } from '../rules.mjs';

function maskGoSource(src) {
  const n = src.length;
  const out = new Array(n);
  let i = 0;
  const pushSpace = (idx) => {
    out[idx] = src[idx] === '\n' ? '\n' : ' ';
  };

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') pushSpace(i++);
      continue;
    }
    if (ch === '/' && next === '*') {
      pushSpace(i++);
      pushSpace(i++);
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) pushSpace(i++);
      if (i < n) {
        pushSpace(i++);
        pushSpace(i++);
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      out[i++] = q;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < n) {
          pushSpace(i++);
          pushSpace(i++);
        } else {
          pushSpace(i++);
        }
      }
      if (i < n) out[i++] = q;
      continue;
    }
    if (ch === '`') {
      out[i++] = '`';
      while (i < n && src[i] !== '`') pushSpace(i++);
      if (i < n) out[i++] = '`';
      continue;
    }
    out[i] = ch;
    i++;
  }
  return out.join('');
}

function lineNumberAt(src, index) {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i++) {
    if (src[i] === '\n') line++;
  }
  return line;
}

function findMatchingBrace(masked, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    if (masked[i] === '{') depth++;
    else if (masked[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const GO_ASSERT_RE = /\b(?:[a-zA-Z_]\w*\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)|(?:assert|require)\.[A-Z]\w*|cmp\.Diff|(?:assert|expect|verify|check|must)[A-Z]\w*)\s*\(/;
const GO_HOLLOW_CALL_RE = /\b(?:assert|require)\.(NotNil|Nil|NoError|NotEmpty)\s*\(/g;
const GO_STRONG_CALL_RE = /\b(?:[a-zA-Z_]\w*\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)|(?:assert|require)\.(?!NotNil|Nil|NoError|NotEmpty)[A-Z]\w*|cmp\.Diff)\s*\(/;

export function analyzeGoFile(relPath, src) {
  const findings = [];
  const masked = maskGoSource(src);
  const funcRe = /\bfunc\s+(Test[A-Za-z0-9_]*)\s*\([^)]*\*testing\.T[^)]*\)\s*\{/g;
  const seenBodies = new Map();
  let totalTests = 0;

  let m;
  while ((m = funcRe.exec(masked)) !== null) {
    const name = m[1];
    const openBrace = m.index + m[0].length - 1;
    const closeBrace = findMatchingBrace(masked, openBrace);
    if (closeBrace === -1) continue;

    totalTests++;
    const line = lineNumberAt(src, m.index);
    const bodyMasked = masked.slice(openBrace + 1, closeBrace);
    const bodyOrig = src.slice(openBrace + 1, closeBrace);

    // Unconditional skip at top of test
    if (/^\s*[a-zA-Z_]\w*\.Skip(?:Now|f)?\s*\(/.test(bodyMasked)) {
      findings.push(
        makeFinding({
          rule: 'always-skip',
          file: relPath,
          line,
          testName: name,
          message: `Test "${name}" immediately calls t.Skip() and never runs.`,
          snippet: bodyOrig.trim().split('\n')[0] || '',
          language: 'go',
        })
      );
      continue;
    }

    // Duplicate test check (preserve string literals, strip comments & whitespace)
    const normBody = bodyOrig
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, '');
    if (normBody.length >= 40) {
      if (seenBodies.has(normBody)) {
        const first = seenBodies.get(normBody);
        findings.push(
          makeFinding({
            rule: 'duplicate-test',
            file: relPath,
            line,
            testName: name,
            message: `Test "${name}" has the exact same body as "${first.name}" (line ${first.line}).`,
            snippet: bodyOrig.trim().split('\n').slice(0, 3).join('\n'),
            language: 'go',
          })
        );
      } else {
        seenBodies.set(normBody, { name, line });
      }
    }

    // Tautology checks: assert.True(t, true) / assert.Equal(t, x, x)
    const tautTrue = bodyOrig.match(/\b(?:assert|require)\.True\s*\([^,]+,\s*true\s*\)/);
    if (tautTrue) {
      findings.push(
        makeFinding({
          rule: 'tautology',
          file: relPath,
          line: lineNumberAt(src, openBrace + 1 + tautTrue.index),
          testName: name,
          message: `Tautological assertion in "${name}": ${tautTrue[0]}`,
          snippet: tautTrue[0],
          language: 'go',
        })
      );
    }

    const tautEq = bodyOrig.match(/\b(?:assert|require)\.Equal\s*\([^,]+,\s*([^,]+),\s*([^,)]+)\)/);
    if (tautEq && tautEq[1].trim() === tautEq[2].trim()) {
      findings.push(
        makeFinding({
          rule: 'tautology',
          file: relPath,
          line: lineNumberAt(src, openBrace + 1 + tautEq.index),
          testName: name,
          message: `Tautological Equal in "${name}": compares ${tautEq[1].trim()} to itself.`,
          snippet: tautEq[0],
          language: 'go',
        })
      );
    }

    if (!GO_ASSERT_RE.test(bodyMasked) && !/\b[a-zA-Z_]\w*\.Run\s*\(/.test(bodyMasked)) {
      findings.push(
        makeFinding({
          rule: 'zero-assert',
          file: relPath,
          line,
          testName: name,
          message: `Test "${name}" executes without calling t.Error/t.Fatal or any assert.`,
          snippet: bodyOrig.trim().split('\n').slice(0, 4).join('\n'),
          language: 'go',
        })
      );
      continue;
    }

    // Hollow-only testify assertions (only NotNil/NoError with zero value checks)
    const hollowMatches = [...bodyMasked.matchAll(GO_HOLLOW_CALL_RE)];
    if (hollowMatches.length > 0 && !GO_STRONG_CALL_RE.test(bodyMasked) && !/\b(?:assert|expect|verify|check|must)[A-Z]\w*\s*\(/.test(bodyMasked)) {
      findings.push(
        makeFinding({
          rule: 'hollow-assert',
          file: relPath,
          line,
          testName: name,
          message: `Test "${name}" only checks NotNil/NoError without asserting concrete output values.`,
          snippet: bodyOrig.trim().split('\n').slice(0, 3).join('\n'),
          language: 'go',
        })
      );
    }
  }

  return { totalTests, findings };
}
