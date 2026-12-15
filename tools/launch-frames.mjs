// Dev only: renders exact frames of the launch reveal (via ?launchdebug) into one strip.
// node tools/launch-frames.mjs [port] [t1,t2,...]
import { chromium } from 'playwright-core';
const port = process.argv[2] || 8775, times = (process.argv[3] || '0,500,640,780,900,1020,1140,1300,1500').split(',').map(Number);
const b = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const p = await b.newPage({ viewport: { width: 393, height: 852 } });
await p.addInitScript(() => localStorage.setItem('pardus.seen', '1'));
await p.goto(`http://127.0.0.1:${port}/?launchdebug`); await p.waitForFunction(() => window.__pose); await p.waitForTimeout(600);
const shots = [];
for (const t of times) { await p.evaluate(t => window.__pose(t), t); shots.push({ t, b64: (await p.screenshot({ clip: { x: 0, y: 300, width: 393, height: 240 } })).toString('base64') }); }
const q = await b.newPage({ viewport: { width: 393 * 3, height: 240 * Math.ceil(times.length / 3) } });
await q.setContent(`<body style="margin:0;background:#222;display:grid;grid-template-columns:repeat(3,393px);color:#fff;font:14px sans-serif">${shots.map(s => `<div style="position:relative"><img src="data:image/png;base64,${s.b64}" style="display:block"><span style="position:absolute;left:6px;top:4px">${s.t} ms</span></div>`).join('')}</body>`);
await q.screenshot({ path: '.impeccable/review/launch-frames.png' }); await b.close(); console.log('ok');
