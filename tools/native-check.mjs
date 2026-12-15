// Loads Pardus with a fake `webkit.messageHandlers.pardus` (what the iPhone app provides) and checks the
// app-only paths: night sky launch buttons, native capture → develop, save via bridge.
import { chromium } from 'playwright-core';
const out = process.argv[2];
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${process.argv[3]}`] });
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, permissions: ['camera'] });
const page = await ctx.newPage();
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
await page.addInitScript(() => {
  localStorage.setItem('pardus.seenIntro', '1');
  window.__calls = [];
  window.webkit = { messageHandlers: { pardus: { postMessage: async msg => {
    window.__calls.push(msg.cmd + (msg.data ? `(${msg.data.length} b64)` : ''));
    if (msg.cmd === 'capture') return { url: '/icons/icon-512.png' };
    if (msg.cmd === 'save') return { saved: true };
    if (msg.cmd === 'moon') return { url: '/icons/icon-512.png' };
    return {};
  } } } };
});
await page.goto('http://127.0.0.1:8775/');
await page.waitForTimeout(3500);
await page.click('#shutter');                     // hq defaults on in the app → native capture
await page.waitForTimeout(4000);
if (!(await page.$eval('#develop', el => el.classList.contains('on')))) {
  console.log('develop overlay did not open', JSON.stringify(await page.evaluate(() => window.__calls)));
  console.log(logs.join('\n')); await browser.close(); process.exit(1);
}
const status = await page.textContent('#dev-status');
const saveLabel = await page.textContent('#dev-save');
await page.click('#dev-save'); await page.waitForTimeout(800);
await page.click('#dev-close'); await page.waitForTimeout(500);
await page.click('#btn-night'); await page.waitForTimeout(700);
await page.screenshot({ path: out });
const buttons = await page.$$eval('.sky-go', b => b.map(x => x.textContent));
await page.click('.sky-go[data-sky=moon]'); await page.waitForTimeout(2500);
const inDarkroom = await page.$eval('#screen-darkroom', el => el.classList.contains('on'));
const drLoaded = await page.$eval('#dr-empty', el => el.hidden);
console.log(JSON.stringify({ calls: await page.evaluate(() => window.__calls), status, saveLabel, buttons, inDarkroom, drLoaded }, null, 1));
console.log(logs.filter(l => /error/i.test(l)).join('\n') || 'no errors');
await browser.close();
