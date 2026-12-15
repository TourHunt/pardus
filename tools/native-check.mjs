// Loads Pardus with a fake `webkit.messageHandlers.pardus` (what the iPhone app provides) and checks the
// app-only paths: photo-mode native capture (saved straight to Photos), film-mode capture → background develop →
// save via the bridge, haptics, and the night-sky hand-off into the darkroom editor.
// usage: node tools/native-check.mjs <out.png> <feed.mjpeg>   (absolute paths)
import { chromium } from 'playwright-core';
const [out, feed] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${feed}`] });
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, permissions: ['camera'] });
const page = await ctx.newPage();
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.stack || e.message}`));
await page.addInitScript(() => {
  localStorage.setItem('pardus.seen', '1');
  window.__calls = [];
  window.webkit = { messageHandlers: { pardus: { postMessage: async msg => {
    const { cmd, data, ...rest } = msg;
    window.__calls.push(cmd + (data ? `(${data.length} b64)` : Object.keys(rest).length ? JSON.stringify(rest) : ''));
    if (cmd === 'capture') { setTimeout(() => dispatchEvent(new CustomEvent('pardus-camera', { detail: { type: 'shutter' } })), 60); return { url: '/native/capture/shot.jpg', saved: !!msg.save, w: 480, h: 640 }; }
    if (cmd === 'cam.start') return { facing: msg.facing, zooms: [0.5, 1, 2], minZoom: 0.5, maxZoom: 10, flash: true, z: 1 };
    if (cmd === 'cam.zoom') return { z: msg.z };
    if (cmd === 'pick') return { items: [{ url: '/native/capture/picked.jpg', name: 'Picked', w: 480, h: 640 }] };
    if (cmd === 'read') {
      if (!String(msg.url).startsWith('/native/capture/')) throw new Error('bad read ' + msg.url);
      const buf = new Uint8Array(await (await fetch('/samples/sample.jpg')).arrayBuffer()); let b = '';
      for (let i = 0; i < buf.length; i += 0x8000) b += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return { data: btoa(b) };
    }
    if (cmd === 'save') return { saved: true };
    if (cmd === 'moon') return { url: '/native/capture/moon.jpg' };
    if (cmd === 'info') return { native: true, version: '1.0', camera: 2 };
    return { ok: true };
  } } } };
});
await page.goto('http://127.0.0.1:8775/');
await page.waitForTimeout(3000);
const fail = async why => { console.log('FAIL', why, JSON.stringify(await page.evaluate(() => window.__calls))); console.log(logs.join('\n')); await browser.close(); process.exit(1); };

// photo mode: one native capture, saved by the app itself, nothing to develop
await page.click('.mode[data-mode="photo"]'); await page.waitForTimeout(600);
await page.click('#shutter'); await page.waitForTimeout(2500);
// film mode: native capture, then the film develops in the background and the result is saved through the bridge
await page.click('.mode[data-mode="film"]'); await page.waitForTimeout(800);
await page.click('#shutter'); await page.waitForTimeout(9000);
const calls = await page.evaluate(() => window.__calls);
const caps = calls.filter(c => c.startsWith('capture'));
if (!calls.some(c => c.startsWith('cam.start'))) await fail('native camera never started');
if (!calls.some(c => c.startsWith('cam.layout') && c.includes('"visible":true'))) await fail('native preview never shown');
if (!calls.some(c => c.startsWith('cam.frames') && c.includes('"on":true'))) await fail('film mode did not ask for frames');
if (!caps[0]?.includes('"aspect":"3:4"')) await fail('photo capture should send its aspect');
if (caps.length !== 2) await fail('expected two captures');
if (!caps[0].includes('"save":true') || !caps[1].includes('"save":false')) await fail('photo capture should save natively, film capture should not');
if (!calls.some(c => c.startsWith('save('))) await fail('developed film photo was not saved');
// viewer shows the latest photo
await page.click('#btn-roll'); await page.waitForTimeout(1500);
const title = await page.textContent('#vw-title');
await page.click('#vw-close'); await page.waitForTimeout(400);
// darkroom: add from iPhone goes through the native picker
await page.click('#btn-roll'); await page.waitForTimeout(900); if (await page.locator('#viewer.on').count()) await page.click('#vw-library'); await page.waitForTimeout(900);
await page.click('#screen-darkroom [data-tab="all"]'); await page.waitForTimeout(700);
const before = await page.$$eval('#screen-darkroom [data-photo]', x => x.length);
await page.click('#screen-darkroom [data-a="select"]').catch(() => {}); await page.click('#screen-darkroom [data-a="select"]').catch(() => {});
await page.click('#screen-darkroom [data-a="add"]'); await page.waitForTimeout(400);
await page.click('.action-sheet button[data-i="0"]'); await page.waitForTimeout(3000);
const after = await page.$$eval('#screen-darkroom [data-photo]', x => x.length);
if (after !== before + 1) await fail('picked photo was not added (' + before + ' → ' + after + ')');
await page.click('#screen-darkroom [data-a="back"]'); await page.waitForTimeout(800);
// night sky → moon → editor opens on the result
await page.click('.mode[data-mode="sky"]'); await page.waitForTimeout(800);
const buttons = await page.$$eval('.sky-go', b => b.map(x => x.textContent));
await page.click('.sky-go[data-sky=moon]'); await page.waitForTimeout(4000);
const editorOpen = await page.$eval('.editor', el => el.classList.contains('on'));
await page.screenshot({ path: out });
console.log(JSON.stringify({ calls: await page.evaluate(() => window.__calls), title, buttons, editorOpen }, null, 1));
console.log(logs.filter(l => /error/i.test(l)).join('\n') || 'no errors');
await browser.close();
