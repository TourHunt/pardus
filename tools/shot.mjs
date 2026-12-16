// iPhone 15-sized screenshots of the app in headless Edge, with a fake camera feed (a sample photo looped as video)
// and the iPhone's safe areas simulated (59 pt top with the Dynamic Island, 34 pt bottom).
// usage: node tools/shot.mjs <out-prefix> [steps...]
// steps: first | launch@<ms> | cam | film | photo | filmsheet | yourview | settings | ev | flash | nightmode | shoot | viewer
//        | edit | tool:<film|light|color|effects|detail|crop> | curve | cancel | done | darkroom | import | newproject
//        | allphotos | project | look | sky | back | wait | snap:<name>
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', '.impeccable', 'review'); fs.mkdirSync(OUT, { recursive: true });
const [prefix = 'phone', ...steps] = process.argv.slice(2);
const feed = path.join(HERE, 'samples', 'feed.mjpeg');
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
if (fs.existsSync(feed)) args.push(`--use-file-for-fake-video-capture=${feed}`);
// PARDUS_BROWSER=webkit runs the same steps in WebKit (Safari's engine, as in the iPhone app); default is Edge
const WK = process.env.PARDUS_BROWSER === 'webkit';
// WebKit gets a real (non-private) profile: private WebKit sessions can't keep Blobs in IndexedDB, the app can
const wkDir = WK ? fs.mkdtempSync(path.join(os.tmpdir(), 'pardus-wk-')) : null;
const browser = WK ? null : await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args });
const ctxOpts = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: !WK, hasTouch: true, ...(WK ? {} : { permissions: ['camera'] }) };
const ctx = WK ? await webkit.launchPersistentContext(wkDir, { headless: true, ...ctxOpts }) : await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", e => logs.push(`[pageerror] ${e.stack || e.message}`));
page.on('dialog', d => d.accept(d.message().includes('Project') || d.message().includes('project') ? 'Weekend in Marfa' : undefined));
const first = steps.includes('first');
await page.addInitScript(f => {
  if (!f) localStorage.setItem('pardus.seen', '1');
  // what the native shell does: push the window's safe-area insets as CSS vars, then announce them
  document.addEventListener('DOMContentLoaded', () => {
    document.documentElement.style.setProperty('--sat', '59px'); document.documentElement.style.setProperty('--sab', '34px');
    dispatchEvent(new Event('pardus-insets'));
  });
}, first);
await page.goto('http://127.0.0.1:8775/');
let n = 0;
const snap = async name => { const f = path.join(OUT, `${prefix}-${String(++n).padStart(2, '0')}-${name}.png`); await page.screenshot({ path: f }); console.log(f); };
const flush = () => fs.writeFileSync(path.join(OUT, `${prefix}-console.txt`), logs.join('\n'));
const fail = e => { logs.push(`[shot] ${e?.message || e}`); flush(); console.log(logs.slice(-30).join('\n')); process.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);
const W = ms => page.waitForTimeout(ms);
const click = async sel => { await page.locator(sel).first().click(); };
for (const s of steps) {
  if (s === 'first') continue;
  if (s.startsWith('launch@')) { await W(+s.slice(7)); await snap(s.replace('@', '-')); continue; }
  if (s.startsWith('snap:')) { await snap(s.slice(5)); continue; }
  // click:<css selector>  ·  js:<expression run in the page>  ·  tapvf:<x%>,<y%>  ·  hold:<selector>
  if (s.startsWith('hold:')) {         // hold:<selector> presses and holds for 650 ms (long press)
    const b = await page.locator(s.slice(5)).first().boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await W(650); await page.mouse.up(); await W(500); continue;
  }
  if (s.startsWith('click:')) { await click(s.slice(6)); await W(700); continue; }
  if (s.startsWith('js:')) { await page.evaluate(s.slice(3)); await W(700); continue; }
  if (s.startsWith('tapvf:')) {
    const [px, py] = s.slice(6).split(',').map(Number), b = await page.locator('#vfbox').boundingBox();
    await page.mouse.click(b.x + b.width * px / 100, b.y + b.height * py / 100); await W(500); continue;
  }
  if (s.startsWith('dragzoom:')) {    // dragzoom:<dx> across the zoom chips; snapshot while the wheel shows
    const b = await page.locator('#zooms').boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + +s.slice(9), y, { steps: 12 }); await W(200); await snap('zoom-wheel'); await page.mouse.up(); await W(300); continue;
  }
  if (s.startsWith('dragvf:')) {      // dragvf:<x%>,<y%>,<dx>,<dy>
    const [px, py, dx, dy] = s.slice(7).split(',').map(Number), b = await page.locator('#vfbox').boundingBox();
    const x = b.x + b.width * px / 100, y = b.y + b.height * py / 100;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 10 }); await page.mouse.up(); await W(300); continue;
  }
  if (s.startsWith('tool:')) { await click(`.editor [data-tool="${s.slice(5)}"]`); await W(1500); await snap('tool-' + s.slice(5)); continue; }
  switch (s) {
    case 'wait': await W(1500); break;
    case 'continue': await click('.welcome .btn-primary'); await W(1800); await snap('after-welcome'); break;
    case 'cam': await page.waitForSelector('.launch', { state: 'detached', timeout: 15000 }).catch(() => {}); await W(1500); await snap('camera'); break;
    case 'film': await click('.mode[data-mode="film"]'); await W(1800); await snap('film-mode'); break;
    case 'photo': await click('.mode[data-mode="photo"]'); await W(900); await snap('photo-mode'); break;
    case 'filmsheet': await click('#btn-film'); await W(3500); await snap('film-sheet'); break;
    case 'yourview': await click('#film-src [data-src="live"]'); await W(3000); await snap('film-sheet-live'); break;
    case 'closesheet': await click('.sheet.on [data-close]'); await W(700); break;
    case 'settings': await click('#btn-settings'); await W(900); await snap('settings'); await click('#sheet-settings [data-close]'); await W(600); break;
    case 'ev': { await click('#btn-ev'); await W(300); const b = await page.locator('#dial').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 - 60, b.y + 20, { steps: 6 }); await page.mouse.up(); await W(400); await snap('ev'); await click('#btn-ev'); await W(300); break; }
    case 'flash': await click('#btn-flash'); await W(300); await snap('flash'); break;
    case 'nightmode': await click('#btn-nightmode'); await W(800); await snap('night-mode'); break;
    case 'shoot': await click('#shutter'); await W(700); await snap('shot'); await W(6000); await snap('after-shot'); break;
    case 'viewer': await click('#btn-roll'); await W(500); await snap('viewer'); await W(5000); await snap('viewer-later'); break;
    case 'closeviewer': await click('#vw-close'); await W(500); break;
    case 'edit': await click('#vw-edit'); await W(4000); await snap('editor'); break;
    case 'curve': await click('.editor [data-x="curve"]'); await W(800); await snap('curve'); break;
    case 'cancel': await click('.editor [data-e="cancel"]'); await W(700); break;
    case 'done': await click('.editor [data-e="done"]'); await W(1500); await snap('after-done'); break;
    case 'darkroom': await click('#btn-roll'); await W(900); if (await page.locator('#viewer.on').count()) { await click('#vw-library'); } await W(1200); await snap('darkroom'); break;
    case 'allphotos': await click('#screen-darkroom [data-tab="all"]'); await W(1200); await snap('all-photos'); break;
    case 'import': { const [fc] = await Promise.all([page.waitForEvent('filechooser'), click('.chooser.on [data-c="device"], .screen.on [data-a="import"]')]); await fc.setFiles([path.join(HERE, 'samples', 'landscape.jpg'), path.join(HERE, 'samples', 'people.jpg'), path.join(HERE, 'samples', 'lake.jpg')]); await W(5000); await snap('imported'); break; }
    case 'choose3': for (let i = 0; i < 3; i++) await click(`.chooser.on [data-id]:nth-child(${i + 1})`); await W(300); await snap('chooser'); await click('.chooser.on [data-c="add"]'); await W(2500); await snap('chosen'); break;
    case 'pickfilm': await click('.editor [data-film="portra400"]'); await W(3000); await snap('film-picked'); break;
    case 'slide': { const t = page.locator('.editor [data-slider="exposure"] .track, .editor [data-slider="film.grain"] .track').first(); const b = await t.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + 14); await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.8, b.y + 14, { steps: 8 }); await page.mouse.up(); await W(1200); await snap('slid'); break; }
    case 'sheet0': await W(500); await snap('action-sheet'); await click('.action-sheet button[data-i="0"]'); await W(6000); await snap('after-sheet'); break;
    case 'projects': await click('#screen-darkroom [data-tab="projects"]'); await W(900); break;
    case 'newproject': await click('#screen-darkroom [data-tab="projects"]').catch(() => {}); await W(500); await click('#screen-darkroom [data-a="new-project"]'); await W(600); await page.fill('.alert input', 'Weekend in Marfa'); await click('.alert .strong'); await W(1400); await snap('project-new'); break;
    case 'project': await click('#screen-darkroom [data-project]'); await W(1200); await snap('project'); break;
    case 'gridedit': await click('#screen-darkroom [data-photo]'); await W(4000); await snap('editor'); break;
    case 'look': await click('#screen-darkroom [data-a="look"]'); await W(4000); await snap('look'); break;
    case 'sky': await click('.mode[data-mode="sky"]'); await W(900); await snap('sky'); break;
    case 'back': await click('.screen.on [data-a="back"], .screen.on [data-back]'); await W(800); break;
    default: console.log('unknown step', s);
  }
}
flush();
console.log(logs.filter(l => /error|Error|fail/i.test(l)).slice(0, 20).join('\n') || 'no errors');
await (browser || ctx).close();
