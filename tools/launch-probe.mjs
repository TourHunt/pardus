// Screenshots the launch reveal at a series of moments and tiles them into one strip. Dev only:
// node tools/launch-probe.mjs [port]  → .impeccable/review/launch-strip.png
import { chromium } from 'playwright-core';
const port = process.argv[2] || 8775, times = [300, 650, 800, 950, 1100, 1300, 1600, 2000];
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const p = await b.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1 });
await p.addInitScript(() => localStorage.setItem('pardus.seen', '1'));
const shots = [], t0 = Date.now();
p.goto(`http://127.0.0.1:${port}/`);
for (const t of times) {
  await p.waitForTimeout(Math.max(0, t - (Date.now() - t0)));
  shots.push({ t, b64: (await p.screenshot({ clip: { x: 0, y: 280, width: 393, height: 300 } })).toString('base64') });
}
const q = await b.newPage({ viewport: { width: 393 * 4, height: 300 * 2 + 60 } });
await q.setContent(`<body style="margin:0;background:#222;display:grid;grid-template-columns:repeat(4,393px);color:#fff;font:14px sans-serif">${shots.map(s => `<div style="position:relative"><img src="data:image/png;base64,${s.b64}" style="display:block"><span style="position:absolute;left:6px;top:4px">${s.t} ms</span></div>`).join('')}</body>`);
await q.screenshot({ path: '.impeccable/review/launch-strip.png' }); await b.close(); console.log('ok');
