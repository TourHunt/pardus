// Pardus sticker library: real-world things you would tape into a journal, drawn in code so they stay sharp
// at any size and cost nothing to ship. Every sticker is our own: tape that lets the page show through and
// tears at the ends, paper with a grain, flowers shaded petal by petal, film, stamps and marker doodles.
//
// Each sticker draws itself into a W×H box with a seeded random source, so it looks the same every time.
// stickerBitmap() renders it once at the size it is shown, caches it, and applies photo-style adjustments
// (exposure, contrast, saturation, warmth, tint, fade, grain) so a sticker can be warmed or faded to sit in a
// page the way a photo would.

const TAU = Math.PI * 2;
const SANS = '-apple-system, "SF Pro Display", system-ui, "Segoe UI", "Helvetica Neue", sans-serif';
const SERIF = 'ui-serif, "New York", "Iowan Old Style", Georgia, "Times New Roman", serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

// ============================================================================================ helpers
export function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rng(seed) {
  let a = seed || 1;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const lerp = (a, b, t) => a + (b - a) * t;
const range = (r, a, b) => a + (b - a) * r();

// A tileable value-noise texture, made once: the fibre of paper, the tooth of card, the weave of cloth tape.
const NOISE = {};
function noiseTile(fine = false) {
  if (NOISE[fine]) return NOISE[fine];
  const N = 256, c = mk(N, N), g = c.getContext('2d'), img = g.createImageData(N, N), acc = new Float32Array(N * N), r = rng(91);
  for (const [cell, amp] of fine ? [[16, 0.3], [8, 0.3], [4, 0.25], [2, 0.15]] : [[64, 0.5], [32, 0.25], [16, 0.14], [8, 0.07], [4, 0.04]]) {
    const n = N / cell, grid = Array.from({ length: n * n }, r);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const gx = x / cell, gy = y / cell, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const v = (i, j) => grid[((j % n) * n) + (i % n)];
      acc[y * N + x] += amp * lerp(lerp(v(x0, y0), v(x0 + 1, y0), sx), lerp(v(x0, y0 + 1), v(x0 + 1, y0 + 1), sx), sy);
    }
  }
  for (let i = 0; i < N * N; i++) { const v = Math.max(0, Math.min(255, Math.round((acc[i] - 0.1) * 300))); img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  return (NOISE[fine] = c);
}
// Lay the noise over what is already drawn, only where something is drawn: multiply darkens it into a grain,
// screen lifts it into a sheen. `scale` sets the size of the grain relative to the texture tile.
function texturize(g, amt, scale = 1, mode = 'multiply', stretch = 1, fine = false) {
  const C = g.canvas, c = mk(C.width, C.height), t = c.getContext('2d'), p = t.createPattern(noiseTile(fine), 'repeat');
  if (p.setTransform && typeof DOMMatrix !== 'undefined') p.setTransform(new DOMMatrix().scale(scale * stretch, scale));
  t.fillStyle = p; t.fillRect(0, 0, c.width, c.height);
  t.globalCompositeOperation = 'destination-in'; t.drawImage(C, 0, 0);
  // multiply only ever darkens, so it is scaled to a grain rather than a stain; screen lifts gently
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = amt * (mode === 'multiply' ? 0.2 : 0.5); g.globalCompositeOperation = mode; g.drawImage(c, 0, 0); g.restore();
}
// Ink that did not take everywhere: rubber stamps, postmarks, dry markers. Knocks holes in what is drawn.
function wear(g, amt, scale = 1, fine = false) {
  const C = g.canvas, c = mk(C.width, C.height), t = c.getContext('2d'), p = t.createPattern(noiseTile(fine), 'repeat');
  if (p.setTransform && typeof DOMMatrix !== 'undefined') p.setTransform(new DOMMatrix().scale(scale));
  t.fillStyle = p; t.fillRect(0, 0, c.width, c.height);
  const d = t.getImageData(0, 0, c.width, c.height), px = d.data, cut = 255 * (1 - amt);
  for (let i = 0; i < px.length; i += 4) { const v = px[i]; px[i + 3] = v > cut ? Math.min(255, (v - cut) * 6) : 0; }
  t.putImageData(d, 0, 0);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'destination-out'; g.drawImage(c, 0, 0); g.restore();
}
const texScale = (W, H) => Math.max(0.35, Math.max(W, H) / 700);

// A torn line from a to b: a random walk across the line with fine teeth on top, as paper fibre gives way.
function tornPts(r, ax, ay, bx, by, amp, steps) {
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, pts = [];
  let walk = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; walk = walk * 0.7 + (r() - 0.5) * amp * 1.2;
    const off = (i === 0 || i === steps) ? 0 : walk + (r() - 0.5) * amp * 0.6;
    pts.push([ax + dx * t + nx * off, ay + dy * t + ny * off]);
  }
  return pts;
}
function polyPath(g, pts) { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); }
// A rectangle torn on the sides listed (t r b l); the others are clean cuts.
function tornRect(r, x, y, w, h, sides, amp, density = 28) {
  const m = Math.max(w, h), n = s => Math.max(4, Math.round((s / m) * density));
  const edge = (on, ax, ay, bx, by, len) => (on ? tornPts(r, ax, ay, bx, by, amp, n(len)) : [[ax, ay], [bx, by]]);
  const T = edge(sides.includes('t'), x, y, x + w, y, w), R = edge(sides.includes('r'), x + w, y, x + w, y + h, h);
  const B = edge(sides.includes('b'), x + w, y + h, x, y + h, w), L = edge(sides.includes('l'), x, y + h, x, y, h);
  return [...T, ...R.slice(1), ...B.slice(1), ...L.slice(1, -1)];
}
function shadow(g, m, k = 1) { g.shadowColor = `rgba(20,14,8,${0.2 * k})`; g.shadowBlur = m * 0.045 * k; g.shadowOffsetY = m * 0.016 * k; }
function noShadow(g) { g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0; }
function rr(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function text(g, s, x, y, font, col, { align = 'center', track = 0, maxW = Infinity, base = 'middle' } = {}) {
  g.save(); g.font = font; g.fillStyle = col; g.textAlign = align; g.textBaseline = base;
  if ('letterSpacing' in g) g.letterSpacing = track.toFixed(2) + 'px';
  const w = g.measureText(s).width; if (w > maxW) { g.translate(x, y); g.scale(maxW / w, 1); x = 0; y = 0; }
  g.fillText(s, x, y); g.restore();
}
function starPath(g, cx, cy, n, ro, ri, rot = -Math.PI / 2) { g.beginPath(); for (let i = 0; i < n * 2; i++) { const a = rot + (i * Math.PI) / n, r = i % 2 ? ri : ro; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } g.closePath(); }
const hex = (h, a = 1) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const shade = (h, k, a = 1) => { const n = parseInt(h.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k))); return `rgba(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)},${a})`; };

// ============================================================================================ photographic assets
// Real photographs (CC0 / public domain, listed in stickers/CREDITS.md, cut from their backdrops) and texture plates
// taken from photographs of real paper. They load on first use; until a sticker's pictures are in, it is not cached,
// and 'pardus:stickers' tells whoever is showing it to paint again.
const ASSETS = new Map();
function asset(src) {
  let a = ASSETS.get(src);
  if (!a) {
    a = { img: null, ok: false, failed: false, p: null }; ASSETS.set(src, a);
    a.p = typeof Image === 'undefined' ? Promise.resolve(false) : new Promise(res => {
      const im = new Image(); im.decoding = 'async';
      im.onload = () => { a.img = im; a.ok = true; res(true); try { dispatchEvent(new Event('pardus:stickers')); } catch {} };
      im.onerror = () => { a.failed = true; res(false); };
      im.src = new URL(src, import.meta.url).href;
    });
  }
  return a;
}
const pic = src => { const a = asset(src); return a.ok ? a.img : null; };
const needsOf = def => [...(def.img ? [def.img] : []), ...(def.needs || [])];
export const stickerReady = def => needsOf(def).every(src => { const a = asset(src); return a.ok || a.failed; });
export const preloadStickers = defs => Promise.all(defs.flatMap(d => needsOf(d).map(src => asset(src).p)));
if (typeof Image !== 'undefined') ['paper', 'kraft', 'crease'].forEach(t => asset(`stickers/tex-${t}.webp`));
// a photographed surface laid over a drawn one: a neutral-grey detail plate, blended so only its relief shows
function overlayTex(g, img, W, H, r, amt, tile, rot = false) {
  const p = g.createPattern(img, 'repeat'), k = (H * tile) / img.width;
  let m = new DOMMatrix().translate(-r() * img.width * k, -r() * img.height * k).scale(k); if (rot) m = m.rotate(90);
  p.setTransform(m); g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = amt; g.fillStyle = p; g.fillRect(0, 0, W, H); g.restore();
}

