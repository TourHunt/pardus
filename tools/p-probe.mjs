// Dev only: draws a candidate P path over the panther (grid) and as the small tile, side by side.
// usage: node tools/p-probe.mjs "<path d>" <stroke> <out.png>
import { chromium } from 'playwright-core';
import { PANTHER_W, PANTHER_H, PANTHER_D, PANTHER_TRANSFORM } from '../app/brand/panther.js';
const [d, sw = '34', out = '.impeccable/review/p-probe.png'] = process.argv.slice(2);
const cat = (fill, extra = '') => `<g transform="${PANTHER_TRANSFORM}"><path fill="${fill}" d="${PANTHER_D}"/></g><path d="${d}" ${sw === "fill" ? `fill="#F2A23A" fill-rule="evenodd"` : `fill="none" stroke="#F2A23A" stroke-width="${sw}" stroke-linecap="butt" stroke-linejoin="round"`}/>${extra}`;
let g = '';
for (let x = 0; x <= PANTHER_W; x += 50) g += `<line x1="${x}" y1="0" x2="${x}" y2="${PANTHER_H}" stroke="#fff2"/>${x % 100 ? '' : `<text x="${x + 2}" y="16" font-size="14" fill="#fff8">${x}</text>`}`;
for (let y = 0; y <= PANTHER_H; y += 50) g += `<line x1="0" y1="${y}" x2="${PANTHER_W}" y2="${y}" stroke="#fff2"/>${y % 100 ? '' : `<text x="2" y="${y - 2}" font-size="14" fill="#fff8">${y}</text>`}`;
const html = `<body style="margin:0;background:#333;display:flex;gap:20px;align-items:center">
<svg viewBox="300 40 700 560" width="900" height="720" style="background:#F2A23A">${cat('#111', g)}</svg>
<div style="display:grid;gap:20px"><svg viewBox="0 0 ${PANTHER_W} ${PANTHER_H}" width="300" style="background:#F2A23A">${cat('#111')}</svg>
<svg viewBox="0 0 ${PANTHER_W} ${PANTHER_H}" width="90" style="background:#F2A23A">${cat('#111')}</svg></div></body>`;
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const p = await b.newPage({ viewport: { width: 1240, height: 740 } });
await p.setContent(html); await p.screenshot({ path: out }); await b.close(); console.log(out);
