// Drives app/dev/gpu-test.html in headless Edge: GPU vs reference grey check for every stock,
// then renders sample photos to tools/out/. Needs `node server.mjs` running on 8775.
// usage: node tools/gpu-test.mjs [grey] [render stock,stock sample,sample width]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOCKS } from '../app/engine/stocks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out'); fs.mkdirSync(OUT, { recursive: true });
const args = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('console', m => console.log('[page]', m.text()));
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.route('**/samples/*', route => route.fulfill({ path: path.join(HERE, 'samples', path.basename(new URL(route.request().url()).pathname)) }));
await page.goto('http://127.0.0.1:8775/dev/gpu-test.html');
await page.waitForFunction(() => window.ready, null, { timeout: 30000 });

let fail = 0;
if (!args.length || args[0] === 'grey') {
  for (const st of STOCKS) {
    const res = await page.evaluate(s => window.greyCheck(s), st.id);
    const d = Math.max(...res.gpu.map((v, i) => Math.abs(v - res.ref[i])));
    if (d > 2) fail++;
    console.log(`${d > 2 ? 'BAD' : 'ok '} ${st.id.padEnd(14)} gpu ${res.gpu.join(',')}  ref ${res.ref.join(',')}`);
  }
}
if (args[0] === 'render') {
  const stocks = (args[1] || 'k40').split(','), samples = (args[2] || 'people').split(','), W = +(args[3] || 1600);
  const extra = args[4] ? JSON.parse(args[4]) : {};
  for (const s of stocks) for (const smp of samples) {
    const res = await page.evaluate(([s, u, w, e]) => window.renderSample(s, u, w, e), [s, `/samples/${smp}.jpg`, W, extra]);
    const file = path.join(OUT, `${smp}-${s}${args[5] ? '-' + args[5] : ''}.jpg`);
    fs.writeFileSync(file, Buffer.from(res.b64.split(',')[1], 'base64'));
    console.log(file, `build ${res.buildMs}ms render ${res.renderMs}ms`, JSON.stringify(res.info));
  }
}
await browser.close();
process.exitCode = fail ? 1 : 0;
