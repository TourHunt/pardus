// Layers beyond photos and text: shapes, lines, stickers, widgets and drawings. Each one paints itself into a box
// W × H pixels with its top-left at the origin (k = pixels per canvas unit, for widths given in units), so one
// piece of code draws the editor, the export and the thumbnails in the sheets. Every sticker is drawn here from
// scratch: Pardus's own set, no image assets.

import { LIBRARY, CATS, ADJUST, hasAdjust, paintSticker, stickerReady, preloadStickers } from './stickers.js';
export { CATS as STICKER_CATS, ADJUST as STICKER_ADJUST, hasAdjust, stickerReady, preloadStickers };

const TAU = Math.PI * 2;
const SANS = '-apple-system, "SF Pro Display", system-ui, "Segoe UI", "Helvetica Neue", sans-serif';
const SERIF = 'ui-serif, "New York", "Iowan Old Style", Georgia, "Times New Roman", serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const ROUND = 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif';

function rr(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2)); g.beginPath();
  if (r <= 0) { g.rect(x, y, w, h); return; }
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function starPath(g, cx, cy, n, ro, ri, rot = -Math.PI / 2) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) { const r = i % 2 ? ri : ro, a = rot + (i * Math.PI) / n; i ? g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r) : g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  g.closePath();
}
function heartPath(g, x, y, w, h) {
  g.beginPath();
  g.moveTo(x + w / 2, y + h * 0.96);
  g.bezierCurveTo(x - w * 0.1, y + h * 0.52, x + w * 0.02, y - h * 0.06, x + w / 2, y + h * 0.24);
  g.bezierCurveTo(x + w * 0.98, y - h * 0.06, x + w * 1.1, y + h * 0.52, x + w / 2, y + h * 0.96);
  g.closePath();
}
function archPath(g, x, y, w, h) {
  const r = Math.min(w / 2, h);
  g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + r); g.arc(x + w / 2, y + r, w / 2, Math.PI, 0); g.lineTo(x + w, y + h); g.closePath();
}

// ============================================================================================ shapes and lines
// e: { shape, fill, line: bool (outline only), sw: outline/line width in canvas units, rad: corner 0..0.5 }
export const SHAPES = [
  { id: 'rect', label: 'Square', group: 'basic', ar: 1 },
  { id: 'rounded', label: 'Rounded', group: 'basic', ar: 1 },
  { id: 'circle', label: 'Circle', group: 'basic', ar: 1 },
  { id: 'pill', label: 'Pill', group: 'basic', ar: 2.2 },
  { id: 'triangle', label: 'Triangle', group: 'basic', ar: 1.1 },
  { id: 'diamond', label: 'Diamond', group: 'basic', ar: 1 },
  { id: 'hexagon', label: 'Hexagon', group: 'basic', ar: 1.12 },
  { id: 'star', label: 'Star', group: 'basic', ar: 1.05 },
  { id: 'burst', label: 'Burst', group: 'basic', ar: 1 },
  { id: 'heart', label: 'Heart', group: 'basic', ar: 1.1 },
  { id: 'arch', label: 'Arch', group: 'basic', ar: 0.78 },
  { id: 'blob', label: 'Pebble', group: 'basic', ar: 1.25 },
  { id: 'line', label: 'Line', group: 'lines', ar: 8 },
  { id: 'dashed', label: 'Dashed', group: 'lines', ar: 8 },
  { id: 'dotted', label: 'Dotted', group: 'lines', ar: 8 },
  { id: 'arrow', label: 'Arrow', group: 'lines', ar: 6 },
  { id: 'double', label: 'Both ways', group: 'lines', ar: 6 },
  { id: 'wave', label: 'Wave', group: 'lines', ar: 5 },
];
export const shapeOf = id => SHAPES.find(s => s.id === id) || SHAPES[0];
export const isLine = id => shapeOf(id).group === 'lines';