// ============================================================================================ tape
// Tape, built the way it behaves: a film the page shows through, ends that were ripped by hand, bitten off by a
// dispenser or cut with scissors, sharp little creases where it was smoothed down, crepe in paper tapes, a weave
// in cloth ones and a hard shine on plastic. Every kind shares this one model; only the material changes.
function tapeEnd(r, x, style, H, dir) {
  // a list of points down one end, top to bottom, bulging outwards by `dir` (−1 left end, +1 right end)
  if (style === 'cut') { const s = (r() - 0.5) * H * 0.16; return [[x + s, 0], [x - s, H]]; }
  if (style === 'angle') { const s = H * range(r, 0.16, 0.3) * (r() > 0.5 ? 1 : -1); return [[x + s, 0], [x - s, H]]; }   // a slanted scissor cut
  if (style === 'ragged') {   // torn badly: a deep wander, and a bite where it caught
    const pts = [], n = 26, bite = Math.floor(range(r, 0.25, 0.75) * n); let walk = (r() - 0.5) * H * 0.12;
    for (let i = 0; i <= n; i++) { walk = walk * 0.75 + (r() - 0.5) * H * 0.11; const b = Math.max(0, 1 - Math.abs(i - bite) / 3.5) * H * 0.12; pts.push([x + dir * (walk - b) + (r() - 0.5) * H * 0.035, (H * i) / n]); }
    return pts;
  }
  if (style === 'teeth') { const n = Math.round(9 + r() * 3), pts = []; for (let i = 0; i <= n; i++) pts.push([x + dir * (i % 2 ? H * 0.045 : 0) + (r() - 0.5) * H * 0.008, (H * i) / n]); return pts; }
  // ripped: a wandering line with fine fibre teeth on it
  const pts = [], n = 22; let walk = (r() - 0.5) * H * 0.06;
  for (let i = 0; i <= n; i++) { walk = walk * 0.8 + (r() - 0.5) * H * 0.05; pts.push([x + dir * (walk + Math.abs(walk) * 0.3) + (r() - 0.5) * H * 0.025, (H * i) / n]); }
  return pts;
}
function tapeStrip(g, W, H, r, o) {
  const { base, alpha = 0.82, ends = 'torn', crepe = 0, tex = 0.4, gloss = 0, cloth = false, deco = null, sh = 0.5, fibre = 0, edge = 0.16, wrinkles = 2, plastic = false, holes = null, photo = null, grain = 0.5, crease = 0 } = o;
  const [eL, eR] = Array.isArray(ends) ? ends : [ends, ends], room = e => H * (e === 'angle' ? 0.32 : e === 'ragged' ? 0.2 : 0.07);
  const iL = room(eL), iR = room(eR), torn = e => e === 'torn' || e === 'ragged';
  const L = tapeEnd(r, iL, eL, H, -1).reverse(), R = tapeEnd(r, W - iR, eR, H, 1);
  const top = [], bot = [];
  for (let i = 1; i < 10; i++) { const t = i / 10; top.push([lerp(iL, W - iR, t), (r() - 0.5) * H * 0.006]); bot.unshift([lerp(iL, W - iR, t), H + (r() - 0.5) * H * 0.006]); }
  const pts = [...L, ...top, ...R, ...bot];
  const outline = () => polyPath(g, pts);
  // the strip, with a shadow so faint it only says "this is lying on the page"
  g.save(); g.shadowColor = `rgba(20,14,8,${0.16 * sh})`; g.shadowBlur = H * 0.1; g.shadowOffsetY = H * 0.03; outline(); g.fillStyle = hex(base, alpha); g.fill(); g.restore();
  g.save(); outline(); g.clip();
  if (deco) { g.save(); g.globalAlpha = Math.min(1, alpha + 0.12); deco(g, W, H, r); g.restore(); }
  if (crepe) {   // the fine crinkle of crepe paper, across the tape
    for (let x = iL; x < W - iR; x += H * range(r, 0.012, 0.03)) { g.fillStyle = r() > 0.5 ? `rgba(255,255,255,${crepe * range(r, 0.15, 0.4)})` : `rgba(0,0,0,${crepe * range(r, 0.05, 0.14)})`; g.fillRect(x, 0, Math.max(0.6, H * 0.006), H); }
  }
  if (cloth) {   // the scrim woven into cloth tape, showing through the coating
    g.strokeStyle = 'rgba(0,0,0,.1)'; g.lineWidth = Math.max(0.6, H * 0.01);
    for (let y = H * 0.03; y < H; y += H * 0.05) { g.beginPath(); g.moveTo(0, y + (r() - 0.5) * H * 0.006); g.lineTo(W, y); g.stroke(); }
    g.strokeStyle = 'rgba(255,255,255,.06)'; for (let x = 0; x < W; x += H * 0.05) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + H * 0.01, H); g.stroke(); }
  }
  // the real surface: grain photographed from paper (or kraft's ribs, turned to run along the tape), and a real crease
  if (photo) { const t = pic(`stickers/tex-${photo}.webp`); if (t) overlayTex(g, t, W, H, r, grain, photo === 'kraft' ? 2.2 : 3.2, photo === 'kraft'); }
  if (crease) { const t = pic('stickers/tex-crease.webp'); if (t) overlayTex(g, t, W, H, r, crease, 5); }
  // creases: where the tape was smoothed down over a ridge, a fine bright line with its shadow beside it
  for (let i = 0; i < (crease ? 0 : wrinkles); i++) {
    // a soft ridge, not a scratch: a broad glow of light, its bright crest, and the shade on its far side
    const fromTop = r() > 0.5, x0 = range(r, 0.1, 0.9) * W, len = H * range(r, 0.25, 0.75), ang = (r() - 0.5) * 0.8;
    const x1 = x0 + Math.sin(ang) * len, y0 = fromTop ? -1 : H + 1, y1 = fromTop ? len * Math.cos(ang) : H - len * Math.cos(ang);
    const lw = Math.max(0.8, H * 0.014), k = plastic ? 1.6 : 1, bend = H * 0.03 * (r() - 0.5);
    const ridge = (dx, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x0 + dx, y0); g.quadraticCurveTo((x0 + x1) / 2 + bend + dx, (y0 + y1) / 2, x1 + dx, y1); g.stroke(); };
    g.lineCap = 'round';
    ridge(lw * 1.8, `rgba(0,0,0,${0.05 * k})`, lw * 3);
    ridge(0, `rgba(255,255,255,${0.08 * k})`, lw * 4.5);
    ridge(0, `rgba(255,255,255,${0.2 * k})`, lw * 0.8);
  }
  // a broad, soft ripple of light, as tape never lies perfectly flat
  for (let i = 0; i < 2; i++) { const x = range(r, 0.15, 0.85) * W, w = H * range(r, 0.5, 1.2), gr = g.createLinearGradient(x - w, 0, x + w, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${plastic ? 0.2 : 0.1})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - w, 0, w * 2, H); }
  // the long edges: a touch denser where the film is cut, and a hairline of light just inside
  const eg = g.createLinearGradient(0, 0, 0, H); eg.addColorStop(0, `rgba(0,0,0,${edge})`); eg.addColorStop(0.05, 'rgba(0,0,0,0)'); eg.addColorStop(0.95, 'rgba(0,0,0,0)'); eg.addColorStop(1, `rgba(0,0,0,${edge * 1.2})`);
  g.fillStyle = eg; g.fillRect(0, -2, W, H + 4);
  g.fillStyle = `rgba(255,255,255,${plastic ? 0.4 : 0.14})`; g.fillRect(0, H * 0.06, W, Math.max(0.6, H * 0.008));
  if (gloss) { const gl = g.createLinearGradient(0, 0, 0, H); gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.18, `rgba(255,255,255,${gloss})`); gl.addColorStop(0.3, 'rgba(255,255,255,0)'); gl.addColorStop(0.72, `rgba(255,255,255,${gloss * 0.3})`); gl.addColorStop(0.8, 'rgba(255,255,255,0)'); g.fillStyle = gl; g.fillRect(0, 0, W, H); }
  g.restore();
  if (tex) texturize(g, tex * 1.3, texScale(W, H) * 0.5, 'multiply', 3, true);
  // where it was ripped, the fibres of a paper tape catch the light along the tear
  if (holes) { g.save(); g.globalCompositeOperation = 'destination-out'; g.beginPath(); holes(g, W, H); g.fill(); g.restore(); }
  if (fibre) {
    g.save(); g.strokeStyle = shade(base, 0.55, fibre); g.lineWidth = Math.max(0.8, H * 0.02); g.lineJoin = 'round';
    for (const [E, e] of [[L, eL], [R, eR]]) { if (!torn(e)) continue; g.beginPath(); E.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); }
    g.restore();
  }
  if (cloth) {   // and cloth leaves threads hanging
    g.save(); g.strokeStyle = shade(base, 0.2, 0.75); g.lineWidth = Math.max(0.6, H * 0.01); g.lineCap = 'round';
    for (const [E, dir] of [[L, -1], [R, 1]]) if (torn(dir < 0 ? eL : eR)) for (let i = 0; i < 6; i++) { const [ex, y] = E[Math.floor(r() * E.length)]; g.beginPath(); g.moveTo(ex, y); g.quadraticCurveTo(ex + dir * H * 0.05, y + (r() - 0.5) * H * 0.08, ex + dir * range(r, 0.03, 0.1) * H, y + (r() - 0.5) * H * 0.1); g.stroke(); }
    g.restore();
  }
}
// printed patterns (drawn in the tape's own box, under the creases and texture)
const decoDots = (col, k = 0.42, rad = 0.075) => (g, W, H) => { g.fillStyle = col; for (let x = H * 0.15, j = 0; x < W + H; x += H * k * 0.5, j++) for (let y = (j % 2) * H * k * 0.5 + H * 0.12; y < H; y += H * k) { g.beginPath(); g.arc(x, y, H * rad, 0, TAU); g.fill(); } };
const decoStripes = (col, k = 0.32, lw = 0.11) => (g, W, H) => { g.strokeStyle = col; g.lineWidth = H * lw; for (let x = -H; x < W + H; x += H * k) { g.beginPath(); g.moveTo(x, H * 1.2); g.lineTo(x + H * 1.1, -H * 0.2); g.stroke(); } };
const decoBands = cols => (g, W, H) => { cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(0, (H * i) / cols.length, W, H / cols.length + 0.5); }); };
const decoGingham = (col, s = 0.16) => (g, W, H) => { g.fillStyle = col; const k = H * s; for (let x = 0; x < W; x += k * 2) g.fillRect(x, 0, k, H); for (let y = 0; y < H; y += k * 2) g.fillRect(0, y, W, k); };
const decoChecker = (col, s = 0.2) => (g, W, H) => { g.fillStyle = col; const k = H * s; for (let x = 0, i = 0; x < W; x += k, i++) for (let y = 0, j = 0; y < H; y += k, j++) if ((i + j) % 2) g.fillRect(x, y, k + 0.4, k + 0.4); };
const decoPlaid = (a, b, c) => (g, W, H) => {
  const k = H / 6; g.globalAlpha *= 0.55;
  for (let y = 0; y < H; y += k * 2) { g.fillStyle = a; g.fillRect(0, y, W, k); }
  for (let x = 0; x < W; x += k * 2) { g.fillStyle = a; g.fillRect(x, 0, k, H); }
  g.globalAlpha /= 0.55; g.fillStyle = b; for (let y = k * 0.45; y < H; y += k * 2) g.fillRect(0, y, W, k * 0.1); for (let x = k * 0.45; x < W; x += k * 2) g.fillRect(x, 0, k * 0.1, H);
  g.fillStyle = c; for (let y = k * 1.45; y < H; y += k * 4) g.fillRect(0, y, W, k * 0.06); for (let x = k * 1.45; x < W; x += k * 4) g.fillRect(x, 0, k * 0.06, H);
};
const decoGrid = (col, s = 0.17) => (g, W, H) => { g.strokeStyle = col; g.lineWidth = Math.max(0.7, H * 0.015); const k = H * s; for (let x = k / 2; x < W; x += k) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); } for (let y = k / 2; y < H; y += k) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } };
const decoLined = (line, margin) => (g, W, H) => { g.strokeStyle = line; g.lineWidth = Math.max(0.7, H * 0.014); for (let y = H * 0.22; y < H; y += H * 0.2) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } if (margin) { g.strokeStyle = margin; g.beginPath(); g.moveTo(0, H * 0.08); g.lineTo(W, H * 0.08); g.stroke(); } };
const decoFloral = (petal, mid, leafC) => (g, W, H, r) => {
  for (let x = H * 0.3, j = 0; x < W; x += H * 0.48, j++) {
    const y = H * (j % 2 ? 0.32 : 0.68) + (r() - 0.5) * H * 0.08, s = H * range(r, 0.09, 0.12);
    g.fillStyle = leafC; g.beginPath(); g.ellipse(x + s * 1.3, y + s * 0.6, s * 0.9, s * 0.38, 0.6, 0, TAU); g.fill();
    g.fillStyle = petal; for (let i = 0; i < 5; i++) { const a = (i * TAU) / 5 + j; g.beginPath(); g.ellipse(x + Math.cos(a) * s * 0.85, y + Math.sin(a) * s * 0.85, s * 0.62, s * 0.42, a, 0, TAU); g.fill(); }
    g.fillStyle = mid; g.beginPath(); g.arc(x, y, s * 0.38, 0, TAU); g.fill();
  }
};
const heartAt = (g, x, y, s) => { g.beginPath(); g.moveTo(x, y + s * 0.35); g.bezierCurveTo(x - s * 0.9, y - s * 0.25, x - s * 0.35, y - s * 0.85, x, y - s * 0.3); g.bezierCurveTo(x + s * 0.35, y - s * 0.85, x + s * 0.9, y - s * 0.25, x, y + s * 0.35); g.fill(); };
const decoHearts = col => (g, W, H, r) => { g.fillStyle = col; for (let x = H * 0.25, j = 0; x < W; x += H * 0.36, j++) heartAt(g, x, H * (j % 2 ? 0.34 : 0.68), H * range(r, 0.16, 0.2)); };
const decoStars = (col, dot) => (g, W, H, r) => { for (let x = H * 0.2, j = 0; x < W; x += H * 0.32, j++) { g.fillStyle = col; starPath(g, x, H * (j % 2 ? 0.32 : 0.7), 5, H * range(r, 0.1, 0.14), H * 0.05, -Math.PI / 2 + r()); g.fill(); g.fillStyle = dot; g.beginPath(); g.arc(x + H * 0.17, H * (j % 2 ? 0.75 : 0.28), H * 0.025, 0, TAU); g.fill(); } };
const decoConfetti = cols => (g, W, H, r) => { for (let i = 0, n = Math.round(W / H * 14); i < n; i++) { g.fillStyle = cols[i % cols.length]; g.save(); g.translate(r() * W, r() * H); g.rotate(r() * TAU); const k = r(); if (k < 0.4) { g.beginPath(); g.arc(0, 0, H * range(r, 0.025, 0.05), 0, TAU); g.fill(); } else if (k < 0.75) g.fillRect(-H * 0.05, -H * 0.015, H * 0.1, H * 0.03); else { g.beginPath(); g.moveTo(0, -H * 0.04); g.lineTo(H * 0.04, H * 0.035); g.lineTo(-H * 0.04, H * 0.035); g.fill(); } g.restore(); } };
// Pardus's own: the ghost rosettes of a black panther's coat, tone on tone
const decoRosettes = (ring, core) => (g, W, H, r) => {
  const n = Math.round(W / H * 2.2);
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.2 + r() * 0.6) / n) * W, y = H * (i % 2 ? range(r, 0.22, 0.38) : range(r, 0.62, 0.8)), s = H * range(r, 0.17, 0.23);
    g.fillStyle = core; g.beginPath(); g.ellipse(x, y, s * 0.75, s * 0.62, r() * TAU, 0, TAU); g.fill();
    g.strokeStyle = ring; g.lineCap = 'round';
    for (let k = 0, n = 3 + Math.floor(r() * 2), a0 = r() * TAU; k < n; k++) { const a = a0 + (k / n) * TAU, span = (TAU / n) * range(r, 0.45, 0.75); g.lineWidth = s * range(r, 0.38, 0.52); g.beginPath(); g.ellipse(x, y, s * range(r, 0.9, 1.05), s * range(r, 0.75, 0.9), 0, a, a + span); g.stroke(); }
    // and loose spots between the rosettes, as on the flank
    g.fillStyle = ring; for (let k = 0; k < 2; k++) { g.beginPath(); g.ellipse(x + (r() - 0.5) * H * 0.9, y + (r() - 0.5) * H * 0.5, s * range(r, 0.15, 0.25), s * range(r, 0.12, 0.18), r() * TAU, 0, TAU); g.fill(); }
  }
};
const decoRuler = (ink) => (g, W, H) => {
  g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = Math.max(0.6, H * 0.012); const mm = H * 0.06;
  for (let x = H * 0.2, i = 0; x < W; x += mm, i++) { const L = i % 10 === 0 ? 0.36 : i % 5 === 0 ? 0.24 : 0.14; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H * L); g.stroke(); if (i % 10 === 0) text(g, String(i / 10), x + H * 0.04, H * 0.5, `600 ${H * 0.2}px ${SANS}`, ink, { align: 'left' }); }
  text(g, 'cm', W - H * 0.35, H * 0.78, `500 ${H * 0.16}px ${SANS}`, ink);
};
const decoWords = (txt, col, font = SANS, wt = 800, rules = true) => (g, W, H) => { const f = `${wt} ${H * 0.3}px ${font}`; g.font = f; const w = g.measureText(txt).width + txt.length * H * 0.03 + H * 0.8; for (let x = H * 0.3; x < W; x += w) text(g, txt, x, H * 0.53, f, col, { align: 'left', track: H * 0.03 }); if (rules) { g.fillStyle = col; g.fillRect(0, H * 0.12, W, H * 0.05); g.fillRect(0, H * 0.83, W, H * 0.05); } };
const decoCaution = (g, W, H) => { g.fillStyle = '#1a1a1a'; for (let x = -H; x < W + H; x += H * 0.7) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + H * 0.35, H); g.lineTo(x + H * 1.0, 0); g.lineTo(x + H * 0.65, 0); g.fill(); } };
const decoFoil = (g, W, H, r) => {
  // crumpled metal: small facets, each catching the light at its own angle
  for (let i = 0, n = Math.round(W / H * 7); i < n; i++) {
    const x = r() * W, w = H * range(r, 0.15, 0.6), sk = (r() - 0.5) * H * 0.8, bright = r() > 0.45;
    const gr = g.createLinearGradient(x - w, 0, x + w, 0); const c = bright ? '255,246,210' : '110,74,16', a = bright ? range(r, 0.25, 0.55) : range(r, 0.12, 0.28);
    gr.addColorStop(0, `rgba(${c},0)`); gr.addColorStop(0.5, `rgba(${c},${a})`); gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - w + sk, 0); g.lineTo(x + w + sk, 0); g.lineTo(x + w - sk, H); g.lineTo(x - w - sk, H); g.closePath(); g.fill();
  }
  const gl = g.createLinearGradient(0, 0, W, H); gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.42, 'rgba(255,255,255,.45)'); gl.addColorStop(0.5, 'rgba(255,255,255,0)'); g.fillStyle = gl; g.fillRect(0, 0, W, H);
};
const decoHolo = (g, W, H) => { const gr = g.createLinearGradient(0, 0, W, H * 0.6); ['#ffd1f2', '#c7d8ff', '#bff5e4', '#fff3b8', '#ffc9d9', '#d3c8ff'].forEach((c, i, a) => gr.addColorStop(i / (a.length - 1), c)); g.fillStyle = gr; g.fillRect(0, 0, W, H); const sh = g.createLinearGradient(0, 0, W, 0); for (let i = 0; i <= 10; i++) sh.addColorStop(i / 10, `rgba(255,255,255,${i % 2 ? 0.35 : 0})`); g.fillStyle = sh; g.fillRect(0, 0, W, H); };
const decoGlitter = cols => (g, W, H, r) => { for (let i = 0, n = Math.round(W * H / (H * H) * 420); i < n; i++) { const c = cols[Math.floor(r() * cols.length)], x = r() * W, y = r() * H, s = H * range(r, 0.008, 0.02); g.fillStyle = r() > 0.85 ? 'rgba(255,255,255,.95)' : c; g.fillRect(x, y, s, s); } };
const decoNews = (g, W, H, r) => {
  const col = H * 1.1, lh = H * 0.075;
  for (let c0 = H * 0.08; c0 < W; c0 += col + H * 0.12) {
    g.fillStyle = 'rgba(30,28,26,.7)'; g.fillRect(c0, H * 0.1, col * range(r, 0.6, 1), H * 0.11);
    for (let y = H * 0.3; y < H * 0.92; y += lh) for (let x = c0; x < c0 + col; ) { const w = H * range(r, 0.04, 0.16); g.fillStyle = `rgba(40,38,34,${range(r, 0.3, 0.5)})`; g.fillRect(x, y, Math.min(w, c0 + col - x), H * 0.028); x += w + H * 0.025; }
  }
};
const decoStitch = col => (g, W, H) => { g.strokeStyle = col; g.lineWidth = Math.max(0.8, H * 0.03); g.setLineDash([H * 0.12, H * 0.08]); for (const y of [H * 0.25, H * 0.75]) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } g.setLineDash([]); };
// lace: scalloped edges, a row of eyelets inside each, and a small flower of holes down the middle
const laceHoles = (W, H) => {
  const out = [], step = H * 0.26;
  for (let x = 0; x < W + step; x += step) out.push([x, -H * 0.03, H * 0.12, 'edge'], [x, H * 1.03, H * 0.12, 'edge'], [x + step / 2, H * 0.2, H * 0.035], [x + step / 2, H * 0.8, H * 0.035]);
  for (let x = step * 1.5; x < W - step; x += step * 3) { out.push([x, H / 2, H * 0.045]); for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU; out.push([x + Math.cos(a) * H * 0.13, H / 2 + Math.sin(a) * H * 0.13, H * 0.05]); } }
  return out;
};
const lace = (g, W, H) => { for (const [x, y, rad] of laceHoles(W, H)) { g.moveTo(x + rad, y); g.arc(x, y, rad, 0, TAU); } };
// the thread that outlines each hole, which is what makes lace read as lace on a pale page
const laceThread = (g, W, H) => {
  g.strokeStyle = 'rgba(150,138,118,.55)'; g.lineWidth = Math.max(0.6, H * 0.012);
  for (const [x, y, rad] of laceHoles(W, H)) { g.beginPath(); g.arc(x, y, rad * 1.3, 0, TAU); g.stroke(); }
  g.setLineDash([H * 0.03, H * 0.03]); for (const y of [H * 0.3, H * 0.7]) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } g.setLineDash([]);
};

// Each entry: id, name, search words, material. Long strips are 3.8 : 1; "pieces" are the short bits you tear
// off to hold down a photo's corner.
const T = (id, name, tags, o, ar = 3.8) => ({ id: 'tp-' + id, cat: 'tape', name, tags: 'tape ' + tags, ar, o,
  needs: [...(o.photo ? [`stickers/tex-${o.photo}.webp`] : []), ...(o.crease ? ['stickers/tex-crease.webp'] : [])], draw: (g, W, H, r) => tapeStrip(g, W, H, r, o) });
