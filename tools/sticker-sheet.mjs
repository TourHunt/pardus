// Contact sheet of every sticker, on a paper-white page and on a dark page, so the library can be judged at a glance.
// usage: node tools/sticker-sheet.mjs [port] [cat] [adjust-json]  →  tools/out/stickers-<cat|all>.png
// env ONLY=<id regex> LIGHT=1 (light half only) CELL=<px> COLS=<n> for a closer look; STRIPES=1 lays a striped backing under the light half to show translucency
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright-core'); } catch { pw = require(new URL('../node_modules/playwright-core', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')); }
const [port = '8775', cat = 'all', adj = ''] = process.argv.slice(2);
const browser = await pw.chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await (await browser.newContext({ viewport: { width: 400, height: 400 } })).newPage();
const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') errs.push(m.text()); });
await page.goto(`http://127.0.0.1:${port}/blank.html`).catch(() => {});
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
const opt = { cell: +(process.env.CELL || 230), cols: +(process.env.COLS || 6), stripes: !!process.env.STRIPES, only: process.env.ONLY || '', light: !!process.env.LIGHT };
const url = await page.evaluate(async ({ cat, adj, opt }) => {
  const L = await import('/layers.js');
  const list = L.STICKERS.filter(s => (cat === 'all' || s.cat === cat) && (!opt.only || new RegExp(opt.only).test(s.id))), cell = opt.cell, cols = opt.cols, rows = Math.ceil(list.length / cols);
  await L.preloadStickers(list);
  const c = document.createElement('canvas'); c.width = cols * cell * (opt.light ? 1 : 2); c.height = rows * cell; const g = c.getContext('2d');
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, cols * cell, c.height);
  if (opt.stripes) { g.strokeStyle = 'rgba(60,70,90,.35)'; g.lineWidth = 6; for (let x = -c.height; x < cols * cell; x += 22) { g.beginPath(); g.moveTo(x, c.height); g.lineTo(x + c.height, 0); g.stroke(); } } g.fillStyle = '#1c1c1e'; g.fillRect(cols * cell, 0, cols * cell, c.height);
  const a = adj ? JSON.parse(adj) : null;
  for (const half of opt.light ? [0] : [0, 1]) list.forEach((s, i) => {
    const x = half * cols * cell + (i % cols) * cell, y = Math.floor(i / cols) * cell, pad = 26, bw = cell - pad * 2, bh = cell - pad * 2 - 18;
    let w = bw, h = w / s.ar; if (h > bh) { h = bh; w = h * s.ar; }
    g.save(); g.translate(x + (cell - w) / 2, y + pad + (bh - h) / 2); L.drawSticker(g, { st: s.id, adj: a }, w, h); g.restore();
    g.fillStyle = half ? '#999' : '#666'; g.font = Math.round(13 * cell / 230) + 'px system-ui'; g.textAlign = 'center'; g.fillText(s.name, x + cell / 2, y + cell - 10);
  });
  return c.toDataURL('image/png');
}, { cat, adj, opt });
fs.mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
const out = new URL(`./out/stickers-${cat}${adj ? '-adj' : ''}.png`, import.meta.url);
fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
console.log(decodeURIComponent(out.pathname).replace(/^\/(\w:)/, '$1'));
console.log(errs.length ? errs.join('\n') : 'no errors');
await browser.close();
