// Dev only: measures the counter (the clipped head) for a FIT, in mark coords: bbox, and the head's top edge
// sampled across x, so the bowl can be sized for even walls. usage: node tools/head-fit.mjs '{"ay":330,...}'
import { chromium } from 'playwright-core';
import { FIT } from '../app/brand/pmark.js';
import { PANTHER_D, PANTHER_TRANSFORM } from '../app/brand/panther.js';
const f = { ...FIT, cutY: 2000, ...(process.argv[2] ? JSON.parse(process.argv[2]) : {}) };
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000"><rect width="1000" height="1000" fill="#fff"/><clipPath id="c"><path d="M${f.cutX} 0 H1000 V${f.cutY} H${f.cutX} Z"/></clipPath><g clip-path="url(#c)"><g transform="translate(${f.ax},${f.ay}) rotate(${f.rot}) scale(${f.s}) translate(-1262,-130)"><g transform="${PANTHER_TRANSFORM}"><path d="${PANTHER_D}"/></g></g></g></svg>`;
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const p = await b.newPage({ viewport: { width: 1000, height: 1000 } });
await p.setContent(`<body style="margin:0"><img id="i" src="data:image/svg+xml,${encodeURIComponent(svg)}"></body>`); await p.waitForTimeout(300);
const r = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 1000; const g = c.getContext('2d'); g.drawImage(document.getElementById('i'), 0, 0); const d = g.getImageData(0, 0, 1000, 1000).data;
  const on = (x, y) => d[(y * 1000 + x) * 4] < 128; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let y = 0; y < 1000; y++) for (let x = 0; x < 1000; x++) if (on(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const top = [], right = [];
  for (let x = x0; x <= x1; x += 25) { let y = 0; while (y < 1000 && !on(x, y)) y++; top.push(x + ':' + y); }
  for (let y = y0; y <= y1; y += 25) { let x = 999; while (x > 0 && !on(x, y)) x--; right.push(y + ':' + x); }
  return { bbox: [x0, y0, x1, y1], top: top.join(' '), right: right.join(' ') }; });
console.log(JSON.stringify(r)); await b.close();
