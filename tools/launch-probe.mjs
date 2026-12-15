// Screenshots the launch reveal at a few moments. Dev only: node tools/launch-probe.mjs [port]
import { chromium } from 'playwright-core';
const port = process.argv[2] || 8775;
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const p = await b.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 });
await p.addInitScript(() => localStorage.setItem('pardus.seen', '1'));
const t0 = Date.now();
p.goto(`http://127.0.0.1:${port}/`);
for (const t of [250, 700, 1100, 1600]) {
  await p.waitForTimeout(Math.max(0, t - (Date.now() - t0)));
  await p.screenshot({ path: `.impeccable/review/launch-${t}.png`, clip: { x: 46, y: 300, width: 300, height: 240 } });
}
await b.close(); console.log('ok');