function shapePath(g, id, W, H, rad = 0.18) {
  const m = Math.min(W, H);
  switch (id) {
    case 'rect': rr(g, 0, 0, W, H, 0); break;
    case 'rounded': rr(g, 0, 0, W, H, m * Math.max(0.04, rad)); break;
    case 'pill': rr(g, 0, 0, W, H, m / 2); break;
    case 'circle': g.beginPath(); g.ellipse(W / 2, H / 2, W / 2, H / 2, 0, 0, TAU); break;
    case 'triangle': g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); break;
    case 'diamond': g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W, H / 2); g.lineTo(W / 2, H); g.lineTo(0, H / 2); g.closePath(); break;
    case 'hexagon': g.beginPath(); [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]].forEach(([x, y], i) => (i ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H))); g.closePath(); break;
    case 'star': g.save(); g.translate(W / 2, H * 0.54); g.scale(W / 2, H / 1.9); starPath(g, 0, 0, 5, 1, 0.45); g.restore(); break;
    case 'burst': g.save(); g.translate(W / 2, H / 2); g.scale(W / 2, H / 2); starPath(g, 0, 0, 14, 1, 0.8); g.restore(); break;
    case 'heart': heartPath(g, 0, 0, W, H); break;
    case 'arch': archPath(g, 0, 0, W, H); break;
    case 'blob': {
      g.beginPath();
      const pts = [[0.5, 0.02], [0.9, 0.12], [0.99, 0.55], [0.74, 0.96], [0.3, 0.97], [0.03, 0.66], [0.1, 0.2]].map(([x, y]) => [x * W, y * H]);
      const n = pts.length, mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let p = mid(pts[n - 1], pts[0]); g.moveTo(p[0], p[1]);
      for (let i = 0; i < n; i++) { const q = mid(pts[i], pts[(i + 1) % n]); g.quadraticCurveTo(pts[i][0], pts[i][1], q[0], q[1]); }
      g.closePath(); break;
    }
    default: rr(g, 0, 0, W, H, 0);
  }
}
export function drawShape(g, e, W, H, k) {
  const id = e.shape, col = e.fill || '#111111';
  if (isLine(id)) {
    const lw = Math.max(1, (e.sw ?? 0.008) * k), y = H / 2, x0 = lw, x1 = W - lw;
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = lw; g.lineCap = 'round'; g.lineJoin = 'round';
    const head = Math.min(W * 0.3, lw * 3.2 + H * 0.25);
    g.beginPath();
    if (id === 'dashed') g.setLineDash([lw * 3, lw * 2.2]);
    if (id === 'dotted') g.setLineDash([0.01, lw * 2.2]);
    if (id === 'wave') {
      const amp = Math.min(H * 0.32, W * 0.08), waves = 3;
      for (let i = 0; i <= 60; i++) { const t = i / 60, x = x0 + (x1 - x0) * t, yy = y + Math.sin(t * TAU * waves) * amp; i ? g.lineTo(x, yy) : g.moveTo(x, yy); }
    } else {
      const a = id === 'double' ? x0 + head * 0.6 : x0, b = id === 'arrow' || id === 'double' ? x1 - head * 0.6 : x1;
      g.moveTo(a, y); g.lineTo(b, y);
    }
    g.stroke(); g.setLineDash([]);
    const tip = (x, dir) => { g.beginPath(); g.moveTo(x, y); g.lineTo(x - dir * head, y - head * 0.62); g.lineTo(x - dir * head, y + head * 0.62); g.closePath(); g.fill(); };
    if (id === 'arrow' || id === 'double') tip(x1, 1);
    if (id === 'double') tip(x0, -1);
    return;
  }
  if (e.line) {
    const lw = Math.max(1, (e.sw ?? 0.012) * k);
    g.save(); g.translate(lw / 2, lw / 2); shapePath(g, id, W - lw, H - lw, e.rad ?? 0.18); g.restore();
    g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke();
  } else { shapePath(g, id, W, H, e.rad ?? 0.18); g.fillStyle = col; g.fill(); }
}

