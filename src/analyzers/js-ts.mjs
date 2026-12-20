// Zero-dependency balanced lexer & static test-theater analyzer for JS / TS / JSX / TSX.
// Strips comments, strings, and template literal text before structural inspection so
// comments/strings never trigger false positives or break brace matching.

import { makeFinding } from '../rules.mjs';

/**
 * Produce a same-length code mask where comments and string/template contents
 * are replaced with spaces (preserving newlines for exact 1-indexed line mapping).
 */
export function maskJsSource(src) {
  const n = src.length;
  const out = new Array(n);
  let i = 0;
  let lastSig = ''; // last significant non-whitespace char for regex disambiguation

  const pushSpace = (idx) => {
    out[idx] = src[idx] === '\n' ? '\n' : ' ';
  };

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        pushSpace(i++);
      }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      pushSpace(i++);
      pushSpace(i++);
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        pushSpace(i++);
      }
      if (i < n) {
        pushSpace(i++);
        pushSpace(i++);
      }
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out[i++] = quote;
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < n) {
          pushSpace(i++);
          pushSpace(i++);
        } else {
          pushSpace(i++);
        }
      }
      if (i < n) out[i++] = quote;
      lastSig = quote;
      continue;
    }

    // Template literal (preserve ${ ... } expressions, mask raw template text)
    if (ch === '`') {
      out[i++] = '`';
      let depth = 0;
      while (i < n) {
        if (depth === 0) {
          if (src[i] === '\\' && i + 1 < n) {
            pushSpace(i++);
            pushSpace(i++);
            continue;
          }
          if (src[i] === '`') {
            out[i++] = '`';
            break;
          }
          if (src[i] === '$' && src[i + 1] === '{') {
            out[i++] = '$';
            out[i++] = '{';
            depth = 1;
            continue;
          }
          pushSpace(i++);
        } else {
          // Inside ${ ... } — keep code characters, handle nested strings/braces cleanly
          const c = src[i];
          if (c === "'" || c === '"') {
            const q = c;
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
          if (c === '{') depth++;
          else if (c === '}') depth--;
          out[i++] = c;
        }
      }
      lastSig = '`';
      continue;
    }

    // Regex literal heuristic: `/` after operator/punctuation or return/case/typeof/in/of
    if (ch === '/' && next !== '/' && next !== '*') {
      const prevWordMatch = src.slice(Math.max(0, i - 16), i).match(/\b(return|case|throw|in|of|typeof|void|delete|yield|await)\s*$/);
      const regexAllowed = !lastSig || '([{:;,=!?&|+-*%^~<>'.includes(lastSig) || Boolean(prevWordMatch);
      if (regexAllowed) {
        let j = i + 1;
        let inClass = false;
        let closed = false;
        while (j < n && src[j] !== '\n') {
          if (src[j] === '\\') {
            j += 2;
            continue;
          }
          if (src[j] === '[') inClass = true;
          else if (src[j] === ']') inClass = false;
          else if (src[j] === '/' && !inClass) {
            closed = true;
            break;
          }
          j++;
        }
        if (closed) {
          out[i++] = '/';
          while (i < j) pushSpace(i++);
          out[i++] = '/';
          while (i < n && /[a-z]/i.test(src[i])) {
            out[i] = src[i];
            i++;
          }
          lastSig = '/';
          continue;
        }
      }
    }

    out[i] = ch;
    if (!/\s/.test(ch)) lastSig = ch;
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

function findMatchingDelim(masked, openIdx, openCh, closeCh) {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    if (masked[i] === openCh) depth++;
    else if (masked[i] === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Extract test blocks from a JS/TS test file.
 * Supports Jest, Vitest, Mocha, Node's node:test, Bun test, AVA, and Deno.test.
 */
export function extractJsTests(src, masked) {
  const tests = [];
  // Matches: it(, test(, it.only(, test.skip(, it.skip(, xit(, xtest(, Deno.test(
  // Avoids matching method calls like foo.test(regex) — only bare test/it/xit/xtest or Deno.test
  const callRe = /(?:^|[^\w$.])((?:Deno\.)?(?:it|test|xit|xtest)(?:\.(?:only|skip|concurrent|sequential|fails))?)\s*\(/gm;

  let m;
  while ((m = callRe.exec(masked)) !== null) {
    const callee = m[1];
    const calleeOffset = m.index + m[0].indexOf(callee);
    const openParen = m.index + m[0].length - 1;
    const closeParen = findMatchingDelim(masked, openParen, '(', ')');
    if (closeParen === -1) continue;

    // Exclude RegExp.prototype.test or custom obj.test (already excluded by [^\w$.], double-check)
    const beforeChar = calleeOffset > 0 ? masked[calleeOffset - 1] : '';
    if (beforeChar === '.' && !callee.startsWith('Deno.')) continue;

    // Exclude `test.each(...)` outer call — the inner call has the real callback
    const argsMasked = masked.slice(openParen + 1, closeParen);
    const argsOrig = src.slice(openParen + 1, closeParen);

    // Find callback body `{ ... }` or expression arrow `() => expr`
    // Locate top-level comma separating test name from callback (or object for Deno.test)
    let nameStr = '';
    const firstStr = argsOrig.match(/^\s*(['"`])((?:\\.|(?!\1).)*)\1/);
    if (firstStr) {
      nameStr = firstStr[2];
    } else if (callee === 'Deno.test') {
      const denoName = argsOrig.match(/name\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/);
      nameStr = denoName ? denoName[2] : 'Deno.test';
    } else {
      // Likely not a test registration (e.g. a function named test(x)) unless second arg is a function
      if (!/=>|\bfunction\b/.test(argsMasked)) continue;
      nameStr = '(dynamic test)';
    }

    // Find callback function body inside argsMasked
    const fnMatch = argsMasked.match(/(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{|\bfunction\b[^{]*\{/);
    let bodyStart = -1;
    let bodyEnd = -1;
    let isExpressionArrow = false;

    if (fnMatch) {
      const relBrace = fnMatch.index + fnMatch[0].lastIndexOf('{');
      bodyStart = openParen + 1 + relBrace;
      bodyEnd = findMatchingDelim(masked, bodyStart, '{', '}');
    } else {
      const exprArrow = argsMasked.match(/(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*/);
      if (exprArrow) {
        isExpressionArrow = true;
        bodyStart = openParen + 1 + exprArrow.index + exprArrow[0].length;
        bodyEnd = closeParen;
      }
    }

    if (bodyStart === -1 || bodyEnd === -1) continue;

    const skipped = callee.endsWith('.skip') || callee === 'xit' || callee === 'xtest';
    const bodyMasked = isExpressionArrow
      ? masked.slice(bodyStart, bodyEnd)
      : masked.slice(bodyStart + 1, bodyEnd);
    const bodyOrig = isExpressionArrow
      ? src.slice(bodyStart, bodyEnd)
      : src.slice(bodyStart + 1, bodyEnd);

    // Avoid counting a suite callback if nested tests appear inside it (e.g. node:test subtests),
    // while ignoring method calls like re.test(...)!
    const hasNestedSubtests = /(?:^|[^\w$.])(?:t\.test|it|test)\s*\(/.test(bodyMasked);

    tests.push({
      callee,
      name: nameStr,
      line: lineNumberAt(src, calleeOffset),
      skipped,
      bodyMasked,
      bodyOrig,
      bodyStartOffset: isExpressionArrow ? bodyStart : bodyStart + 1,
      hasNestedSubtests,
    });
  }

  return tests;
}

const ASSERTION_SIGNAL_RE = new RegExp(
  [
    '\\bexpect\\s*\\(',
    '\\bexpectTypeOf\\s*(?:<|\\()',
    '\\bassert\\s*(?:\\(|\\.)',
    '\\bassert[A-Z][A-Za-z0-9_]*\\s*\\(',
    '\\b(?:verify|check|must|ensure|validate|expect)[A-Z][A-Za-z0-9_]*\\s*\\(',
    '\\b(?:should|must)\\s*\\.',
    '\\.should\\b',
    '\\bt\\.(?:is|not|deepEqual|notDeepEqual|true|false|truthy|falsy|throws|throwsAsync|notThrows|pass|fail|regex|like|snapshot|assert)\\s*\\(',
    '\\bctx\\.assert\\b',
    '\\bchai\\.',
  ].join('|')
);

const HOLLOW_EXPECT_RE = /^(?:toBeDefined|toBeTruthy|not\.toBeNull|not\.toBeUndefined|not\.toThrow|toBeInstanceOf|toBeTypeOf)$/;
const MOCK_EXPECT_RE = /^(?:toHaveBeenCalled|toHaveBeenCalledTimes|toHaveReturned|toHaveReturnedTimes)$/;

function splitBalancedTopLevel(str) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function normalizeExpr(s) {
  return s.replace(/\s+/g, ' ').trim();
}

function inspectExpectAndAssertCalls(bodyOrig, bodyMasked, baseOffset, fullSrc) {
  const assertions = [];
  const tautologies = [];

  // 1. expect(actual).[not.|resolves.|rejects.]matcher(expected)
  const expectRe = /\bexpect\s*\(/g;
  let m;
  while ((m = expectRe.exec(bodyMasked)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findMatchingDelim(bodyMasked, openIdx, '(', ')');
    if (closeIdx === -1) continue;

    const actualOrig = normalizeExpr(bodyOrig.slice(openIdx + 1, closeIdx));
    const afterMasked = bodyMasked.slice(closeIdx + 1);
    const afterOrig = bodyOrig.slice(closeIdx + 1);

    // Match optional modifiers (.not, .resolves, .rejects) + matcher name
    const chainMatch = afterMasked.match(/^\s*((?:\.(?:not|resolves|rejects))*)\.([A-Za-z_$][\w$]*)\s*\(/);
    if (!chainMatch) {
      assertions.push({ kind: 'other', matcher: 'expect', line: lineNumberAt(fullSrc, baseOffset + m.index) });
      continue;
    }

    const modifiers = chainMatch[1] || '';
    const matcherName = chainMatch[2];
    const isNegated = modifiers.includes('.not');
    const fullMatcher = isNegated ? `not.${matcherName}` : matcherName;
    const matcherOpen = closeIdx + 1 + chainMatch.index + chainMatch[0].length - 1;
    const matcherClose = findMatchingDelim(bodyMasked, matcherOpen, '(', ')');
    const expectedOrig = matcherClose !== -1 ? normalizeExpr(bodyOrig.slice(matcherOpen + 1, matcherClose)) : '';
    const callLine = lineNumberAt(fullSrc, baseOffset + m.index);
    const fullSnippet = bodyOrig.slice(m.index, (matcherClose !== -1 ? matcherClose + 1 : closeIdx + 1)).trim();

    // Tautology checks (exclude function calls like fn(x) === fn(x) which legitimately test determinism)
    const eqMatchers = new Set(['toBe', 'toEqual', 'toStrictEqual', 'toMatchObject', 'toContain']);
    if (!isNegated && eqMatchers.has(matcherName) && actualOrig && expectedOrig && actualOrig === expectedOrig && !actualOrig.includes('(')) {
      tautologies.push({ line: callLine, snippet: fullSnippet, reason: `Compares ${actualOrig} to itself.` });
    } else if (!isNegated && matcherName === 'toBeTruthy' && /^(true|1|'[^']+'|"[^"]+")$/.test(actualOrig)) {
      tautologies.push({ line: callLine, snippet: fullSnippet, reason: `Constant literal ${actualOrig} is always truthy.` });
    } else if (!isNegated && matcherName === 'toBeDefined' && /^(true|false|\d+|'[^']*'|"[^"]*"|\[\]|\{\})$/.test(actualOrig)) {
      tautologies.push({ line: callLine, snippet: fullSnippet, reason: `Constant literal ${actualOrig} is always defined.` });
    }

    // Classification for hollow / mock-only
    let kind = 'strong';
    if (MOCK_EXPECT_RE.test(fullMatcher)) {
      kind = 'mock';
    } else if (HOLLOW_EXPECT_RE.test(fullMatcher)) {
      // Note: expect(() => fn()).toThrow('specific msg') IS strong when an error message/class is given!
      if (matcherName === 'toThrow' && !isNegated && expectedOrig.length > 0) {
        kind = 'strong';
      } else {
        kind = 'hollow';
      }
    } else if (matcherName === 'toBe' && /^typeof\s+/.test(actualOrig)) {
      kind = 'hollow';
    }

    assertions.push({ kind, matcher: fullMatcher, line: callLine, snippet: fullSnippet });
  }

  // 2. Node assert / Chai assert calls
  const assertRe = /\bassert(?:\.([A-Za-z_$][\w$]*))?\s*\(/g;
  while ((m = assertRe.exec(bodyMasked)) !== null) {
    const method = m[1] || 'ok';
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findMatchingDelim(bodyMasked, openIdx, '(', ')');
    if (closeIdx === -1) continue;

    const rawArgs = bodyOrig.slice(openIdx + 1, closeIdx);
    const args = splitBalancedTopLevel(rawArgs);
    const callLine = lineNumberAt(fullSrc, baseOffset + m.index);
    const snippet = bodyOrig.slice(m.index, closeIdx + 1).trim();

    if ((method === 'ok' || method === 'isTrue') && args.length >= 1) {
      const a0 = normalizeExpr(args[0]);
      if (/^(true|1|'[^']+'|"[^"]+")$/.test(a0)) {
        tautologies.push({ line: callLine, snippet, reason: `assert.${method}(${a0}) can never fail.` });
      }
      // Bare identifier check `assert.ok(result)` with no comparison operator is hollow
      const isBareIdent = /^[A-Za-z_$][\w$.]*$/.test(a0);
      assertions.push({ kind: isBareIdent ? 'hollow' : 'strong', matcher: `assert.${method}`, line: callLine, snippet });
    } else if (/^(?:strictEqual|equal|deepEqual|deepStrictEqual)$/.test(method) && args.length >= 2) {
      const a0 = normalizeExpr(args[0]);
      const a1 = normalizeExpr(args[1]);
      if (a0 && a0 === a1 && !a0.includes('(')) {
        tautologies.push({ line: callLine, snippet, reason: `Compares ${a0} to itself.` });
      }
      assertions.push({ kind: 'strong', matcher: `assert.${method}`, line: callLine, snippet });
    } else {
      assertions.push({ kind: 'strong', matcher: `assert.${method}`, line: callLine, snippet });
    }
  }

  return { assertions, tautologies };
}

function getFileStem(relPath) {
  const base = relPath.split('/').pop() || '';
  return base
    .replace(/\.(test|spec)\.[cm]?[jt]sx?$/i, '')
    .replace(/^test[-_]/i, '')
    .replace(/\.[cm]?[jt]sx?$/i, '')
    .toLowerCase();
}

export function analyzeJsTsFile(relPath, src, language = 'js') {
  const findings = [];
  const masked = maskJsSource(src);
  const tests = extractJsTests(src, masked);
  const stem = getFileStem(relPath);

  // Check file-level self-mocking: vi.mock('../src/<stem>') / jest.mock('./<stem>') without importOriginal/requireActual
  const fileMockRe = /\b(?:vi|jest)\.mock\s*\(\s*(['"`])([^'"`]+)\1([\s\S]{0,240}?)\)/g;
  let fm;
  while ((fm = fileMockRe.exec(src)) !== null) {
    // Ignore matches inside comments or strings by verifying masked source preserves the call
    if (!/^(?:vi|jest)\.mock/.test(masked.slice(fm.index, fm.index + 10))) continue;
    const mockedPath = fm[2];
    const tail = fm[3] || '';
    const mockedBase = mockedPath.split('/').pop().replace(/\.[cm]?[jt]sx?$/i, '').toLowerCase();
    if (stem && stem.length >= 3 && mockedBase === stem && !/importOriginal|requireActual/.test(tail)) {
      findings.push(
        makeFinding({
          rule: 'self-mock',
          file: relPath,
          line: lineNumberAt(src, fm.index),
          testName: '(module scope)',
          message: `Mocks '${mockedPath}', which appears to be the module under test for ${relPath}.`,
          snippet: fm[0].slice(0, 140),
          language,
        })
      );
    }
  }

  const seenBodies = new Map();

  for (const t of tests) {
    if (t.skipped) {
      findings.push(
        makeFinding({
          rule: 'always-skip',
          file: relPath,
          line: t.line,
          testName: t.name,
          message: `Test "${t.name}" is skipped (${t.callee}) and never runs.`,
          snippet: `${t.callee}("${t.name}", ...)`,
          language,
        })
      );
      continue;
    }

    // Duplicate test body check (preserve string literals, strip comments & whitespace!)
    const normBody = t.bodyOrig
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, '');
    if (normBody.length >= 36 && !t.hasNestedSubtests) {
      if (seenBodies.has(normBody)) {
        const first = seenBodies.get(normBody);
        findings.push(
          makeFinding({
            rule: 'duplicate-test',
            file: relPath,
            line: t.line,
            testName: t.name,
            message: `Test "${t.name}" has the exact same body as "${first.name}" (line ${first.line}).`,
            snippet: t.bodyOrig.trim().split('\n').slice(0, 3).join('\n'),
            language,
          })
        );
      } else {
        seenBodies.set(normBody, t);
      }
    }

    // Swallowed exception check inside test
    const emptyCatch = t.bodyMasked.match(/\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:console\.\w+\s*\([^)]*\)\s*;?\s*|return\s*;?\s*)?\}/);
    if (emptyCatch) {
      const catchLine = lineNumberAt(src, t.bodyStartOffset + emptyCatch.index);
      const origExcerpt = t.bodyOrig.slice(emptyCatch.index, emptyCatch.index + emptyCatch[0].length + 20).trim();
      findings.push(
        makeFinding({
          rule: 'swallowed-error',
          file: relPath,
          line: catchLine,
          testName: t.name,
          message: `Test "${t.name}" swallows exceptions in a no-op catch block.`,
          snippet: origExcerpt.split('\n').slice(0, 3).join('\n'),
          language,
        })
      );
    }

    const { assertions, tautologies } = inspectExpectAndAssertCalls(t.bodyOrig, t.bodyMasked, t.bodyStartOffset, src);

    for (const taut of tautologies) {
      findings.push(
        makeFinding({
          rule: 'tautology',
          file: relPath,
          line: taut.line,
          testName: t.name,
          message: `Tautological assertion in "${t.name}": ${taut.reason}`,
          snippet: taut.snippet,
          language,
        })
      );
    }

    // Check inline self-mock: spyOn(obj, 'fn').mockReturnValue(V) followed by expect(obj.fn()).toBe(V)
    const spyMatch = t.bodyOrig.match(/spyOn\s*\(\s*([\w$.]+)\s*,\s*['"`]([\w$]+)['"`]\s*\)\s*\.(?:mockReturnValue|mockResolvedValue)\s*\(([^)]+)\)/);
    if (spyMatch && /^spyOn\b/.test(t.bodyMasked.slice(spyMatch.index, spyMatch.index + 6))) {
      const [, objName, fnName, mockVal] = spyMatch;
      const directCallRe = new RegExp(`expect\\s*\\(\\s*(?:await\\s+)?${objName.replace(/[.$]/g, '\\$&')}\\.${fnName}\\s*\\(`);
      if (directCallRe.test(t.bodyMasked) && assertions.length === 1) {
        findings.push(
          makeFinding({
            rule: 'self-mock',
            file: relPath,
            line: t.line,
            testName: t.name,
            message: `Test "${t.name}" stubs ${objName}.${fnName}() to return ${mockVal.trim()} and only asserts that stubbed call.`,
            snippet: spyMatch[0],
            language,
          })
        );
      }
    }

    // Zero-assertion check
    const hasAnySignal = assertions.length > 0 || ASSERTION_SIGNAL_RE.test(t.bodyMasked);
    if (!hasAnySignal && !t.hasNestedSubtests) {
      findings.push(
        makeFinding({
          rule: 'zero-assert',
          file: relPath,
          line: t.line,
          testName: t.name,
          message: `Test "${t.name}" executes without any assertion.`,
          snippet: t.bodyOrig.trim().split('\n').slice(0, 4).join('\n'),
          language,
        })
      );
      continue;
    }

    // Hollow-only or Mock-only check (only when we parsed all assertions and no custom assert helper ran)
    const hasCustomHelper = /\b(?:verify|check|must|ensure|validate)[A-Z][A-Za-z0-9_]*\s*\(|\bassert[A-Z][A-Za-z0-9_]*\s*\(/.test(t.bodyMasked);
    if (assertions.length > 0 && !hasCustomHelper && tautologies.length === 0) {
      if (assertions.every((a) => a.kind === 'mock')) {
        findings.push(
          makeFinding({
            rule: 'mock-only',
            file: relPath,
            line: t.line,
            testName: t.name,
            message: `Test "${t.name}" only checks mock calls (${assertions.map((a) => a.matcher).join(', ')}) with zero value/state assertions.`,
            snippet: assertions[0].snippet || '',
            language,
          })
        );
      } else if (assertions.every((a) => a.kind === 'hollow')) {
        findings.push(
          makeFinding({
            rule: 'hollow-assert',
            file: relPath,
            line: t.line,
            testName: t.name,
            message: `Test "${t.name}" only asserts existence/truthiness (${assertions.map((a) => a.matcher).join(', ')}) without checking concrete values.`,
            snippet: assertions[0].snippet || '',
            language,
          })
        );
      }
    }
  }

  return {
    totalTests: tests.filter((t) => !t.hasNestedSubtests).length || tests.length,
    findings,
  };
}
