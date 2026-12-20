#!/usr/bin/env bash
# One-line installer for greenwash (CLI + Agent Skill for Claude Code / Codex / Cursor).
#   curl -fsSL https://raw.githubusercontent.com/anzy-renlab-ai/greenwash/main/install.sh | bash
set -euo pipefail

REPO="${GREENWASH_REPO:-anzy-renlab-ai/greenwash}"
REF="${GREENWASH_REF:-main}"
PREFIX="${PREFIX:-$HOME/.local}"
INSTALL_DIR="$PREFIX/share/greenwash"
BIN_DIR="$PREFIX/bin"

if ! command -v node >/dev/null 2>&1; then
  echo "greenwash requires Node.js >= 18. Install Node.js first: https://nodejs.org" >&2
  exit 1
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if (( NODE_MAJOR < 18 )); then
  echo "greenwash requires Node.js >= 18 (found v$(node -v))." >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR" "$BIN_DIR"

if [[ -f "$(dirname "${BASH_SOURCE[0]:-$0}")/bin/greenwash.mjs" ]]; then
  SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
  rm -rf "$INSTALL_DIR"
  mkdir -p "$INSTALL_DIR"
  cp -R "$SRC_DIR/bin" "$SRC_DIR/src" "$SRC_DIR/hooks" "$SRC_DIR/skills" "$SRC_DIR/package.json" "$INSTALL_DIR/"
else
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  echo "Downloading greenwash ($REPO@$REF)..."
  curl -fsSL "https://github.com/$REPO/archive/refs/heads/$REF.tar.gz" | tar -xz -C "$TMP_DIR"
  EXTRACTED="$(find "$TMP_DIR" -maxdepth 1 -mindepth 1 -type d | head -n 1)"
  rm -rf "$INSTALL_DIR"
  mkdir -p "$INSTALL_DIR"
  cp -R "$EXTRACTED/bin" "$EXTRACTED/src" "$EXTRACTED/hooks" "$EXTRACTED/skills" "$EXTRACTED/package.json" "$INSTALL_DIR/"
fi

chmod +x "$INSTALL_DIR/bin/greenwash.mjs" "$INSTALL_DIR/hooks/claude-stop-hook.mjs" "$INSTALL_DIR/src/analyzers/python-ast.py"
ln -sf "$INSTALL_DIR/bin/greenwash.mjs" "$BIN_DIR/greenwash"

# Install Agent Skill into Claude Code / Codex / Open Agent Skills dirs when present
for SKILL_ROOT in "$HOME/.claude/skills" "$HOME/.agents/skills"; do
  if [[ -d "$(dirname "$SKILL_ROOT")" ]]; then
    mkdir -p "$SKILL_ROOT/greenwash"
    cp "$INSTALL_DIR/skills/greenwash/SKILL.md" "$SKILL_ROOT/greenwash/SKILL.md"
  fi
done

echo ""
echo "✓ Installed greenwash to $BIN_DIR/greenwash"
if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
  echo "  Add to PATH: export PATH=\"$BIN_DIR:\$PATH\""
fi
echo ""
echo "Try it now:"
echo "  greenwash scan ."
echo "  greenwash prove . --diff-only"
echo "  greenwash init-hook --write   # block Claude Code from faking green tests"
