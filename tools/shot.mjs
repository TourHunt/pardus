// Phone-sized screenshots of the app in headless Edge with a fake camera feed (a sample photo looped as video).
// usage: node tools/shot.mjs <out-prefix> [steps...]   steps: intro@<ms> | skip | stock | adjust | dial | darkroom | shoot | night | roll
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', '.impeccable', 'review'); fs.mkdirSync(OUT, { recursive: true });
const [prefix = 'phone', ...steps] = process.argv.slice(2);
const feed = path.join(HERE, 'samples', 'feed.mjpeg');
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
if (fs.existsSync(feed)) args.push(`--use-file-for-fake-video-capture=${feed}`);
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args });
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, permissions: ['camera'] });
const page = await ctx.newPage();
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
await page.addInitScript(() => { if (!location.search.includes('first')) localStorage.setItem('pardus.seenIntro', '1'); });
const url = 'http://127.0.0.1:8775/' + (steps.includes('first') ? '?first' : '');
await page.goto(url);
let n = 0;
const snap = async name => { const f = path.join(OUT, `${prefix}-${String(++n).padStart(2, '0')}-${name}.png`); await page.screenshot({ path: f }); console.log(f); };
const flush = () => fs.writeFileSync(path.join(OUT, `${prefix}-console.txt`), logs.join('\n'));
process.on('uncaughtException', e => { logs.push(`[shot] ${e.message}`); flush(); console.log(logs.slice(-30).join('\n')); process.exit(1); });
process.on('unhandledRejection', e => { logs.push(`[shot] ${e?.message || e}`); flush(); console.log(logs.slice(-30).join('\n')); process.exit(1); });
for (const s of steps) {
  if (s === 'first') continue;
  if (s.startsWith('intro@')) { await page.waitForTimeout(+s.slice(6)); await snap(s.replace('@', '')); continue; }
  if (s === 'wait') { await page.waitForTimeout(1500); continue; }
  if (s === 'skip') { await page.waitForTimeout(1600); await page.waitForSelector('.intro', { state: 'detached', timeout: 15000 }).catch(() => {}); await page.waitForTimeout(1200); await snap('camera'); continue; }
  if (s === 'stock') { await page.click('#btn-stock'); await page.waitForTimeout(2500); await snap('stock'); await page.click('#sheet-stock [data-close]'); await page.waitForTimeout(600); continue; }
  if (s === 'adjust') { await page.click('#btn-adjust'); await page.waitForTimeout(800); await snap('adjust'); await page.click('#sheet-adjust [data-close]'); await page.waitForTimeout(600); continue; }
  if (s === 'dial') { await page.click('#chip-ev'); await page.waitForTimeout(300); const b = await page.locator('#dial').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 - 60, b.y + 20, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(400); await snap('dial'); continue; }
  if (s === 'shoot') { await page.click('#shutter'); await page.waitForTimeout(350); await snap('developing'); await page.waitForTimeout(3500); await snap('developed'); await page.click('#dev-close'); await page.waitForTimeout(500); continue; }
  if (s === 'darkroom') { await page.click('[data-mode=darkroom]'); await page.waitForTimeout(900); await snap('darkroom-empty'); await page.setInputFiles('#file-pick', path.join(HERE, 'samples', 'landscape.jpg')); await page.waitForTimeout(4000); await snap('darkroom'); await page.click('#screen-darkroom [data-back]'); await page.waitForTimeout(600); continue; }
  if (s === 'night') { await page.click('#btn-night'); await page.waitForTimeout(700); await snap('night'); await page.click('#screen-night [data-back]'); await page.waitForTimeout(600); continue; }
  if (s === 'roll') { await page.click('#btn-roll'); await page.waitForTimeout(900); await snap('roll'); await page.click('#screen-roll [data-back]'); await page.waitForTimeout(600); continue; }
}
fs.writeFileSync(path.join(OUT, `${prefix}-console.txt`), logs.join('\n'));
console.log(logs.filter(l => /error|Error/.test(l)).slice(0, 20).join('\n') || 'no errors');
await browser.close();