const PAPERY = { ends: 'torn', crepe: 0.35, fibre: 0.5, tex: 0.25, photo: 'paper', grain: 0.55, crease: 0.75 };
const WASHI = { ends: 'torn', fibre: 0.35, tex: 0.15, alpha: 0.82, photo: 'paper', grain: 0.4, crease: 0.6 };
const VINYL = { ends: 'cut', plastic: true, gloss: 0.35, tex: 0.08, alpha: 0.97, wrinkles: 2 };
const TAPE = [
  // paper tapes
  T('masking', 'Masking tape', 'masking cream paper beige crepe', { ...PAPERY, base: '#e8dab8', alpha: 0.88 }),
  T('masking-white', 'White masking', 'masking white paper crepe', { ...PAPERY, base: '#f4f1ea', alpha: 0.86 }),
  T('painter-blue', "Painter's tape", 'painters blue masking crepe', { ...PAPERY, base: '#4f8fd0', alpha: 0.92, fibre: 0.4 }),
  T('painter-green', 'Green masking', 'masking green frog painters crepe', { ...PAPERY, base: '#7dbb4f', alpha: 0.9, fibre: 0.4 }),
  T('masking-pink', 'Pink masking', 'masking pink blush crepe', { ...PAPERY, base: '#efb6bd', alpha: 0.88 }),
  T('paper', 'Paper tape', 'white paper translucent rice', { ...PAPERY, base: '#f6f3ec', alpha: 0.7, crepe: 0.2 }),
  T('kraft', 'Kraft tape', 'kraft brown paper packing gummed', { ends: 'teeth', base: '#b88a57', alpha: 0.94, tex: 0.4, wrinkles: 4, photo: 'kraft', grain: 0.6, crease: 0.7 }),
  T('kraft-string', 'Reinforced kraft', 'kraft brown reinforced string fibre gummed', { ends: 'teeth', base: '#b48654', alpha: 0.95, tex: 0.4, photo: 'kraft', grain: 0.55, crease: 0.65, deco: (g, W, H, r) => {
    // the fibreglass strings laid into gummed tape: a regular criss-cross with a few long threads along it
    g.strokeStyle = 'rgba(95,64,32,.3)'; g.lineWidth = Math.max(0.6, H * 0.012);
    for (let x = -H; x < W + H; x += H * 0.45) for (const d of [1, -1]) { g.beginPath(); g.moveTo(x + (r() - 0.5) * H * 0.04, 0); g.lineTo(x + d * H * 0.7 + (r() - 0.5) * H * 0.04, H); g.stroke(); }
    for (const y of [0.3, 0.55, 0.78]) { g.beginPath(); g.moveTo(0, y * H); for (let x = 0; x <= W; x += H * 0.4) g.lineTo(x, y * H + (r() - 0.5) * H * 0.03); g.stroke(); }
  } }),
  // clear and plastic
  T('clear', 'Clear tape', 'clear transparent scotch cellophane gloss', { ends: 'teeth', base: '#e8eef0', alpha: 0.14, tex: 0, plastic: true, gloss: 0.55, edge: 0.3, sh: 0.2, wrinkles: 3 }),
  T('clear-aged', 'Old clear tape', 'aged yellowed vintage clear scotch amber', { ends: 'teeth', base: '#e6c27a', alpha: 0.32, tex: 0.25, plastic: true, gloss: 0.3, edge: 0.35, sh: 0.2 }),
  T('electrical', 'Electrical tape', 'electrical vinyl black insulating', { ...VINYL, base: '#18181b' }),
  T('electrical-red', 'Red electrical', 'electrical vinyl red', { ...VINYL, base: '#c4282a' }),
  T('caution', 'Caution tape', 'caution warning yellow black stripes hazard', { ...VINYL, base: '#f2c230', deco: decoCaution }),
  T('holo', 'Holographic tape', 'holographic iridescent rainbow shiny', { ...VINYL, base: '#e6e0f5', alpha: 0.9, deco: decoHolo, gloss: 0.45 }),
  T('glitter', 'Glitter tape', 'glitter sparkle gold shiny', { ...VINYL, base: '#c9a24f', deco: decoGlitter(['#f6d77c', '#c99a3c', '#fff1b8', '#a77a2a']), gloss: 0.3, ends: 'cut' }),
  T('foil', 'Gold foil tape', 'gold foil metallic shiny', { ...VINYL, base: '#c9a24f', alpha: 0.96, deco: decoFoil, gloss: 0.35, ends: 'torn', wrinkles: 4, tex: 0.2 }),
  T('foil-silver', 'Silver foil tape', 'silver foil metallic shiny chrome', { ...VINYL, base: '#b9bcc0', alpha: 0.96, deco: decoFoil, gloss: 0.4, ends: 'torn', wrinkles: 4, tex: 0.2 }),
  T('foil-rose', 'Rose gold tape', 'rose gold foil metallic pink copper', { ...VINYL, base: '#d79b86', alpha: 0.96, deco: decoFoil, gloss: 0.35, ends: 'torn', wrinkles: 4, tex: 0.2 }),
  // cloth
  T('duct', 'Duct tape', 'duct silver grey cloth', { ends: 'torn', base: '#9da3a6', alpha: 0.97, tex: 0.35, cloth: true, gloss: 0.2, plastic: true }),
  T('gaffer', 'Gaffer tape', 'gaffer black matte cloth', { ends: 'torn', base: '#2a2a2e', alpha: 0.97, tex: 0.25, cloth: true }),
  T('gaffer-pink', 'Neon gaffer', 'gaffer neon pink fluoro cloth', { ends: 'torn', base: '#ff4fa0', alpha: 0.96, tex: 0.25, cloth: true }),
  T('linen', 'Linen tape', 'linen cloth fabric natural woven', { ends: 'torn', base: '#d9ccb0', alpha: 0.92, tex: 0.5, cloth: true }),
  // washi
  T('sage', 'Sage washi', 'washi green sage plain', { ...WASHI, base: '#a9b79c' }),
  T('blush', 'Gingham washi', 'washi pink blush gingham check', { ...WASHI, base: '#f0d3cd', deco: decoGingham('rgba(214,120,120,.32)') }),
  T('navy-dots', 'Dot washi', 'washi navy blue polka dots', { ...WASHI, base: '#344866', alpha: 0.86, deco: decoDots('rgba(246,240,226,.85)') }),
  T('stripe', 'Stripe washi', 'washi stripe rust cream candy diagonal', { ...WASHI, base: '#f0e5cf', deco: decoStripes('rgba(196,98,45,.6)') }),
  T('floral', 'Floral washi', 'washi floral flowers ditsy', { ...WASHI, base: '#efe6d2', deco: decoFloral('rgba(222,132,120,.85)', 'rgba(242,190,80,.9)', 'rgba(120,150,110,.7)') }),
  T('grid', 'Grid washi', 'washi grid graph paper', { ...WASHI, base: '#f2ecdd', deco: decoGrid('rgba(110,140,170,.35)') }),
  T('checker', 'Checker washi', 'washi checkerboard black white check', { ...WASHI, base: '#f3efe6', deco: decoChecker('rgba(30,30,30,.78)') }),
  T('plaid', 'Plaid washi', 'washi plaid tartan red navy', { ...WASHI, base: '#b8343a', alpha: 0.88, deco: decoPlaid('#22305a', 'rgba(240,210,120,.7)', 'rgba(255,255,255,.6)') }),
  T('hearts', 'Heart washi', 'washi hearts love pink', { ...WASHI, base: '#f6e3e1', deco: decoHearts('rgba(222,92,110,.85)') }),
  T('stars', 'Star washi', 'washi stars night navy gold', { ...WASHI, base: '#243150', alpha: 0.88, deco: decoStars('rgba(242,196,90,.95)', 'rgba(255,255,255,.7)') }),
  T('confetti', 'Confetti washi', 'washi confetti terrazzo party speckle', { ...WASHI, base: '#f4efe4', deco: decoConfetti(['#e46a4c', '#f2b23a', '#3f8f8a', '#2d4a8a', '#e9a1b5']) }),
  T('rainbow', 'Rainbow washi', 'washi rainbow stripes bands colourful', { ...WASHI, base: '#ffffff', deco: decoBands(['#e46a5c', '#f0a04a', '#f2d36a', '#8cc08a', '#6aa0d0', '#9a82c8']) }),
  T('mint', 'Mint stripe washi', 'washi mint stripe pinstripe', { ...WASHI, base: '#cfe8dc', deco: decoBands(['rgba(0,0,0,0)', 'rgba(255,255,255,.75)', 'rgba(0,0,0,0)', 'rgba(255,255,255,.75)', 'rgba(0,0,0,0)', 'rgba(255,255,255,.75)', 'rgba(0,0,0,0)']) }),
  T('lined', 'Notebook washi', 'washi notebook lined paper ruled school', { ...WASHI, base: '#fbfaf5', deco: decoLined('rgba(96,140,200,.5)', 'rgba(220,90,90,.55)') }),
  T('news', 'Newsprint washi', 'washi newspaper newsprint text print', { ...WASHI, base: '#e9e4d6', deco: decoNews }),
  T('ruler', 'Ruler washi', 'washi ruler measure centimetre cm', { ...WASHI, base: '#f1e6c8', deco: decoRuler('rgba(50,44,36,.85)') }),
  T('stitch', 'Stitch washi', 'washi stitch sewing dashed seam', { ...WASHI, base: '#c7a98a', deco: decoStitch('rgba(255,250,240,.85)') }),
  T('script', 'Script washi', 'washi script words handwriting film diary', { ...WASHI, base: '#f1ebdf', deco: decoWords('a little film diary', 'rgba(120,70,50,.75)', SERIF, '400 italic', false) }),
  T('rosette', 'Rosette washi', 'washi pardus panther leopard rosettes spots', { ...WASHI, base: '#1e1b19', alpha: 0.92, deco: decoRosettes('rgba(84,74,64,.95)', 'rgba(40,35,31,.9)') }),
  T('rosette-amber', 'Amber rosette washi', 'washi pardus leopard rosettes spots amber gold', { ...WASHI, base: '#e9a54a', alpha: 0.9, deco: decoRosettes('rgba(60,34,12,.85)', 'rgba(196,124,46,.9)') }),
  T('lace', 'Lace tape', 'lace white doily scallop', { ...WASHI, base: '#fbf8f2', alpha: 0.92, tex: 0.25, ends: 'cut', wrinkles: 1, sh: 1.4, deco: laceThread, holes: (g, W, H) => lace(g, W, H) }),
  T('fragile', 'Fragile tape', 'fragile packing red warning', { ends: 'teeth', base: '#f4f1ea', alpha: 0.92, tex: 0.2, gloss: 0.25, plastic: true, deco: decoWords('FRAGILE · HANDLE WITH CARE', 'rgba(200,44,40,.9)') }),
  // short pieces, for holding down a corner
  T('piece-masking', 'Masking piece', 'piece short corner masking crepe', { ...PAPERY, base: '#e8dab8', alpha: 0.88, wrinkles: 2 }, 1.9),
  T('piece-clear', 'Clear piece', 'piece short corner clear scotch', { ends: 'teeth', base: '#e8eef0', alpha: 0.14, tex: 0, plastic: true, gloss: 0.55, edge: 0.3, sh: 0.2, wrinkles: 2 }, 1.9),
  T('piece-white', 'White piece', 'piece short corner white masking', { ...PAPERY, base: '#f4f1ea', alpha: 0.86, wrinkles: 2 }, 1.7),
  T('piece-gingham', 'Gingham piece', 'piece short corner washi gingham pink', { ...WASHI, base: '#f0d3cd', deco: decoGingham('rgba(214,120,120,.32)'), wrinkles: 1 }, 1.8),
  T('piece-dots', 'Dot piece', 'piece short corner washi dots navy', { ...WASHI, base: '#344866', alpha: 0.86, deco: decoDots('rgba(246,240,226,.85)'), wrinkles: 1 }, 1.8),
  T('piece-kraft', 'Kraft piece', 'piece short corner kraft brown', { ends: 'teeth', base: '#b88a57', alpha: 0.94, tex: 0.4, wrinkles: 2, photo: 'kraft', grain: 0.6, crease: 0.7 }, 1.8),
];

// Every tape again in other lengths and other tears, as it comes off a real roll: a long run, a short torn bit,
// one cut on the slant, one ripped badly. Each id seeds its own randomness, so no two rips are the same.
const CUTS = [
  ['long', 'long', 6.2, null],
  ['short', 'short', 1.6, o => (o.plastic || o.ends === 'teeth' ? null : ['torn', 'ragged'])],
  ['angle', 'angled', 3.1, o => ['angle', o.plastic || o.ends === 'teeth' ? o.ends : 'torn']],
  ['rip', 'ripped', 2.5, o => (o.plastic || o.ends === 'teeth' ? [o.ends, 'angle'] : ['ragged', 'ragged'])],
];
const TAPES = TAPE.flatMap(t => (t.id.startsWith('tp-piece') ? [t] : [t, ...CUTS.filter(([k]) => !(t.o.deco && k === 'rip')).map(([k, label, ar, ends]) => {
  const e = ends && ends(t.o); return T(t.id.slice(3) + '-' + k, t.name + ', ' + label, t.tags.slice(5) + ' ' + label, e ? { ...t.o, ends: e } : t.o, ar);
})]));

