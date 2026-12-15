// Dev only: the mark large (with a grid) and at icon sizes.
import { chromium } from 'playwright-core';
import { pmarkSVG } from '../app/brand/pmark.js';
const out = process.argv[2] || '.impeccable/review/pmark.png';
let g = ''; for (let v = 0; v <= 1000; v += 50) g += `<line x1="${v}" y1="0" x2="${v}" y2="1000" stroke="${v % 100 ? '#0002' : '#0005'}"/><line x1="0" y1="${v}" x2="1000" y2="${v}" stroke="${v % 100 ? '#0002' : '#0005'}"/>${v % 100 ? '' : `<text x="${v + 2}" y="14" font-size="13">${v}</text><text x="2" y="${v - 2}" font-size="13">${v}</text>`}`;
const t = (w, r) => `<svg viewBox="70 10 1000 1000" width="${w}" style="background:#F2A23A;border-radius:${r}px">${pmarkSVG({ fill: '#0B0A09' })}</svg>`;
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const p = await b.newPage({ viewport: { width: 1000, height: 640 } });
await p.setContent(`<body style="margin:0;background:#333;display:flex;gap:16px;padding:10px;align-items:center"><svg viewBox="200 20 750 900" width="520" style="background:#F2A23A">${pmarkSVG({ fill: '#111' })}${g}</svg>
<div style="display:grid;gap:14px;justify-items:center">${t(240, 54)}<div style="display:flex;gap:12px;align-items:center">${t(60, 13)}${t(40, 9)}${t(29, 6)}</div></div></body>`);
await p.screenshot({ path: out }); await b.close(); console.log(out);
