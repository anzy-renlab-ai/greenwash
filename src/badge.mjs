// Static SVG badge generator for Honesty Score.

export function renderScoreBadgeSvg({ score, grade }) {
  const color =
    grade === 'A'
      ? '#2fd158'
      : grade === 'B'
      ? '#38bdf8'
      : grade === 'C'
      ? '#f5a623'
      : '#ff453a';

  const rightText = `${score}/100 · ${grade}`;
  const leftW = 92;
  const rightW = 86;
  const totalW = leftW + rightW;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="20" role="img" aria-label="greenwash: ${rightText}">
  <linearGradient id="g" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r"><rect width="${totalW}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${leftW}" height="20" fill="#181b22"/>
    <rect x="${leftW}" width="${rightW}" height="20" fill="${color}"/>
    <rect width="${totalW}" height="20" fill="url(#g)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11" font-weight="700">
    <text x="${leftW / 2}" y="14">greenwash</text>
    <text x="${leftW + rightW / 2}" y="14" fill="#0b0c0f">${rightText}</text>
  </g>
</svg>
`;
}