// ============================================================================================ paper
// A scrap of paper with its fibre, torn where it was torn, lying flat with a soft contact shadow.
function paperScrap(g, W, H, r, { col, sides = 'trbl', amp = 0.018, tex = 0.35, rim = '#fbf8f1', inside = null, sh = 1 }) {
  const m = Math.max(W, H), pad = m * 0.02, pts = tornRect(r, pad, pad, W - pad * 2, H - pad * 2, sides, m * amp);
  g.save(); shadow(g, m, sh); polyPath(g, pts); g.fillStyle = rim; g.fill(); g.restore();
  // the printed or dyed face sits just inside the white fibre that shows along a tear
  const inner = pts.map(([x, y]) => [lerp(x, W / 2, 0.012), lerp(y, H / 2, 0.012)]);
  g.save(); polyPath(g, inner); g.clip(); g.fillStyle = col; g.fillRect(0, 0, W, H);
  if (inside) inside(g, W, H, r);
  g.restore();
  if (tex) { texturize(g, tex * 0.5, texScale(W, H) * 0.45, 'multiply', 1); texturize(g, tex * 1.2, texScale(W, H) * 0.6, 'multiply', 3, true); }
}
const lines = (col, gap, from, margin = null) => (g, W, H) => {
  g.strokeStyle = col; g.lineWidth = Math.max(0.7, H * 0.004);
  for (let y = H * from; y < H; y += H * gap) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  if (margin) { g.strokeStyle = margin; g.beginPath(); g.moveTo(W * 0.16, 0); g.lineTo(W * 0.16, H); g.stroke(); }
};
const PAPER = [
  { id: 'pp-notebook', name: 'Notebook page', tags: 'notebook lined paper school torn', ar: 0.8, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#fbfaf5', sides: 'trb', inside: (g, W, H) => {
    lines('rgba(96,140,200,.42)', 0.075, 0.16, 'rgba(220,90,90,.5)')(g, W, H);
    g.fillStyle = 'rgba(40,34,28,.12)'; for (let y = H * 0.1; y < H; y += H * 0.15) { g.beginPath(); g.arc(W * 0.06, y, W * 0.025, 0, TAU); g.fill(); }
  } }) },
  { id: 'pp-grid', name: 'Graph paper', tags: 'grid graph paper squared torn', ar: 1.1, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#f8f8f3', inside: (g, W, H) => {
    const k = W * 0.045;
    for (let i = 0, x = k * 0.6; x < W; x += k, i++) { g.strokeStyle = i % 5 ? 'rgba(80,150,140,.22)' : 'rgba(80,150,140,.45)'; g.lineWidth = Math.max(0.5, W * (i % 5 ? 0.0018 : 0.003)); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (let i = 0, y = k * 0.6; y < H; y += k, i++) { g.strokeStyle = i % 5 ? 'rgba(80,150,140,.22)' : 'rgba(80,150,140,.45)'; g.lineWidth = Math.max(0.5, W * (i % 5 ? 0.0018 : 0.003)); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  } }) },
  { id: 'pp-kraft', name: 'Kraft scrap', tags: 'kraft brown paper bag torn', ar: 1.3, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#b58b5c', rim: '#d8bf99', amp: 0.024, tex: 0.75 }) },
  { id: 'pp-news', name: 'Newsprint', tags: 'newspaper newsprint text torn print', ar: 0.9, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#ebe6d8', amp: 0.022, tex: 0.5, inside: (g, W, H, r) => {
    g.fillStyle = 'rgba(30,28,26,.82)'; g.fillRect(W * 0.08, H * 0.08, W * 0.84, H * 0.09);
    const cols = 3, cw = (W * 0.84 - W * 0.04 * (cols - 1)) / cols;
    for (let c = 0; c < cols; c++) for (let y = H * 0.24; y < H * 0.95; y += H * 0.024) { if (r() < 0.05) { y += H * 0.02; continue; } const x0 = W * 0.08 + c * (cw + W * 0.04), w = cw * (r() < 0.12 ? range(r, 0.3, 0.8) : 1); for (let x = x0; x < x0 + w; ) { const ww = Math.min(cw * range(r, 0.08, 0.28), x0 + w - x); g.fillStyle = `rgba(40,38,34,${range(r, 0.32, 0.5)})`; g.fillRect(x, y, ww, H * 0.009); x += ww + cw * 0.03; } }
  } }) },
  { id: 'pp-receipt', name: 'Receipt', tags: 'receipt till thermal paper shop', ar: 0.42, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#f7f6f2', sides: 'tb', amp: 0.012, tex: 0.2, inside: (g, W, H) => {
    const f = s => `500 ${W * s}px ${MONO}`, ink = 'rgba(40,40,46,.85)', d = new Date();
    text(g, 'PARDUS FILM LAB', W / 2, H * 0.09, `700 ${W * 0.085}px ${MONO}`, ink, { maxW: W * 0.84 });
    text(g, `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}  14:35`, W / 2, H * 0.135, f(0.06), ink, { maxW: W * 0.84 });
    const rows = [['35MM DEVELOP', '9.00'], ['SCANS  x36', '6.00'], ['PRINTS 4X6', '7.50'], ['INSTANT FILM', '18.00'], ['LOUPE', '4.00']];
    rows.forEach(([a, b], i) => { const y = H * (0.22 + i * 0.06); text(g, a, W * 0.1, y, f(0.06), ink, { align: 'left' }); text(g, b, W * 0.9, y, f(0.06), ink, { align: 'right' }); });
    g.setLineDash([W * 0.03, W * 0.02]); g.strokeStyle = ink; g.lineWidth = Math.max(0.6, W * 0.006); g.beginPath(); g.moveTo(W * 0.1, H * 0.55); g.lineTo(W * 0.9, H * 0.55); g.stroke(); g.setLineDash([]);
    text(g, 'TOTAL', W * 0.1, H * 0.6, `700 ${W * 0.075}px ${MONO}`, ink, { align: 'left' }); text(g, '44.50', W * 0.9, H * 0.6, `700 ${W * 0.075}px ${MONO}`, ink, { align: 'right' });
    for (let x = W * 0.12, i = 0; x < W * 0.88; x += W * 0.022, i++) { const w = W * (0.006 + ((i * 7) % 5) * 0.003); g.fillStyle = ink; g.fillRect(x, H * 0.7, w, H * 0.08); }
    text(g, 'THANK YOU · KEEP SHOOTING', W / 2, H * 0.83, f(0.05), ink, { maxW: W * 0.84 });
    const fade = g.createLinearGradient(0, 0, W, 0); fade.addColorStop(0, 'rgba(255,255,255,0)'); fade.addColorStop(0.85, 'rgba(255,255,255,0)'); fade.addColorStop(1, 'rgba(255,255,255,.35)'); g.fillStyle = fade; g.fillRect(0, 0, W, H);
  } }) },
  { id: 'pp-sticky', name: 'Sticky note', tags: 'sticky note post it yellow', ar: 1, draw: (g, W, H, r) => {
    const m = W, lift = m * 0.06;
    g.save(); g.shadowColor = 'rgba(30,24,0,.22)'; g.shadowBlur = m * 0.05; g.shadowOffsetY = m * 0.03;
    g.beginPath(); g.moveTo(m * 0.03, m * 0.03); g.lineTo(W - m * 0.03, m * 0.03); g.lineTo(W - m * 0.03, H - lift * 1.6); g.quadraticCurveTo(W * 0.7, H - m * 0.03 + lift * 0.2, m * 0.03, H - m * 0.04); g.closePath(); g.fillStyle = '#f5df70'; g.fill(); g.restore();
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(0,0,0,.06)'); gr.addColorStop(0.2, 'rgba(0,0,0,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,.22)');
    g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = gr; g.fillRect(0, 0, W, H); g.restore();
    texturize(g, 0.25, texScale(W, H) * 0.5);
  } },
  { id: 'pp-index', name: 'Index card', tags: 'index card ruled note', ar: 1.6, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#fdfcf8', sides: '', tex: 0.25, inside: (g, W, H) => { g.strokeStyle = 'rgba(214,80,80,.6)'; g.lineWidth = Math.max(0.8, H * 0.008); g.beginPath(); g.moveTo(0, H * 0.22); g.lineTo(W, H * 0.22); g.stroke(); lines('rgba(96,140,200,.4)', 0.115, 0.335)(g, W, H); } }) },
  { id: 'pp-envelope', name: 'Envelope', tags: 'envelope letter mail post', ar: 1.5, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#efe4cc', sides: '', tex: 0.4, inside: (g, W, H) => {
    g.strokeStyle = 'rgba(120,96,60,.3)'; g.lineWidth = Math.max(0.8, H * 0.008);
    g.beginPath(); g.moveTo(0, H * 0.02); g.lineTo(W / 2, H * 0.55); g.lineTo(W, H * 0.02); g.stroke();
    g.beginPath(); g.moveTo(0, H); g.lineTo(W * 0.42, H * 0.5); g.moveTo(W, H); g.lineTo(W * 0.58, H * 0.5); g.stroke();
    const sh = g.createLinearGradient(0, 0, 0, H * 0.55); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.06)'); g.fillStyle = sh; g.beginPath(); g.moveTo(0, 0); g.lineTo(W / 2, H * 0.55); g.lineTo(W, 0); g.closePath(); g.fill();
  } }) },
  { id: 'pp-stub', name: 'Cinema stub', tags: 'ticket stub cinema admit movie', ar: 2.2, draw: (g, W, H, r) => {
    paperScrap(g, W, H, r, { col: '#e9b8a6', sides: 'r', amp: 0.012, tex: 0.4, rim: '#f3d9cf', inside: (g, W, H) => {
      g.strokeStyle = 'rgba(120,40,30,.55)'; g.lineWidth = Math.max(0.8, H * 0.012); rr(g, W * 0.05, H * 0.1, W * 0.86, H * 0.8, H * 0.04); g.stroke();
      text(g, 'ADMIT ONE', W * 0.48, H * 0.4, `800 ${H * 0.2}px ${SANS}`, 'rgba(120,40,30,.9)', { track: H * 0.03, maxW: W * 0.7 });
      text(g, 'Nº 004317  ·  ROW F  ·  SEAT 12', W * 0.48, H * 0.66, `500 ${H * 0.09}px ${MONO}`, 'rgba(120,40,30,.8)', { maxW: W * 0.76 });
    } });
  } },
  { id: 'pp-corner', name: 'Photo corner', tags: 'photo corner album black mount', ar: 1, draw: (g, W, H) => {
    g.save(); shadow(g, W, 0.8); g.beginPath(); g.moveTo(W * 0.04, H * 0.04); g.lineTo(W * 0.96, H * 0.04); g.lineTo(W * 0.04, H * 0.96); g.closePath(); g.fillStyle = '#1d1b1a'; g.fill(); g.restore();
    const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, 'rgba(255,255,255,.12)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)');
    g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = gr; g.fillRect(0, 0, W, H); g.restore();
    g.strokeStyle = 'rgba(255,255,255,.1)'; g.lineWidth = Math.max(0.8, W * 0.01); g.beginPath(); g.moveTo(W * 0.9, H * 0.1); g.lineTo(W * 0.1, H * 0.9); g.stroke();
    texturize(g, 0.3, texScale(W, H) * 0.5, 'screen');
  } },
  { id: 'pp-strip', name: 'Torn strip', tags: 'torn strip paper white edge', ar: 5, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#f8f6f0', sides: 'tb', amp: 0.01, tex: 0.3 }) },
  { id: 'pp-library', name: 'Date due card', tags: 'library card date due stamp vintage', ar: 0.64, draw: (g, W, H, r) => paperScrap(g, W, H, r, { col: '#efe4c6', sides: '', tex: 0.45, inside: (g, W, H, r) => {
    const ink = 'rgba(70,60,50,.7)';
    text(g, 'DATE DUE', W / 2, H * 0.08, `700 ${W * 0.09}px ${SERIF}`, ink, { track: W * 0.02 });
    g.strokeStyle = 'rgba(70,60,50,.35)'; g.lineWidth = Math.max(0.6, W * 0.005);
    for (let y = H * 0.14; y < H * 0.96; y += H * 0.068) { g.beginPath(); g.moveTo(W * 0.06, y); g.lineTo(W * 0.94, y); g.stroke(); }
    g.beginPath(); g.moveTo(W / 2, H * 0.14); g.lineTo(W / 2, H * 0.95); g.stroke();
    const mon = ['JAN', 'MAR', 'APR', 'JUN', 'AUG', 'OCT', 'NOV'];
    mon.forEach((m, i) => { g.save(); g.translate(W * (i % 2 ? 0.72 : 0.28) + (r() - 0.5) * W * 0.04, H * (0.18 + i * 0.068 + 0.034)); g.rotate((r() - 0.5) * 0.12); text(g, `${m} ${10 + Math.floor(r() * 18)} '${String(70 + i * 3).padStart(2, '0')}`, 0, 0, `700 ${W * 0.07}px ${MONO}`, `rgba(110,60,140,${0.55 + r() * 0.3})`); g.restore(); });
  } }) },
].map(s => ({ ...s, cat: 'paper' }));

// ============================================================================================ botanicals
// Petals and leaves are built one at a time, shaded from base to tip, with veins and small irregularities,
// so a flower reads as a cut-out of a real one rather than an icon.
function petal(g, x, y, a, len, wid, c0, c1, { tip = 0.55, notch = 0, veins = 3, vein = 'rgba(0,0,0,.08)', cup = 0 } = {}) {
  g.save(); g.translate(x, y); g.rotate(a);
  g.beginPath(); g.moveTo(0, 0);
  g.bezierCurveTo(len * 0.25, -wid * 0.9, len * tip, -wid * 0.75, len, -wid * 0.12 * (1 - notch));
  if (notch) { g.lineTo(len * (1 - notch * 0.25), 0); g.lineTo(len, wid * 0.12 * (1 - notch)); }
  else g.quadraticCurveTo(len * 1.04, 0, len, wid * 0.12);
  g.bezierCurveTo(len * tip, wid * 0.75, len * 0.25, wid * 0.9, 0, 0); g.closePath();
  const gr = g.createLinearGradient(0, 0, len, 0); gr.addColorStop(0, c0); gr.addColorStop(1, c1); g.fillStyle = gr; g.fill();
  if (cup) { const s = g.createLinearGradient(0, -wid, 0, wid); s.addColorStop(0, `rgba(0,0,0,${cup})`); s.addColorStop(0.5, 'rgba(0,0,0,0)'); s.addColorStop(1, `rgba(255,255,255,${cup * 0.6})`); g.fillStyle = s; g.fill(); }
  g.strokeStyle = vein; g.lineWidth = Math.max(0.5, wid * 0.04);
  for (let i = 0; i < veins; i++) { const o = veins === 1 ? 0 : (i / (veins - 1) - 0.5) * wid * 0.9; g.beginPath(); g.moveTo(len * 0.06, 0); g.quadraticCurveTo(len * 0.5, o * 0.9, len * 0.88, o * 0.5); g.stroke(); }
  g.restore();
}
function leaf(g, x, y, a, len, wid, c0, c1, { rib = 'rgba(255,255,255,.28)', side = 5, serr = 0 } = {}) {
  g.save(); g.translate(x, y); g.rotate(a);
  g.beginPath(); g.moveTo(0, 0);
  if (serr) { for (let i = 1; i <= 12; i++) { const t = i / 12, w = Math.sin(t * Math.PI) * wid * (1 - t * 0.25); g.lineTo(len * t, -w - (i % 2 ? serr * wid : 0)); } for (let i = 12; i >= 0; i--) { const t = i / 12, w = Math.sin(t * Math.PI) * wid * (1 - t * 0.25); g.lineTo(len * t, w + (i % 2 ? serr * wid : 0)); } }
  else { g.bezierCurveTo(len * 0.3, -wid * 1.1, len * 0.75, -wid * 0.8, len, 0); g.bezierCurveTo(len * 0.75, wid * 0.8, len * 0.3, wid * 1.1, 0, 0); }
  g.closePath();
  const gr = g.createLinearGradient(0, -wid, 0, wid); gr.addColorStop(0, c0); gr.addColorStop(1, c1); g.fillStyle = gr; g.fill();
  g.strokeStyle = rib; g.lineWidth = Math.max(0.6, wid * 0.07); g.beginPath(); g.moveTo(0, 0); g.lineTo(len * 0.95, 0); g.stroke();
  g.lineWidth = Math.max(0.4, wid * 0.035);
  for (let i = 1; i <= side; i++) { const t = i / (side + 1); for (const s of [-1, 1]) { g.beginPath(); g.moveTo(len * t, 0); g.quadraticCurveTo(len * (t + 0.08), s * wid * 0.35, len * (t + 0.14), s * wid * 0.62 * Math.sin((t + 0.1) * Math.PI)); g.stroke(); } }
  g.restore();
}
function stem(g, pts, w, col) {
  g.save(); g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 3) g.quadraticCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1]); else g.bezierCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
  g.stroke(); g.restore();
}
const bez = (p, t) => { const u = 1 - t; return p.length === 3 ? [u * u * p[0][0] + 2 * u * t * p[1][0] + t * t * p[2][0], u * u * p[0][1] + 2 * u * t * p[1][1] + t * t * p[2][1]] : [u * u * u * p[0][0] + 3 * u * u * t * p[1][0] + 3 * u * t * t * p[2][0] + t * t * t * p[3][0], u * u * u * p[0][1] + 3 * u * u * t * p[1][1] + 3 * u * t * t * p[2][1] + t * t * t * p[3][1]]; };
const bezAng = (p, t) => { const a = bez(p, Math.max(0, t - 0.01)), b = bez(p, Math.min(1, t + 0.01)); return Math.atan2(b[1] - a[1], b[0] - a[0]); };
function disc(g, cx, cy, R, c0, c1, n, dot, dotCol) {
  const gr = g.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R); gr.addColorStop(0, c0); gr.addColorStop(1, c1);
  g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fillStyle = gr; g.fill();
  for (let i = 0; i < n; i++) { const rr_ = R * Math.sqrt(i / n) * 0.95, a = i * 2.39996; g.fillStyle = dotCol(i / n); g.beginPath(); g.arc(cx + Math.cos(a) * rr_, cy + Math.sin(a) * rr_, dot * (0.7 + 0.5 * (i / n)), 0, TAU); g.fill(); }
}
// Draw with a contact shadow under the whole flower, not under each petal: paint, then shadow the result.
function shadowed(g, W, H, paint, k = 0.8) {
  const C = g.canvas, c = mk(C.width, C.height), t = c.getContext('2d'); t.setTransform(g.getTransform()); paint(t);
  // one light over the whole plant, from the top left, and the fine fibre of a real petal or leaf
  t.save(); t.globalCompositeOperation = 'source-atop';
  const lt = t.createLinearGradient(0, 0, W, H); lt.addColorStop(0, 'rgba(255,250,235,.16)'); lt.addColorStop(0.5, 'rgba(255,255,255,0)'); lt.addColorStop(1, 'rgba(30,20,10,.16)');
  t.fillStyle = lt; t.fillRect(-W, -H, W * 3, H * 3); t.restore();
  texturize(t, 0.55, texScale(W, H) * 0.5, 'multiply', 1, true);
  texturize(t, 0.22, texScale(W, H) * 0.5, 'screen', 1, true);
  const T = g.getTransform(), m = Math.max(W, H) * Math.hypot(T.a, T.b);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
  g.shadowColor = `rgba(20,14,8,${0.22 * k})`; g.shadowBlur = m * 0.04 * k; g.shadowOffsetY = m * 0.014 * k; g.drawImage(c, 0, 0); g.restore();
}

