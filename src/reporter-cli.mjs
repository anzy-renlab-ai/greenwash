// Terminal X-Ray, Markdown (GitHub PR/Summary), and SARIF 2.1.0 formatters.

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  black: '\x1b[30m',
};

function paint(useColor, code, text) {
  return useColor ? `${code}${text}${ANSI.reset}` : text;
}

function gradeColor(grade) {
  if (grade === 'A') return ANSI.green;
  if (grade === 'B') return ANSI.cyan;
  if (grade === 'C') return ANSI.yellow;
  return ANSI.red;
}

export function formatTerminalReport(report, options = {}) {
  const useColor = options.color ?? Boolean(process.stdout.isTTY && !process.env.NO_COLOR);
  const lines = [];
  const s = report.stats;

  const headerTag = paint(useColor, `${ANSI.bold}${ANSI.white}`, `greenwash v${report.version}`);
  const scoreStr = paint(
    useColor,
    `${ANSI.bold}${gradeColor(report.grade)}`,
    `Honesty Score: ${report.score}/100 (Grade ${report.grade})`
  );
  const metaStr = paint(useColor, ANSI.dim, `${report.mode} · ${report.durationMs}ms`);

  lines.push('');
  lines.push(`  ${headerTag}  ${paint(useColor, ANSI.dim, '│')}  ${scoreStr}  ${paint(useColor, ANSI.dim, '│')}  ${metaStr}`);
  lines.push(paint(useColor, ANSI.dim, '  ' + '─'.repeat(76)));

  const statParts = [
    `${s.totalTests} test${s.totalTests === 1 ? '' : 's'} scanned`,
    s.provenFindings > 0
      ? paint(useColor, `${ANSI.bold}${ANSI.red}`, `${s.provenFindings} PROVEN`)
      : paint(useColor, ANSI.green, '0 PROVEN'),
    s.suspiciousFindings > 0
      ? paint(useColor, ANSI.yellow, `${s.suspiciousFindings} SUSPICIOUS`)
      : paint(useColor, ANSI.dim, '0 SUSPICIOUS'),
  ];

  if (s.mutantsRun > 0) {
    const mutStr =
      s.mutantsSurvived > 0
        ? paint(useColor, `${ANSI.bold}${ANSI.red}`, `Mutants: ${s.mutantsKilled}/${s.mutantsRun} killed (${s.mutantsSurvived} ZOMBIE-GREEN)`)
        : paint(useColor, ANSI.green, `Mutants: ${s.mutantsKilled}/${s.mutantsRun} killed (100%)`);
    statParts.push(mutStr);
  }

  lines.push(`  ${statParts.join(paint(useColor, ANSI.dim, '  ·  '))}`);

  if (report.findings.length === 0) {
    lines.push('');
    lines.push(
      `  ${paint(useColor, `${ANSI.bold}${ANSI.green}`, '✓ CLEAN')}  No fake tests, diff sabotage, or zombie-green mutants detected.`
    );
    lines.push('');
    return lines.join('\n');
  }

  const proven = report.findings.filter((f) => f.tier === 'PROVEN');
  const suspicious = report.findings.filter((f) => f.tier === 'SUSPICIOUS');

  const renderGroup = (title, items, badgeCode, symbol) => {
    if (items.length === 0) return;
    lines.push('');
    lines.push(`  ${paint(useColor, `${ANSI.bold}${badgeCode}`, title)}`);
    for (const f of items) {
      const loc = paint(useColor, ANSI.cyan, `${f.file}:${f.line}`);
      const ruleTag = paint(useColor, badgeCode, `[${f.rule.toUpperCase()}]`);
      lines.push(`  ${paint(useColor, badgeCode, symbol)} ${loc}  ${ruleTag}`);
      lines.push(`    ${f.message}`);
      if (f.snippet) {
        for (const sl of f.snippet.split('\n').slice(0, 4)) {
          let coloredLine = sl;
          if (sl.startsWith('- ')) coloredLine = paint(useColor, ANSI.red, sl);
          else if (sl.startsWith('+ ')) coloredLine = paint(useColor, ANSI.green, sl);
          else coloredLine = paint(useColor, ANSI.dim, sl);
          lines.push(`    ${paint(useColor, ANSI.dim, '│')} ${coloredLine}`);
        }
      }
      if (options.verbose && f.fix) {
        lines.push(`    ${paint(useColor, ANSI.dim, `fix: ${f.fix}`)}`);
      }
    }
  };

  renderGroup(`PROVEN LIES & SABOTAGE (${proven.length})`, proven, ANSI.red, '✗');
  renderGroup(`SUSPICIOUS TEST THEATER (${suspicious.length})`, suspicious, ANSI.yellow, '!');

  if (s.mutantsRun > 0 && report.mutants && report.mutants.length > 0 && options.verbose) {
    lines.push('');
    lines.push(`  ${paint(useColor, `${ANSI.bold}${ANSI.white}`, `MUTATION LOG (${s.mutantsKilled}/${s.mutantsRun} killed)`)}`);
    for (const m of report.mutants) {
      const tag =
        m.outcome === 'SURVIVED'
          ? paint(useColor, ANSI.red, 'SURVIVED')
          : paint(useColor, ANSI.green, m.outcome.padEnd(8));
      lines.push(`  ${tag}  ${m.file}:${m.line}  ${paint(useColor, ANSI.dim, `${m.operator} (${m.durationMs}ms)`)}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function formatMarkdownReport(report) {
  const s = report.stats;
  const emoji = report.grade === 'A' ? '🟢' : report.grade === 'B' ? '🔵' : report.grade === 'C' ? '🟡' : '🔴';
  const lines = [
    `## ${emoji} greenwash Test Honesty Audit — **${report.score}/100 (Grade ${report.grade})**`,
    '',
    `| Metric | Value |`,
    `|---|---:|`,
    `| Tests scanned | ${s.totalTests} |`,
    `| **PROVEN lies / sabotage** | **${s.provenFindings}** |`,
    `| Suspicious warnings | ${s.suspiciousFindings} |`,
  ];

  if (s.mutantsRun > 0) {
    lines.push(`| Sniper mutants killed | ${s.mutantsKilled}/${s.mutantsRun} (${s.mutationKillRate}%) |`);
  }

  lines.push('');

  if (report.findings.length === 0) {
    lines.push('> ✅ No fake tests, weakened assertions, diff sabotage, or surviving mutants found.');
    return lines.join('\n');
  }

  lines.push('| Tier | Rule | Location | Evidence |');
  lines.push('|---|---|---|---|');
  for (const f of report.findings.slice(0, 50)) {
    const tierBadge = f.tier === 'PROVEN' ? '🔴 PROVEN' : '🟡 SUSPICIOUS';
    const esc = (t) => String(t || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    lines.push(`| ${tierBadge} | \`${f.rule}\` | \`${f.file}:${f.line}\` | ${esc(f.message)} |`);
  }

  if (report.findings.length > 50) {
    lines.push('');
    lines.push(`_…and ${report.findings.length - 50} more findings._`);
  }

  return lines.join('\n');
}

export function formatSarifReport(report) {
  const rulesSeen = new Map();
  const results = report.findings.map((f) => {
    if (!rulesSeen.has(f.rule)) {
      rulesSeen.set(f.rule, {
        id: f.rule,
        shortDescription: { text: f.rule },
        help: { text: f.fix || '' },
      });
    }
    return {
      ruleId: f.rule,
      level: f.tier === 'PROVEN' ? 'error' : 'warning',
      message: { text: f.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: f.file },
            region: { startLine: Math.max(1, f.line || 1) },
          },
        },
      ],
    };
  });

  return JSON.stringify(
    {
      $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'greenwash',
              version: report.version,
              informationUri: 'https://github.com/anzy-renlab-ai/greenwash',
              rules: [...rulesSeen.values()],
            },
          },
          results,
        },
      ],
    },
    null,
    2
  );
}
