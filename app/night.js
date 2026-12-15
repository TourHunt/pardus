// Night mode: a burst of frames from the live camera, aligned and averaged. Averaging N frames cuts random
// sensor noise by √N, so a dim scene can be brightened afterwards without turning to mush. Hand shake between
// frames is removed by a global translation search on a small luminance copy of each frame.

const nextFrame = video => new Promise(r => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(() => r()) : setTimeout(r, 34)));

function lumaSmall(src, w, h) {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = d[i * 4] * 0.2126 + d[i * 4 + 1] * 0.7152 + d[i * 4 + 2] * 0.0722;
  return L;
}
// Best integer shift (dx, dy) of `b` onto `a` within ±R px, by mean absolute difference over the central area.
function align(a, b, w, h, R) {
  let best = [0, 0], bestE = Infinity;
  const m = R + 2;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let e = 0, n = 0;
    for (let y = m; y < h - m; y += 2) {
      const ra = y * w, rb = (y + dy) * w + dx;
      for (let x = m; x < w - m; x += 2) { e += Math.abs(a[ra + x] - b[rb + x]); n++; }
    }
    e /= n; if (e < bestE) { bestE = e; best = [dx, dy]; }
  }
  return best;
}

// Capture `frames` frames from a playing <video>, aligned and averaged. onProgress(0..1). Returns a canvas.
export async function stack(video, { frames = 12, onProgress } = {}) {
  // work at up to 2560 px: the averaging is CPU-side and this keeps a 12-frame burst around a second
  const k = Math.min(1, 2560 / Math.max(video.videoWidth, video.videoHeight));
  const W = Math.round(video.videoWidth * k), H = Math.round(video.videoHeight * k);
  const sw = 192, sh = Math.round(sw * H / W), scale = W / sw;
  const acc = new Float32Array(W * H * 3);
  const work = new OffscreenCanvas(W, H), wg = work.getContext('2d', { willReadFrequently: true });
  let ref = null, used = 0;
  for (let k = 0; k < frames; k++) {
    await nextFrame(video);
    wg.drawImage(video, 0, 0, W, H);
    const L = lumaSmall(work, sw, sh);
    let dx = 0, dy = 0;
    if (!ref) ref = L; else [dx, dy] = align(ref, L, sw, sh, 6);
    const ox = Math.round(dx * scale), oy = Math.round(dy * scale);
    const px = wg.getImageData(0, 0, W, H).data;
    // add the frame shifted back onto the reference (edge pixels clamp)
    for (let y = 0; y < H; y++) {
      const sy = Math.min(H - 1, Math.max(0, y + oy)) * W;
      for (let x = 0; x < W; x++) {
        const s = (sy + Math.min(W - 1, Math.max(0, x + ox))) * 4, d = (y * W + x) * 3;
        acc[d] += px[s]; acc[d + 1] += px[s + 1]; acc[d + 2] += px[s + 2];
      }
    }
    used++; onProgress?.(used / frames);
  }
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d'), id = g.createImageData(W, H), o = id.data, inv = 1 / used;
  // gentle shadow lift (the averaged frame is clean enough to take it); highlights left alone
  for (let i = 0, j = 0; i < W * H; i++, j += 3) {
    for (let c = 0; c < 3; c++) {
      const v = acc[j + c] * inv / 255, lifted = Math.pow(v, 0.8);
      o[i * 4 + c] = Math.round(Math.min(1, lifted) * 255);
    }
    o[i * 4 + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  return out;
}