// ============================================================================================ stickers
// A die-cut look for the solid ones: a white rim and a soft shadow, as a vinyl sticker sits on paper.
function dieCut(g, W, H, path, fill, rim = 0.07) {
  const m = Math.min(W, H), r = m * rim;
  g.save();
  g.shadowColor = 'rgba(0,0,0,.22)'; g.shadowBlur = m * 0.06; g.shadowOffsetY = m * 0.025;
  path(); g.lineJoin = 'round'; g.lineWidth = r * 2; g.strokeStyle = '#fffdf8'; g.stroke(); g.fillStyle = '#fffdf8'; g.fill();
  g.restore();
  path(); g.fillStyle = fill; g.fill();
}
function tape(g, W, H, col, pattern) {
  const z = H * 0.16, n = 7;
  const path = () => {
    g.beginPath(); g.moveTo(0, 0);
    for (let i = 1; i <= n; i++) g.lineTo(i % 2 ? z : 0, (H * i) / n);
    for (let i = n - 1; i >= 0; i--) g.lineTo(i % 2 ? W - z : W, (H * i) / n);
    g.lineTo(W, 0); g.closePath();
  };
  g.save(); g.shadowColor = 'rgba(0,0,0,.12)'; g.shadowBlur = H * 0.12; g.shadowOffsetY = H * 0.04;
  path(); g.fillStyle = col; g.fill(); g.restore();
  g.save(); path(); g.clip();
  if (pattern === 'grid') { g.strokeStyle = 'rgba(120,96,60,.28)'; g.lineWidth = Math.max(1, H * 0.03); for (let x = H * 0.25; x < W; x += H * 0.25) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); } for (let y = H * 0.25; y < H; y += H * 0.25) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } }
  if (pattern === 'dots') { g.fillStyle = 'rgba(242,162,58,.85)'; for (let x = H * 0.3; x < W; x += H * 0.42) for (let y = H * 0.25, j = 0; y < H; y += H * 0.42, j++) { g.beginPath(); g.arc(x + (j % 2) * H * 0.21, y, H * 0.07, 0, TAU); g.fill(); } }
  if (pattern === 'stripe') { g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = H * 0.12; for (let x = -H; x < W + H; x += H * 0.5) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.stroke(); } }
  // the sheen across the middle of cellophane
  const sh = g.createLinearGradient(0, 0, 0, H); sh.addColorStop(0, 'rgba(255,255,255,.18)'); sh.addColorStop(0.5, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(0,0,0,.04)');
  g.fillStyle = sh; g.fillRect(0, 0, W, H);
  g.restore();
}
function label(g, W, H, { bg, fg, text, font, rad = 0.2, border = null, rim = true, track = 0.12 }) {
  const path = () => rr(g, 0, 0, W, H, H * rad);
  if (rim) dieCut(g, W, H, path, bg, 0.09); else { path(); g.fillStyle = bg; g.fill(); }
  if (border) { g.save(); rr(g, H * 0.12, H * 0.12, W - H * 0.24, H - H * 0.24, H * rad * 0.7); g.strokeStyle = border; g.lineWidth = Math.max(1, H * 0.04); g.stroke(); g.restore(); }
  text1(g, text, W / 2, H / 2, font(H), fg, track * H * 0.5, W * 0.84);
}
function text1(g, s, x, y, font, col, track = 0, maxW = Infinity) {
  g.save(); g.font = font; g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = track.toFixed(2) + 'px';
  const w = g.measureText(s).width; if (w > maxW) { g.translate(x, y); g.scale(maxW / w, 1); x = 0; y = 0; }
  g.fillText(s, x + (('letterSpacing' in g) ? track / 2 : 0), y); g.restore();
}
function doodle(g, pts, W, H, col, lw) {
  g.beginPath(); g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round'; g.lineJoin = 'round';
  const P = pts.map(([x, y]) => [x * W, y * H]);
  g.moveTo(P[0][0], P[0][1]);
  for (let i = 1; i < P.length - 1; i++) { const mx = (P[i][0] + P[i + 1][0]) / 2, my = (P[i][1] + P[i + 1][1]) / 2; g.quadraticCurveTo(P[i][0], P[i][1], mx, my); }
  const L = P[P.length - 1]; g.lineTo(L[0], L[1]); g.stroke();
}

