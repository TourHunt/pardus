// Small ASCII helpers for in-app brand moments: the coat (ghost rosettes lit by a moving light) and latent images.
import { rosettes } from './mark.js';

export const RAMP = ' .:-=+*#%@';
const sm = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

// A tileable coat: crescent segments in a field `size` px square.
export function makeCoat(size, seed = 5, cells = 4) {
  return { size, segs: rosettes({ seed, cols: cells, rows: cells, size }).flatMap(r => r.spots) };
}
export function coatAt(coat, px, py, soft = 6) {
  const S = coat.size; px = ((px % S) + S) % S; py = ((py % S) + S) % S;
  let v = 0;
  for (const s of coat.segs) {
    for (const ox of [-S, 0, S]) {
      const dx = px - s.cx - ox, dy = py - s.cy, d = Math.hypot(dx, dy);
      if (Math.abs(d - s.r) > s.w) continue;
      let a = Math.atan2(dy, dx); while (a < s.a0) a += Math.PI * 2;
      if (a > s.a1) continue;
      const t = (a - s.a0) / (s.a1 - s.a0), th = Math.pow(Math.sin(Math.PI * t), 0.55) * s.w / 2 + s.w * 0.06;
      v = Math.max(v, sm((th - Math.abs(d - s.r)) / soft + 0.5));
    }
  }
  return v;
}

// Draw a coat into a canvas as characters, lit by `light(x, y) -> 0..1`, scrolled by `offset` px.
export function drawCoat(canvas, coat, { offset = 0, light = () => 0, ghost = 0.08, cell = 7, color = [176, 140, 92], dim = [150, 141, 128] } = {}) {
  const dpr = Math.min(devicePixelRatio || 1, 3), w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const cw = cell, fs = cell / 0.6; g.font = `${fs}px ui-monospace, Menlo, "SF Mono", Consolas, monospace`; g.textBaseline = 'top';
  for (let y = 0; y < h; y += fs) for (let x = 0; x < w; x += cw) {
    const v = coatAt(coat, x + cw / 2 + offset, y + fs / 2, cw); if (v < 0.06) continue;
    const L = light(x + cw / 2, y + fs / 2), a = v * Math.max(ghost, L);
    if (a < 0.02) continue;
    const c = RAMP[Math.max(1, Math.min(9, Math.round(v * (0.5 + 0.5 * L) * 9)))];
    const k = Math.min(1, L);
    g.fillStyle = `rgba(${Math.round(dim[0] + (color[0] - dim[0]) * k)},${Math.round(dim[1] + (color[1] - dim[1]) * k)},${Math.round(dim[2] + (color[2] - dim[2]) * k)},${a.toFixed(3)})`;
    g.fillText(c, x, y);
  }
}

// A latent image: the picture as characters (by luminance), for the moment before development.
export function drawLatent(canvas, source, { cell = 6, alpha = 1, seed = 0, w, h } = {}) {
  const dpr = Math.min(devicePixelRatio || 1, 3);
  w = w || canvas.clientWidth; h = h || canvas.clientHeight; if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const cw = cell, fs = cell / 0.6, cols = Math.ceil(w / cw), rows = Math.ceil(h / fs);
  const small = new OffscreenCanvas(cols, rows), sg = small.getContext('2d');
  sg.drawImage(source, 0, 0, cols, rows);
  const px = sg.getImageData(0, 0, cols, rows).data;
  g.font = `${fs}px ui-monospace, Menlo, "SF Mono", Consolas, monospace`; g.textBaseline = 'top';
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = (y * cols + x) * 4, l = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
    const flick = ((Math.imul(x * 73856093 ^ y * 19349663 ^ seed * 83492791, 2654435761) >>> 0) / 4294967296);
    const v = Math.min(1, l * 1.1 + (flick - 0.5) * 0.18); if (v < 0.07) continue;
    g.fillStyle = `rgba(${150 + 96 * v | 0},${141 + 98 * v | 0},${128 + 101 * v | 0},${(alpha * (0.25 + 0.75 * v)).toFixed(3)})`;
    g.fillText(RAMP[Math.max(1, Math.min(9, Math.round(v * 9)))], x * cw, y * fs);
  }
}
