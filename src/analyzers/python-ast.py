#!/usr/bin/env python3
"""Compiler-accurate Python AST test-theater analyzer for greenwash.
Reads a JSON list of {relPath, absPath} from stdin and writes JSON {totalTests, findings} to stdout.
Zero third-party dependencies — uses only Python's standard library `ast` module.
"""

import ast
import json
import os
import re
import sys

HELPER_RE = re.compile(r"^(?:assert|expect|verify|check|must|ensure|validate)_[a-zA-Z0-9_]+$")
HOLLOW_UNITTEST = {
    "assertIsNotNone",
    "assertIsInstance",
    "assertNotIsInstance",
}
MOCK_ASSERT_METHODS = {
    "assert_called",
    "assert_called_once",
    "assert_awaited",
    "assert_awaited_once",
}


def get_source_line(lines, lineno):
    if 1 <= lineno <= len(lines):
        return lines[lineno - 1].strip()
    return ""


def get_attr_chain(node):
    parts = []
    cur = node
    while isinstance(cur, ast.Attribute):
        parts.append(cur.attr)
        cur = cur.value
    if isinstance(cur, ast.Name):
        parts.append(cur.id)
    return ".".join(reversed(parts))


def is_skip_decorator(dec):
    chain = get_attr_chain(dec.func if isinstance(dec, ast.Call) else dec)
    return chain.endswith("skip") or chain.endswith("skipIf") or chain.endswith("skipUnless")


def is_always_skip_body(body):
    # Ignore leading docstring
    stmts = body
    if stmts and isinstance(stmts[0], ast.Expr) and isinstance(stmts[0].value, ast.Constant) and isinstance(stmts[0].value.value, str):
        stmts = stmts[1:]
    if not stmts:
        return False
    first = stmts[0]
    if isinstance(first, ast.Expr) and isinstance(first.value, ast.Call):
        chain = get_attr_chain(first.value.func)
        if chain in ("pytest.skip", "self.skipTest", "unittest.SkipTest"):
            return True
    return False


def is_tautology_assert(test_node):
    # assert True / assert 1 / assert "str"
    if isinstance(test_node, ast.Constant) and bool(test_node.value):
        return f"Constant truthy assertion ({ast.unparse(test_node) if hasattr(ast, 'unparse') else 'literal'}) can never fail."
    # assert x == x / assert x is x / assert a <= a (skip calls like fn(x) == fn(x) testing determinism)
    if isinstance(test_node, ast.Compare) and len(test_node.ops) == 1 and len(test_node.comparators) == 1:
        op = test_node.ops[0]
        if isinstance(op, (ast.Eq, ast.Is, ast.LtE, ast.GtE)):
            has_call = any(isinstance(n, ast.Call) for n in ast.walk(test_node.left))
            if not has_call and ast.dump(test_node.left) == ast.dump(test_node.comparators[0]):
                return "Compares an expression to itself."
    return None


def is_hollow_assert(test_node):
    # assert x is not None
    if isinstance(test_node, ast.Compare) and len(test_node.ops) == 1 and len(test_node.comparators) == 1:
        if isinstance(test_node.ops[0], ast.IsNot) and isinstance(test_node.comparators[0], ast.Constant) and test_node.comparators[0].value is None:
            return True
    # assert isinstance(x, ...) / assert callable(x) / assert hasattr(x, ...)
    if isinstance(test_node, ast.Call) and isinstance(test_node.func, ast.Name):
        if test_node.func.id in ("isinstance", "callable", "hasattr", "bool"):
            return True
    # assert res (bare name / attribute truthiness check)
    if isinstance(test_node, (ast.Name, ast.Attribute)):
        return True
    return False


def is_swallowed_except(handler):
    # Except handler with only pass, Ellipsis, print/logging, or bare return
    for stmt in handler.body:
        if isinstance(stmt, ast.Pass):
            continue
        if isinstance(stmt, ast.Return) and stmt.value is None:
            continue
        if isinstance(stmt, ast.Expr):
            val = stmt.value
            if isinstance(val, ast.Constant) and val.value is Ellipsis:
                continue
            if isinstance(val, ast.Call):
                chain = get_attr_chain(val.func)
                if chain == "print" or chain.startswith("logging.") or chain.startswith("logger."):
                    continue
        return False
    return True


def is_test_function(fn, in_test_class):
    if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
        return False
    if fn.name.startswith("test_") or fn.name == "test":
        return True
    if in_test_class and fn.name.startswith("test"):
        return True
    return False


def file_stem(rel_path):
    base = os.path.basename(rel_path)
    stem = re.sub(r"\.py$", "", base)
    stem = re.sub(r"^test_", "", stem)
    stem = re.sub(r"_test$", "", stem)
    return stem.lower()