const CLASSIC = [
  { id: 'tape-cream', name: 'Tape', tags: 'tape washi masking cream', ar: 3.4, draw: (g, W, H) => tape(g, W, H, 'rgba(236,224,196,.86)') },
  { id: 'tape-rose', name: 'Rose tape', tags: 'tape washi pink rose', ar: 3.4, draw: (g, W, H) => tape(g, W, H, 'rgba(234,176,168,.84)') },
  { id: 'tape-sky', name: 'Sky tape', tags: 'tape washi blue sky', ar: 3.4, draw: (g, W, H) => tape(g, W, H, 'rgba(166,198,222,.84)') },
  { id: 'tape-grid', name: 'Grid tape', tags: 'tape washi grid paper', ar: 3.4, draw: (g, W, H) => tape(g, W, H, 'rgba(240,233,214,.9)', 'grid') },
  { id: 'tape-dots', name: 'Dot tape', tags: 'tape washi dots amber', ar: 3.4, draw: (g, W, H) => tape(g, W, H, 'rgba(246,240,226,.9)', 'dots') },
  { id: 'tape-stripe', name: 'Stripe tape', tags: 'tape washi stripe sage green', ar: 3.4, draw: (g, W, H) => tape(g, W, H, 'rgba(150,170,140,.86)', 'stripe') },
  { id: 'star', name: 'Star', tags: 'star gold shape', ar: 1, draw: (g, W, H) => dieCut(g, W, H, () => { const m = Math.min(W, H); starPath(g, W / 2, H * 0.53, 5, m * 0.43, m * 0.19); }, '#f2b23a') },
  { id: 'sparkle', name: 'Sparkle', tags: 'sparkle shine twinkle star', ar: 1, draw: (g, W, H) => dieCut(g, W, H, () => { const m = Math.min(W, H); starPath(g, W / 2, H / 2, 4, m * 0.44, m * 0.11, 0); }, '#f7d774') },
  { id: 'heart', name: 'Heart', tags: 'heart love red', ar: 1.08, draw: (g, W, H) => dieCut(g, W, H, () => heartPath(g, W * 0.08, H * 0.1, W * 0.84, H * 0.8), '#e5484d') },
  { id: 'sun', name: 'Sun', tags: 'sun summer amber weather', ar: 1, draw: (g, W, H) => {
    const m = Math.min(W, H);
    dieCut(g, W, H, () => starPath(g, W / 2, H / 2, 12, m * 0.45, m * 0.33, 0), '#f2a23a');
    g.beginPath(); g.arc(W / 2, H / 2, m * 0.25, 0, TAU); g.fillStyle = '#f7c25c'; g.fill();
  } },
  { id: 'moon', name: 'Moon', tags: 'moon night crescent sky', ar: 1, draw: (g, W, H) => {
    const m = Math.min(W, H), cx = W / 2, cy = H / 2, r = m * 0.4;
    dieCut(g, W, H, () => { g.beginPath(); g.arc(cx, cy, r, 0.5, TAU - 0.5, false); g.arc(cx + r * 0.42, cy - r * 0.16, r * 0.78, TAU - 0.95, 0.95, true); g.closePath(); }, '#efe6cf');
  } },
  { id: 'smile', name: 'Smile', tags: 'smile happy face', ar: 1, draw: (g, W, H) => {
    const m = Math.min(W, H), cx = W / 2, cy = H / 2;
    dieCut(g, W, H, () => { g.beginPath(); g.arc(cx, cy, m * 0.42, 0, TAU); }, '#f6cf3e');
    g.fillStyle = '#2a2116'; [[-0.13, -0.08], [0.13, -0.08]].forEach(([dx, dy]) => { g.beginPath(); g.ellipse(cx + dx * m, cy + dy * m, m * 0.035, m * 0.06, 0, 0, TAU); g.fill(); });
    g.beginPath(); g.arc(cx, cy + m * 0.02, m * 0.2, 0.2 * Math.PI, 0.8 * Math.PI); g.strokeStyle = '#2a2116'; g.lineWidth = m * 0.045; g.lineCap = 'round'; g.stroke();
  } },
  { id: 'flower', name: 'Flower', tags: 'flower daisy spring', ar: 1, draw: (g, W, H) => {
    const m = Math.min(W, H), cx = W / 2, cy = H / 2;
    dieCut(g, W, H, () => { g.beginPath(); for (let i = 0; i < 6; i++) { const a = (i * TAU) / 6; g.moveTo(cx, cy); g.ellipse(cx + Math.cos(a) * m * 0.22, cy + Math.sin(a) * m * 0.22, m * 0.2, m * 0.13, a, 0, TAU); } }, '#f4efe6');
    g.beginPath(); g.arc(cx, cy, m * 0.11, 0, TAU); g.fillStyle = '#f2a23a'; g.fill();
  } },
  { id: 'label-film', name: 'Film', tags: 'label film word', ar: 2.4, draw: (g, W, H) => label(g, W, H, { bg: '#151515', fg: '#f5f3ef', text: 'FILM', font: h => `800 ${h * 0.46}px ${SANS}`, track: 0.3 }) },
  { id: 'label-new', name: 'New', tags: 'label new word red', ar: 2.2, draw: (g, W, H) => label(g, W, H, { bg: '#e5484d', fg: '#fff', text: 'NEW', font: h => `800 ${h * 0.48}px ${ROUND}`, rad: 0.5, track: 0.2 }) },
  { id: 'label-roll', name: 'Roll Nº', tags: 'label roll number film', ar: 2.8, draw: (g, W, H) => label(g, W, H, { bg: '#f1e9d6', fg: '#3b2f22', text: 'ROLL Nº 01', font: h => `600 ${h * 0.34}px ${SERIF}`, border: 'rgba(59,47,34,.45)', rad: 0.12, track: 0.16 }) },
  { id: 'label-35', name: '35mm', tags: 'label 35mm film', ar: 2.4, draw: (g, W, H) => label(g, W, H, { bg: '#f2a23a', fg: '#1a1206', text: '35MM', font: h => `800 ${h * 0.46}px ${SANS}`, rad: 0.16, track: 0.14 }) },
  { id: 'label-hello', name: 'Hello', tags: 'label hello hi word', ar: 2.6, draw: (g, W, H) => label(g, W, H, { bg: '#f4efe6', fg: '#c4622d', text: 'hello', font: h => `italic 600 ${h * 0.56}px ${SERIF}`, rad: 0.5, track: 0 }) },
  { id: 'stamp-dev', name: 'Developed', tags: 'stamp developed ink red', ar: 3, draw: (g, W, H) => {
    g.save(); g.translate(W / 2, H / 2); g.rotate(-0.06);
    const w = W * 0.92, h = H * 0.7; rr(g, -w / 2, -h / 2, w, h, h * 0.12); g.strokeStyle = 'rgba(200,52,44,.88)'; g.lineWidth = Math.max(1.5, H * 0.07); g.stroke();
    text1(g, 'DEVELOPED', 0, H * 0.02, `800 ${H * 0.34}px ${SANS}`, 'rgba(200,52,44,.88)', H * 0.08, w * 0.86);
    g.restore();
  } },
  { id: 'badge-pardus', name: 'Pardus badge', tags: 'badge pardus stamp circle lab', ar: 1, draw: (g, W, H) => {
    const m = Math.min(W, H), cx = W / 2, cy = H / 2;
    dieCut(g, W, H, () => { g.beginPath(); g.arc(cx, cy, m * 0.44, 0, TAU); }, '#151515');
    g.beginPath(); g.arc(cx, cy, m * 0.36, 0, TAU); g.strokeStyle = '#f2a23a'; g.lineWidth = m * 0.018; g.stroke();
    text1(g, 'PARDUS', cx, cy - m * 0.035, `800 ${m * 0.12}px ${SANS}`, '#f5f3ef', m * 0.03, m * 0.6);
    text1(g, 'FILM LAB', cx, cy + m * 0.1, `600 ${m * 0.065}px ${SANS}`, '#f2a23a', m * 0.03, m * 0.5);
  } },
  { id: 'filmstrip', name: 'Film strip', tags: 'film strip negative frames', ar: 3, draw: (g, W, H) => {
    g.save(); g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = H * 0.1; g.shadowOffsetY = H * 0.04;
    g.fillStyle = '#1b1612'; g.fillRect(0, 0, W, H); g.restore();
    const band = H * 0.17, hole = band * 0.5;
    g.fillStyle = '#f0e7d4';
    for (let x = hole * 0.8; x < W - hole; x += hole * 1.9) { rr(g, x, (band - hole) / 2, hole, hole, hole * 0.2); g.fill(); rr(g, x, H - band + (band - hole) / 2, hole, hole, hole * 0.2); g.fill(); }
    const fw = (W - H * 0.3) / 2;
    ['#7a4a26', '#4f5f58'].forEach((c, i) => { const x = H * 0.1 + i * (fw + H * 0.1); const gr = g.createLinearGradient(x, 0, x + fw, H); gr.addColorStop(0, c); gr.addColorStop(1, '#2a1d14'); g.fillStyle = gr; g.fillRect(x, band * 1.15, fw, H - band * 2.3); });
  } },
  { id: 'note', name: 'Note', tags: 'note sticky paper yellow', ar: 1, draw: (g, W, H) => {
    g.save(); g.shadowColor = 'rgba(0,0,0,.22)'; g.shadowBlur = W * 0.06; g.shadowOffsetY = W * 0.03;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, H * 0.84); g.lineTo(W * 0.84, H); g.lineTo(0, H); g.closePath(); g.fillStyle = '#f6e27a'; g.fill(); g.restore();
    g.beginPath(); g.moveTo(W, H * 0.84); g.lineTo(W * 0.86, H * 0.86); g.lineTo(W * 0.84, H); g.closePath(); g.fillStyle = '#e0c95c'; g.fill();
    g.fillStyle = 'rgba(0,0,0,.05)'; g.fillRect(0, 0, W, H * 0.12);
  } },
  { id: 'ticket', name: 'Ticket', tags: 'ticket admit stub cinema', ar: 2.4, draw: (g, W, H) => {
    const r = H * 0.16;
    const path = () => { g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, H / 2 - r); g.arc(W, H / 2, r, -Math.PI / 2, Math.PI / 2, true); g.lineTo(W, H); g.lineTo(0, H); g.lineTo(0, H / 2 + r); g.arc(0, H / 2, r, Math.PI / 2, -Math.PI / 2, true); g.closePath(); };
    g.save(); g.shadowColor = 'rgba(0,0,0,.2)'; g.shadowBlur = H * 0.1; g.shadowOffsetY = H * 0.04; path(); g.fillStyle = '#efe3c8'; g.fill(); g.restore();
    g.setLineDash([H * 0.05, H * 0.05]); g.beginPath(); g.moveTo(W * 0.72, H * 0.1); g.lineTo(W * 0.72, H * 0.9); g.strokeStyle = 'rgba(80,60,40,.45)'; g.lineWidth = Math.max(1, H * 0.025); g.stroke(); g.setLineDash([]);
    text1(g, 'ADMIT ONE', W * 0.37, H / 2, `800 ${H * 0.2}px ${SANS}`, '#8a3b22', H * 0.04, W * 0.56);
    text1(g, 'Nº 24', W * 0.86, H / 2, `600 ${H * 0.16}px ${MONO}`, '#8a3b22', 0, W * 0.2);
  } },
  { id: 'clip', name: 'Paper clip', tags: 'paper clip office', ar: 0.42, draw: (g, W, H) => {
    const lw = W * 0.09; g.strokeStyle = '#9a9aa0'; g.lineWidth = lw; g.lineCap = 'round';
    const x0 = W * 0.2, x1 = W * 0.8, xm = W * 0.5;
    g.beginPath(); g.moveTo(xm, H * 0.3); g.lineTo(xm, H * 0.82); g.arc((xm + x1) / 2 - W * 0.0, H * 0.82, (x1 - xm) / 2, Math.PI, 0, true); g.lineTo(x1, H * 0.2); g.arc((x0 + x1) / 2, H * 0.2, (x1 - x0) / 2, 0, Math.PI, true); g.lineTo(x0, H * 0.75); g.stroke();
  } },
  { id: 'arrow-doodle', name: 'Arrow doodle', tags: 'arrow doodle hand drawn pointer', ar: 1.6, draw: (g, W, H) => {
    const lw = Math.min(W, H) * 0.07;
    doodle(g, [[0.06, 0.8], [0.22, 0.42], [0.5, 0.26], [0.78, 0.34], [0.9, 0.5]], W, H, '#1c1c1e', lw);
    doodle(g, [[0.7, 0.58], [0.9, 0.5], [0.86, 0.28]], W, H, '#1c1c1e', lw);
  } },
  { id: 'circle-doodle', name: 'Circle doodle', tags: 'circle doodle highlight hand drawn', ar: 1.5, draw: (g, W, H) => {
    const pts = []; for (let i = 0; i <= 44; i++) { const t = i / 40, a = -0.4 + t * TAU, r = 1 + 0.06 * Math.sin(t * 7); pts.push([0.5 + Math.cos(a) * 0.44 * r, 0.5 + Math.sin(a) * 0.42 * r * (1 - 0.06 * t)]); }
    doodle(g, pts, W, H, '#e5484d', Math.min(W, H) * 0.05);
  } },
  { id: 'underline', name: 'Underline', tags: 'underline squiggle doodle', ar: 5, draw: (g, W, H) => {
    const pts = []; for (let i = 0; i <= 30; i++) { const t = i / 30; pts.push([0.04 + t * 0.92, 0.5 + Math.sin(t * Math.PI * 5) * 0.22]); }
    doodle(g, pts, W, H, '#f2a23a', H * 0.18);
  } },
];
// The library (stickers.js) first, then the original die-cut set as "Classic".
// Classic pieces the library now does better are retired from the picker, but still draw in saved projects.
const RETIRED = new Set(['tape-cream', 'tape-rose', 'tape-sky', 'tape-grid', 'tape-dots', 'tape-stripe', 'filmstrip', 'note', 'ticket', 'arrow-doodle', 'circle-doodle', 'underline',
  // drawn flowers that now have a real photograph beside them
  'bt-sunflower', 'bt-rose', 'bt-cosmos', 'bt-tulip', 'bt-leaf']);
