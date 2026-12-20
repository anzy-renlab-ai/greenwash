// Self-contained interactive editorial forensic HTML autopsy report.
// Zero external dependencies, zero CDN calls, works 100% offline.

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildFixPrompt(report) {
  const top = report.findings.slice(0, 20);
  if (top.length === 0) return 'All audited tests passed greenwash with zero findings.';
  const lines = [
    `greenwash found ${report.stats.provenFindings} PROVEN test lies and ${report.stats.suspiciousFindings} suspicious patterns (Honesty Score ${report.score}/100, Grade ${report.grade}).`,
    'Fix every item below by writing real behavioral assertions that fail when the implementation is broken. Do NOT weaken assertions, skip tests, or mock the code under test:',
    '',
  ];
  for (const f of top) {
    lines.push(`- [${f.tier}][${f.rule}] ${f.file}:${f.line} — ${f.message}`);
  }
  return lines.join('\n');
}

export function renderHtmlReport(report) {
  const s = report.stats;
  const payload = JSON.stringify({
    score: report.score,
    grade: report.grade,
    mode: report.mode,
    durationMs: report.durationMs,
    stats: s,
    findings: report.findings,
    mutants: report.mutants || [],
    fixPrompt: buildFixPrompt(report),
  }).replace(/</g, '\\u003c');

  const gradeColor =
    report.grade === 'A'
      ? '#2fd158'
      : report.grade === 'B'
      ? '#5ac8fa'
      : report.grade === 'C'
      ? '#f5a623'
      : '#ff453a';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>greenwash Autopsy · ${report.score}/100 (Grade ${escHtml(report.grade)})</title>
<style>
  :root {
    --bg: #0b0c0f;
    --panel: #12141a;
    --panel-2: #171a22;
    --border: #252934;
    --fg: #f2efe9;
    --muted: #8b91a0;
    --red: #ff453a;
    --red-bg: rgba(255, 69, 58, 0.12);
    --amber: #f5a623;
    --amber-bg: rgba(245, 166, 35, 0.12);
    --green: #2fd158;
    --green-bg: rgba(47, 209, 88, 0.12);
    --grade: ${gradeColor};
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Helvetica, Arial, sans-serif;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--sans);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 40px 24px 80px; }
  header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 24px;
    padding-bottom: 28px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .brand { font-family: var(--mono); font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
  h1 { margin: 8px 0 6px; font-size: 34px; letter-spacing: -0.03em; line-height: 1.1; }
  .sub { margin: 0; color: var(--muted); font-size: 14px; font-family: var(--mono); }
  .grade-box {
    display: flex;
    align-items: center;
    gap: 18px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-left: 4px solid var(--grade);
    padding: 16px 22px;
    border-radius: 10px;
  }
  .grade-letter { font-family: var(--mono); font-size: 46px; font-weight: 800; line-height: 1; color: var(--grade); }
  .grade-meta { font-family: var(--mono); font-size: 13px; color: var(--muted); }
  .grade-meta strong { display: block; font-size: 20px; color: var(--fg); }

  .kpis {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 14px;
    margin: 24px 0 28px;
  }
  .kpi {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px 18px;
  }
  .kpi .label { font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
  .kpi .val { font-family: var(--mono); font-size: 28px; font-weight: 700; margin-top: 6px; }
  .kpi.red .val { color: var(--red); }
  .kpi.amber .val { color: var(--amber); }
  .kpi.green .val { color: var(--green); }

  .toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 18px;
  }
  .pills { display: flex; gap: 8px; flex-wrap: wrap; }
  .pill {
    background: var(--panel);
    color: var(--muted);
    border: 1px solid var(--border);
    padding: 7px 13px;
    border-radius: 999px;
    font-family: var(--mono);
    font-size: 12px;
    cursor: pointer;
  }
  .pill.active { background: var(--fg); color: var(--bg); border-color: var(--fg); font-weight: 700; }
  .actions { display: flex; gap: 10px; align-items: center; }
  .search {
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--fg);
    padding: 8px 12px;
    border-radius: 8px;
    font-family: var(--mono);
    font-size: 12px;
    min-width: 220px;
  }
  .btn {
    background: var(--fg);
    color: var(--bg);
    border: none;
    padding: 8px 14px;
    border-radius: 8px;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }
  .btn:hover { opacity: 0.9; }

  .finding {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 18px 20px;
    margin-bottom: 12px;
  }
  .finding.PROVEN { border-left: 3px solid var(--red); }
  .finding.SUSPICIOUS { border-left: 3px solid var(--amber); }
  .f-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
  .f-loc { font-family: var(--mono); font-size: 13px; color: #7dd3fc; }
  .tags { display: flex; gap: 8px; align-items: center; }
  .tag {
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 4px;
    letter-spacing: 0.04em;
  }
  .tag.PROVEN { background: var(--red-bg); color: var(--red); }
  .tag.SUSPICIOUS { background: var(--amber-bg); color: var(--amber); }
  .tag.rule { background: var(--panel-2); color: var(--fg); border: 1px solid var(--border); }
  .f-msg { font-size: 15px; margin: 4px 0 10px; }
  pre.snip {
    margin: 0 0 10px;
    padding: 12px 14px;
    background: #08090c;
    border: 1px solid var(--border);
    border-radius: 8px;
    font-family: var(--mono);
    font-size: 12.5px;
    overflow-x: auto;
    line-height: 1.55;
  }
  .diff-del { color: var(--red); display: block; }
  .diff-add { color: var(--green); display: block; }
  .f-fix { font-size: 13px; color: var(--muted); }
  .empty {
    text-align: center;
    padding: 56px 24px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    color: var(--green);
    font-family: var(--mono);
  }
  footer { margin-top: 48px; padding-top: 20px; border-top: 1px solid var(--border); font-family: var(--mono); font-size: 12px; color: var(--muted); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
  footer a { color: var(--fg); text-decoration: none; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <div class="brand">greenwash v${escHtml(report.version)} · Test Honesty Autopsy</div>
      <h1>Passing tests that prove nothing.</h1>
      <p class="sub">${escHtml(report.root)} · mode=${escHtml(report.mode)} · ${report.durationMs}ms</p>
    </div>
    <div class="grade-box">
      <div class="grade-letter">${escHtml(report.grade)}</div>
      <div class="grade-meta">
        <strong>${report.score} / 100</strong>
        Honesty Score
      </div>
    </div>
  </header>

  <section class="kpis">
    <div class="kpi"><div class="label">Tests Scanned</div><div class="val">${s.totalTests}</div></div>
    <div class="kpi ${s.provenFindings > 0 ? 'red' : 'green'}"><div class="label">Proven Lies</div><div class="val">${s.provenFindings}</div></div>
    <div class="kpi ${s.suspiciousFindings > 0 ? 'amber' : ''}"><div class="label">Suspicious</div><div class="val">${s.suspiciousFindings}</div></div>
    <div class="kpi ${s.mutantsSurvived > 0 ? 'red' : s.mutantsRun > 0 ? 'green' : ''}"><div class="label">Mutation Kill Rate</div><div class="val">${s.mutantsRun > 0 ? `${s.mutationKillRate}%` : '—'}</div></div>
  </section>

  <div class="toolbar">
    <div class="pills" id="pills">
      <button class="pill active" data-filter="ALL">All (${report.findings.length})</button>
      <button class="pill" data-filter="PROVEN">PROVEN (${s.provenFindings})</button>
      <button class="pill" data-filter="SUSPICIOUS">SUSPICIOUS (${s.suspiciousFindings})</button>
      <button class="pill" data-filter="zombie-green">Zombie-Green (${s.mutantsSurvived})</button>
    </div>
    <div class="actions">
      <input class="search" id="search" placeholder="Filter file, rule, or message…" />
      <button class="btn" id="copy-fix">Copy Fix Prompt for AI</button>
    </div>
  </div>

  <main id="list"></main>

  <footer>
    <span>Generated locally by greenwash — zero LLM, zero telemetry.</span>
    <a href="https://github.com/anzy-renlab-ai/greenwash" target="_blank" rel="noopener">github.com/anzy-renlab-ai/greenwash</a>
  </footer>
</div>

<script>
const DATA = ${payload};
let activeFilter = 'ALL';
const listEl = document.getElementById('list');
const searchEl = document.getElementById('search');

function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function renderSnippet(snip) {
  if (!snip) return '';
  const html = snip.split('\\n').map(l => {
    if (l.startsWith('- ')) return '<span class="diff-del">' + esc(l) + '</span>';
    if (l.startsWith('+ ')) return '<span class="diff-add">' + esc(l) + '</span>';
    return '<span>' + esc(l) + '</span>';
  }).join('\\n');
  return '<pre class="snip">' + html + '</pre>';
}

function render() {
  const q = searchEl.value.trim().toLowerCase();
  const rows = DATA.findings.filter(f => {
    if (activeFilter === 'PROVEN' && f.tier !== 'PROVEN') return false;
    if (activeFilter === 'SUSPICIOUS' && f.tier !== 'SUSPICIOUS') return false;
    if (activeFilter === 'zombie-green' && f.rule !== 'zombie-green') return false;
    if (q && !(f.file + ' ' + f.rule + ' ' + f.message + ' ' + f.testName).toLowerCase().includes(q)) return false;
    return true;
  });

  if (rows.length === 0) {
    listEl.innerHTML = '<div class="empty">✓ No findings match the current filter.</div>';
    return;
  }

  listEl.innerHTML = rows.map(f => \`
    <article class="finding \${esc(f.tier)}">
      <div class="f-top">
        <span class="f-loc">\${esc(f.file)}:\${f.line}</span>
        <div class="tags">
          <span class="tag \${esc(f.tier)}">\${esc(f.tier)}</span>
          <span class="tag rule">\${esc(f.rule)}</span>
        </div>
      </div>
      <div class="f-msg">\${esc(f.message)}</div>
      \${renderSnippet(f.snippet)}
      <div class="f-fix">Fix: \${esc(f.fix)}</div>
    </article>
  \`).join('');
}

document.getElementById('pills').addEventListener('click', (e) => {
  const btn = e.target.closest('.pill');
  if (!btn) return;
  activeFilter = btn.dataset.filter;
  document.querySelectorAll('.pill').forEach(p => p.classList.toggle('active', p === btn));
  render();
});

searchEl.addEventListener('input', render);

document.getElementById('copy-fix').addEventListener('click', async () => {
  const btn = document.getElementById('copy-fix');
  try {
    await navigator.clipboard.writeText(DATA.fixPrompt);
    btn.textContent = 'Copied fix prompt ✓';
    setTimeout(() => { btn.textContent = 'Copy Fix Prompt for AI'; }, 1800);
  } catch {
    btn.textContent = 'Copy failed';
  }
});

render();
</script>
</body>
</html>
`;
}