const BOTANICALS = [
  { id: 'bt-daisy', name: 'Daisy', tags: 'daisy flower white spring meadow', ar: 1, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const cx = W / 2, cy = H / 2, m = W;
    for (let layer = 0; layer < 2; layer++) for (let i = 0, n = 22; i < n; i++) { const a = (i / n) * TAU + layer * 0.14 + (r() - 0.5) * 0.08, L = m * range(r, 0.36, 0.44) * (layer ? 0.92 : 1); petal(g, cx, cy, a, L, m * 0.045, layer ? '#e9e4da' : '#ddd6c9', '#fbfaf6', { veins: 2, notch: 0.25, vein: 'rgba(150,140,120,.14)' }); }
    disc(g, cx, cy, m * 0.11, '#f4c13b', '#c98a16', 150, m * 0.007, t => `rgba(${150 + t * 60},${90 + t * 40},10,.55)`);
  }) },
  { id: 'bt-poppy', name: 'Poppy', tags: 'poppy flower red', ar: 1, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const cx = W / 2, cy = H / 2, m = W;
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + r() * 0.3; petal(g, cx, cy, a, m * range(r, 0.4, 0.46), m * 0.3, '#5a0d0d', '#e2332a', { tip: 0.7, veins: 7, vein: 'rgba(90,10,10,.16)', cup: 0.16 }); }
    const gl = g.createRadialGradient(cx, cy, m * 0.05, cx, cy, m * 0.46); gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.75, 'rgba(255,140,120,.12)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = gl; g.fillRect(0, 0, W, H); g.restore();
    for (let i = 0; i < 60; i++) { const a = r() * TAU, d = m * range(r, 0.07, 0.13); g.strokeStyle = 'rgba(20,14,20,.7)'; g.lineWidth = m * 0.004; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d); g.stroke(); g.fillStyle = '#1b1422'; g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, m * 0.008, 0, TAU); g.fill(); }
    disc(g, cx, cy, m * 0.06, '#9cae6a', '#4d5c2c', 0, 0, () => '');
    g.strokeStyle = 'rgba(40,30,40,.6)'; g.lineWidth = m * 0.005; for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * m * 0.055, cy + Math.sin(a) * m * 0.055); g.stroke(); }
  }) },
  { id: 'bt-cosmos', name: 'Cosmos', tags: 'cosmos flower pink', ar: 1, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const cx = W / 2, cy = H / 2, m = W;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + (r() - 0.5) * 0.12; petal(g, cx, cy, a, m * range(r, 0.4, 0.45), m * 0.13, '#b94a7c', '#f2b6cf', { tip: 0.85, notch: 0.6, veins: 5, vein: 'rgba(140,30,80,.14)', cup: 0.08 }); }
    disc(g, cx, cy, m * 0.09, '#f7cf4a', '#cf8f1c', 90, m * 0.008, () => 'rgba(160,100,10,.5)');
  }) },
  { id: 'bt-sunflower', name: 'Sunflower', tags: 'sunflower flower yellow summer', ar: 1, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const cx = W / 2, cy = H / 2, m = W;
    for (let layer = 0; layer < 2; layer++) for (let i = 0, n = 20; i < n; i++) { const a = (i / n) * TAU + layer * (TAU / 40) + (r() - 0.5) * 0.1; petal(g, cx, cy, a, m * range(r, 0.4, 0.47) * (layer ? 0.94 : 1), m * 0.07, layer ? '#d98e12' : '#c27a0c', '#ffd24a', { tip: 0.5, veins: 3, vein: 'rgba(150,80,0,.15)', cup: 0.06 }); }
    disc(g, cx, cy, m * 0.19, '#5a3a1c', '#24160b', 420, m * 0.0075, t => `rgba(${90 + t * 60},${60 + t * 30},20,.75)`);
  }) },
  { id: 'bt-rose', name: 'Rose', tags: 'rose flower red romantic', ar: 1, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const cx = W / 2, cy = H / 2, m = W;
    const heart = g.createRadialGradient(cx, cy, 0, cx, cy, m * 0.2); heart.addColorStop(0, '#3a0610'); heart.addColorStop(1, '#8e1426'); g.fillStyle = heart; g.beginPath(); g.arc(cx, cy, m * 0.2, 0, TAU); g.fill();
    for (let i = 0, n = 26; i < n; i++) {
      const t = i / n, a = i * 2.39996 + r() * 0.3, R = m * lerp(0.45, 0.05, Math.pow(t, 0.8));
      g.save(); g.translate(cx, cy); g.rotate(a);
      g.beginPath(); g.ellipse(R * 0.45, 0, R * 0.6, R * 0.55, 0, -1.4, 1.4); g.quadraticCurveTo(R * 0.2, 0, R * 0.45 + Math.cos(-1.4) * R * 0.6, Math.sin(-1.4) * R * 0.55);
      const gr = g.createRadialGradient(R * 0.1, 0, R * 0.05, R * 0.5, 0, R * 0.75); gr.addColorStop(0, '#5c0a18'); gr.addColorStop(0.7, lerp(0, 1, t) > 0.6 ? '#8e1426' : '#b81d33'); gr.addColorStop(1, '#e0546a');
      g.fillStyle = gr; g.fill(); g.strokeStyle = 'rgba(255,190,200,.35)'; g.lineWidth = Math.max(0.6, m * 0.004); g.stroke(); g.restore();
    }
  }) },
  { id: 'bt-tulip', name: 'Tulip', tags: 'tulip flower stem spring', ar: 0.45, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const S = [[W * 0.5, H * 0.98], [W * 0.46, H * 0.7], [W * 0.56, H * 0.5], [W * 0.5, H * 0.33]];
    stem(g, S, W * 0.05, '#4f7a3a');
    leaf(g, W * 0.5, H * 0.86, -1.95, H * 0.45, W * 0.13, '#6c9a4e', '#3e6a2c', { side: 0 });
    leaf(g, W * 0.48, H * 0.92, -1.25, H * 0.32, W * 0.1, '#5f8d45', '#365e26', { side: 0 });
    const cx = W * 0.5, cy = H * 0.24, s = W;
    const cupP = (dx, w, c0, c1) => { g.beginPath(); g.moveTo(cx + dx - w, cy - s * 0.05); g.quadraticCurveTo(cx + dx - w * 1.1, cy + s * 0.3, cx + dx, cy + s * 0.32); g.quadraticCurveTo(cx + dx + w * 1.1, cy + s * 0.3, cx + dx + w, cy - s * 0.05); g.quadraticCurveTo(cx + dx + w * 0.5, cy - s * 0.25, cx + dx, cy - s * 0.38); g.quadraticCurveTo(cx + dx - w * 0.5, cy - s * 0.25, cx + dx - w, cy - s * 0.05); const gr = g.createLinearGradient(cx + dx - w, 0, cx + dx + w, 0); gr.addColorStop(0, c0); gr.addColorStop(0.5, c1); gr.addColorStop(1, c0); g.fillStyle = gr; g.fill(); };
    cupP(-s * 0.13, s * 0.2, '#a8243a', '#e5576b'); cupP(s * 0.13, s * 0.2, '#a8243a', '#e5576b'); cupP(0, s * 0.24, '#c22f45', '#f58593');
    g.strokeStyle = 'rgba(255,220,225,.3)'; g.lineWidth = s * 0.012; g.beginPath(); g.moveTo(cx, cy + s * 0.28); g.quadraticCurveTo(cx - s * 0.04, cy, cx, cy - s * 0.3); g.stroke();
  }) },
  { id: 'bt-lavender', name: 'Lavender', tags: 'lavender sprig purple herb', ar: 0.28, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const S = [[W * 0.5, H * 0.99], [W * 0.42, H * 0.6], [W * 0.62, H * 0.3], [W * 0.5, H * 0.03]];
    stem(g, S, W * 0.05, '#6f8a5c');
    for (let i = 0; i < 90; i++) { const t = 1 - Math.pow(r(), 1.4) * 0.5, [x, y] = bez(S, t), a = bezAng(S, t) + (r() > 0.5 ? 1 : -1) * range(r, 0.5, 1.2), d = W * range(r, 0.03, 0.14) * (0.5 + (1 - t)); g.save(); g.translate(x + Math.cos(a) * d, y + Math.sin(a) * d); g.rotate(a); const gr = g.createLinearGradient(-W * 0.05, 0, W * 0.05, 0); gr.addColorStop(0, '#5c3f8f'); gr.addColorStop(1, '#a98fd6'); g.fillStyle = gr; g.beginPath(); g.ellipse(0, 0, W * 0.06, W * 0.035, 0, 0, TAU); g.fill(); g.restore(); }
  }) },
  { id: 'bt-fern', name: 'Fern', tags: 'fern frond green leaf', ar: 0.42, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const S = [[W * 0.5, H * 0.99], [W * 0.38, H * 0.65], [W * 0.62, H * 0.3], [W * 0.52, H * 0.02]];
    stem(g, S, W * 0.025, '#4b6b33');
    for (let i = 1, n = 22; i < n; i++) { const t = i / n, [x, y] = bez(S, t), a = bezAng(S, t), L = W * 0.46 * Math.sin(Math.min(1, (1 - t) * 1.3) * Math.PI * 0.5) * (0.4 + 0.6 * (1 - t)) + W * 0.04; for (const s of [-1, 1]) leaf(g, x, y, a + s * 1.15, L, L * 0.2, '#7fa55a', '#466f2e', { side: 3, serr: 0.18, rib: 'rgba(230,255,200,.25)' }); }
  }) },
  { id: 'bt-eucalyptus', name: 'Eucalyptus', tags: 'eucalyptus sprig leaves sage silver', ar: 0.5, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const S = [[W * 0.5, H * 0.99], [W * 0.3, H * 0.65], [W * 0.7, H * 0.35], [W * 0.45, H * 0.03]];
    stem(g, S, W * 0.025, '#7d6a58');
    for (let i = 0, n = 11; i < n; i++) { const t = 0.06 + (i / n) * 0.9, [x, y] = bez(S, t), s = (i % 2 ? 1 : -1), R = W * (0.15 - t * 0.07), cx = x + s * R * 0.95, cy = y + (r() - 0.5) * R * 0.2, tilt = (r() - 0.5) * 0.6;
      // a flat round leaf with a bloom on it: matte, paler at the centre, a darker rim, a midrib from the stem
      g.save(); g.translate(cx, cy); g.rotate(tilt);
      const gr = g.createLinearGradient(-R, -R, R, R); gr.addColorStop(0, '#a9bfb3'); gr.addColorStop(1, '#7c998d');
      g.fillStyle = gr; g.beginPath(); g.ellipse(0, 0, R, R * 0.88, 0, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(70,95,88,.45)'; g.lineWidth = Math.max(0.6, R * 0.06); g.stroke();
      g.fillStyle = 'rgba(225,235,230,.25)'; g.beginPath(); g.ellipse(-R * 0.15, -R * 0.1, R * 0.55, R * 0.45, 0, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(230,240,235,.35)'; g.lineWidth = Math.max(0.5, R * 0.04); g.beginPath(); g.moveTo(-s * R, 0); g.lineTo(s * R * 0.75, 0); g.stroke();
      for (const k of [-1, 1]) { g.beginPath(); g.moveTo(-s * R * 0.2, 0); g.quadraticCurveTo(s * R * 0.2, k * R * 0.4, s * R * 0.5, k * R * 0.6); g.stroke(); }
      g.restore(); }
  }) },
  { id: 'bt-ginkgo', name: 'Ginkgo leaf', tags: 'ginkgo leaf autumn yellow fan', ar: 1, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const cx = W * 0.5, by = H * 0.62, R = W * 0.44;
    stem(g, [[cx, by], [cx + W * 0.02, H * 0.8], [cx - W * 0.04, H * 0.97]], W * 0.022, '#9c7a2e');
    g.beginPath(); g.moveTo(cx, by); g.lineTo(cx + Math.cos(-0.35) * R, by + Math.sin(-0.35) * R);
    for (let i = 0; i <= 20; i++) { const a = -0.35 - (i / 20) * (Math.PI - 0.7), rr2 = R * (1 + Math.sin(i * 1.7) * 0.02 - (Math.abs(i - 10) < 1.2 ? 0.12 : 0)); g.lineTo(cx + Math.cos(a) * rr2, by + Math.sin(a) * rr2); }
    g.closePath(); const gr = g.createRadialGradient(cx, by, R * 0.1, cx, by, R); gr.addColorStop(0, '#d7a52e'); gr.addColorStop(0.7, '#f2c94c'); gr.addColorStop(1, '#e0a82e'); g.fillStyle = gr; g.fill();
    g.save(); g.clip(); g.strokeStyle = 'rgba(150,100,20,.2)'; g.lineWidth = Math.max(0.5, W * 0.004); for (let i = 0; i < 40; i++) { const a = -0.35 - (i / 39) * (Math.PI - 0.7); g.beginPath(); g.moveTo(cx, by); g.lineTo(cx + Math.cos(a) * R, by + Math.sin(a) * R); g.stroke(); } g.restore();
  }) },
  { id: 'bt-leaf', name: 'Autumn leaf', tags: 'leaf autumn fall orange pressed', ar: 0.7, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    stem(g, [[W * 0.5, H * 0.99], [W * 0.5, H * 0.9], [W * 0.5, H * 0.8]], W * 0.03, '#7a3c16');
    leaf(g, W * 0.5, H * 0.82, -Math.PI / 2, H * 0.78, W * 0.42, '#e2752a', '#a33f16', { side: 6, serr: 0.06, rib: 'rgba(255,210,150,.2)' });
    g.save(); g.globalCompositeOperation = 'source-atop'; for (let i = 0; i < 6; i++) { const x = W * range(r, 0.2, 0.8), y = H * range(r, 0.15, 0.75), R = W * range(r, 0.04, 0.12); const sp = g.createRadialGradient(x, y, 0, x, y, R); sp.addColorStop(0, 'rgba(120,50,10,.35)'); sp.addColorStop(1, 'rgba(120,50,10,0)'); g.fillStyle = sp; g.fillRect(x - R, y - R, R * 2, R * 2); } g.restore();
  }) },
  { id: 'bt-breath', name: "Baby's breath", tags: 'babys breath gypsophila white filler sprig', ar: 0.62, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const tips = [];
    const branch = (x, y, a, len, depth) => { const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len; stem(g, [[x, y], [(x + x2) / 2 + (r() - 0.5) * len * 0.2, (y + y2) / 2], [x2, y2]], W * 0.012 * (depth + 1) * 0.5, '#7d8f62'); if (depth === 0) { tips.push([x2, y2]); return; } for (let i = 0; i < 3; i++) branch(x2, y2, a + (i - 1) * range(r, 0.35, 0.6), len * range(r, 0.5, 0.7), depth - 1); };
    branch(W * 0.5, H * 0.99, -Math.PI / 2, H * 0.36, 3);
    for (const [x, y] of tips) for (let k = 0; k < 3; k++) { const ox = x + (r() - 0.5) * W * 0.05, oy = y + (r() - 0.5) * W * 0.05, R = W * range(r, 0.018, 0.03); const gr = g.createRadialGradient(ox - R * 0.3, oy - R * 0.3, R * 0.1, ox, oy, R); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#d9d6cf'); g.fillStyle = gr; g.beginPath(); g.arc(ox, oy, R, 0, TAU); g.fill(); }
  }) },
  { id: 'bt-pressed', name: 'Pressed flower', tags: 'pressed dried flower vintage faded', ar: 0.62, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    stem(g, [[W * 0.52, H * 0.98], [W * 0.44, H * 0.7], [W * 0.5, H * 0.38]], W * 0.022, '#8b8a5a');
    leaf(g, W * 0.47, H * 0.74, -2.4, W * 0.36, W * 0.08, '#a3a26a', '#7a7a48', { side: 3 }); leaf(g, W * 0.48, H * 0.62, -0.7, W * 0.3, W * 0.07, '#a3a26a', '#7a7a48', { side: 3 });
    const cx = W * 0.5, cy = H * 0.3; for (let i = 0; i < 6; i++) petal(g, cx, cy, (i / 6) * TAU + r() * 0.2, W * range(r, 0.24, 0.3), W * 0.1, '#b8796e', '#e8c3a8', { veins: 5, vein: 'rgba(120,60,50,.16)' });
    disc(g, cx, cy, W * 0.06, '#c59b45', '#8a6420', 40, W * 0.007, () => 'rgba(110,70,20,.5)');
    g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(240,226,200,.16)'; g.fillRect(0, 0, W, H); g.restore();
    texturize(g, 0.25, texScale(W, H) * 0.4);
  }) },
  { id: 'bt-olive', name: 'Olive branch', tags: 'olive branch leaves green', ar: 0.4, draw: (g, W, H, r) => shadowed(g, W, H, g => {
    const S = [[W * 0.5, H * 0.99], [W * 0.35, H * 0.62], [W * 0.66, H * 0.32], [W * 0.48, H * 0.03]];
    stem(g, S, W * 0.03, '#6f5f46');
    for (let i = 0, n = 14; i < n; i++) { const t = 0.05 + (i / n) * 0.92, [x, y] = bez(S, t), s = i % 2 ? 1 : -1; leaf(g, x, y, bezAng(S, t) + s * range(r, 0.45, 0.7), W * range(r, 0.36, 0.48) * (1 - t * 0.35), W * 0.06, '#8fa07a', '#55673f', { side: 0, rib: 'rgba(230,240,210,.3)' }); }
    for (let i = 0; i < 3; i++) { const [x, y] = bez(S, range(r, 0.3, 0.7)), R = W * 0.07, cx = x + (r() - 0.5) * W * 0.2; const gr = g.createRadialGradient(cx - R * 0.3, y - R * 0.3, R * 0.1, cx, y, R); gr.addColorStop(0, '#7a8c4a'); gr.addColorStop(1, '#3a4a22'); g.fillStyle = gr; g.beginPath(); g.ellipse(cx, y, R * 0.8, R, 0.3, 0, TAU); g.fill(); }
  }) },
].map(s => ({ ...s, cat: 'botanical' }));