const ALL = [...LIBRARY, ...CLASSIC.map(s => ({ ...s, cat: 'classic' }))];
export const STICKERS = ALL.filter(s => !RETIRED.has(s.id));
const BY_ID = new Map(ALL.map(s => [s.id, s]));
export const stickerOf = id => BY_ID.get(id) || STICKERS[0];
/** A sticker layer: rendered once at its on-screen resolution, with its photo-style adjustments, then cached. */
export function drawSticker(g, e, W, H) { paintSticker(g, stickerOf(e.st), W, H, e.adj); }

// ============================================================================================ widgets
// Small pieces of information set like type: the date as a film camera prints it, a calendar leaf, the time.
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const WIDGETS = [
  { id: 'stamp', name: 'Date stamp', ar: 3.6, color: '#ff8a2a' },
  { id: 'calendar', name: 'Calendar', ar: 0.86, color: '#e5484d' },
  { id: 'date', name: 'Date', ar: 4.2, color: '#1c1c1e' },
  { id: 'time', name: 'Time', ar: 2.6, color: '#1c1c1e' },
  { id: 'weekday', name: 'Weekday', ar: 3.2, color: '#1c1c1e' },
  { id: 'edge', name: 'Film edge', ar: 9, color: '#f2a23a' },
];
export const widgetOf = id => WIDGETS.find(w => w.id === id) || WIDGETS[0];
export function drawWidget(g, e, W, H) {
  const d = new Date(e.ts || Date.now()), col = e.color || widgetOf(e.wk).color;
  const p2 = n => String(n).padStart(2, '0');
  switch (e.wk) {
    case 'stamp': {          // the orange imprint a point-and-shoot burns into the corner of the frame
      const s = `'${p2(d.getFullYear() % 100)} ${p2(d.getMonth() + 1)} ${p2(d.getDate())}`;
      g.save(); g.shadowColor = col; g.shadowBlur = H * 0.35;
      text1(g, s, W / 2, H / 2, `700 ${H * 0.72}px ${MONO}`, col, H * 0.04, W * 0.96);
      g.restore(); text1(g, s, W / 2, H / 2, `700 ${H * 0.72}px ${MONO}`, col, H * 0.04, W * 0.96);
      break;
    }
    case 'calendar': {
      g.save(); g.shadowColor = 'rgba(0,0,0,.2)'; g.shadowBlur = W * 0.08; g.shadowOffsetY = W * 0.03;
      rr(g, 0, 0, W, H, W * 0.14); g.fillStyle = '#fffdf8'; g.fill(); g.restore();
      g.save(); rr(g, 0, 0, W, H, W * 0.14); g.clip(); g.fillStyle = col; g.fillRect(0, 0, W, H * 0.27); g.restore();
      text1(g, MONTHS[d.getMonth()], W / 2, H * 0.14, `700 ${H * 0.15}px ${SANS}`, '#fff', H * 0.03, W * 0.8);
      text1(g, String(d.getDate()), W / 2, H * 0.62, `300 ${H * 0.5}px ${SANS}`, '#1c1c1e', 0, W * 0.86);
      break;
    }
    case 'date': {
      const s = d.toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });
      text1(g, s, W / 2, H / 2, `500 ${H * 0.56}px ${SERIF}`, col, 0, W * 0.98); break;
    }
    case 'time': {
      const s = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      text1(g, s, W / 2, H / 2, `200 ${H * 0.76}px ${SANS}`, col, -H * 0.02, W * 0.98); break;
    }
    case 'weekday': {
      const s = d.toLocaleDateString([], { weekday: 'long' });
      text1(g, s, W / 2, H / 2, `italic 400 ${H * 0.66}px ${SERIF}`, col, 0, W * 0.98); break;
    }
    case 'edge': {          // the edge print of a negative: stock, frame numbers, arrows
      const n = (d.getDate() % 36) || 24;
      text1(g, `PARDUS 400    ▸ ${n}    ${n}A    ▸ ${n + 1}`, W / 2, H / 2, `600 ${H * 0.62}px ${MONO}`, col, H * 0.12, W * 0.98); break;
    }
  }
}