def normalized_body_signature(fn):
    stmts = list(fn.body)
    if stmts and isinstance(stmts[0], ast.Expr) and isinstance(stmts[0].value, ast.Constant) and isinstance(stmts[0].value.value, str):
        stmts = stmts[1:]
    if len(stmts) < 2:
        return None
    return "|".join(ast.dump(s, include_attributes=False) for s in stmts)


def analyze_file(rel_path, abs_path):
    findings = []
    try:
        with open(abs_path, "r", encoding="utf-8", errors="replace") as f:
            src = f.read()
        tree = ast.parse(src, filename=rel_path)
    except SyntaxError:
        return 0, findings
    except OSError:
        return 0, findings

    lines = src.splitlines()
    stem = file_stem(rel_path)
    test_fns = []

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and is_test_function(node, False):
            test_fns.append(node)
        elif isinstance(node, ast.ClassDef):
            in_test_cls = node.name.startswith("Test") or any(
                "TestCase" in get_attr_chain(b) for b in node.bases
            )
            if in_test_cls:
                for item in node.body:
                    if is_test_function(item, True):
                        test_fns.append(item)

    seen_bodies = {}

    for fn in test_fns:
        # Check unconditional skip
        if any(is_skip_decorator(d) for d in fn.decorator_list) or is_always_skip_body(fn.body):
            findings.append({
                "rule": "always-skip",
                "file": rel_path,
                "line": fn.lineno,
                "testName": fn.name,
                "message": f'Test "{fn.name}" is skipped and never runs.',
                "snippet": get_source_line(lines, fn.lineno),
                "language": "python",
            })
            continue

        # Duplicate test body check
        sig = normalized_body_signature(fn)
        if sig:
            if sig in seen_bodies:
                prev_name, prev_line = seen_bodies[sig]
                findings.append({
                    "rule": "duplicate-test",
                    "file": rel_path,
                    "line": fn.lineno,
                    "testName": fn.name,
                    "message": f'Test "{fn.name}" has the exact same AST body as "{prev_name}" (line {prev_line}).',
                    "snippet": get_source_line(lines, fn.lineno),
                    "language": "python",
                })
            else:
                seen_bodies[sig] = (fn.name, fn.lineno)

        assertions = []
        has_custom_helper = False
        has_pytest_raises = False
        tautology_found = False

        # Check @patch decorators targeting this file's own subject module
        patched_targets = []
        for dec in fn.decorator_list:
            if isinstance(dec, ast.Call):
                chain = get_attr_chain(dec.func)
                if chain.endswith("patch") and dec.args and isinstance(dec.args[0], ast.Constant) and isinstance(dec.args[0].value, str):
                    patched_targets.append((dec.args[0].value, dec.lineno))

        for sub in ast.walk(fn):
            # Swallowed exception
            if isinstance(sub, ast.ExceptHandler):
                if is_swallowed_except(sub):
                    findings.append({
                        "rule": "swallowed-error",
                        "file": rel_path,
                        "line": sub.lineno,
                        "testName": fn.name,
                        "message": f'Test "{fn.name}" swallows exceptions in a no-op except block.',
                        "snippet": get_source_line(lines, sub.lineno),
                        "language": "python",
                    })

            # `assert ...`
            if isinstance(sub, ast.Assert):
                taut = is_tautology_assert(sub.test)
                if taut:
                    tautology_found = True
                    findings.append({
                        "rule": "tautology",
                        "file": rel_path,
                        "line": sub.lineno,
                        "testName": fn.name,
                        "message": f'Tautological assertion in "{fn.name}": {taut}',
                        "snippet": get_source_line(lines, sub.lineno),
                        "language": "python",
                    })
                kind = "hollow" if is_hollow_assert(sub.test) else "strong"
                assertions.append((kind, "assert", sub.lineno, get_source_line(lines, sub.lineno)))

            # Calls (unittest self.assert*, pytest.raises, mock.assert_called*, custom helpers)
            if isinstance(sub, ast.Call):
                chain = get_attr_chain(sub.func)
                attr = sub.func.attr if isinstance(sub.func, ast.Attribute) else (sub.func.id if isinstance(sub.func, ast.Name) else "")

                if chain in ("pytest.raises", "pytest.warns", "self.assertRaises", "self.assertRaisesRegex", "self.assertWarns"):
                    has_pytest_raises = True
                    assertions.append(("strong", chain, sub.lineno, get_source_line(lines, sub.lineno)))
                elif chain == "pytest.fail" or chain == "self.fail":
                    assertions.append(("strong", chain, sub.lineno, get_source_line(lines, sub.lineno)))
                elif isinstance(sub.func, ast.Attribute) and isinstance(sub.func.value, ast.Name) and sub.func.value.id == "self" and attr.startswith("assert"):
                    # Tautology checks on unittest assertions
                    if attr in ("assertEqual", "assertIs", "assertDictEqual", "assertListEqual") and len(sub.args) >= 2:
                        if ast.dump(sub.args[0]) == ast.dump(sub.args[1]):
                            tautology_found = True
                            findings.append({
                                "rule": "tautology",
                                "file": rel_path,
                                "line": sub.lineno,
                                "testName": fn.name,
                                "message": f'Tautological {attr} in "{fn.name}": compares an expression to itself.',
                                "snippet": get_source_line(lines, sub.lineno),
                                "language": "python",
                            })
                    elif attr == "assertTrue" and sub.args and isinstance(sub.args[0], ast.Constant) and bool(sub.args[0].value):
                        tautology_found = True
                        findings.append({
                            "rule": "tautology",
                            "file": rel_path,
                            "line": sub.lineno,
                            "testName": fn.name,
                            "message": f'Tautological assertTrue(True) in "{fn.name}".',
                            "snippet": get_source_line(lines, sub.lineno),
                            "language": "python",
                        })
                    kind = "hollow" if attr in HOLLOW_UNITTEST or (attr == "assertTrue" and sub.args and isinstance(sub.args[0], (ast.Name, ast.Attribute))) else "strong"
                    assertions.append((kind, f"self.{attr}", sub.lineno, get_source_line(lines, sub.lineno)))
                elif attr in MOCK_ASSERT_METHODS:
                    assertions.append(("mock", attr, sub.lineno, get_source_line(lines, sub.lineno)))
                elif HELPER_RE.match(attr):
                    has_custom_helper = True
                elif chain.endswith("patch") and sub.args and isinstance(sub.args[0], ast.Constant) and isinstance(sub.args[0].value, str):
                    patched_targets.append((sub.args[0].value, sub.lineno))

        # Self-mock detection: patches `<stem>.<func>` AND directly calls `<func>(...)` and asserts mock.return_value
        for target, pline in patched_targets:
            parts = target.split(".")
            if len(parts) >= 2 and stem and len(stem) >= 3:
                mod_parts = [p.lower() for p in parts[:-1]]
                sym_name = parts[-1]
                if stem in mod_parts:
                    # Check if the test directly calls sym_name(...) and sets return_value
                    calls_sym = any(
                        isinstance(n, ast.Call) and ((isinstance(n.func, ast.Name) and n.func.id == sym_name) or (isinstance(n.func, ast.Attribute) and n.func.attr == sym_name))
                        for n in ast.walk(fn)
                    )
                    sets_ret = any(
                        isinstance(n, ast.Attribute) and n.attr == "return_value"
                        for n in ast.walk(fn)
                    )
                    if calls_sym and sets_ret:
                        findings.append({
                            "rule": "self-mock",
                            "file": rel_path,
                            "line": pline,
                            "testName": fn.name,
                            "message": f'Test "{fn.name}" patches "{target}" with a canned return_value and calls {sym_name}() directly.',
                            "snippet": get_source_line(lines, pline),
                            "language": "python",
                        })

        if not assertions and not has_custom_helper and not has_pytest_raises:
            findings.append({
                "rule": "zero-assert",
                "file": rel_path,
                "line": fn.lineno,
                "testName": fn.name,
                "message": f'Test "{fn.name}" executes with zero assertions.',
                "snippet": get_source_line(lines, fn.lineno),
                "language": "python",
            })
            continue

        if assertions and not has_custom_helper and not tautology_found:
            kinds = [a[0] for a in assertions]
            if all(k == "mock" for k in kinds):
                findings.append({
                    "rule": "mock-only",
                    "file": rel_path,
                    "line": fn.lineno,
                    "testName": fn.name,
                    "message": f'Test "{fn.name}" only checks mock calls ({", ".join(a[1] for a in assertions)}) with zero output/state assertions.',
                    "snippet": assertions[0][3],
                    "language": "python",
                })
            elif all(k == "hollow" for k in kinds):
                findings.append({
                    "rule": "hollow-assert",
                    "file": rel_path,
                    "line": fn.lineno,
                    "testName": fn.name,
                    "message": f'Test "{fn.name}" only checks existence/type without asserting concrete values.',
                    "snippet": assertions[0][3],
                    "language": "python",
                })

    return len(test_fns), findings


def main():
    payload = json.loads(sys.stdin.read() or "[]")
    total_tests = 0
    all_findings = []
    for item in payload:
        count, fs = analyze_file(item["relPath"], item["absPath"])
        total_tests += count
        all_findings.extend(fs)
    print(json.dumps({"totalTests": total_tests, "findings": all_findings}))


if __name__ == "__main__":
    main()