// ============================================================================================ film & photo
function frameImg(g, x, y, w, h, r, neg = false, bw = false) {
  // a little scene: sky, a horizon, a sun or a figure, enough to read as a photograph at sticker size
  const sky = g.createLinearGradient(0, y, 0, y + h), k = r();
  if (bw) { sky.addColorStop(0, '#3a3a3a'); sky.addColorStop(1, '#9a9a96'); } else if (neg) { sky.addColorStop(0, '#2c4a5c'); sky.addColorStop(1, '#5d4a3a'); } else if (k < 0.5) { sky.addColorStop(0, '#f3b46a'); sky.addColorStop(0.6, '#e48a5a'); sky.addColorStop(1, '#5a3a3a'); } else { sky.addColorStop(0, '#9ec3d6'); sky.addColorStop(0.7, '#e7dcc4'); sky.addColorStop(1, '#6f7a55'); }
  g.fillStyle = sky; g.fillRect(x, y, w, h);
  g.fillStyle = bw ? 'rgba(220,220,216,.6)' : neg ? 'rgba(220,200,170,.5)' : 'rgba(40,40,36,.55)'; g.beginPath(); g.moveTo(x, y + h * 0.72); for (let i = 0; i <= 8; i++) g.lineTo(x + (w * i) / 8, y + h * (0.6 + Math.sin(i * 1.3 + k * 6) * 0.08)); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.closePath(); g.fill();
  g.fillStyle = bw ? 'rgba(20,20,20,.7)' : neg ? 'rgba(20,40,60,.6)' : 'rgba(255,240,200,.85)'; g.beginPath(); g.arc(x + w * range(r, 0.25, 0.75), y + h * 0.35, h * 0.12, 0, TAU); g.fill();
}
function sprockets(g, x0, x1, y, hole, col) { g.fillStyle = col; for (let x = x0; x < x1 - hole; x += hole * 1.75) { rr(g, x, y, hole, hole * 1.3, hole * 0.25); g.fill(); } }
const FILM = [
  { id: 'fm-negative', name: '35mm negative', tags: 'negative film strip 35mm orange', ar: 3.2, draw: (g, W, H, r) => {
    g.save(); shadow(g, H, 0.6); g.fillStyle = 'rgba(214,120,56,.88)'; g.fillRect(0, 0, W, H); g.restore();
    const band = H * 0.18, hole = band * 0.42; sprockets(g, H * 0.1, W, band * 0.3, hole, 'rgba(255,240,220,.9)'); sprockets(g, H * 0.1, W, H - band * 0.3 - hole * 1.3, hole, 'rgba(255,240,220,.9)');
    const fw = H * 1.35, gap = H * 0.08; for (let x = H * 0.12; x + fw < W; x += fw + gap) { g.save(); g.globalAlpha = 0.75; frameImg(g, x, band, fw, H - band * 2, r, true); g.restore(); }
    text(g, 'PARDUS 400   ▸ 14    15    ▸ 15A', H * 0.2, band * 0.82 + H * 0.02, `600 ${H * 0.07}px ${SANS}`, 'rgba(255,200,120,.9)', { align: 'left', track: H * 0.01 });
    const gl = g.createLinearGradient(0, 0, 0, H); gl.addColorStop(0.3, 'rgba(255,255,255,0)'); gl.addColorStop(0.4, 'rgba(255,255,255,.18)'); gl.addColorStop(0.5, 'rgba(255,255,255,0)'); g.fillStyle = gl; g.fillRect(0, 0, W, H);
  } },
  { id: 'fm-bw', name: 'B&W negative', tags: 'black white negative film strip', ar: 3.2, draw: (g, W, H, r) => {
    g.save(); shadow(g, H, 0.6); g.fillStyle = 'rgba(40,40,42,.9)'; g.fillRect(0, 0, W, H); g.restore();
    const band = H * 0.18, hole = band * 0.42; sprockets(g, H * 0.1, W, band * 0.3, hole, 'rgba(230,230,226,.9)'); sprockets(g, H * 0.1, W, H - band * 0.3 - hole * 1.3, hole, 'rgba(230,230,226,.9)');
    const fw = H * 1.35, gap = H * 0.08; for (let x = H * 0.12; x + fw < W; x += fw + gap) frameImg(g, x, band, fw, H - band * 2, r, true, true);
    text(g, 'PARDUS PAN 100     12     ▸ 13', H * 0.2, H - band * 0.5, `600 ${H * 0.07}px ${SANS}`, 'rgba(240,240,236,.8)', { align: 'left', track: H * 0.01 });
  } },
  { id: 'fm-slide', name: 'Slide mount', tags: 'slide mount transparency 35mm kodachrome', ar: 1, draw: (g, W, H, r) => {
    g.save(); shadow(g, W, 0.9); rr(g, W * 0.03, H * 0.03, W * 0.94, H * 0.94, W * 0.06); g.fillStyle = '#f3f1ea'; g.fill(); g.restore();
    rr(g, W * 0.2, H * 0.27, W * 0.6, H * 0.46, W * 0.025); g.save(); g.clip(); frameImg(g, W * 0.2, H * 0.27, W * 0.6, H * 0.46, r); g.restore();
    g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = W * 0.008; rr(g, W * 0.2, H * 0.27, W * 0.6, H * 0.46, W * 0.025); g.stroke();
    text(g, 'PARDUS', W / 2, H * 0.15, `800 ${W * 0.07}px ${SANS}`, 'rgba(60,56,50,.7)', { track: W * 0.02 });
    text(g, 'PROCESSED · DEC', W / 2, H * 0.85, `600 ${W * 0.05}px ${SANS}`, 'rgba(60,56,50,.55)', { track: W * 0.01 });
    texturize(g, 0.22, texScale(W, H) * 0.4);
  } },
  { id: 'fm-canister', name: 'Film canister', tags: 'film canister roll cartridge 35mm', ar: 0.72, draw: (g, W, H) => {
    const x = W * 0.12, w = W * 0.76, y = H * 0.12, h = H * 0.8;
    g.save(); shadow(g, H, 0.8); rr(g, x, y, w, h, w * 0.06); g.fillStyle = '#222'; g.fill(); g.restore();
    const body = g.createLinearGradient(x, 0, x + w, 0); body.addColorStop(0, '#7a4a12'); body.addColorStop(0.3, '#f2a23a'); body.addColorStop(0.55, '#ffd28a'); body.addColorStop(1, '#8a5010');
    g.fillStyle = body; g.fillRect(x, y + h * 0.08, w, h * 0.84);
    g.fillStyle = '#151515'; g.fillRect(x, y + h * 0.36, w, h * 0.3);
    text(g, 'PARDUS', x + w / 2, y + h * 0.45, `800 ${w * 0.2}px ${SANS}`, '#f5f3ef', { track: w * 0.02, maxW: w * 0.86 });
    text(g, '400 · 36 EXP', x + w / 2, y + h * 0.58, `600 ${w * 0.1}px ${SANS}`, '#f2a23a', { maxW: w * 0.86 });
    const cap = g.createLinearGradient(x, 0, x + w, 0); cap.addColorStop(0, '#3a3a3c'); cap.addColorStop(0.4, '#b9b9bd'); cap.addColorStop(1, '#2a2a2c');
    g.fillStyle = cap; rr(g, x - w * 0.02, y, w * 1.04, h * 0.09, w * 0.03); g.fill(); rr(g, x - w * 0.02, y + h * 0.91, w * 1.04, h * 0.09, w * 0.03); g.fill();
    g.fillStyle = cap; rr(g, x + w * 0.38, y - h * 0.08, w * 0.24, h * 0.09, w * 0.03); g.fill();
    g.fillStyle = 'rgba(60,34,10,.85)'; g.fillRect(x + w, y + h * 0.2, W * 0.1, h * 0.36);
  } },
  { id: 'fm-leak', name: 'Light leak', tags: 'light leak flare glow orange film', ar: 1.4, draw: (g, W, H, r) => {
    for (let i = 0; i < 4; i++) { const x = W * range(r, 0.2, 0.8), y = H * range(r, 0.2, 0.8), R = Math.max(W, H) * range(r, 0.25, 0.5); const gr = g.createRadialGradient(x, y, 0, x, y, R); const c = i % 2 ? '255,90,40' : '255,170,60'; gr.addColorStop(0, `rgba(${c},.55)`); gr.addColorStop(0.5, `rgba(${c},.2)`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(0, 0, W, H); }
    const band = g.createLinearGradient(0, 0, W, 0); band.addColorStop(0, 'rgba(255,230,180,0)'); band.addColorStop(0.15, 'rgba(255,230,180,.35)'); band.addColorStop(0.3, 'rgba(255,230,180,0)'); g.fillStyle = band; g.fillRect(0, 0, W, H);
  } },
  { id: 'fm-dust', name: 'Dust & scratches', tags: 'dust scratches hair film texture overlay', ar: 1, draw: (g, W, H, r) => {
    g.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 70; i++) { g.beginPath(); g.arc(r() * W, r() * H, W * range(r, 0.002, 0.007), 0, TAU); g.fill(); }
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineCap = 'round';
    for (let i = 0; i < 6; i++) { g.lineWidth = W * range(r, 0.002, 0.004); const x = r() * W, y = r() * H; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + (r() - 0.5) * W * 0.3, y + (r() - 0.5) * H * 0.3, x + (r() - 0.5) * W * 0.3, y + (r() - 0.5) * H * 0.3, x + (r() - 0.5) * W * 0.4, y + (r() - 0.5) * H * 0.4); g.stroke(); }
    g.lineWidth = W * 0.002; g.strokeStyle = 'rgba(255,255,255,.35)'; const sx = W * range(r, 0.3, 0.7); g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx + W * 0.01, H); g.stroke();
  } },
  { id: 'fm-edge', name: 'Film edge', tags: 'film edge rebate code numbers kodak style border', ar: 8, draw: (g, W, H) => {
    g.save(); shadow(g, H, 0.5); g.fillStyle = 'rgba(28,22,18,.95)'; g.fillRect(0, 0, W, H); g.restore();
    sprockets(g, H * 0.2, W, H * 0.12, H * 0.3, 'rgba(240,230,210,.95)');
    text(g, '▸ 23    PARDUS 400    ▸ 23A    24    ▸ 24A    PARDUS 400', H * 0.25, H * 0.8, `600 ${H * 0.2}px ${SANS}`, 'rgba(242,162,58,.95)', { align: 'left', track: H * 0.02 });
  } },
].map(s => ({ ...s, cat: 'film' }));