// ============================================================================================ drawing
// e.strokes: [{ c: colour, wd: width in canvas units, pts: [x, y, x, y, …] in 0..1 of the box }]
export function drawStrokes(g, e, W, H, k) {
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const s of e.strokes || []) {
    const p = s.pts; if (p.length < 2) continue;
    g.strokeStyle = s.c; g.lineWidth = Math.max(1, s.wd * k); g.beginPath();
    g.moveTo(p[0] * W, p[1] * H);
    if (p.length === 2) g.lineTo(p[0] * W + 0.01, p[1] * H);
    for (let i = 2; i < p.length - 2; i += 2) { const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2; g.quadraticCurveTo(p[i] * W, p[i + 1] * H, mx * W, my * H); }
    if (p.length > 2) g.lineTo(p[p.length - 2] * W, p[p.length - 1] * H);
    g.stroke();
  }
}

/** Paint a small preview of a layer into a canvas element already in the page (for the sheets). */
export function paintThumb(c, fn, ar) {
  const dpr = Math.min(3, devicePixelRatio || 1), bw = c.clientWidth || 64, bh = c.clientHeight || 64;
  c.width = Math.round(bw * dpr); c.height = Math.round(bh * dpr);
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, bw, bh);
  const pad = 0.14, aw = bw * (1 - 2 * pad), ah = bh * (1 - 2 * pad);
  let w = aw, h = w / ar; if (h > ah) { h = ah; w = h * ar; }
  g.translate((bw - w) / 2, (bh - h) / 2); fn(g, w, h, Math.max(bw, bh) * 1.6);
}
