// Screenshots of Studio (carousel posts) in headless Edge at iPhone 15 size, with simulated safe areas.
// Seeds the library with sample photos, builds a multi-slide post, and walks the main states.
// usage: node tools/studio-shot.mjs [port=8776] [prefix=studio]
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
const [port = '8776', prefix = 'studio'] = process.argv.slice(2);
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

// seed the library and mount Studio over the camera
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
await W(900); await snap('home-empty');

await page.evaluate(ids => window.__st.newPost(ids.slice(0, 3)), ids);
await W(1800); await snap('editor-layout');

// a panorama across slides 2 and 3
await page.evaluate(() => window.__st.scrollToSlide(1, false)); await W(400);
await click('[data-layout="pano2"]'); await W(1200); await snap('panorama');
// put a photo into the empty frame left by the pano: tap the cell -> picker
await page.evaluate(() => window.__st.scrollToSlide(0, false)); await W(300);
await click('[data-layout="halves"]'); await W(600);
const slide = async s => page.locator('.st-slide').nth(s).boundingBox();
let b = await slide(0);
await page.mouse.click(b.x + b.width * 0.75, b.y + b.height * 0.5); await W(900); await snap('picker');
await click('.st-pickph >> nth=3'); await click('.st-pickph >> nth=4'); await W(300); await snap('picker-selected');
await click('[data-p="add"]'); await W(1500);

// style: border, spacing, corners, paper background
await click('[data-tab="style"]'); await W(300);
await page.evaluate(() => { const set = (k, v) => { const i = document.querySelector(`[data-sl="${k}"]`); i.value = v; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }; set('margin', 0.04); set('gap', 0.024); set('radius', 0.016); });
await click('[data-bg="#f3eee4"]'); await W(900); await snap('style');
// a filter for the whole post: every photo re-renders through it; then back to none
await click('[data-filter="noir"]'); await W(6000); await snap('post-filter');
await click('[data-filter="none"]'); await W(4000);

// text
await click('[data-tab="text"]'); await W(300); await snap('text-tab');
await click('[data-font="classic"]'); await W(500);
await page.keyboard.type('Marfa, late light'); await W(300); await snap('text-edit');
await click('[data-t="done"]'); await W(700); await snap('text-selected');
// drag the text towards the seam to show guides
b = await slide(0);
const tb = await page.evaluate(() => { const st = window.__st, e = st.find(st.sel); return { x: e.x, y: e.y }; });
const sx = b.x + tb.x * b.width, sy = b.y + tb.y * b.width;
await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx + b.width * 0.3, sy + 40, { steps: 6 }); await page.mouse.move(sx + b.width * 0.5 - 1, sy + 60, { steps: 6 }); await W(300);
await snap('text-drag-guides');
await page.mouse.up(); await W(500);

// select a frame and pan its photo
await page.evaluate(() => window.__st.scrollToSlide(1, false)); await W(400);
b = await slide(1);
await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5); await W(500);
await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5); await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.5, { steps: 8 }); await page.mouse.up(); await W(500);
await snap('frame-selected');

// floating photo across the seam
await click('[data-a="deselect"]'); await W(200);
await click('[data-tab="photos"]'); await W(300); await snap('photos-tab');
await click('[data-a="float"]'); await W(700); await click('.st-pickph >> nth=0'); await W(300); await click('[data-p="add"]'); await W(1500);
await snap('floating');

await click('[data-a="deselect"]'); await W(200);
await click('[data-tab="slides"]'); await W(400); await snap('slides-tab');

await click('[data-a="preview"]'); await W(1200); await snap('preview');
await page.evaluate(() => { const s = document.querySelector('[data-ps]'); s.scrollLeft = s.clientWidth * 2; }); await W(600); await snap('preview-3');
await click('.st-prev [data-x]'); await W(500);

// swap two frames
await page.evaluate(() => window.__st.scrollToSlide(0, false)); await W(300);
b = await slide(0);
await page.mouse.click(b.x + b.width * 0.25, b.y + b.height * 0.5); await W(400);
await click('[data-a="swap"]'); await W(400); await snap('swap-mode');
await page.mouse.click(b.x + b.width * 0.75, b.y + b.height * 0.5); await W(600); await snap('swapped');
await click('[data-a="undo"]'); await W(400);
await click('[data-a="deselect"]').catch(() => {}); await W(200);

// export slides (downloads in a desktop browser: no share sheet)
await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }));
await click('[data-a="export"]'); await W(500); await snap('export-sheet');
await click('.action-sheet button[data-i="0"]'); await W(6000);
await click('[data-a="export"]'); await W(400); await click('.action-sheet button[data-i="2"]'); await W(5000);

// story format
await page.evaluate(() => window.__st.setAspect('9:16')); await W(900); await snap('story');
await page.evaluate(() => window.__st.setAspect('1:1')); await W(900); await snap('square');
await page.evaluate(() => window.__st.setAspect('4:5')); await W(500);

await click('[data-a="close"]'); await W(1400); await snap('home-posts');
// reopen from the saved document
await click('[data-post]'); await W(1800); await snap('reopened');
await click('[data-a="close"]'); await W(800);

flush();
console.log('downloads:', downloads.join(', ') || 'none');
console.log(logs.filter(l => /error|Error|fail|warn/i.test(l)).slice(0, 20).join('\n') || 'no errors');
await browser.close();
