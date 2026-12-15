// The develop moment: the shot forming under amber darkroom safelight, with live film grain.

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
