// The Pardus opening, drawn in characters (OrBit's medium). A film of an unexposed coat: grain, a raking light
// that reveals the hidden rosettes, the amber eye opening into the lens, the camera tile, the wordmark developing
// out of grain, the line, and the ( o p e n ) capsule with a bit going round it. Opening irises the lens wide
// and dissolves into the viewfinder. First run plays the whole film; later runs play the short eye-and-iris cut.
import { rosettes } from './mark.js';

const RAMP = ' .:-=+*#%@';
const DIM = [150, 141, 128], COATLIT = [176, 140, 92], AMBER = [242, 162, 58], AMBER_HI = [255, 214, 140], LIGHT = [246, 239, 229], BG = 'rgb(9,8,7)';
const TAG = 'see it on film.', LABEL = 'o p e n';
const sm = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const hash = (a, b) => { let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) & 0xFFFFFF) / 16777216; };
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.min(1, Math.max(0, a)).toFixed(3)})`;
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, Math.max(0, k))));
const ch = v => RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.round(v * (RAMP.length - 1))))];

export function playIntro({ short = false, onOpen = () => {}, onDone = () => {} } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.className = 'intro'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Pardus');
  el.innerHTML = '<canvas aria-hidden="true"></canvas><button class="intro-open" type="button">Open camera</button>';
  document.body.appendChild(el);
  const cv = el.querySelector('canvas'), ctx = cv.getContext('2d'), openBtn = el.querySelector('.intro-open');

  // timeline (s): grain 0, sweep 0.7-3.4, eye 2.6-3.6, tile 3.3-4.1, word 3.9-5.0, tag 4.9, button 5.6
  const T = short ? { sweep: -9, eye: 0.05, tile: 0.35, word: 0.5, tag: 9, btn: 9, auto: 0.95 } : { sweep: 0.7, eye: 2.6, tile: 3.3, word: 3.9, tag: 4.9, btn: 5.6, auto: Infinity };
  let W, H, cols, rows, cw, fs, cov = null, word = null, lens, tile;
  let t0 = performance.now(), jumpAt = -1e9, pressAt = -1, irisAt = -1, orbit = 0, last = 0, done = false, btnRect = null;

  function layout() {
    const dpr = Math.min(devicePixelRatio || 1, 3);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cols = Math.round(Math.min(120, Math.max(46, W / 7.2)));
    cw = W / cols; fs = cw / 0.6; rows = Math.ceil(H / fs);
    // composition: the tile centred a little above middle; wordmark below it
    const tw = Math.min(W * 0.62, H * 0.34);
    tile = { x: W / 2 - tw / 2, y: H * 0.40 - tw / 2, w: tw, r: tw * 0.225 };
    lens = { x: W / 2, y: tile.y + tw * 0.53, r: tw * 0.255 };
    // rosette coverage per cell, in screen space (field spans the whole screen)
    const S = Math.max(W, H) * 1.1, rs = rosettes({ seed: 5, cols: Math.round(S / 120), rows: Math.round(S / 120), size: S });
    const segs = rs.flatMap(r => r.spots);
    cov = new Float32Array(cols * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const px = (x + 0.5) * cw + (S - W) / 2, py = (y + 0.5) * fs + (S - H) / 2;   // screen sits centred in the S×S field
      let v = 0;
      for (const s of segs) {
        const dx = px - s.cx, dy = py - s.cy, d = Math.hypot(dx, dy);
        if (Math.abs(d - s.r) > s.w) continue;
        let a = Math.atan2(dy, dx); while (a < s.a0) a += Math.PI * 2;
        if (a > s.a1) continue;
        const t = (a - s.a0) / (s.a1 - s.a0), th = Math.pow(Math.sin(Math.PI * t), 0.55) * s.w / 2 + s.w * 0.06;
        v = Math.max(v, sm((th - Math.abs(d - s.r)) / (cw * 1.2) + 0.5));
      }
      cov[y * cols + x] = v;
    }
    // wordmark coverage, rasterised from the brand face
    const wordH = Math.max(5, Math.round(tw * 0.42 / fs)), wordW = cols;
    const oc = new OffscreenCanvas(wordW * 4, wordH * 4), og = oc.getContext('2d');
    og.fillStyle = '#fff'; og.textAlign = 'center'; og.textBaseline = 'middle';
    let px = wordH * 4 * 1.05; og.font = `800 ${px}px "Bricolage Grotesque", system-ui, sans-serif`;
    const mw = og.measureText('Pardus').width; if (mw > wordW * 4 * 0.86) { px *= wordW * 4 * 0.86 / mw; og.font = `800 ${px}px "Bricolage Grotesque", system-ui, sans-serif`; }
    og.fillText('Pardus', wordW * 2, wordH * 2 + px * 0.06);
    const id = og.getImageData(0, 0, wordW * 4, wordH * 4).data;
    word = { w: wordW, h: wordH, y0: Math.round((tile.y + tw + fs * 2.2) / fs), v: new Float32Array(wordW * wordH) };
    for (let y = 0; y < wordH; y++) for (let x = 0; x < wordW; x++) {
      let s = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += id[((y * 4 + j) * wordW * 4 + x * 4 + i) * 4 + 3];
      word.v[y * wordW + x] = s / (16 * 255);
    }
  }

  const put = (x, y, c, col, a) => { if (a > 0.01 && c !== ' ') { ctx.fillStyle = rgba(col, a); ctx.fillText(c, x * cw, y * fs); } };

  function frame(now) {
    if (done) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    let t = (now - t0) / 1000; const appear = Math.min(1, (now - jumpAt) / 450);
    const L = pressAt < 0 ? -1 : (now - pressAt) / 1000;
    if (irisAt < 0 && t > T.auto) { irisAt = now; onOpen(); }
    const I = irisAt < 0 ? -1 : (now - irisAt) / 1000;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
    ctx.font = `${fs}px ui-monospace, Menlo, "SF Mono", Consolas, monospace`; ctx.textBaseline = 'top';
    const gate = (x, y) => appear >= 1 || hash(x * 7 + 3, y * 13 + 5) < appear * 1.1;

    // 1. emulsion grain + the coat, revealed where the raking light passes
    const sweepPos = (t - T.sweep) / 2.7;                   // band centre travels across the diagonal
    const frameN = Math.floor(now / 70);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (!gate(x, y)) continue;
      const v = cov[y * cols + x];
      const u = (x / cols * W + y * fs) / (W + H);            // 0..1 along the diagonal
      const band = Math.exp(-(((u - (sweepPos * 1.5 - 0.25)) / 0.11) ** 2));
      const ghost = 0.07 + 0.05 * sm((t - T.sweep - 2.4) / 1.2);      // after the sweep, the rosettes stay as ghosts
      if (v > 0.05) put(x, y, ch(v * (0.55 + 0.45 * band)), mix(DIM, COATLIT, band), v * Math.max(band * 0.95, ghost));
      else if (hash(x + frameN * 131, y * 17 + frameN) > 0.985) put(x, y, hash(x, y + frameN) > 0.5 ? '.' : ':', DIM, 0.18 + band * 0.3);
    }

    // 2. the tile: a rounded body drawn in a soft border once the eye has opened
    const tileA = sm((t - T.tile) / 0.6) * (appear >= 1 ? 1 : appear);
    if (tileA > 0) {
      const steps = Math.round(tile.w * 4 / cw);
      for (let i = 0; i < steps; i++) {
        const p = i / steps; if (p > tileA * 1.02) break;
        const [px, py] = roundedRectPoint(tile, p);
        const x = Math.round(px / cw), y = Math.round(py / fs);
        put(x, y, Math.abs(py - tile.y) < fs || Math.abs(py - tile.y - tile.w) < fs ? '-' : (Math.abs(px - tile.x) < cw || Math.abs(px - tile.x - tile.w) < cw ? '|' : '.'), DIM, 0.55);
      }
      // the viewfinder bit
      const bx = Math.round((tile.x + tile.w * 0.78) / cw), by = Math.round((tile.y + tile.w * 0.215) / fs);
      put(bx, by, '@', AMBER, sm((t - T.tile - 0.5) / 0.3));
    }

    // 3. the eye: lids open on the amber iris; a lens ring closes round it
    const open = sm((t - T.eye) / 0.7);
    if (open > 0) {
      const R = lens.r, rx = Math.ceil(R * 1.25 / cw), ry = Math.ceil(R * 1.25 / fs);
      const cx = lens.x / cw, cy = lens.y / fs;
      for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const dx = (x + 0.5) * cw - lens.x, dy = (y + 0.5) * fs - lens.y, d = Math.hypot(dx, dy) / R;
        // almond lid: |dy| < open * R * sqrt(1 - (dx/R)^2)
        const lid = open * R * 0.98 * Math.sqrt(Math.max(0, 1 - (dx / (R * 1.05)) ** 2));
        if (d < 1.08 && d > 0.98) { put(x, y, 'o', DIM, 0.6 * sm((t - T.eye - 0.4) / 0.5)); continue; }
        if (d > 0.8 || Math.abs(dy) > lid) continue;
        if (d < 0.3) { if (d > 0.22) put(x, y, '.', DIM, 0.35); continue; }      // pupil
        const fib = hash(Math.round(Math.atan2(dy, dx) * 40), 3);                // iris fibres
        const k = (d - 0.3) / 0.5, col = mix(AMBER_HI, AMBER, k);
        put(x, y, ch(0.95 - k * 0.35 - fib * 0.2), col, 0.95);
      }
      // catch-light
      put(Math.round((lens.x - R * 0.3) / cw), Math.round((lens.y - R * 0.34) / fs), '*', LIGHT, open);
    }

    // 4. the wordmark develops: dense parts first, from random grain
    for (let y = 0; y < word.h; y++) for (let x = 0; x < word.w; x++) {
      // threshold the letterforms: faint edge cells are dropped so the word reads as solid strokes, not noise
      const v = word.v[y * word.w + x]; if (v < 0.4) continue;
      const k = sm((t - T.word - (1 - v) * 0.6 - hash(x, y) * 0.35) / 0.4);
      if (k <= 0 || !gate(x, y)) continue;
      const c = k < 0.6 ? RAMP[1 + Math.floor(hash(x + frameN, y) * 8)] : (v > 0.8 ? '@' : v > 0.6 ? '%' : '#');
      put(x, word.y0 + y, c, mix(DIM, LIGHT, v * k), k * (0.35 + 0.65 * v));
    }

    // 5. tagline and button
    const ty = word.y0 + word.h + 1, tx = Math.round(cols / 2 - TAG.length / 2);
    for (let i = 0; i < TAG.length; i++) put(tx + i, ty, TAG[i], DIM, sm((t - T.tag - i * 0.035) / 0.3) * (L > 0 ? 1 - sm(L / 0.3) : 1));
    if (t > T.btn) drawButton(t, dt, L, ty + 3);

    // 6. iris open: the lens aperture widens past the screen edges, the app shows through
    if (I >= 0) {
      const k = sm(I / 0.85), maxR = Math.hypot(W, H);
      const r = lens.r * 0.78 + (maxR - lens.r * 0.78) * k ** 1.6;
      ctx.save(); ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      for (let i = 0; i <= 6; i++) { const a = i / 6 * Math.PI * 2 + k * 1.2; const px = lens.x + Math.cos(a) * r, py = lens.y + Math.sin(a) * r; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.fill(); ctx.restore();
      el.style.opacity = String(1 - sm((I - 0.55) / 0.35));
      if (I > 0.95) finish();
    }
  }

  function drawButton(t, dt, L, row) {
    const iw = LABEL.length + 8, x0 = Math.round(cols / 2 - (iw + 2) / 2);
    btnRect = { x: (x0 - 2) * cw, y: (row - 1.5) * fs, w: (iw + 6) * cw, h: fs * 6 };
    openBtn.style.cssText = `left:${btnRect.x}px;top:${btnRect.y}px;width:${btnRect.w}px;height:${btnRect.h}px`;
    const edge = [[1, 0, '.']]; for (let x = 2; x < iw; x++) edge.push([x, 0, '-']); edge.push([iw, 0, '.'], [iw + 1, 1, ')'], [iw, 2, "'"]);
    for (let x = iw - 1; x > 1; x--) edge.push([x, 2, '-']); edge.push([1, 2, "'"], [0, 1, '(']);
    const n = edge.length, show = sm((t - T.btn) / 0.6), mid = (iw + 1) / 2, half = (iw / 2 + 1.5) * (1 - sm((L - 0.05) / 0.28));
    if (L < 0 && !reduce) orbit += dt * 7;
    if (L >= 0 && half < 0.5) return;
    const head = Math.floor(orbit) % n;
    for (let q = 0; q < Math.ceil(show * n); q++) {
      const i = (q + (n >> 1)) % n, e = edge[i], behind = (head - i + n) % n, x = x0 + e[0], y = row + e[1];
      if (L >= 0) { if (Math.abs(e[0] - mid) <= half) put(x, y, e[2], mix(LIGHT, AMBER, sm(L / 0.2)), 1); continue; }
      if (behind === 0 && show >= 1) { put(x, y, 'o', AMBER, 1); continue; }
      if (behind < 4 && show >= 1) { const a = 1 - behind / 5; put(x, y, e[2], mix(DIM, AMBER, a), 0.45 + 0.55 * a); continue; }
      put(x, y, e[2], DIM, 0.4);
    }
    const lx = x0 + 1 + (iw - LABEL.length) / 2;
    for (let i = 0; i < LABEL.length; i++) {
      if (L >= 0 && Math.abs(lx + i - x0 - mid) > half) continue;
      put(lx + i, row + 1, LABEL[i], L >= 0 ? LIGHT : DIM, sm((t - T.btn - 0.25 - i * 0.04) / 0.25) * (L >= 0 ? 1 : 0.85));
    }
  }

  function roundedRectPoint(r, p) { // point at fraction p along a rounded square's perimeter, starting top-middle
    const s = r.w - 2 * r.r, arc = Math.PI * r.r / 2, per = 4 * s + 4 * arc;
    let d = ((p + 0) * per + s / 2) % per;
    const corners = [[r.x + r.w - r.r, r.y + r.r, -Math.PI / 2], [r.x + r.w - r.r, r.y + r.w - r.r, 0], [r.x + r.r, r.y + r.w - r.r, Math.PI / 2], [r.x + r.r, r.y + r.r, Math.PI]];
    const starts = [[r.x + r.r, r.y, 1, 0], [r.x + r.w, r.y + r.r, 0, 1], [r.x + r.w - r.r, r.y + r.w, -1, 0], [r.x, r.y + r.w - r.r, 0, -1]];
    for (let k = 0; k < 4; k++) {
      if (d < s) return [starts[k][0] + starts[k][2] * d, starts[k][1] + starts[k][3] * d];
      d -= s;
      if (d < arc) { const [cx, cy, a0] = corners[k], a = a0 + d / r.r; return [cx + Math.cos(a) * r.r, cy + Math.sin(a) * r.r]; }
      d -= arc;
    }
    return [r.x, r.y];
  }

  function finish() { if (done) return; done = true; el.remove(); removeEventListener('resize', layout); onDone(); }

  const press = () => {
    const t = (performance.now() - t0) / 1000;
    if (t < T.btn) { t0 = performance.now() - T.btn * 1000 - 600; jumpAt = performance.now(); return; }      // skip to the start screen
    if (pressAt >= 0) return;
    pressAt = performance.now();
    if (reduce) { onOpen(); el.style.transition = 'opacity .2s'; el.style.opacity = '0'; setTimeout(finish, 220); return; }
    setTimeout(() => { irisAt = performance.now(); onOpen(); }, 320);
  };
  el.addEventListener('pointerdown', e => { if (e.target === openBtn) return; press(); });
  openBtn.addEventListener('click', () => { const t = (performance.now() - t0) / 1000; if (t < T.btn) t0 = performance.now() - T.btn * 1000 - 600; press(); });
  addEventListener('resize', layout);

  // reduced motion: later launches skip straight in; the first run shows the finished frame as a still and waits for a tap
  if (reduce && short) { onOpen(); finish(); return; }
  (document.fonts?.load ? document.fonts.load('800 40px "Bricolage Grotesque"').catch(() => {}) : Promise.resolve()).then(() => {
    layout(); t0 = performance.now() - (reduce ? (T.btn + 3) * 1000 : 0); requestAnimationFrame(frame);
  });
}