// ============================================================================================ stamps & labels
function perforated(g, x, y, w, h, R) {
  g.beginPath();
  const step = R * 2.6;
  for (let px = x + step / 2; px < x + w; px += step) { g.moveTo(px + R, y); g.arc(px, y, R, 0, TAU); g.moveTo(px + R, y + h); g.arc(px, y + h, R, 0, TAU); }
  for (let py = y + step / 2; py < y + h; py += step) { g.moveTo(x + R, py); g.arc(x, py, R, 0, TAU); g.moveTo(x + w + R, py); g.arc(x + w, py, R, 0, TAU); }
}
function postage(g, W, H, r, { ink, paper, scene, value, name }) {
  const R = W * 0.025, pad = W * 0.05;
  g.save(); shadow(g, W, 0.7);
  const c = mk(g.canvas.width, g.canvas.height), t = c.getContext('2d'); t.setTransform(g.getTransform());
  // the paper, then the punched edge: half-holes cut away all round the border
  t.fillStyle = paper; t.fillRect(pad, pad, W - pad * 2, H - pad * 2); t.globalCompositeOperation = 'destination-out'; perforated(t, pad, pad, W - pad * 2, H - pad * 2, R); t.fill();
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(c, 0, 0); g.restore();
  const ix = pad + W * 0.07, iy = pad + W * 0.07, iw = W - (pad + W * 0.07) * 2, ih = H - (pad + W * 0.07) * 2 - H * 0.12;
  g.save(); rr(g, ix, iy, iw, ih, 2); g.clip(); scene(g, ix, iy, iw, ih, r);
  g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = Math.max(0.5, W * 0.004); for (let y = iy; y < iy + ih; y += W * 0.016) { g.beginPath(); g.moveTo(ix, y); g.lineTo(ix + iw, y); g.stroke(); }
  g.restore();
  text(g, value, ix + W * 0.02, iy + W * 0.08, `800 ${W * 0.12}px ${SERIF}`, '#fff', { align: 'left' });
  text(g, name, W / 2, H - pad - W * 0.1, `700 ${W * 0.075}px ${SANS}`, ink, { track: W * 0.02, maxW: iw });
  texturize(g, 0.3, texScale(W, H) * 0.4);
}
function rubber(g, W, H, r, { ink, lines, box = true, rot = -0.07, round = false, worn = 0.42 }) {
  g.save(); g.translate(W / 2, H / 2); g.rotate(rot);
  const w = W * 0.9, h = H * 0.78;
  g.strokeStyle = ink; g.lineWidth = Math.max(1.5, Math.min(W, H) * 0.045);
  if (round) { g.beginPath(); g.arc(0, 0, Math.min(w, h) * 0.48, 0, TAU); g.stroke(); g.lineWidth *= 0.4; g.beginPath(); g.arc(0, 0, Math.min(w, h) * 0.4, 0, TAU); g.stroke(); }
  else if (box) { rr(g, -w / 2, -h / 2, w, h, h * 0.08); g.stroke(); g.lineWidth *= 0.4; rr(g, -w / 2 + h * 0.08, -h / 2 + h * 0.08, w - h * 0.16, h - h * 0.16, h * 0.05); g.stroke(); }
  lines.forEach(([s, size, dy, font = SANS, wt = 800], i) => text(g, s, 0, dy * h, `${wt} ${size * h}px ${font}`, ink, { track: size * h * 0.12, maxW: w * 0.84 }));
  g.restore();
  wear(g, worn, texScale(W, H) * 0.35);
}
function labelMaker(g, W, H, r, { tape: col, word }) {
  g.save(); shadow(g, H, 0.6); rr(g, 0, H * 0.08, W, H * 0.84, H * 0.06); g.fillStyle = col; g.fill(); g.restore();
  const gl = g.createLinearGradient(0, 0, 0, H); gl.addColorStop(0, 'rgba(255,255,255,.22)'); gl.addColorStop(0.35, 'rgba(255,255,255,0)'); gl.addColorStop(1, 'rgba(0,0,0,.18)');
  g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = gl; g.fillRect(0, 0, W, H); g.restore();
  // embossed letters: the plastic stretches white where it is pressed, with a hint of the raised edge
  const f = `700 ${H * 0.5}px ${SANS}`;
  text(g, word, W / 2 + H * 0.02, H * 0.53, f, 'rgba(0,0,0,.25)', { track: H * 0.08, maxW: W * 0.86 });
  text(g, word, W / 2, H * 0.51, f, 'rgba(250,250,246,.94)', { track: H * 0.08, maxW: W * 0.86 });
  texturize(g, 0.18, texScale(W, H) * 0.3, 'screen');
}
const today = () => { const d = new Date(); return { d, mon: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getMonth()] }; };
const STAMPS = [
  { id: 'sl-postage', name: 'Postage stamp', tags: 'postage stamp mail sun hills', ar: 0.8, draw: (g, W, H, r) => postage(g, W, H, r, { ink: '#8a2f22', paper: '#f4efe2', value: '35', name: 'PARDUS POST', scene: (g, x, y, w, h) => {
    const sky = g.createLinearGradient(0, y, 0, y + h); sky.addColorStop(0, '#e9874a'); sky.addColorStop(1, '#f3c27a'); g.fillStyle = sky; g.fillRect(x, y, w, h);
    g.fillStyle = '#fff3d6'; g.beginPath(); g.arc(x + w * 0.62, y + h * 0.5, w * 0.18, 0, TAU); g.fill();
    g.fillStyle = '#9b3d24'; g.beginPath(); g.moveTo(x, y + h * 0.75); g.quadraticCurveTo(x + w * 0.3, y + h * 0.5, x + w * 0.6, y + h * 0.72); g.quadraticCurveTo(x + w * 0.85, y + h * 0.6, x + w, y + h * 0.68); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.fill();
  } }) },
  { id: 'sl-airstamp', name: 'Night stamp', tags: 'postage stamp moon night blue mountains', ar: 0.8, draw: (g, W, H, r) => postage(g, W, H, r, { ink: '#22406b', paper: '#eef0ec', value: '50', name: 'PARDUS POST', scene: (g, x, y, w, h, r) => {
    const sky = g.createLinearGradient(0, y, 0, y + h); sky.addColorStop(0, '#1e2f55'); sky.addColorStop(1, '#4f6f9c'); g.fillStyle = sky; g.fillRect(x, y, w, h);
    g.fillStyle = '#f4ecd0'; g.beginPath(); g.arc(x + w * 0.7, y + h * 0.3, w * 0.12, 0, TAU); g.fill(); g.fillStyle = '#26385f'; g.beginPath(); g.arc(x + w * 0.75, y + h * 0.27, w * 0.11, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,.8)'; for (let i = 0; i < 14; i++) { g.beginPath(); g.arc(x + r() * w, y + r() * h * 0.5, w * 0.008, 0, TAU); g.fill(); }
    g.fillStyle = '#18243f'; g.beginPath(); g.moveTo(x, y + h); g.lineTo(x + w * 0.3, y + h * 0.55); g.lineTo(x + w * 0.5, y + h * 0.75); g.lineTo(x + w * 0.72, y + h * 0.5); g.lineTo(x + w, y + h * 0.8); g.lineTo(x + w, y + h); g.fill();
  } }) },
  { id: 'sl-postmark', name: 'Postmark', tags: 'postmark cancel mail ink circle', ar: 2.2, draw: (g, W, H, r) => {
    const { d, mon } = today(), ink = 'rgba(30,30,40,.82)', R = H * 0.42, cx = H * 0.5;
    g.strokeStyle = ink; g.lineWidth = H * 0.03; g.beginPath(); g.arc(cx, H / 2, R, 0, TAU); g.stroke(); g.lineWidth = H * 0.015; g.beginPath(); g.arc(cx, H / 2, R * 0.72, 0, TAU); g.stroke();
    text(g, `${d.getDate()} ${mon}`, cx, H * 0.44, `700 ${H * 0.13}px ${SANS}`, ink, { maxW: R * 1.3 });
    text(g, String(d.getFullYear()), cx, H * 0.6, `700 ${H * 0.11}px ${SANS}`, ink);
    g.save(); g.translate(cx, H / 2); for (const [i, ch] of [...'PARDUS · FILM LAB · '].entries()) { g.save(); g.rotate(-Math.PI / 2 + (i / 20) * TAU); text(g, ch, 0, -R * 0.86, `700 ${H * 0.085}px ${SANS}`, ink); g.restore(); } g.restore();
    g.lineWidth = H * 0.03; for (let k = 0; k < 5; k++) { const y = H * (0.18 + k * 0.16); g.beginPath(); for (let x = H * 1.05; x < W; x += W * 0.01) g.lineTo(x, y + Math.sin(x / (H * 0.12)) * H * 0.04); g.stroke(); }
    wear(g, 0.3, texScale(W, H) * 0.35);
  } },
  { id: 'sl-dymo-black', name: 'Label: memories', tags: 'label maker embossed black memories dymo', ar: 4.4, draw: (g, W, H, r) => labelMaker(g, W, H, r, { tape: '#161618', word: 'MEMORIES' }) },
  { id: 'sl-dymo-red', name: 'Label: summer', tags: 'label maker embossed red summer', ar: 3.8, draw: (g, W, H, r) => labelMaker(g, W, H, r, { tape: '#c22a2a', word: 'SUMMER' }) },
  { id: 'sl-dymo-blue', name: 'Label: hello', tags: 'label maker embossed blue hello', ar: 3.2, draw: (g, W, H, r) => labelMaker(g, W, H, r, { tape: '#1f4f9a', word: 'HELLO' }) },
  { id: 'sl-dymo-green', name: 'Label: roll 01', tags: 'label maker embossed green roll film', ar: 3.8, draw: (g, W, H, r) => labelMaker(g, W, H, r, { tape: '#2f6b48', word: 'ROLL 01' }) },
  { id: 'sl-tag', name: 'Price tag', tags: 'price tag string label manila', ar: 1.7, draw: (g, W, H, r) => {
    const path = () => { g.beginPath(); g.moveTo(W * 0.32, H * 0.15); g.lineTo(W * 0.96, H * 0.15); g.lineTo(W * 0.96, H * 0.85); g.lineTo(W * 0.32, H * 0.85); g.lineTo(W * 0.14, H * 0.5); g.closePath(); };
    g.save(); shadow(g, W, 0.8); path(); g.fillStyle = '#e8d6a8'; g.fill(); g.restore();
    texturize(g, 0.45, texScale(W, H) * 0.5);
    g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(W * 0.27, H * 0.5, H * 0.07, 0, TAU); g.fill(); g.strokeStyle = 'rgba(120,90,40,.5)'; g.lineWidth = H * 0.02; g.stroke();
    g.strokeStyle = '#d9cfc0'; g.lineWidth = H * 0.025; g.lineCap = 'round'; g.beginPath(); g.moveTo(W * 0.27, H * 0.5); g.bezierCurveTo(W * 0.15, H * 0.25, W * 0.08, H * 0.1, W * 0.02, H * 0.05); g.stroke();
    text(g, 'Nº 35', W * 0.62, H * 0.42, `italic 600 ${H * 0.24}px ${SERIF}`, 'rgba(80,50,20,.85)');
    text(g, 'FRAGILE · HANDLE WITH LOVE', W * 0.62, H * 0.66, `600 ${H * 0.07}px ${SANS}`, 'rgba(80,50,20,.6)', { maxW: W * 0.56, track: H * 0.01 });
  } },
  { id: 'sl-wax', name: 'Wax seal', tags: 'wax seal red letter envelope', ar: 1, draw: (g, W, H, r) => {
    const cx = W / 2, cy = H / 2, R = W * 0.42;
    g.save(); shadow(g, W, 1); g.beginPath(); for (let i = 0; i <= 40; i++) { const a = (i / 40) * TAU, rr2 = R * (1 + (r() - 0.5) * 0.12 + Math.sin(i * 1.3) * 0.04); g.lineTo(cx + Math.cos(a) * rr2, cy + Math.sin(a) * rr2); } g.closePath();
    const gr = g.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R * 1.1); gr.addColorStop(0, '#d9473f'); gr.addColorStop(0.6, '#a3201d'); gr.addColorStop(1, '#6e1010'); g.fillStyle = gr; g.fill(); g.restore();
    g.beginPath(); g.arc(cx, cy, R * 0.66, 0, TAU); g.fillStyle = 'rgba(90,10,10,.35)'; g.fill();
    g.beginPath(); g.arc(cx - R * 0.02, cy - R * 0.03, R * 0.64, 0, TAU); const in2 = g.createRadialGradient(cx + R * 0.2, cy + R * 0.2, R * 0.1, cx, cy, R * 0.7); in2.addColorStop(0, '#c43a33'); in2.addColorStop(1, '#8d1a17'); g.fillStyle = in2; g.fill();
    text(g, 'P', cx + R * 0.03, cy + R * 0.05, `700 ${R * 0.9}px ${SERIF}`, 'rgba(70,6,6,.55)'); text(g, 'P', cx, cy, `700 ${R * 0.9}px ${SERIF}`, 'rgba(255,160,150,.45)');
    const gl = g.createRadialGradient(cx - R * 0.4, cy - R * 0.45, 0, cx - R * 0.4, cy - R * 0.45, R * 0.5); gl.addColorStop(0, 'rgba(255,255,255,.35)'); gl.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gl; g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
  } },
  { id: 'sl-approved', name: 'Approved', tags: 'approved rubber stamp ink green ok', ar: 2.8, draw: (g, W, H, r) => rubber(g, W, H, r, { ink: 'rgba(30,120,70,.88)', lines: [['APPROVED', 0.48, 0.02]] }) },
  { id: 'sl-fragile', name: 'Fragile', tags: 'fragile rubber stamp red', ar: 2.6, draw: (g, W, H, r) => rubber(g, W, H, r, { ink: 'rgba(196,40,36,.88)', lines: [['FRAGILE', 0.5, 0.02]], rot: 0.05 }) },
  { id: 'sl-first', name: 'First roll', tags: 'first roll stamp circle ink blue', ar: 1, draw: (g, W, H, r) => rubber(g, W, H, r, { ink: 'rgba(40,70,150,.85)', round: true, worn: 0.3, rot: -0.15, lines: [['FIRST', 0.16, -0.1], ['ROLL', 0.2, 0.1], ['★ ★ ★', 0.09, 0.28, SANS, 600]] }) },
  { id: 'sl-date', name: 'Date stamp', tags: 'date stamp ink purple today', ar: 2.6, draw: (g, W, H, r) => { const { d, mon } = today(); rubber(g, W, H, r, { ink: 'rgba(100,60,150,.85)', box: false, rot: -0.04, worn: 0.2, lines: [[`${String(d.getDate()).padStart(2, '0')} ${mon} ${d.getFullYear()}`, 0.42, 0.02, MONO, 700]] }); } },
  { id: 'sl-airmail', name: 'Air mail label', tags: 'air mail par avion label blue red', ar: 2.4, draw: (g, W, H) => {
    g.save(); shadow(g, H, 0.6); g.fillStyle = '#f5f2ea'; g.fillRect(0, 0, W, H); g.restore();
    g.save(); g.beginPath(); g.rect(0, 0, W, H); g.rect(H * 0.12, H * 0.12, W - H * 0.24, H - H * 0.24); g.clip('evenodd');
    for (let x = -H, i = 0; x < W + H; x += H * 0.18, i++) { g.fillStyle = i % 2 ? '#c8302c' : '#24468f'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + H * 0.09, 0); g.lineTo(x + H * 0.09 + H, H); g.lineTo(x + H, H); g.fill(); }
    g.restore();
    text(g, 'AIR MAIL', W / 2, H * 0.42, `800 ${H * 0.22}px ${SANS}`, '#24468f', { track: H * 0.03, maxW: W * 0.7 });
    text(g, 'PAR AVION', W / 2, H * 0.66, `600 ${H * 0.13}px ${SERIF}`, '#c8302c', { track: H * 0.02, maxW: W * 0.7 });
    texturize(g, 0.25, texScale(W, H) * 0.4);
  } },
].map(s => ({ ...s, cat: 'stamp' }));

