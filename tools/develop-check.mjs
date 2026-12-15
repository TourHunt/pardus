// Checks the darkroom develop engine (app/engine/develop.js) in headless Edge on the GPU.
// usage: node tools/develop-check.mjs [sample.jpg]   (server must be running: node server.mjs 8775)
// Prints PASS/FAIL per check, ms/frame, and writes tools/out/develop-sheet.png. Exits 1 on any FAIL.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out'); fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:8775/';
const samples = path.join(HERE, 'samples');
const pick = process.argv[2] || ['landscape.jpg', 'lake.jpg', 'people.jpg'].find(f => fs.existsSync(path.join(samples, f)));
const photo = pick && fs.existsSync(path.join(samples, pick)) ? 'data:image/jpeg;base64,' + fs.readFileSync(path.join(samples, pick)).toString('base64') : null;

const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
await page.goto(BASE + '__blank'); // same origin as the module, so the import needs no CORS
await page.setContent('<!doctype html><html><body style="margin:0;background:#111"></body></html>');

const res = await page.evaluate(async ({ BASE, photo }) => {
  const D = await import(BASE + 'engine/develop.js?' + Date.now());
  const out = [], line = (ok, name, info = '') => out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
  const dec = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const bmp = async url => createImageBitmap(await (await fetch(url)).blob());
  const scaled = (src, long) => { const s = Math.min(1, long / Math.max(src.width, src.height)); const c = document.createElement('canvas'); c.width = Math.round(src.width * s); c.height = Math.round(src.height * s); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); return c; };
  const pix = c => { const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0); return { w: c.width, h: c.height, d: x.getImageData(0, 0, c.width, c.height).data }; };
  const lumA = p => { const n = p.w * p.h, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.2126 * dec(p.d[4 * i] / 255) + 0.7152 * dec(p.d[4 * i + 1] / 255) + 0.0722 * dec(p.d[4 * i + 2] / 255); return L; };
  const encL = p => { const n = p.w * p.h, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = (0.2126 * p.d[4 * i] + 0.7152 * p.d[4 * i + 1] + 0.0722 * p.d[4 * i + 2]) / 255; return L; };
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const std = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
  const pct = (a, q) => { const s = Float32Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
  const chroma = (p, mask) => { let s = 0, n = 0; for (let i = 0; i < p.w * p.h; i++) { if (mask && !mask(i)) continue; const r = p.d[4 * i], g = p.d[4 * i + 1], b = p.d[4 * i + 2]; s += Math.max(r, g, b) - Math.min(r, g, b); n++; } return s / Math.max(n, 1) / 255; };
  const hf = p => { const L = encL(p); let s = 0, n = 0; for (let y = 1; y < p.h - 1; y++) for (let x = 1; x < p.w - 1; x++) { const i = y * p.w + x; s += Math.abs(4 * L[i] - L[i - 1] - L[i + 1] - L[i - p.w] - L[i + p.w]); n++; } return s / n; };
  const A = o => D.cloneAdjust(o);

  const cv = document.createElement('canvas'); document.body.appendChild(cv);
  const dev = new D.Developer(cv);
  const src = photo ? await bmp(photo) : await bmp(BASE + 'icons/icon-512.png');
  const small = scaled(src, 512);

  // ---- API sanity
  line(D.HUES.length === 8 && D.isIdentity(D.DEFAULT_ADJUST) && !D.isIdentity({ exposure: 0.1 }) && D.isIdentity({}) && !D.isIdentity({ curve: { rgb: [[0, 0.1], [1, 1]] } }), 'api: HUES / isIdentity / cloneAdjust fills old edits');
  const lut = D.curveLUT([[0, 0], [0.5, 0.7], [1, 1]]); let mono = true; for (let i = 1; i < 256; i++) if (lut[i] < lut[i - 1] - 1e-7) mono = false;
  line(mono && Math.abs(lut[128] - 0.7) < 0.01 && lut[0] === 0 && Math.abs(lut[255] - 1) < 1e-6, 'curveLUT monotone through points', `lut[128]=${lut[128].toFixed(3)}`);
  const g0 = D.geometry(A({ angle: 10 }), 4000, 3000);
  const cornersIn = [[0, 0], [1, 0], [0, 1], [1, 1]].every(([u, v]) => { const [a, b] = g0.toSource(u, v); return a >= -1e-6 && a <= 1 + 1e-6 && b >= -1e-6 && b <= 1 + 1e-6; });
  line(cornersIn && Math.abs(g0.W / g0.H - 4 / 3) < 0.01, 'geometry: straighten keeps corners inside & aspect', `${g0.W}x${g0.H} maxCrop=${JSON.stringify(Object.fromEntries(Object.entries(g0.maxCrop).map(([k, v]) => [k, +v.toFixed(3)])))}`);
  const g1 = D.geometry(A({ rot90: 1 }), 400, 300), tl = g1.toSource(0, 0);
  line(g1.W === 300 && g1.H === 400 && Math.abs(tl[0]) < 1e-9 && Math.abs(tl[1] - 1) < 1e-9, 'geometry: rot90 cw maps output top-left to source bottom-left');

  // ---- identity
  dev.setInput(small);
  const R = (o, opt = { longEdge: 512 }) => { dev.render(A(o), opt); return pix(cv); };
  const base = pix(small), id = R({});
  let maxd = 0; for (let i = 0; i < base.d.length; i++) if (i % 4 !== 3) maxd = Math.max(maxd, Math.abs(base.d[i] - id.d[i]));
  line(maxd <= 2 && id.w === base.w, 'identity within 2/255', `max diff ${maxd}`);

  const Lb = lumA(id), Eb = encL(id);
  { const e = lumA(R({ exposure: 1 })); let s0 = 0, s1 = 0; for (let i = 0; i < Lb.length; i++) if (Lb[i] < 0.35) { s0 += Lb[i]; s1 += e[i]; } const r = s1 / s0; line(r > 1.8 && r < 2.25, 'exposure +1 doubles linear luminance', `ratio ${r.toFixed(3)}`); }
  { const s0 = std(Eb), s1 = std(encL(R({ contrast: 60 }))); line(s1 > s0 * 1.08, 'contrast + raises luminance spread', `${s0.toFixed(3)} -> ${s1.toFixed(3)}`); }
  { const a = pct(Eb, 0.99), b = pct(encL(R({ highlights: -100 })), 0.99); line(b < a - 0.02, 'highlights − lowers 99th percentile', `${a.toFixed(3)} -> ${b.toFixed(3)}`); }
  { const a = pct(Eb, 0.05), b = pct(encL(R({ shadows: 100 })), 0.05); line(b > a + 0.02, 'shadows + raises 5th percentile', `${a.toFixed(3)} -> ${b.toFixed(3)}`); }
  { const p = R({ saturation: -100 }), c = chroma(p); line(c < 3 / 255, 'saturation −100 removes chroma', `mean chroma ${(c * 255).toFixed(2)}/255`); }
  { const rb = p => { let r = 0, b = 0; for (let i = 0; i < p.d.length; i += 4) { r += p.d[i]; b += p.d[i + 2]; } return r / b; }; const a = rb(id), b = rb(R({ temp: 50 })), c = rb(R({ temp: -50 })); line(b > a * 1.05 && c < a * 0.95, 'temp + warms (R/B up), − cools', `${c.toFixed(3)} < ${a.toFixed(3)} < ${b.toFixed(3)}`); }
  { const a = mean(Eb), b = mean(encL(R({ curve: { rgb: [[0, 0], [0.5, 0.62], [1, 1]] } }))); line(b > a + 0.03, 'curve lifted midpoint brightens', `${a.toFixed(3)} -> ${b.toFixed(3)}`); }
  { dev.render(A({ rot90: 1 }), { longEdge: 512 }); line(cv.width === small.height && cv.height === small.width, 'rot90=1 swaps W/H', `${cv.width}x${cv.height}`); }
  { dev.render(A({ crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }), { longEdge: 4096 }); line(cv.width === Math.round(small.width / 2) && cv.height === Math.round(small.height / 2), 'crop halves size', `${cv.width}x${cv.height}`); }
  { const ratio = p => { const L = lumA(p), w = p.w, h = p.h, k = Math.round(w * 0.08); let c = 0, cn = 0, e = 0, en = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (Math.abs(x - w / 2) < k && Math.abs(y - h / 2) < k) { c += L[i]; cn++; } if ((x < k || x >= w - k) && (y < k || y >= h - k)) { e += L[i]; en++; } } return (e / en) / (c / cn); }; const a = ratio(id), b = ratio(R({ vignette: -100 })); line(b < a * 0.55, 'vignette −100 darkens corners vs centre', `corner/centre ${a.toFixed(3)} -> ${b.toFixed(3)}`); }
  { const a = hf(id), b = hf(R({ sharpen: 100 })); line(b > a * 1.2, 'sharpen raises high-frequency energy', `${a.toFixed(4)} -> ${b.toFixed(4)}`); }
  { // noisy input for NR
    const n = document.createElement('canvas'); n.width = small.width; n.height = small.height; const x = n.getContext('2d', { willReadFrequently: true }); x.drawImage(small, 0, 0);
    const im = x.getImageData(0, 0, n.width, n.height); let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < im.data.length; i += 4) { const g = (rnd() + rnd() + rnd() - 1.5) * 24; for (let c = 0; c < 3; c++) im.data[i + c] = Math.max(0, Math.min(255, im.data[i + c] + g)); }
    x.putImageData(im, 0, 0); dev.setInput(n);
    const a = hf(R({})), b = hf(R({ noise: 70 })); line(b < a * 0.7, 'noise reduction lowers high-frequency energy', `${a.toFixed(4)} -> ${b.toFixed(4)}`);
  }
  { // HSL on a synthetic swatch: blue, red, grey
    const c = document.createElement('canvas'); c.width = 300; c.height = 100; const x = c.getContext('2d');
    x.fillStyle = 'rgb(40,80,215)'; x.fillRect(0, 0, 100, 100); x.fillStyle = 'rgb(205,45,40)'; x.fillRect(100, 0, 100, 100); x.fillStyle = 'rgb(128,128,128)'; x.fillRect(200, 0, 100, 100);
    dev.setInput(c);
    const p0 = R({}, { longEdge: 300 }), p1 = R({ hsl: { blue: { h: 0, s: -100, l: 0 } } }, { longEdge: 300 });
    const inX = (a, b) => i => (i % 300) >= a + 10 && (i % 300) < b - 10;
    const b0 = chroma(p0, inX(0, 100)), b1 = chroma(p1, inX(0, 100)), r0 = chroma(p0, inX(100, 200)), r1 = chroma(p1, inX(100, 200));
    line(b1 < b0 * 0.25 && Math.abs(r1 - r0) < 0.02, 'hsl.blue.s −100 desaturates blue, leaves red', `blue ${b0.toFixed(3)}->${b1.toFixed(3)}, red ${r0.toFixed(3)}->${r1.toFixed(3)}`);
    const gw = R({ temp: 60, tint: 40 }, { longEdge: 300 }), g0 = lumA(p0)[150 + 250], g1 = lumA(gw)[150 + 250];
    line(Math.abs(g1 / g0 - 1) < 0.06, 'white balance keeps grey luminance', `grey Y ${g0.toFixed(4)} -> ${g1.toFixed(4)}`);
    const pg = R({ vibrance: 80, saturation: 40, hsl: { red: { h: 50, s: 50, l: 50 }, blue: { h: -40, s: 30, l: -60 } } }, { longEdge: 300 });
    const gc = chroma(pg, inX(200, 300)); line(gc < 1.5 / 255, 'colour tools leave greys grey', `grey chroma ${(gc * 255).toFixed(2)}/255`);
  }

  // ---- tiled export vs preview
  const mid = scaled(src, 1400);
  dev.setInput(mid);
  const look = { exposure: 0.2, contrast: 25, highlights: -50, shadows: 40, clarity: 30, texture: 30, dehaze: 15, sharpen: 60, noise: 20, colorNoise: 25, vibrance: 20, vignette: -30, grain: 30, angle: 4 };
  dev.render(A(look), { longEdge: 1400 }); const pv = pix(cv);
  const full = await dev.renderFull(A(look), { maxLong: 1400, tile: 256 }); const fx = pix(full);
  { let s = 0, n = 0; for (let i = 0; i < pv.d.length; i++) if (i % 4 !== 3) { s += Math.abs(pv.d[i] - fx.d[i]); n++; }
    const md = s / n * 1; let seam = 0, sn = 0;
    for (let t = 256; t < pv.w; t += 256) for (let y = 0; y < pv.h; y++) for (const xx of [t - 1, t]) { const i = 4 * (y * pv.w + xx); for (let c = 0; c < 3; c++) { seam += Math.abs(pv.d[i + c] - fx.d[i + c]); sn++; } }
    for (let t = 256; t < pv.h; t += 256) for (let x = 0; x < pv.w; x++) for (const yy of [pv.h - t - 1, pv.h - t]) { const i = 4 * (yy * pv.w + x); for (let c = 0; c < 3; c++) { seam += Math.abs(pv.d[i + c] - fx.d[i + c]); sn++; } }
    line(fx.w === pv.w && fx.h === pv.h && md < 3 && seam / sn < 3, 'tiled renderFull matches render', `${fx.w}x${fx.h}, mean diff ${md.toFixed(3)}/255, at tile seams ${(seam / sn).toFixed(3)}/255`);
  }

  // ---- performance at 1600 px from the full-resolution photo
  dev.setInput(src);
  const gl = cv.getContext('webgl2'), px1 = new Uint8Array(4);
  const perfA = A({ clarity: 30, texture: 25, sharpen: 50, highlights: -40, shadows: 30, contrast: 10 });
  dev.render(perfA, { longEdge: 1600 }); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) { perfA.clarity = 30 + i; dev.render(perfA, { longEdge: 1600 }); }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  const ms = (performance.now() - t0) / 20;
  out.push(`INFO  render 1600px (clarity+texture+sharpen+highlights): ${ms.toFixed(1)} ms/frame`);

  // ---- contact sheet
  const { auto } = D.analyze(src);
  out.push('INFO  auto = ' + JSON.stringify(auto));
  const looks = [
    ['Original', {}], ['Auto', auto],
    ['Look', { contrast: 30, highlights: -60, shadows: 40, clarity: 25, vibrance: 20, vignette: -30, grain: 30 }],
    ['B&W', { saturation: -100, contrast: 15 }], ['Crop + straighten 8°', { angle: 8, crop: null }],
    ['Warm + HSL', { temp: 35, tint: 8, hsl: { blue: { h: -20, s: 25, l: -35 }, green: { h: 30, s: -40, l: 0 } }, dehaze: 20 }],
    ['Highlights −100 · Shadows +100', { highlights: -100, shadows: 100 }],
    ['Clarity +60 · Dehaze +40', { clarity: 60, dehaze: 40 }],
    ['Clarity −50 · Dehaze −40 · Temp −40', { clarity: -50, dehaze: -40, temp: -40 }],
  ];
  const cell = 760, cols = 3, rows = 3, lab = 34;
  const sheet = document.createElement('canvas'); sheet.width = cols * cell; sheet.height = rows * (Math.round(cell * src.height / src.width) + lab);
  const sx = sheet.getContext('2d'); sx.fillStyle = '#161616'; sx.fillRect(0, 0, sheet.width, sheet.height);
  const ch = Math.round(cell * src.height / src.width) + lab;
  looks.forEach(([name, o], i) => {
    dev.render(A(o), { longEdge: cell - 10 });
    const x0 = (i % cols) * cell, y0 = Math.floor(i / cols) * ch;
    const s = Math.min((cell - 10) / cv.width, (ch - lab - 10) / cv.height);
    sx.drawImage(cv, x0 + 5 + (cell - 10 - cv.width * s) / 2, y0 + 5, cv.width * s, cv.height * s);
    sx.fillStyle = '#ddd'; sx.font = '20px sans-serif'; sx.fillText(name, x0 + 8, y0 + ch - 10);
  });
  // 1:1 detail crops: sharpen/texture/noise at export resolution
  const det = await dev.renderFull(A({ sharpen: 70, texture: 30, clarity: 20, noise: 15, crop: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } }), { maxLong: 8000 });
  const det0 = await dev.renderFull(A({ crop: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } }), { maxLong: 8000 });
  const grn = await dev.renderFull(A({ grain: 30, crop: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } }), { maxLong: 8000 });
  const dsheet = document.createElement('canvas'); dsheet.width = det.width * 3 + 20; dsheet.height = det.height;
  const dx = dsheet.getContext('2d'); dx.drawImage(det0, 0, 0); dx.drawImage(det, det.width + 10, 0); dx.drawImage(grn, 2 * det.width + 20, 0);
  dev.dispose();
  return { out, sheet: sheet.toDataURL('image/png'), detail: dsheet.toDataURL('image/png') };
}, { BASE, photo });

for (const l of res.out) console.log(l);
fs.writeFileSync(path.join(OUT, 'develop-sheet.png'), Buffer.from(res.sheet.split(',')[1], 'base64'));
fs.writeFileSync(path.join(OUT, 'develop-detail.png'), Buffer.from(res.detail.split(',')[1], 'base64'));
console.log('sheet: ' + path.join(OUT, 'develop-sheet.png'));
const errs = logs.filter(l => /error/i.test(l) && !/Failed to load resource/.test(l)); if (errs.length) console.log(errs.slice(0, 10).join('\n'));
await browser.close();
process.exit(res.out.some(l => l.startsWith('FAIL')) || errs.length ? 1 : 0);
