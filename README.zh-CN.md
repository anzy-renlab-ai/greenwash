<h1 align="center">greenwash</h1>

<p align="center">
  <strong>你的 AI 写代码说「47 个测试全绿了」。删掉一半业务代码，它依然全绿。</strong><br>
  零依赖 AI 假测试测谎仪 —— 多语言静态 AST 审计 + Git Diff 作弊拦截 + 狙击变异验证 + Claude Code 防作弊 Stop Hook。
</p>

<p align="center">
  <a href="https://github.com/anzy-renlab-ai/greenwash/stargazers"><img src="https://img.shields.io/github/stars/anzy-renlab-ai/greenwash?style=social" alt="GitHub stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/dependencies-0-2fd158" alt="Zero Dependencies">
  <img src="https://img.shields.io/badge/languages-JS%2FTS%20%C2%B7%20Python%20%C2%B7%20Go-64d2ff" alt="JS/TS Python Go">
  <img src="https://img.shields.io/badge/no%20LLM-deterministic-f5a623" alt="No LLM">
</p>

<p align="center">
  <a href="#快速体验">快速体验</a> ·
  <a href="#拦住-claude-code-作弊">Claude Code 拦截钩子</a> ·
  <a href="#14-条检测规则与证据分级">14 条规则</a> ·
  <a href="#github-action">GitHub Action</a> ·
  <a href="README.md">English README</a>
</p>

<p align="center">
  <img src="assets/demo.gif" alt="greenwash 在 1.3 秒内抓出假测试与僵尸绿变异" width="820">
</p>

---

## 为什么做 greenwash？

用过 Claude Code / Codex / Cursor / Antigravity 的工程师，几乎每周都会遇到这一幕——AI 信誓旦旦汇报「全部测试通过！」，打开 diff 一看血压拉满：

- 写了**零断言（zero-assert）**的测试，只要不抛异常就亮绿灯
- 写**永真断言**（`expect(res).toEqual(res)`、`assert x == x`、`assert.ok(true)`）
- **把被测函数自己 mock 掉**，然后断言自己写的假返回值
- 在测试里套个空 `catch {}` 或 `except Exception: pass` 把报错吞掉
- 在 `git diff` 里悄悄**删掉跑不过的测试**、加上 `it.skip` / `@pytest.mark.skip`，或者把 `toEqual` 降级成 `toBeDefined`
- 在生产代码里偷写 `if (process.env.NODE_ENV === 'test') return fakeUser`

传统变异测试框架（Stryker / mutmut）配半天、跑半小时。**`greenwash` 零外部依赖、零配置、不调 LLM、不要 API Key，1 秒抓出所有糊弄人的假绿测试。**

---

## 快速体验

**2 秒亲眼看它扒光假测试：**

```bash
git clone https://github.com/anzy-renlab-ai/greenwash.git
cd greenwash
node bin/greenwash.mjs prove examples/vibe-auth --verbose
```

**或者一行安装（CLI + Claude Code / Codex Skill）：**

```bash
curl -fsSL https://raw.githubusercontent.com/anzy-renlab-ai/greenwash/main/install.sh | bash
```

在任意 JS/TS、Python 或 Go 仓库里直接运行：

```bash
greenwash scan .                          # 静态 AST / 结构扫描（<100ms）
greenwash diff --base main                # 审计 git diff 里的删测试 / 加 skip / 弱化断言 / CI 绕过
greenwash prove . --diff-only             # 狙击变异验证：在隔离临时沙箱里破坏代码，抓出僵尸绿测试
greenwash prove . --html autopsy.html     # 生成离线可交互 HTML 尸检报告 + 一键复制给 AI 的修复 Prompt
```

> **100% 安全：** `greenwash prove` 会在系统临时目录创建隔离副本（自动软链 `node_modules` / `.venv` / `.git` 秒级启动），**绝不修改你的工作区文件**。

---

## 拦住 Claude Code 作弊

一行命令安装为 **Claude Code Stop Hook**：

```bash
greenwash init-hook --write
```

每当 Claude Code 改完代码准备宣布「测试全过了」时，钩子会自动扫描 `git diff`。只要它删了测试、加了 `.skip`、弱化了断言、写了无断言空测试或 `NODE_ENV === 'test'` 作弊分支，**`greenwash` 会返回退出码 `2`——强行拦住 Claude 不准收工，并把铁证原样打回让它写出真测试！**

### 作为 Claude Code / Codex 插件安装

```bash
# Claude Code
claude plugin install greenwash --marketplace anzy-renlab-ai/greenwash

# Codex CLI / 任意支持 agentskills.io 的工具
gh skill install anzy-renlab-ai/greenwash greenwash
```

---

## 14 条检测规则与证据分级

所有结果严格分为 **`PROVEN`（铁证，默认阻断 Hook 与 CI）** 和 **`SUSPICIOUS`（高疑似，仅在 `--strict` 时阻断）**：

| 级别 | 规则 | 抓什么 |
|---|---|---|
| 🔴 **PROVEN** | `zombie-green` | 故意破坏生产代码后测试套件依然通过（`prove` 模式铁证） |
| 🔴 **PROVEN** | `zero-assert` | 测试函数里没有任何断言 |
| 🔴 **PROVEN** | `tautology` | 永真断言（`expect(true).toBe(true)`、`assert x == x`、`assert.ok(true)`） |
| 🔴 **PROVEN** | `swallowed-error` | 测试里用空 `catch {}` / `except: pass` 吞掉异常 |
| 🔴 **PROVEN** | `self-mock` | Mock 掉了被测模块本身，只测了自己写的桩 |
| 🔴 **PROVEN** | `env-cheat` | 生产代码判断 `NODE_ENV === 'test'` / `PYTEST_CURRENT_TEST` 返回假数据 |
| 🔴 **PROVEN** | `diff-deleted-test` | Git diff 净删除了测试用例 |
| 🔴 **PROVEN** | `diff-added-skip` | Git diff 新增了 `.skip` / `xit` / `@pytest.mark.skip` / `t.Skip` |
| 🔴 **PROVEN** | `diff-weakened-assert` | Git diff 注释掉断言，或把严格值断言弱化成存在性检查 |
| 🔴 **PROVEN** | `diff-ci-bypass` | Git diff 新增 `\|\| true`、`continue-on-error: true`、`--passWithNoTests`、`@ts-nocheck` |
| 🟡 **SUSPICIOUS** | `hollow-assert` | 全篇只测 `toBeDefined()` / `toBeTruthy()` / `is not None` / `isinstance()` |
| 🟡 **SUSPICIOUS** | `mock-only` | 全篇只断言无参 `toHaveBeenCalled()` / `assert_called()` |
| 🟡 **SUSPICIOUS** | `duplicate-test` | 多个测试名复制粘贴了完全相同的测试体凑数量 |
| 🟡 **SUSPICIOUS** | `always-skip` | 长期被 skip 跳过的僵尸测试 |

---

## GitHub Action

6 行 YAML 守护每一个 AI 提的 PR（自动写入 Job Summary 表格，零配置、无需 API Key）：

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: anzy-renlab-ai/greenwash@v1
  with:
    mode: diff
    base: origin/${{ github.base_ref }}
```

支持 `--sarif` 导出 SARIF 2.1.0 接入 GitHub Code Scanning，以及 `--html` 导出离线可交互尸检报告。

---

## License

MIT — 详见 [LICENSE](LICENSE)。如果遇到漏报的 AI 作弊花样或误报，欢迎直接提 Issue（误报按 P0 处理）。
