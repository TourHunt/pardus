// Renders the panther with a 50-unit grid (or the tile mark) to place the P rosette. Dev only.
import { chromium } from 'playwright-core';
import { pantherSVG, PANTHER_W, PANTHER_H } from '../app/brand/panther.js';
import { markSVG } from '../app/brand/mark.js';
const [mode = 'grid', out = '.impeccable/review/logo.png'] = process.argv.slice(2);
let html;
if (mode === 'grid') {
  let g = '';
  for (let x = 0; x <= PANTHER_W; x += 50) g += `<line x1="${x}" y1="0" x2="${x}" y2="${PANTHER_H}" stroke="${x % 250 ? '#f003' : '#f00a'}"/>${x % 250 ? '' : `<text x="${x + 3}" y="20" font-size="18" fill="red">${x}</text>`}`;
  for (let y = 0; y <= PANTHER_H; y += 50) g += `<line x1="0" y1="${y}" x2="${PANTHER_W}" y2="${y}" stroke="${y % 250 ? '#00f3' : '#00fa'}"/>${y % 250 ? '' : `<text x="3" y="${y - 3}" font-size="18" fill="blue">${y}</text>`}`;
  html = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PANTHER_W} ${PANTHER_H}" width="1536" height="767" style="background:#F2A23A">${pantherSVG({ fill: '#111' })}${g}</svg>`;
} else html = markSVG({ size: +mode || 512 });
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const p = await b.newPage({ viewport: { width: mode === 'grid' ? 1536 : (+mode || 512), height: mode === 'grid' ? 767 : (+mode || 512) } });
await p.setContent(`<body style="margin:0;background:#333">${html}</body>`);
await p.screenshot({ path: out }); await b.close(); console.log(out);