// ============================================================================================ doodles
// Marker on paper: the line swells and thins with the hand, the ink is a little dry at the edges.
function marker(g, W, H, paths, col, wd, { dry = 0.22, hi = false } = {}) {
  const m = Math.min(W, H);
  g.save(); g.strokeStyle = col; g.lineCap = 'round'; g.lineJoin = 'round';
  if (hi) { g.globalCompositeOperation = 'source-over'; g.lineCap = 'butt'; }
  for (const pts of paths) {
    const P = pts.map(([x, y]) => [x * W, y * H]);
    for (let i = 0; i < P.length - 1; i++) {
      const t = i / Math.max(1, P.length - 2), w = wd * m * (hi ? 1 : 0.75 + 0.35 * Math.sin(t * Math.PI));
      g.lineWidth = w; g.beginPath(); const a = P[i], b = P[i + 1];
      const p0 = i ? [(P[i - 1][0] + a[0]) / 2, (P[i - 1][1] + a[1]) / 2] : a, p1 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      g.moveTo(p0[0], p0[1]); g.quadraticCurveTo(a[0], a[1], p1[0], p1[1]);
      if (i === P.length - 2) g.lineTo(b[0], b[1]);
      g.stroke();
    }
  }
  g.restore();
  if (dry) { wear(g, dry * 0.6, texScale(W, H) * 0.3); wear(g, dry * 1.3, texScale(W, H) * 0.35, true); }
}
const circ = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
const DOODLES = [
  { id: 'dd-arrow', name: 'Curly arrow', tags: 'arrow doodle curly pointer hand drawn', ar: 1.5, draw: (g, W, H) => marker(g, W, H, [[[0.05, 0.82], [0.18, 0.66], [0.34, 0.5], [0.5, 0.42], [0.6, 0.52], [0.54, 0.66], [0.43, 0.6], [0.45, 0.42], [0.58, 0.3], [0.76, 0.26], [0.92, 0.3]], [[0.8, 0.12], [0.93, 0.3], [0.78, 0.45]]], '#1d1d1f', 0.05) },
  { id: 'dd-arrow-straight', name: 'Arrow', tags: 'arrow doodle straight pointer', ar: 2.4, draw: (g, W, H) => marker(g, W, H, [[[0.05, 0.55], [0.5, 0.5], [0.92, 0.47]], [[0.78, 0.2], [0.93, 0.47], [0.76, 0.76]]], '#1d1d1f', 0.09) },
  { id: 'dd-circle', name: 'Circled', tags: 'circle doodle highlight red ring', ar: 1.5, draw: (g, W, H) => marker(g, W, H, [circ(48, t => { const a = -0.6 + t * TAU * 1.12, rr2 = 1 + 0.05 * Math.sin(t * 9); return [0.5 + Math.cos(a) * 0.44 * rr2, 0.5 + Math.sin(a) * 0.4 * rr2 * (1 - 0.08 * t)]; })], '#d93a35', 0.045) },
  { id: 'dd-underline', name: 'Underline', tags: 'underline doodle scribble amber', ar: 6, draw: (g, W, H) => marker(g, W, H, [[[0.03, 0.42], [0.4, 0.5], [0.97, 0.38]], [[0.12, 0.72], [0.55, 0.66], [0.9, 0.7]]], '#e8932c', 0.24) },
  { id: 'dd-highlight', name: 'Highlighter', tags: 'highlighter swipe yellow marker', ar: 4.5, draw: (g, W, H, r) => {
    // a chisel tip: angled ends, streaks where the felt ran dry, darker where the stroke started and stopped
    const y0 = H * 0.18, y1 = H * 0.82, sk = H * 0.28, x0 = W * 0.03, x1 = W * 0.97;
    g.save(); g.beginPath(); g.moveTo(x0 + sk, y0);
    for (let x = x0 + sk; x < x1; x += W * 0.04) g.lineTo(x, y0 + (r() - 0.5) * H * 0.05);
    g.lineTo(x1, y0); g.lineTo(x1 - sk, y1);
    for (let x = x1 - sk; x > x0; x -= W * 0.04) g.lineTo(x, y1 + (r() - 0.5) * H * 0.05);
    g.lineTo(x0, y1); g.closePath(); g.fillStyle = 'rgba(250,224,62,.58)'; g.fill(); g.clip();
    for (let i = 0; i < 16; i++) { const y = y0 + r() * (y1 - y0); g.fillStyle = r() > 0.45 ? 'rgba(255,255,240,.22)' : 'rgba(225,185,15,.16)'; g.fillRect(0, y, W, H * range(r, 0.008, 0.035)); }
    for (const x of [x0 + sk * 0.6, x1 - sk * 0.6]) { const gr = g.createRadialGradient(x, H / 2, 0, x, H / 2, H * 0.55); gr.addColorStop(0, 'rgba(232,186,20,.35)'); gr.addColorStop(1, 'rgba(232,186,20,0)'); g.fillStyle = gr; g.fillRect(x - H, 0, H * 2, H); }
    g.restore();
  } },
  { id: 'dd-highlight-pink', name: 'Pink highlighter', tags: 'highlighter swipe pink marker', ar: 4.5, draw: (g, W, H, r) => {
    const y0 = H * 0.18, y1 = H * 0.82, sk = H * 0.28, x0 = W * 0.03, x1 = W * 0.97;
    g.save(); g.beginPath(); g.moveTo(x0 + sk, y0);
    for (let x = x0 + sk; x < x1; x += W * 0.04) g.lineTo(x, y0 + (r() - 0.5) * H * 0.05);
    g.lineTo(x1, y0); g.lineTo(x1 - sk, y1);
    for (let x = x1 - sk; x > x0; x -= W * 0.04) g.lineTo(x, y1 + (r() - 0.5) * H * 0.05);
    g.lineTo(x0, y1); g.closePath(); g.fillStyle = 'rgba(255,120,180,.45)'; g.fill(); g.clip();
    for (let i = 0; i < 16; i++) { const y = y0 + r() * (y1 - y0); g.fillStyle = r() > 0.45 ? 'rgba(255,240,250,.2)' : 'rgba(230,80,150,.14)'; g.fillRect(0, y, W, H * range(r, 0.008, 0.035)); }
    for (const x of [x0 + sk * 0.6, x1 - sk * 0.6]) { const gr = g.createRadialGradient(x, H / 2, 0, x, H / 2, H * 0.55); gr.addColorStop(0, 'rgba(230,70,140,.3)'); gr.addColorStop(1, 'rgba(230,70,140,0)'); g.fillStyle = gr; g.fillRect(x - H, 0, H * 2, H); }
    g.restore();
  } },
  { id: 'dd-stars', name: 'Doodle stars', tags: 'stars doodle sparkle hand drawn', ar: 1.3, draw: (g, W, H) => { const star = (cx, cy, R) => circ(10, t => { const i = Math.round(t * 10), k = i % 2 ? 0.45 : 1; const ang = -Math.PI / 2 + (i * Math.PI) / 5; return [cx + Math.cos(ang) * R * k / (W / H), cy + Math.sin(ang) * R * k]; }); marker(g, W, H, [star(0.32, 0.45, 0.3), star(0.75, 0.3, 0.17), star(0.72, 0.78, 0.12)], '#1d1d1f', 0.035); } },
  { id: 'dd-heart', name: 'Doodle heart', tags: 'heart doodle love outline red', ar: 1.1, draw: (g, W, H) => marker(g, W, H, [circ(40, t => { const a = t * TAU * 1.05 - 0.2, x = 16 * Math.pow(Math.sin(a), 3), y = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)); return [0.5 + x / 38, 0.48 + y / 38]; })], '#d93a35', 0.05) },
  { id: 'dd-sparkle', name: 'Sparkle marks', tags: 'sparkle shine emphasis lines doodle', ar: 1, draw: (g, W, H) => marker(g, W, H, [[[0.5, 0.12], [0.5, 0.32]], [[0.22, 0.26], [0.34, 0.4]], [[0.78, 0.26], [0.66, 0.4]], [[0.12, 0.56], [0.3, 0.58]], [[0.88, 0.56], [0.7, 0.58]]], '#1d1d1f', 0.06) },
  { id: 'dd-squiggle', name: 'Squiggle', tags: 'squiggle wave doodle line', ar: 4, draw: (g, W, H) => marker(g, W, H, [circ(40, t => [0.04 + t * 0.92, 0.5 + Math.sin(t * Math.PI * 6) * 0.3])], '#3a6fd8', 0.12) },
  { id: 'dd-x', name: 'X mark', tags: 'x cross mark doodle no', ar: 1, draw: (g, W, H) => marker(g, W, H, [[[0.2, 0.18], [0.52, 0.5], [0.82, 0.84]], [[0.8, 0.16], [0.5, 0.52], [0.18, 0.86]]], '#d93a35', 0.08) },
  { id: 'dd-scribble', name: 'Scribble', tags: 'scribble cloud doodle loop', ar: 2, draw: (g, W, H) => marker(g, W, H, [circ(80, t => [0.08 + t * 0.84 + Math.cos(t * 50) * 0.06, 0.5 + Math.sin(t * 50) * 0.28])], '#1d1d1f', 0.035) },
  { id: 'dd-crown', name: 'Doodle crown', tags: 'crown doodle king queen', ar: 1.4, draw: (g, W, H) => marker(g, W, H, [[[0.15, 0.78], [0.12, 0.3], [0.33, 0.55], [0.5, 0.18], [0.67, 0.55], [0.88, 0.3], [0.85, 0.78], [0.15, 0.78]]], '#e8a12c', 0.05) },
].map(s => ({ ...s, cat: 'doodle' }));

// ============================================================================================ photographs
// Real things, photographed: CC0 and public-domain pictures cut from their backdrops (see stickers/CREDITS.md).
function drawPhoto(g, src, W, H, sh) {
  const im = pic(src); if (!im) return;
  const m = Math.max(W, H);
  g.save(); if (sh) { g.shadowColor = `rgba(18,12,6,${0.32 * sh})`; g.shadowBlur = m * 0.022; g.shadowOffsetY = m * 0.01; }
  g.drawImage(im, 0, 0, W, H); g.restore();
}
const P = (id, name, tags, ar, cat, sh = 0.8) => { const img = `stickers/ph-${id}.webp`; return { id: 'ph-' + id, cat, name, tags: 'photo real ' + tags, ar, img, draw: (g, W, H) => drawPhoto(g, img, W, H, sh) }; };
const PHOTO_FLORA = [
  P('sunflower', 'Sunflower', 'sunflower yellow flower stem summer', 0.878, 'botanical'),
  P('sunflowers', 'Sunflower pair', 'sunflowers yellow flowers', 0.877, 'botanical'),
  P('rose', 'Pink rose', 'rose pink flower bloom', 1.099, 'botanical'),
  P('gerbera', 'Gerberas', 'gerbera daisy orange red flowers', 1.099, 'botanical'),
  P('carnation', 'Carnation', 'carnation pink flower stem', 0.75, 'botanical'),
  P('tulip-purple', 'Purple tulip', 'tulip purple flower spring', 0.95, 'botanical'),
  P('scilla', 'Blue star flower', 'scilla blue star flower spring', 1.025, 'botanical'),
  P('cosmos', 'Cosmos', 'cosmos pink magenta flowers', 1.01, 'botanical'),
  P('celosia', 'Celosia', 'celosia plume purple dried grass', 1.337, 'botanical'),
  P('maple-red', 'Red maple leaf', 'maple leaf red autumn fall', 1.022, 'botanical', 0.6),
  P('maple-gold', 'Gold maple leaf', 'maple leaf yellow gold autumn fall', 1.205, 'botanical', 0.6),
  P('leaf-heart', 'Green leaf', 'leaf green heart', 1.51, 'botanical', 0.6),
  P('leaf-long', 'Long leaf', 'leaf green long', 1.306, 'botanical', 0.6),
  P('leaf-sprig', 'Leaf sprig', 'leaves sprig green branch', 1.18, 'botanical', 0.6),
  P('leaf-elm', 'Elm sprig', 'leaves elm green branch spring', 1.503, 'botanical', 0.6),
  P('pressed-solomon', 'Pressed Solomon\'s seal', 'pressed dried herbarium vintage 1750s label', 0.66, 'botanical', 0.35),
  P('pressed-chervil', 'Pressed chervil', 'pressed dried herbarium vintage 1856', 0.726, 'botanical', 0.35),
  P('pressed-thistle', 'Pressed thistle', 'pressed dried herbarium vintage thistle', 0.366, 'botanical', 0.35),
  P('pressed-hawkweed', 'Pressed hawkweed', 'pressed dried herbarium vintage', 0.492, 'botanical', 0.35),
];
const PHOTO_TAPE = [
  ['duct-7', 3.026], ['duct-6', 2.617], ['duct-0', 5.645], ['duct-8', 3.067], ['duct-5', 3.053], ['duct-4', 1.727], ['duct-3', 1.021], ['duct-2', 1.082],
].map(([id, ar], i) => P(id, 'Real duct tape ' + (i + 1), 'tape duct silver grey cloth crumpled', ar, 'tape', 0.5));

// ============================================================================================ the library
export const CATS = [
  { id: 'tape', name: 'Tape' }, { id: 'paper', name: 'Paper' }, { id: 'botanical', name: 'Botanicals' },
  { id: 'film', name: 'Film' }, { id: 'stamp', name: 'Stamps & Labels' }, { id: 'doodle', name: 'Doodles' }, { id: 'classic', name: 'Classic' },
];
export const LIBRARY = [...PHOTO_TAPE, ...TAPES, ...PAPER, ...PHOTO_FLORA, ...BOTANICALS, ...FILM, ...STAMPS, ...DOODLES];

// ============================================================================================ adjustments
// The same moves as editing a photo, so a sticker can be matched to the page: warmer, flatter, darker.
export const ADJUST = [
  ['exp', 'Exposure', -100, 100], ['con', 'Contrast', -100, 100], ['sat', 'Saturation', -100, 100],
  ['temp', 'Warmth', -100, 100], ['tint', 'Tint', -100, 100], ['fade', 'Fade', 0, 100], ['grain', 'Grain', 0, 100],
];
export const hasAdjust = a => !!a && ADJUST.some(([k]) => a[k]);
const adjKey = a => (hasAdjust(a) ? ADJUST.map(([k]) => Math.round(a[k] || 0)).join(',') : '');
function adjustCanvas(c, a) {
  const t = c.getContext('2d'), d = t.getImageData(0, 0, c.width, c.height), p = d.data;
  const ex = Math.pow(2, ((a.exp || 0) / 100) * 1.5), tp = (a.temp || 0) / 100, ti = (a.tint || 0) / 100;
  const mul = [ex * (1 + 0.16 * tp) * (1 + 0.05 * ti), ex * (1 - 0.12 * ti), ex * (1 - 0.2 * tp) * (1 + 0.05 * ti)];
  const lut = mul.map(k => { const L = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) L[v] = Math.round(Math.pow(Math.pow(v / 255, 2.2) * k, 1 / 2.2) * 255); return L; });
  const con = 1 + ((a.con || 0) / 100) * 0.8, fd = (a.fade || 0) / 100, sat = 1 + (a.sat || 0) / 100, gr = (a.grain || 0) / 100;
  const tone = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) { let x = (v / 255 - 0.5) * con + 0.5; x = x * (1 - 0.26 * fd) + 0.13 * fd; tone[v] = Math.round(x * 255); }
  let s = 1234567;
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) continue;
    let r = lut[0][p[i]], g = lut[1][p[i + 1]], b = lut[2][p[i + 2]];
    if (sat !== 1) { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat; }
    r = tone[r < 0 ? 0 : r > 255 ? 255 : r | 0]; g = tone[g < 0 ? 0 : g > 255 ? 255 : g | 0]; b = tone[b < 0 ? 0 : b > 255 ? 255 : b | 0];
    if (gr) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const n = ((s >>> 0) / 4294967296 - 0.5) * 70 * gr; r += n; g += n; b += n; }
    p[i] = r; p[i + 1] = g; p[i + 2] = b;
  }
  t.putImageData(d, 0, 0);
}

// ============================================================================================ rendering
// Each sticker is rendered once at the size it is shown (rounded, so a pinch does not re-render every frame),
// with room around it for its shadow, and kept while it is in use.
const CACHE = new Map(); let cachePx = 0; const BUDGET = 28e6;
function remember(key, v) { CACHE.set(key, v); cachePx += v.c.width * v.c.height; while (cachePx > BUDGET && CACHE.size > 1) { const [k, old] = CACHE.entries().next().value; CACHE.delete(k); cachePx -= old.c.width * old.c.height; } return v; }
export function stickerBitmap(def, W, H, adj) {
  const q = Math.max(4, Math.round(Math.max(W, H) / 32)), w = Math.max(12, Math.round(W / q) * q), h = Math.max(12, Math.round(H / q) * q);
  const ak = adjKey(adj), key = def.id + '|' + w + '|' + h + '|' + ak;
  const hit = CACHE.get(key); if (hit) { CACHE.delete(key); CACHE.set(key, hit); return hit; }
  const ready = stickerReady(def), keep = v => (ready ? remember(key, v) : v);
  if (ak) { const base = stickerBitmap(def, W, H, null), c = mk(base.c.width, base.c.height); c.getContext('2d').drawImage(base.c, 0, 0); adjustCanvas(c, adj); return keep({ c, pad: base.pad, w, h }); }
  const pad = Math.round(Math.max(w, h) * 0.1), c = mk(w + pad * 2, h + pad * 2), g = c.getContext('2d');
  g.translate(pad, pad);
  try { def.draw(g, w, h, rng(hash(def.id))); } catch (err) { console.warn('sticker', def.id, err); }
  return keep({ c, pad, w, h });
}
/** Draw a sticker into W×H at the origin of g's current transform, at the resolution g is drawn at. */
export function paintSticker(g, def, W, H, adj) {
  const m = g.getTransform ? g.getTransform() : { a: 1, b: 0 }, k = Math.max(0.25, Math.hypot(m.a, m.b));
  const b = stickerBitmap(def, W * k, H * k, adj), sx = W / b.w, sy = H / b.h;
  g.drawImage(b.c, -b.pad * sx, -b.pad * sy, b.c.width * sx, b.c.height * sy);
}
