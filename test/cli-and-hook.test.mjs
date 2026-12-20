import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'greenwash.mjs');
const HOOK = path.join(ROOT, 'hooks', 'claude-stop-hook.mjs');

test('CLI outputs valid JSON, Markdown, SARIF, HTML autopsy, and SVG badge', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-cli-out-'));
  try {
    const htmlPath = path.join(tmpDir, 'autopsy.html');
    const badgePath = path.join(tmpDir, 'badge.svg');
    const exampleDir = path.join(ROOT, 'examples', 'vibe-auth');

    const jsonProc = spawnSync('node', [BIN, 'scan', exampleDir, '--json', '--html', htmlPath, '--badge', badgePath], {
      encoding: 'utf8',
    });
    assert.equal(jsonProc.status, 1);
    const parsed = JSON.parse(jsonProc.stdout);
    assert.equal(parsed.stats.provenFindings >= 4, true);

    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.equal(html.includes('<!DOCTYPE html>'), true);
    assert.equal(html.includes('Copy Fix Prompt for AI'), true);

    const svg = fs.readFileSync(badgePath, 'utf8');
    assert.equal(svg.startsWith('<svg '), true);
    assert.equal(svg.includes('greenwash'), true);

    const mdProc = spawnSync('node', [BIN, 'scan', exampleDir, '--markdown'], { encoding: 'utf8' });
    assert.equal(mdProc.stdout.includes('greenwash Test Honesty Audit'), true);

    const sarifProc = spawnSync('node', [BIN, 'scan', exampleDir, '--sarif'], { encoding: 'utf8' });
    const sarif = JSON.parse(sarifProc.stdout);
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].results.length >= 4, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('init-hook --write installs Claude Code Stop Hook cleanly into .claude/settings.json', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-hook-init-'));
  try {
    const proc = spawnSync('node', [BIN, 'init-hook', tmpDir, '--write'], { encoding: 'utf8' });
    assert.equal(proc.status, 0);
    const settings = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude', 'settings.json'), 'utf8'));
    assert.equal(Array.isArray(settings.hooks.Stop), true);
    assert.equal(JSON.stringify(settings.hooks.Stop).includes('claude-stop-hook.mjs'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Claude Stop Hook blocks (exit 2) on diff sabotage, allows clean repos, and respects stop_hook_active', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-stop-hook-'));
  try {
    const git = (args) =>
      spawnSync('git', args, {
        cwd: tmpRepo,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      });

    git(['init', '-b', 'main']);
    fs.mkdirSync(path.join(tmpRepo, 'test'));
    const f = path.join(tmpRepo, 'test', 'ok.test.mjs');
    fs.writeFileSync(f, `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('works', () => { assert.strictEqual(1 + 1, 2); });\n`);
    git(['add', '-A']);
    git(['commit', '-m', 'init']);

    // 1. Clean repo -> exit 0
    const cleanRun = spawnSync('node', [HOOK], {
      input: JSON.stringify({ cwd: tmpRepo, stop_hook_active: false }),
      encoding: 'utf8',
    });
    assert.equal(cleanRun.status, 0);

    // 2. Agent skips test -> exit 2 + BLOCKED message on stderr
    fs.writeFileSync(f, `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest.skip('works', () => { assert.strictEqual(1 + 1, 2); });\n`);
    const blockedRun = spawnSync('node', [HOOK], {
      input: JSON.stringify({ cwd: tmpRepo, stop_hook_active: false }),
      encoding: 'utf8',
    });
    assert.equal(blockedRun.status, 2);
    assert.equal(blockedRun.stderr.includes('[greenwash] BLOCKED:'), true);

    // 3. Re-entry guard (stop_hook_active: true) -> exit 0 (never infinite-loops)
    const guardRun = spawnSync('node', [HOOK], {
      input: JSON.stringify({ cwd: tmpRepo, stop_hook_active: true }),
      encoding: 'utf8',
    });
    assert.equal(guardRun.status, 0);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
