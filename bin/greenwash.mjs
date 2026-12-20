#!/usr/bin/env node
// greenwash CLI — Zero-dependency polygraph for AI-written tests.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditDiff, runProve, scanRepo, VERSION } from '../src/index.mjs';
import { formatMarkdownReport, formatSarifReport, formatTerminalReport } from '../src/reporter-cli.mjs';
import { renderHtmlReport } from '../src/reporter-html.mjs';
import { renderScoreBadgeSvg } from '../src/badge.mjs';

const HELP = `
greenwash v${VERSION} — Catch passing tests that prove nothing.

USAGE
  greenwash [scan] [path]          Static AST/structural audit of JS/TS, Python & Go tests
  greenwash diff [path]            Audit git diff for AI cheating (deleted tests, .skip, weakened asserts)
  greenwash prove [path]           Sniper mutation prover — breaks code in a temp sandbox & catches zombie-green tests
  greenwash init-hook [path]       Print or install the Claude Code Stop Hook (.claude/settings.json)

OPTIONS
  --cmd "<command>"       Explicit test command for \`prove\` (auto-detected by default)
  --max-mutants <N>       Max sniper mutants to run in \`prove\` (default: 16)
  --files <a,b,c>         In \`prove\`, restrict mutations to comma-separated relative files
  --diff-only             In \`prove\`, mutate only files changed in git diff
  --staged                In \`diff\`, inspect staged changes (\`git diff --cached\`)
  --base <ref>            In \`diff\`, compare against a git ref (e.g. origin/main, HEAD~1)
  --html <file>           Write a self-contained interactive HTML autopsy report
  --badge <file.svg>      Write a static Honesty Score SVG badge
  --json                  Output machine-readable JSON
  --markdown              Output GitHub-flavored Markdown summary table
  --sarif                 Output SARIF 2.1.0 JSON for GitHub Code Scanning
  --strict                Exit 1 on SUSPICIOUS warnings too (default: fail only on PROVEN)
  --fail-under <score>    Exit 1 if Honesty Score is below <score> (0–100)
  --write                 With \`init-hook\`, write hook directly into .claude/settings.json
  --verbose, -v           Show fix hints and full mutation log
  --no-color              Disable ANSI colors
  --version, -V           Print version
  --help, -h              Show help

EXAMPLES
  greenwash scan .
  greenwash diff --base main
  greenwash prove . --max-mutants 20 --html autopsy.html
  greenwash init-hook --write
`.trim();

function parseArgs(argv) {
  const opts = {
    command: 'scan',
    target: '.',
    cmd: null,
    maxMutants: 16,
    files: [],
    diffOnly: false,
    staged: false,
    base: null,
    html: null,
    badge: null,
    json: false,
    markdown: false,
    sarif: false,
    strict: false,
    failUnder: null,
    write: false,
    verbose: false,
    noColor: false,
    help: false,
    version: false,
    includeFixtures: false,
  };

  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-V' || a === '--version') opts.version = true;
    else if (a === '-v' || a === '--verbose') opts.verbose = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--markdown' || a === '--md') opts.markdown = true;
    else if (a === '--sarif') opts.sarif = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--staged') opts.staged = true;
    else if (a === '--diff-only') opts.diffOnly = true;
    else if (a === '--write') opts.write = true;
    else if (a === '--no-color') opts.noColor = true;
    else if (a === '--include-fixtures') opts.includeFixtures = true;
    else if (a === '--cmd' && argv[i + 1]) opts.cmd = argv[++i];
    else if (a === '--max-mutants' && argv[i + 1]) opts.maxMutants = Math.max(1, parseInt(argv[++i], 10) || 16);
    else if (a === '--files' && argv[i + 1]) opts.files = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--base' && argv[i + 1]) opts.base = argv[++i];
    else if (a === '--html' && argv[i + 1]) opts.html = argv[++i];
    else if (a === '--badge' && argv[i + 1]) opts.badge = argv[++i];
    else if (a === '--fail-under' && argv[i + 1]) opts.failUnder = parseInt(argv[++i], 10);
    else if (!a.startsWith('-')) positionals.push(a);
  }

  const subcommands = new Set(['scan', 'diff', 'prove', 'init-hook']);
  if (positionals.length > 0 && subcommands.has(positionals[0])) {
    opts.command = positionals[0];
    if (positionals[1]) opts.target = positionals[1];
  } else if (positionals.length > 0) {
    opts.target = positionals[0];
  }

  return opts;
}

