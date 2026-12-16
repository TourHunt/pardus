// Screenshots of Projects (the Scrl-style canvas editor) in headless Edge at iPhone 15 size, with simulated safe areas.
// Seeds the library with sample photos, starts a blank canvas, adds every kind of layer, and exports.
// usage: node tools/projects-shot.mjs [port=8775] [prefix=pj]
// Sample photos come from SAMPLES (read only, never copied into the repo).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright-core'); } catch { pw = require('C:/Users/mlgmj/FilmCam/node_modules/playwright-core'); }
const { chromium } = pw;
const OUT = path.join(HERE, '..', '.impeccable', 'review'); fs.mkdirSync(OUT, { recursive: true });
const [port = '8775', prefix = 'pj'] = process.argv.slice(2);
const SAMPLES = 'C:/Users/mlgmj/FilmCam/tools/samples';
const files = ['landscape.jpg', 'lake.jpg', 'people.jpg', 'night.jpg'].map(f => path.join(SAMPLES, f)).filter(f => fs.existsSync(f));
files.push(path.join(HERE, '..', 'app', 'samples', 'sample.jpg'));

const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, permissions: ['camera'], acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.stack || e.message}`));
const downloads = [];
page.on('download', async d => { const f = path.join(OUT, `${prefix}-export-${downloads.length + 1}.jpg`); downloads.push(f); await d.saveAs(f); });
await page.addInitScript(() => {
  localStorage.setItem('pardus.seen', '1');
  document.addEventListener('DOMContentLoaded', () => {
    document.documentElement.style.setProperty('--sat', '59px'); document.documentElement.style.setProperty('--sab', '34px');
    dispatchEvent(new Event('pardus-insets'));
  });
});
await page.route('**/__sample/*', r => { const f = files[+r.request().url().split('/').pop()]; r.fulfill({ body: fs.readFileSync(f), contentType: 'image/jpeg' }); });
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForTimeout(2500);

let n = 0;
const snap = async name => { const f = path.join(OUT, `${prefix}-${String(++n).padStart(2, '0')}-${name}.png`); await page.screenshot({ path: f }); console.log(f); };
const W = ms => page.waitForTimeout(ms);
const flush = () => fs.writeFileSync(path.join(OUT, `${prefix}-console.txt`), logs.join('\n'));
const fail = e => { logs.push(`[shot] ${e?.stack || e}`); flush(); console.log(logs.slice(-30).join('\n')); process.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);
const click = async sel => { await page.locator(sel).first().click(); };

// seed the library and mount Projects over the camera
const ids = await page.evaluate(async count => {
  const { photos } = await import('./store.js');
  const { thumbBlob } = await import('./film.js');
  const out = [];
  for (let i = 0; i < count; i++) {
    const blob = await (await fetch('/__sample/' + i)).blob(), bmp = await createImageBitmap(blob);
    out.push(await photos.add({ source: 'import', name: 'Sample ' + i, original: blob, edit: { film: null, adjust: null }, w: bmp.width, h: bmp.height, thumb: await thumbBlob(bmp), ts: Date.now() - i * 1000 }));
  }
  const { Studio } = await import('./studio.js');
  const el = document.getElementById('screen-studio');
  window.__st = new Studio({ el, onBack: () => el.classList.remove('on') });
  el.classList.add('on');
  await window.__st.open();
  return out;
}, files.length);
await W(900); await snap('home');

// New Project: the canvas first
await click('.st-home [data-a="new"]'); await W(700); await snap('new-project');
await click('[data-size="4:5"]'); await W(1200); await snap('blank');

// media from the library, as layers
await click('[data-t="media"]'); await W(600); await snap('media-sheet');
await click('[data-m="lib"]'); await W(900);
await click('.st-pickph >> nth=0'); await click('.st-pickph >> nth=1'); await W(200);
await click('[data-p="add"]'); await W(1600); await snap('photos-added');
await click('[data-t="format"]'); await W(500); await snap('photo-format');
await click('[data-fr="polaroid"]'); await W(500); await snap('polaroid');
await click('[data-b="done"]'); await W(400);

// text
await click('[data-t="text"]'); await W(500);
await page.locator('.st-text textarea').fill('Summer, on film'); await click('[data-t="done"]'); await W(700); await snap('text-selected');
await click('[data-t="format"]'); await W(500); await snap('text-format');
await click('[data-hl="#f2a23a"]'); await W(300);
await click('[data-t="position"]'); await W(400); await snap('text-position');
await click('[data-b="done"]'); await W(400);

// sticker and shape
await click('[data-t="sticker"]'); await W(700); await snap('stickers');
await page.locator('.pj-search input').fill('tape'); await W(300); await snap('stickers-search');
await click('[data-st="tp-masking"]'); await W(700); await snap('sticker-added');
await click('[data-b="done"]'); await W(400); await click('[data-t="sticker"]'); await W(700); await click('[data-tab="botanical"]'); await W(900); await snap('stickers-botanical');
await click('[data-st="bt-daisy"]'); await W(700);
await click('[data-t="edit"]'); await W(600);
await page.evaluate(() => { for (const [k, v] of [['adj-temp', 60], ['adj-fade', 40], ['adj-grain', 50]]) { const x = document.querySelector(`[data-sl="${k}"]`); x.value = v; x.dispatchEvent(new Event('input', { bubbles: true })); x.dispatchEvent(new Event('change', { bubbles: true })); } });
await W(700); await snap('sticker-adjust');
await click('[data-a="restk"]'); await W(700); await click('[data-tab="stamp"]'); await W(900); await snap('stickers-replace');
await click('[data-st="sl-wax"]'); await W(700); await click('[data-t="edit"]'); await W(500);
await click('[data-b="done"]'); await W(300);
await click('[data-t="shape"]'); await W(700); await snap('shapes');
await click('[data-sh="star"]'); await W(600);
await click('[data-t="opacity"]'); await W(400); await snap('shape-opacity');
await click('[data-b="done"]'); await W(300);

// New Layer sheet -> widget
await click('[data-t="add"]'); await W(600); await snap('new-layer');
await click('[data-kind="widget"]'); await W(700); await snap('widgets');
await click('[data-wg="stamp"]'); await W(600); await click('[data-b="done"]'); await W(300);

// drawing
await click('[data-t="add"]'); await W(500); await click('[data-kind="draw"]'); await W(600);
let b = await page.locator('.st-slide').first().boundingBox();
await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.8); await page.mouse.down();
for (let i = 1; i <= 16; i++) await page.mouse.move(b.x + b.width * (0.2 + i * 0.03), b.y + b.height * (0.8 - Math.sin(i / 3) * 0.08));
await page.mouse.up(); await W(300); await snap('drawing');
await click('[data-d="done"]'); await W(600); await snap('drawing-done');
await click('[data-b="done"]'); await W(300);

// pages: add one, the page menu, layers
await click('[data-a="add-slide"]'); await W(900); await snap('page-added');
await click('[data-pmore="0"]'); await W(500); await snap('page-menu');
await click('.action-sheet button[data-i="-1"]'); await W(400);
await page.evaluate(() => window.__st.scrollToSlide(0, false)); await W(300);
await click('[data-b="layers"]'); await W(700); await snap('layers');
await click('.pj-sheet [data-sx]'); await W(500);
await click('[data-b="canvas"]'); await W(500); await snap('canvas-tray');
await click('[data-b="canvas"]'); await W(300);

// grid into page 2, fill a cell
await page.evaluate(() => window.__st.scrollToSlide(1, false)); await W(400);
await click('[data-t="add"]'); await W(500); await click('[data-kind="grid"]'); await W(600); await snap('grid-sheet');
await click('[data-layout="halves"]'); await W(800);
b = await page.locator('.st-slide').nth(1).boundingBox();
await page.mouse.click(b.x + b.width * 0.25, b.y + b.height * 0.5); await W(800);
await click('.st-pickph >> nth=2'); await click('.st-pickph >> nth=3'); await click('[data-p="add"]'); await W(1500); await snap('grid-filled');

// preview and export (downloads in a desktop browser: no share sheet)
await click('[data-a="preview"]'); await W(900); await snap('preview');
await click('.st-prev [data-x]'); await W(400);
await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }));
await click('[data-a="export"]'); await W(500); await snap('export-sheet');
await click('.action-sheet button[data-i="0"]'); await W(7000);

// a story: one page, no carousel
await click('[data-a="close"]'); await W(900); await snap('home-after');
await page.evaluate(ids => window.__st.newPost(ids.slice(0, 3), { aspect: '9:16' }), ids); await W(2000); await snap('story');

flush();
console.log('downloads:', downloads.join(', ') || 'none');
console.log(logs.filter(l => /error|Error|fail|warn/i.test(l)).slice(0, 20).join('\n') || 'no errors');
await browser.close();
