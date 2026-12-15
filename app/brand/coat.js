// In-app brand surfaces drawn from the mark's geometry: the panther coat (black rosettes that only show where light
// falls on the fur) and the latent image (the shot forming under the darkroom's amber safelight).
import { rosettes, spotOutline } from './mark.js';

const SHEEN = [90, 68, 44];

// A seamless coat tile `size` px square: one period of rosettes plus their copies on all sides, so a tile drawn
// clipped to its own square repeats without seams or doubled spots.
export function makeCoat(size, seed = 5, cells = 4) {
  const path = new Path2D(); cells += cells % 2;
  rosettes({ seed, cols: cells, rows: cells, size, wrap: true }).flatMap(r => r.spots).forEach((s, k) => {
    const pts = spotOutline({ ...s, w: s.w * 0.62, a1: s.a1 + 0.12 }, k);
    for (const oy of [-size, 0, size]) for (const ox of [-size, 0, size]) {
      path.moveTo(pts[0][0] + ox, pts[0][1] + oy);
      for (const p of pts) path.lineTo(p[0] + ox, p[1] + oy);
      path.closePath();
    }
  });
  return { size, path };
}
// Fill the coat's spots over a w×h area, the pattern shifted by (ox, oy).
export function fillCoat(g, coat, w, h, ox = 0, oy = 0) {
  const S = coat.size, x0 = -(((ox % S) + S) % S), y0 = -(((oy % S) + S) % S);
  for (let ty = y0; ty < h; ty += S) for (let tx = x0; tx < w; tx += S) {
    g.save(); g.beginPath(); g.rect(tx, ty, S, S); g.clip(); g.translate(tx, ty); g.fill(coat.path); g.restore();
  }
}

// Draw the coat into a canvas. `light(g, w, h)` returns a fill style whose alpha says where light falls on the
// fur; `ghost` is the faint sheen everywhere else. Spots are cut out of the lit fur, so they read as black.
export function drawCoat(canvas, coat, { offset = 0, light = null, ghost = 0.08 } = {}) {
  const dpr = Math.min(devicePixelRatio || 1, 3), w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  g.fillStyle = `rgba(${SHEEN},${ghost})`; g.fillRect(0, 0, w, h);
  if (light) { g.fillStyle = light(g, w, h); g.fillRect(0, 0, w, h); }
  g.save(); g.globalCompositeOperation = 'destination-out'; g.fillStyle = 'rgba(0,0,0,.92)';
  fillCoat(g, coat, w, h, offset, 0);
  g.restore();
}
// A band of light across the fur, as a gradient for drawCoat: from (x0,y0) to (x1,y1), centred at t (0..1).
export function band(g, x0, y0, x1, y1, t, width = 0.14, peak = 0.75) {
  const lg = g.createLinearGradient(x0, y0, x1, y1), c = `${SHEEN}`;
  for (const k of [-2, -1, -0.5, 0, 0.5, 1, 2]) {
    const p = t + k * width; if (p < 0 || p > 1) continue;
    lg.addColorStop(p, `rgba(${c},${(peak * Math.exp(-k * k * 1.6)).toFixed(3)})`);
  }
  return lg;
}

// Film grain: one noise tile, made once, drawn at a random offset each frame.
let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  const n = 192, c = new OffscreenCanvas(n, n), g = c.getContext('2d'), id = g.createImageData(n, n);
  for (let i = 0; i < n * n; i++) { const v = (Math.random() * 255) | 0; id.data.set([v, v, v, 255], i * 4); }
  g.putImageData(id, 0, 0); return (grainTile = c);
}
export function drawGrain(g, w, h, alpha = 0.08, mode = 'overlay') {
  const t = grain(), ox = (Math.random() * t.width) | 0, oy = (Math.random() * t.height) | 0;
  g.save(); g.globalAlpha = alpha; g.globalCompositeOperation = mode;
  g.fillStyle = g.createPattern(t, 'repeat'); g.translate(-ox, -oy); g.fillRect(ox, oy, w, h); g.restore();
}

// The latent image: the shot, blurred, grey and dim under amber safelight, gaining detail as `k` goes 0 → 1.
export function drawLatent(canvas, source, { k = 0, w, h } = {}) {
  const dpr = Math.min(devicePixelRatio || 1, 3);
  w = w || canvas.clientWidth; h = h || canvas.clientHeight; if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  // blur by drawing through a tiny canvas (works everywhere, unlike ctx.filter)
  const sw = Math.max(6, Math.round(8 + k * 40)), sh = Math.max(4, Math.round(sw * h / w));
  const small = new OffscreenCanvas(sw, sh); small.getContext('2d').drawImage(source, 0, 0, sw, sh);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(small, 0, 0, w, h);
  g.globalCompositeOperation = 'saturation'; g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'multiply'; g.fillStyle = 'rgb(242,150,58)'; g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'source-over'; g.fillStyle = `rgba(6,4,2,${(0.6 - k * 0.3).toFixed(3)})`; g.fillRect(0, 0, w, h);
  drawGrain(g, w, h, 0.22);
}