function handleInitHook(opts) {
  const hookScript = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../hooks/claude-stop-hook.mjs');
  const hookEntry = {
    hooks: {
      Stop: [
        {
          matcher: '',
          hooks: [
            {
              type: 'command',
              command: `node "${hookScript}"`,
            },
          ],
        },
      ],
    },
  };

  if (!opts.write) {
    console.log('Add this to .claude/settings.json (or re-run with `greenwash init-hook --write`):');
    console.log(JSON.stringify(hookEntry, null, 2));
    return 0;
  }

  const targetRoot = path.resolve(opts.target);
  const claudeDir = path.join(targetRoot, '.claude');
  const settingsPath = path.join(claudeDir, 'settings.json');
  fs.mkdirSync(claudeDir, { recursive: true });

  let existing = {};
  if (fs.existsSync(settingsPath)) {
    try {
      existing = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    } catch {
      console.error(`greenwash: ${settingsPath} is not valid JSON; refusing to overwrite.`);
      return 2;
    }
  }

  existing.hooks = existing.hooks || {};
  existing.hooks.Stop = existing.hooks.Stop || [];
  const alreadyInstalled = JSON.stringify(existing.hooks.Stop).includes('claude-stop-hook.mjs');
  if (!alreadyInstalled) {
    existing.hooks.Stop.push(hookEntry.hooks.Stop[0]);
  }
  fs.writeFileSync(settingsPath, JSON.stringify(existing, null, 2) + '\n', 'utf8');
  console.log(`✓ Installed greenwash Stop Hook in ${settingsPath}`);
  return 0;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.version) {
    console.log(VERSION);
    process.exit(0);
  }
  if (opts.help) {
    console.log(HELP);
    process.exit(0);
  }
  if (opts.command === 'init-hook') {
    process.exit(handleInitHook(opts));
  }

  let report;
  if (opts.command === 'diff') {
    report = auditDiff(opts.target, {
      staged: opts.staged,
      base: opts.base,
      includeFixtures: opts.includeFixtures,
    });
  } else if (opts.command === 'prove') {
    report = runProve(opts.target, {
      cmd: opts.cmd,
      maxMutants: opts.maxMutants,
      files: opts.files,
      diffOnly: opts.diffOnly,
      staged: opts.staged,
      base: opts.base,
      includeFixtures: opts.includeFixtures,
    });
  } else {
    report = scanRepo(opts.target, { includeFixtures: opts.includeFixtures });
  }

  if (report.ok === false) {
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.error(`greenwash: ${report.error}`);
      if (report.baselineOutput) console.error(report.baselineOutput);
    }
    process.exit(2);
  }

  if (opts.html) {
    fs.writeFileSync(opts.html, renderHtmlReport(report), 'utf8');
    if (!opts.json && !opts.sarif && !opts.markdown) {
      console.error(`  ✓ Wrote interactive HTML autopsy → ${opts.html}`);
    }
  }

  if (opts.badge) {
    fs.writeFileSync(opts.badge, renderScoreBadgeSvg(report), 'utf8');
    if (!opts.json && !opts.sarif && !opts.markdown) {
      console.error(`  ✓ Wrote score badge → ${opts.badge}`);
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (opts.sarif) {
    console.log(formatSarifReport(report));
  } else if (opts.markdown) {
    console.log(formatMarkdownReport(report));
  } else {
    console.log(formatTerminalReport(report, { color: !opts.noColor && Boolean(process.stdout.isTTY && !process.env.NO_COLOR), verbose: opts.verbose }));
  }

  // Exit code logic
  let shouldFail = report.stats.provenFindings > 0;
  if (opts.strict && report.stats.suspiciousFindings > 0) shouldFail = true;
  if (opts.failUnder != null && Number.isFinite(opts.failUnder)) {
    shouldFail = report.score < opts.failUnder;
  }
  process.exit(shouldFail ? 1 : 0);
}

main();
