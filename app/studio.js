// Projects: Pardus's canvas for posts and stories, working the way Scrl does. Pick a canvas, get blank pages, then
// add layers: photos, text, stickers, shapes and lines, frames, grids, drawings and widgets. A post's pages sit side
// by side, so anything can cross a seam and the carousel swipes as one picture; a Story is a single 9:16 page.
// One project is a document in canvas units, where 1 = a page's width:
//   doc = { v, aspect, slides: n, bg, margin, gap, radius, layouts: [id per page], els: [...], filter? }
//   grid cell: { id, k: 'cell', x, y, w, h, ph: { pid, z, cx, cy } | null }
//   photo:     { id, k: 'img', x, y, w, h, rot, ph | null, fr: frame style, shadow }          x, y = top left
//   text:      { id, k: 'text', x, y, rot, text, font, size, color, align, hl }               x, y = centre
//   shape:     { id, k: 'shape', x, y, w, h, rot, shape, fill, line, sw, rad }
//   sticker:   { id, k: 'sticker', x, y, w, h, rot, st }
//   widget:    { id, k: 'widget', x, y, w, h, rot, wk, ts, color }
//   drawing:   { id, k: 'draw', x, y, w, h, rot, strokes: [{ c, wd, pts }] }
// Any layer may also carry op (opacity), hidden and flip. A photo's crop is a zoom (1 = just covers its frame) and
// the image point (cx, cy) that sits at the frame's centre.
import { photos, posts, blobURL } from './store.js';
import { thumbBlob, toBlob } from './film.js';
import { needsRender, finalBlob, renderRecord } from './pipeline.js';
import { LOOKS, lookById, analyse, suggest } from './looks.js';
import { loadPublished } from './camera.js';
import { native, nativeCall, haptic, toast, actionSheet, saveToPhotos, saveVideoToPhotos, fileName, esc, sleep, when, sheetGestures, edgeSwipe } from './ui.js';
import { SHAPES, shapeOf, isLine, drawShape, STICKERS, STICKER_CATS, STICKER_ADJUST, hasAdjust, stickerReady, preloadStickers, stickerOf, drawSticker, WIDGETS, widgetOf, drawWidget, drawStrokes, paintThumb } from './layers.js';

const ic = (id, cls = 'i') => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const uid = () => Math.random().toString(36).slice(2, 10);
const EPS = 1e-4;
const OUT_W = 1080, MAX_SLIDES = 10, EDIT_LONG = 1800, HEAD = 34;

// height of a page, per unit of width
const ASPECTS = [['1:1', 1, 'Square'], ['4:5', 5 / 4, 'Portrait'], ['3:4', 4 / 3, 'Portrait'], ['9:16', 16 / 9, 'Story'], ['16:9', 9 / 16, 'Wide']];
const SIZES = [['4:5', 'Portrait'], ['3:4', 'Portrait'], ['9:16', 'Story'], ['1:1', 'Square']];
const hOf = d => (ASPECTS.find(a => a[0] === d.aspect) || ASPECTS[1])[1];
const isStory = d => d.aspect === '9:16';
const sizeName = a => (a === '9:16' ? 'Story' : a === '1:1' ? 'Square' : a === '16:9' ? 'Wide' : `Portrait ${a}`);

const SANS = '-apple-system, "SF Pro Display", system-ui, "Segoe UI", "Helvetica Neue", sans-serif';
const SERIF = 'ui-serif, "New York", "Iowan Old Style", Georgia, "Times New Roman", serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const ROUND = 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif';
const FONTS = {
  modern: { label: 'Modern', font: px => `600 ${px}px ${SANS}`, track: -0.02 },
  classic: { label: 'Classic', font: px => `400 ${px}px ${SERIF}`, track: 0 },
  italic: { label: 'Italic', font: px => `italic 400 ${px}px ${SERIF}`, track: 0 },
  mono: { label: 'Mono', font: px => `500 ${px}px ${MONO}`, track: -0.01 },
  rounded: { label: 'Rounded', font: px => `700 ${px}px ${ROUND}`, track: 0 },
  spaced: { label: 'Spaced', font: px => `500 ${px}px ${SANS}`, track: 0.24, upper: true },
  light: { label: 'Light', font: px => `200 ${px}px ${SANS}`, track: -0.01 },
};
const fontOf = e => FONTS[e.font] || FONTS.modern;
const COLORS = [['#000000', 'Black'], ['#ffffff', 'White'], ['#f3eee4', 'Paper'], ['#d9cbb3', 'Sand'], ['#f2a23a', 'Amber'], ['#e5484d', 'Red'], ['#c4622d', 'Film base'], ['#7c8a72', 'Sage'], ['#3e7bfa', 'Blue'], ['#2e3946', 'Slate'], ['#1c1c1e', 'Charcoal']];
const isDark = hex => { const n = parseInt(String(hex).slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) < 140; };
const inkFor = d => (isDark(d.bg) ? '#f5f3ef' : '#1c1c1e');

// photo frames: the box is the whole frame; the picture sits in its window
const FRAMES = [['none', 'None', 0.8], ['border', 'Border', 0.8], ['polaroid', 'Instant', 0.83], ['film', 'Film', 1.42], ['round', 'Rounded', 0.8], ['circle', 'Circle', 1], ['arch', 'Arch', 0.76]];

// Layouts: grid cells in page units for a page of height H, over `span` pages.
const LAYOUTS = [
  { id: 'blank', label: 'None', span: 1, cells: () => [] },
  { id: 'full', label: 'Single', span: 1, cells: H => [[0, 0, 1, H]] },
  { id: 'inset', label: 'Inset', span: 1, cells: H => [[0.1, 0.1, 0.8, H - 0.2]] },
  { id: 'halves', label: 'Halves', span: 1, cells: H => [[0, 0, 0.5, H], [0.5, 0, 0.5, H]] },
  { id: 'stack', label: 'Stack', span: 1, cells: H => [[0, 0, 1, H / 2], [0, H / 2, 1, H / 2]] },
  { id: 'thirds', label: 'Thirds', span: 1, cells: H => [0, 1, 2].map(i => [i / 3, 0, 1 / 3, H]) },
  { id: 'rows', label: 'Rows', span: 1, cells: H => [0, 1, 2].map(i => [0, (i * H) / 3, 1, H / 3]) },
  { id: 'feature', label: 'Feature', span: 1, cells: H => [[0, 0, 0.62, H], [0.62, 0, 0.38, H / 2], [0.62, H / 2, 0.38, H / 2]] },
  { id: 'grid', label: 'Four', span: 1, cells: H => [[0, 0, 0.5, H / 2], [0.5, 0, 0.5, H / 2], [0, H / 2, 0.5, H / 2], [0.5, H / 2, 0.5, H / 2]] },
  { id: 'six', label: 'Six', span: 1, cells: H => [0, 1, 2, 3, 4, 5].map(i => [(i % 2) / 2, (Math.floor(i / 2) * H) / 3, 0.5, H / 3]) },
  { id: 'pano2', label: 'Panorama', span: 2, cells: H => [[0, 0, 2, H]] },
  { id: 'pano3', label: 'Wide', span: 3, cells: H => [[0, 0, 3, H]] },
  { id: 'band', label: 'Band', span: 2, cells: H => [[0, H * 0.2, 2, H * 0.6]] },
  { id: 'bridge', label: 'Bridge', span: 2, cells: H => [[0, 0, 2 / 3, H], [2 / 3, 0, 2 / 3, H], [4 / 3, 0, 2 / 3, H]] },
  { id: 'panoplus', label: 'Pano + 2', span: 2, cells: H => [[0, 0, 2, H * 0.6], [0, H * 0.6, 1, H * 0.4], [1, H * 0.6, 1, H * 0.4]] },
];
const layoutOf = id => LAYOUTS.find(l => l.id === id);

// ======================================================================================== document operations
const center = e => (e.k === 'text' ? { x: e.x, y: e.y } : { x: e.x + e.w / 2, y: e.y + e.h / 2 });
const pidsOf = d => [...new Set(d.els.filter(e => e.ph).map(e => e.ph.pid))];
const isEmptyDoc = d => !d.els.some(e => (e.k === 'cell' ? !!e.ph : e.k === 'text' ? !!e.text.trim() : true));
const within = (e, s) => (e.k === 'cell' ? e.x >= s - EPS && e.x + e.w <= s + 1 + EPS : center(e).x >= s && center(e).x < s + 1);

function blankDoc(aspect = '4:5', slides = 1) {
  return { v: 2, aspect, slides, bg: '#ffffff', margin: 0, gap: 0.012, radius: 0, layouts: Array(slides).fill('blank'), els: [] };
}

/** The frame a cell actually occupies: outer edges (page edges) get the border, inner edges half the spacing. */
function cellBox(d, e) {
  const H = hOf(d), m = d.margin, g = d.gap / 2;
  const onSeam = x => Math.abs(x - Math.round(x)) < EPS;
  const l = onSeam(e.x) ? m : g, r = onSeam(e.x + e.w) ? m : g;
  const t = e.y < EPS ? m : g, b = e.y + e.h > H - EPS ? m : g;
  return { x: e.x + l, y: e.y + t, w: Math.max(0.01, e.w - l - r), h: Math.max(0.01, e.h - t - b) };
}
const boxOf = (d, e) => (e.k === 'cell' ? cellBox(d, e) : e.k === 'text' ? textBox(e) : { x: e.x, y: e.y, w: e.w, h: e.h });
/** The axis-aligned bounds of a layer as it is drawn, rotation included. */
function aabb(d, e) {
  const b = boxOf(d, e); if (e.k === 'cell' || !e.rot) return b;
  const c = center(e), a = e.rot, cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
  const w = b.w * cs + b.h * sn, h = b.w * sn + b.h * cs;
  return { x: c.x - w / 2, y: c.y - h / 2, w, h };
}

/** Replace the grid cells on pages [s, s + span) with a layout, carrying their photos across in reading order. */
function applyLayout(d, id, s, { keepCrop = false } = {}) {
  const L = layoutOf(id) || LAYOUTS[1], H = hOf(d);
  if (s + L.span > d.slides) d.slides = Math.min(MAX_SLIDES, s + L.span);
  if (s + L.span > d.slides) s = Math.max(0, d.slides - L.span);
  const lo = s, hi = s + L.span;
  const hit = e => e.k === 'cell' && e.x < hi - EPS && e.x + e.w > lo + EPS;
  const old = d.els.filter(hit).sort((a, b) => Math.floor(a.x + EPS) - Math.floor(b.x + EPS) || a.y - b.y || a.x - b.x);
  const orphaned = new Set();
  for (const e of old) for (let k = Math.floor(e.x + EPS); k < Math.ceil(e.x + e.w - EPS); k++) if (k < lo || k >= hi) orphaned.add(k);
  const phs = old.map(e => e.ph).filter(Boolean);
  d.els = d.els.filter(e => !hit(e));
  const cells = L.cells(H).map(([x, y, w, h], i) => ({ id: uid(), k: 'cell', x: x + lo, y, w, h, ph: phs[i] ? (keepCrop ? { ...phs[i] } : { pid: phs[i].pid, z: 1, cx: 0.5, cy: 0.5 }) : null }));
  for (const k of orphaned) { cells.push({ id: uid(), k: 'cell', x: k, y: 0, w: 1, h: H, ph: null }); d.layouts[k] = 'full'; }
  d.els = [...cells, ...d.els];
  for (let i = lo; i < hi; i++) d.layouts[i] = L.span > 1 ? `${id}:${i - lo}` : id;
  d.layouts.length = d.slides;
  for (let i = 0; i < d.slides; i++) d.layouts[i] ||= 'blank';
  return lo;
}
function setAspect(d, aspect) {
  const H0 = hOf(d); d.aspect = aspect; const H1 = hOf(d), k = H1 / H0;
  for (const e of d.els) {
    if (e.k === 'cell') continue;
    if (e.k === 'text') e.y = clamp(e.y * k, 0, H1);
    else { const cy = e.y + e.h / 2; e.y = clamp(cy * k, 0, H1) - e.h / 2; }
  }
  for (let s = 0; s < d.slides; s++) {
    const id = d.layouts[s] || 'blank', [base, part] = id.split(':');
    if (part && part !== '0') continue;
    if (d.els.some(e => e.k === 'cell' && Math.floor(e.x + EPS) === s)) applyLayout(d, base, s, { keepCrop: true });
  }
}
function deleteSlide(d, s) {
  const f = x => (x <= s ? x : x >= s + 1 ? x - 1 : s);
  d.els = d.els.flatMap(e => {
    if (e.k === 'cell') { const a = f(e.x), b = f(e.x + e.w); return b - a < 0.02 ? [] : [{ ...e, x: a, w: b - a }]; }
    const c = center(e).x; if (c >= s && c < s + 1) return []; return c >= s + 1 ? [{ ...e, x: e.x - 1 }] : [e];
  });
  d.layouts.splice(s, 1); d.slides--;
}
function insertSlide(d, at, layout = null) {
  let covered = false;
  d.els = d.els.map(e => {
    if (e.k === 'cell') {
      if (e.x >= at - EPS) return { ...e, x: e.x + 1 };
      if (e.x + e.w > at + EPS) { covered = true; return { ...e, w: e.w + 1 }; }       // a panorama across the seam stretches over it
      return e;
    }
    return center(e).x >= at ? { ...e, x: e.x + 1 } : e;
  });
  d.layouts.splice(at, 0, covered ? d.layouts[at - 1] : 'blank'); d.slides++;
  if (!covered && layout) applyLayout(d, layout, at);
}
function duplicateSlide(d, s) {
  const copy = d.els.filter(e => within(e, s)).map(e => ({ ...JSON.parse(JSON.stringify(e)), id: uid(), x: e.x + 1 }));
  insertSlide(d, s + 1, null);
  d.els.push(...copy); d.layouts[s + 1] = d.layouts[s];
}
function moveSlide(d, s, dir) {
  const t = s + dir; if (t < 0 || t >= d.slides) return false;
  d.els = d.els.map(e => (within(e, s) ? { ...e, x: e.x + dir } : within(e, t) ? { ...e, x: e.x - dir } : e));
  [d.layouts[s], d.layouts[t]] = [d.layouts[t], d.layouts[s]];
  return true;
}
/** Put photos into empty grid cells from page `from` on, then onto new single-cell pages. Returns how many fit. */
function fillPhotos(d, pids, from = 0, cellId = null) {
  const empty = d.els.filter(e => e.k === 'cell' && !e.ph).sort((a, b) => Math.floor(a.x + EPS) - Math.floor(b.x + EPS) || a.y - b.y || a.x - b.x);
  const start = cellId ? empty.findIndex(e => e.id === cellId) : empty.findIndex(e => e.x + EPS >= from);
  const order = start > 0 ? [...empty.slice(start), ...empty.slice(0, start)] : empty;
  let i = 0;
  for (const c of order) { if (i >= pids.length) break; c.ph = { pid: pids[i++], z: 1, cx: 0.5, cy: 0.5 }; }
  while (i < pids.length && d.slides < MAX_SLIDES && !isStory(d)) {
    const s = d.slides; insertSlide(d, s, 'full');
    const c = d.els.find(e => e.k === 'cell' && Math.abs(e.x - s) < EPS && !e.ph); if (c) c.ph = { pid: pids[i++], z: 1, cx: 0.5, cy: 0.5 };
  }
  return i;
}

// ======================================================================================== drawing
const MC = document.createElement('canvas').getContext('2d');
const setTrack = (g, F, px) => { if ('letterSpacing' in g) g.letterSpacing = `${(F.track * px).toFixed(2)}px`; };
const TM = new Map();
/** Text block size in units: lines, their widths, block width and height. */
function textLayout(e) {
  const key = `${e.font}|${e.size}|${e.text}`; let L = TM.get(key); if (L) return L;
  const F = fontOf(e), ref = 200; MC.font = F.font(ref); setTrack(MC, F, ref);
  const lines = (F.upper ? e.text.toUpperCase() : e.text).split('\n');
  const ws = lines.map(l => MC.measureText(l).width / ref * e.size);
  const lh = e.size * 1.18;
  L = { lines, ws, w: Math.max(e.size * 0.6, ...ws), h: lines.length * lh, lh };
  if (TM.size > 300) TM.clear(); TM.set(key, L); return L;
}
function textBox(e) { const L = textLayout(e), p = e.hl ? e.size * 0.3 : 0; return { x: e.x - L.w / 2 - p, y: e.y - L.h / 2 - p * 0.6, w: L.w + p * 2, h: L.h + p * 1.2 }; }

function rr(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2)); g.beginPath();
  if (r <= 0) { g.rect(x, y, w, h); return; }
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
/** Where the image lands for a frame and crop: cover-scaled by z, (cx, cy) at the frame's centre, never leaving a gap. */
function placement(r, ph, iw, ih) {
  const s = Math.max(r.w / iw, r.h / ih) * (ph.z || 1), dw = iw * s, dh = ih * s;
  const dx = clamp(r.x + r.w / 2 - ph.cx * dw, r.x + r.w - dw, r.x), dy = clamp(r.y + r.h / 2 - ph.cy * dh, r.y + r.h - dh, r.y);
  return { dx, dy, dw, dh };
}
function clampCrop(ph, r, iw, ih) {
  ph.z = clamp(ph.z, 1, 8);
  const s = Math.max(r.w / iw, r.h / ih) * ph.z, dw = iw * s, dh = ih * s;
  ph.cx = clamp(ph.cx, r.w / 2 / dw, 1 - r.w / 2 / dw); ph.cy = clamp(ph.cy, r.h / 2 / dh, 1 - r.h / 2 / dh);
}
/** The picture's window inside a photo layer's frame, in the layer's own coordinates (centred on 0, 0). */
function innerRect(e) {
  const w = e.w, h = e.h, m = Math.min(w, h);
  switch (e.fr) {
    case 'border': { const p = m * 0.05; return { x: -w / 2 + p, y: -h / 2 + p, w: w - 2 * p, h: h - 2 * p }; }
    case 'polaroid': { const p = w * 0.06, pb = w * 0.21; return { x: -w / 2 + p, y: -h / 2 + p, w: w - 2 * p, h: Math.max(0.01, h - p - pb) }; }
    case 'film': { const bx = m * 0.035, by = m * 0.15; return w >= h ? { x: -w / 2 + bx, y: -h / 2 + by, w: w - 2 * bx, h: h - 2 * by } : { x: -w / 2 + by, y: -h / 2 + bx, w: w - 2 * by, h: h - 2 * bx }; }
    default: return { x: -w / 2, y: -h / 2, w, h };
  }
}
/** Change a photo's frame keeping the picture's own shape: the frame grows round it instead of cropping it. */
function setFrame(e, fr) {
  const r0 = innerRect(e), ia = r0.w / r0.h, cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  e.fr = fr;
  if (fr === 'circle') { const s = Math.sqrt(e.w * e.h); e.w = e.h = s; }
  else {
    let lo = e.w * 0.1, hi = e.w * 10;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2, r = innerRect({ ...e, h: mid }); if (r.w / r.h > ia) lo = mid; else hi = mid; }
    e.h = (lo + hi) / 2;
  }
  e.x = cx - e.w / 2; e.y = cy - e.h / 2;
}
function drawPhoto(g, r, clip, ph, im, dark, ui) {
  g.save(); clip(); g.clip();
  if (ph && im?.bmp) {
    const p = placement(r, ph, im.bmp.width, im.bmp.height);
    g.imageSmoothingQuality = 'high'; g.drawImage(im.bmp, p.dx, p.dy, p.dw, p.dh);
  } else if (ph || ui) {
    g.fillStyle = dark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.07)'; g.fill();
    if (!ph && ui) {
      const s = Math.min(0.05, r.w * 0.18, r.h * 0.18), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      g.strokeStyle = dark ? 'rgba(255,255,255,.5)' : 'rgba(0,0,0,.34)'; g.lineWidth = s * 0.12; g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx - s / 2, cy); g.lineTo(cx + s / 2, cy); g.moveTo(cx, cy - s / 2); g.lineTo(cx, cy + s / 2); g.stroke();
    }
  }
  g.restore();
}
/** A photo layer in its own coordinates (centred), frame and all. k = pixels per unit, for the shadow. */
function drawImgLayer(g, e, im, ui, dark, bg, k) {
  const w = e.w, h = e.h, m = Math.min(w, h), o = { x: -w / 2, y: -h / 2, w, h }, r = innerRect(e), fr = e.fr || 'none';
  const outer = () => {
    if (fr === 'circle') { g.beginPath(); g.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); }
    else if (fr === 'arch') { const R = Math.min(w / 2, h); g.beginPath(); g.moveTo(o.x, o.y + h); g.lineTo(o.x, o.y + R); g.arc(0, o.y + R, w / 2, Math.PI, 0); g.lineTo(o.x + w, o.y + h); g.closePath(); }
    else rr(g, o.x, o.y, w, h, fr === 'round' ? m * 0.08 : fr === 'polaroid' || fr === 'border' ? m * 0.012 : fr === 'film' ? m * 0.01 : 0);
  };
  const papered = fr === 'border' || fr === 'polaroid' || fr === 'film';
  if (e.shadow || papered) {
    g.save();
    if (e.shadow) { g.shadowColor = 'rgba(0,0,0,.32)'; g.shadowBlur = m * k * 0.06; g.shadowOffsetY = m * k * 0.022; }
    outer(); g.fillStyle = fr === 'film' ? '#15120f' : papered ? '#fbfaf6' : '#222'; g.fill(); g.restore();
  }
  if (fr === 'film') {      // sprocket holes along the long edges, in the colour of whatever is behind
    const long = w >= h, L = long ? w : h, band = m * 0.15, hole = band * 0.42, step = hole * 1.9;
    g.fillStyle = bg;
    for (let t = -L / 2 + hole * 0.9; t < L / 2 - hole; t += step) {
      for (const side of [-1, 1]) {
        const c = side * (m / 2 - band / 2);
        if (long) { rr(g, t, c - hole / 2, hole, hole, hole * 0.22); } else { rr(g, c - hole / 2, t, hole, hole, hole * 0.22); }
        g.fill();
      }
    }
  }
  const clip = fr === 'circle' || fr === 'arch' || fr === 'round' ? outer : () => rr(g, r.x, r.y, r.w, r.h, 0);
  drawPhoto(g, fr === 'circle' || fr === 'arch' || fr === 'round' ? o : r, clip, e.ph, im, dark, ui);
}

/**
 * Draw the document into a canvas showing units [x0, x0 + width / k). `img(pid)` gives { bmp } or null.
 * `ui` (editor only) adds empty-frame placeholders, the selection, and snap guides.
 */
function drawDoc(g, d, { x0, k, img, ui = null }) {
  const cw = g.canvas.width, ch = g.canvas.height, x1 = x0 + cw / k, rad = d.radius;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = d.bg; g.fillRect(0, 0, cw, ch);
  const unit = () => g.setTransform(k, 0, 0, k, -x0 * k, 0);
  const seen = b => b.x < x1 && b.x + b.w > x0;
  const dark = isDark(d.bg);
  unit();
  for (const e of d.els) {
    if (e.hidden) continue;
    g.globalAlpha = e.op ?? 1;
    if (e.k === 'cell') {
      const r = cellBox(d, e); if (!seen(r)) continue;
      drawPhoto(g, r, () => rr(g, r.x, r.y, r.w, r.h, rad), e.ph, e.ph ? img(e.ph.pid) : null, dark, ui);
    } else if (e.k === 'text') {
      if (!e.text) continue;
      const L = textLayout(e); if (!seen({ x: e.x - L.w, w: L.w * 2 })) continue;
      const F = fontOf(e), px = e.size * k;
      g.save(); g.setTransform(1, 0, 0, 1, (e.x - x0) * k, e.y * k); g.rotate(e.rot || 0);
      if (e.hl) { const b = textBox(e); rr(g, (b.x - e.x) * k, (b.y - e.y) * k, b.w * k, b.h * k, e.size * k * 0.28); g.fillStyle = e.hl; g.fill(); }
      g.font = F.font(px); setTrack(g, F, px); g.fillStyle = e.color; g.textBaseline = 'middle'; g.textAlign = e.align;
      const ax = e.align === 'left' ? -L.w / 2 : e.align === 'right' ? L.w / 2 : 0;
      // letter spacing adds a trailing space after the last glyph; centre on the visible text
      const shift = e.align === 'center' && F.track > 0 && 'letterSpacing' in g ? (F.track * px) / 2 : 0;
      L.lines.forEach((line, i) => g.fillText(line, ax * k + shift, (-L.h / 2 + L.lh * (i + 0.5)) * k));
      g.restore(); unit();
    } else if (e.k === 'img') {
      if (!seen({ x: e.x - e.w, w: e.w * 3 })) continue;
      g.save(); g.translate(e.x + e.w / 2, e.y + e.h / 2); g.rotate(e.rot || 0); if (e.flip) g.scale(-1, 1);
      drawImgLayer(g, e, e.ph ? img(e.ph.pid) : null, ui, dark, d.bg, k);
      g.restore();
    } else {
      // shapes, stickers, widgets and drawings paint themselves in pixels, so type and hairlines stay crisp
      if (!seen({ x: e.x - e.w, w: e.w * 3 })) continue;
      const W = e.w * k, H = e.h * k, c = center(e);
      g.save(); g.setTransform(1, 0, 0, 1, (c.x - x0) * k, c.y * k); g.rotate(e.rot || 0); if (e.flip) g.scale(-1, 1); g.translate(-W / 2, -H / 2);
      if (e.k === 'shape') drawShape(g, e, W, H, k);
      else if (e.k === 'sticker') drawSticker(g, e, W, H);
      else if (e.k === 'widget') drawWidget(g, e, W, H);
      else if (e.k === 'draw') drawStrokes(g, e, W, H, k);
      g.restore(); unit();
    }
  }
  g.globalAlpha = 1;
  if (!ui) return;
  unit();
  const lw = ui.dpr / k;
  if (ui.swap) {
    g.setLineDash([4 * lw, 4 * lw]); g.strokeStyle = 'rgba(242,162,58,.9)'; g.lineWidth = 1.5 * lw;
    for (const e of d.els) if (e.k === 'cell' && e.id !== ui.sel) { const r = cellBox(d, e); rr(g, r.x, r.y, r.w, r.h, rad); g.stroke(); }
    g.setLineDash([]);
  }
  const sel = ui.sel && d.els.find(e => e.id === ui.sel);
  if (sel && !sel.hidden) {
    g.strokeStyle = '#f2a23a'; g.lineWidth = 1.5 * lw;
    if (sel.k === 'cell') { const r = cellBox(d, sel); rr(g, r.x + lw, r.y + lw, r.w - 2 * lw, r.h - 2 * lw, Math.max(0, rad - lw)); g.stroke(); }
    else {
      const b = boxOf(d, sel), c = center(sel), pad = sel.k === 'text' ? 0.014 : 0;
      g.save(); g.translate(c.x, c.y); g.rotate(sel.rot || 0);
      const w = b.w + pad * 2, h = b.h + pad * 2;
      if (ui.crop === sel.id) { const r = innerRect(sel); g.setLineDash([5 * lw, 4 * lw]); g.strokeRect(r.x, r.y, r.w, r.h); g.setLineDash([]); }
      else {
        g.strokeRect(-w / 2, -h / 2, w, h);
        // the resize handle, bottom right
        g.beginPath(); g.arc(w / 2, h / 2, 7 * lw, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1.5 * lw; g.stroke();
      }
      g.restore();
    }
  }
  if (ui.guides) {
    g.strokeStyle = '#f2a23a'; g.lineWidth = lw; const H = hOf(d);
    for (const x of ui.guides.xs) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (const y of ui.guides.ys) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); }
  }
}

/** Decode a blob to a bitmap no larger than `maxLong` on its long edge. */
async function decode(blob, maxLong) {
  const full = await createImageBitmap(blob);
  const s = Math.min(1, maxLong / Math.max(full.width, full.height));
  if (s >= 1) return full;
  const out = await createImageBitmap(full, { resizeWidth: Math.round(full.width * s), resizeHeight: Math.round(full.height * s), resizeQuality: 'high' });
  full.close?.(); return out;
}

const layerName = e => (e.k === 'cell' ? (e.ph ? 'Grid photo' : 'Empty grid cell') : e.k === 'img' ? (e.ph ? (e.fr && e.fr !== 'none' ? 'Framed photo' : 'Photo') : 'Empty frame')
  : e.k === 'text' ? (e.text.trim().split('\n')[0].slice(0, 28) || 'Text') : e.k === 'shape' ? shapeOf(e.shape).label : e.k === 'sticker' ? stickerOf(e.st).name
  : e.k === 'widget' ? widgetOf(e.wk).name : 'Drawing');

// ======================================================================================== Projects
export class Studio {
  constructor({ el, onBack, backLabel = 'Camera' }) {
    this.el = el; this.onBack = onBack; this.backLabel = backLabel;
    this.doc = null; this.rec = null; this.sel = null; this.cur = 0; this.tray = null; this.crop = null; this.drawMode = null;
    this.imgs = new Map(); this.loading = new Map(); this.ver = 0; this.raf = 0; this.devQ = Promise.resolve();
    this.ptrs = new Map(); this.gest = null; this.swap = null; this.guides = null; this.snapKey = '';
    this.file = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    addEventListener('pardus:stickers', () => { if (this.doc) this.requestDraw(true); });   // a photo sticker's picture arrived
    document.body.appendChild(this.file);
    el.classList.add('studio');
    el.innerHTML = `<div class="st-home" data-home></div>
      <div class="st-ed" data-ed aria-hidden="true"></div>
      <div class="scrim st-scrim" data-scrim></div>
      <section class="sheet st-pick" data-pick role="dialog" aria-modal="true" aria-label="Choose photos"></section>
      <div class="pj-scrim" data-sscrim></div>
      <section class="pj-sheet" data-sheet role="dialog" aria-modal="true"></section>
      <div class="st-text" data-text role="dialog" aria-modal="true" aria-label="Edit text" hidden></div>
      <div class="st-prev" data-prev role="dialog" aria-modal="true" aria-label="Preview" hidden></div>`;
    this.home = el.querySelector('[data-home]'); this.ed = el.querySelector('[data-ed]');
    this.scrim = el.querySelector('[data-scrim]'); this.pickEl = el.querySelector('[data-pick]');
    this.textEl = el.querySelector('[data-text]'); this.prevEl = el.querySelector('[data-prev]');
    this.sheetEl = el.querySelector('[data-sheet]'); this.sscrim = el.querySelector('[data-sscrim]');
    // edge swipe: the editor slides off to the project list; the list slides off to wherever Projects came from
    edgeSwipe(this.ed, () => { if (!this.drawMode) this.closeEditor(); });
    edgeSwipe(el, () => { if (!this.editing) this.onBack(); });
    for (const o of [this.ed, this.pickEl, this.textEl, this.prevEl, this.sheetEl]) o.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    this.scrim.addEventListener('click', () => this.closePick(null));
    this.sscrim.addEventListener('click', () => this.closeSheet());
    this.wireSheetDrag();
    addEventListener('resize', () => { if (this.editing) { this.layoutStage(); this.rebuildTrack(); } });
  }

  // ------------------------------------------------------------------ home
  async open() {
    if (this.editing) await this.closeEditor(true);
    await this.renderHome();
  }
  async renderHome() {
    const list = await posts.all();
    const card = p => {
      const d = p.doc, n = d.slides;
      const label = isStory(d) ? 'Story' : `${sizeName(d.aspect)} · ${n} page${n === 1 ? '' : 's'}`;
      return `<button class="st-post" data-post="${p.id}" aria-label="${esc(label)}, edited ${esc(when(p.updated))}">
        <div class="st-cover${isStory(d) ? ' story' : ''}">${p.cover ? `<img alt="" src="${blobURL('post' + p.id + '.' + (p.updated || 0), p.cover)}">` : ''}${n > 1 ? `<span class="st-multi">${ic('i-slides')}</span>` : ''}</div>
        <b>${esc(label)}</b><span>${esc(when(p.updated))}</span></button>`;
    };
    this.home.innerHTML = `
      <div class="nav">
        <button class="back" data-a="back">${ic('i-chev-left')}${esc(this.backLabel)}</button>
        <h1 class="nav-title">Projects</h1>
        <div class="nav-actions"><button class="nav-btn" data-a="new" aria-label="New Project">${ic('i-plus')}</button></div>
      </div>
      <div class="scroll" data-scroll>
        <h1 class="large-title">Projects</h1>
        <div class="st-posts">
          <button class="st-post new" data-a="new"><div class="st-cover">${ic('i-plus')}</div><b>New Project</b><span>Start from a blank canvas</span></button>
          ${list.map(card).join('')}
        </div>
        ${list.length ? '' : '<p class="footnote st-foot">Pick a canvas, then build it up: photos, words, stickers and shapes, across up to ten pages that swipe as one picture. A story is a single page.</p>'}
      </div>`;
    const sc = this.home.querySelector('[data-scroll]'), nt = this.home.querySelector('.nav-title');
    sc.addEventListener('scroll', () => nt.classList.toggle('show', sc.scrollTop > 40), { passive: true });
    this.home.querySelectorAll('[data-a="back"]').forEach(b => b.addEventListener('click', () => this.onBack()));
    this.home.querySelectorAll('[data-a="new"]').forEach(b => b.addEventListener('click', () => this.newPost()));
    this.home.querySelectorAll('[data-post]').forEach(b => {
      const id = +b.dataset.post; let t = 0, long = false;
      b.addEventListener('click', () => { if (long) { long = false; return; } this.edit(id); });
      b.addEventListener('pointerdown', () => { long = false; t = setTimeout(() => { long = true; haptic('medium'); this.postMenu(id); }, 520); });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => b.addEventListener(ev, () => clearTimeout(t)));
      b.addEventListener('contextmenu', e => e.preventDefault());
    });
  }
  async postMenu(id, inEditor = false) {
    const a = await actionSheet({ actions: [{ label: 'Duplicate Project', value: 'dup' }, { label: 'Delete Project', value: 'del', destructive: true }] });
    if (a === 'dup') {
      if (inEditor) await this.flush();
      const p = await posts.get(id); if (!p) return;
      const nid = await posts.add({ doc: p.doc, cover: p.cover });
      toast('Project duplicated'); haptic('success');
      if (inEditor) await this.edit(nid); else this.renderHome();
    }
    if (a === 'del') {
      const ok = await actionSheet({ message: 'The project is deleted. Its photos stay in your library.', actions: [{ label: 'Delete Project', value: 'y', destructive: true }] });
      if (!ok) return;
      await posts.del(id); haptic('rigid');
      if (inEditor) { this.rec = null; await this.closeEditor(true); }
      this.renderHome();
    }
  }
  /** New Project: the canvas comes first, as in Scrl. Resolves with an aspect, or null. */
  chooseSize() {
    const last = localStorage.getItem('pardus.pj.size') || '4:5';
    return new Promise(res => {
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      const card = ([a, name]) => {
        const [w, h] = a.split(':').map(Number), s = 70 / Math.max(w, h);
        return `<button class="pj-size" data-size="${a}" aria-pressed="${a === last}" aria-label="${name} ${a}"><span class="pj-size-pic"><i style="width:${Math.round(w * s)}px;height:${Math.round(h * s)}px"></i></span><b>${name}</b><span class="num">${a}</span></button>`;
      };
      this.openSheet({
        title: 'New Project', cls: 'pj-new',
        html: `<div class="pj-sizes">${SIZES.map(card).join('')}</div><p class="pj-note">A post can run to ten pages that swipe as one picture. A story is a single 9:16 page.</p>`,
        wire: (b, close) => b.querySelectorAll('[data-size]').forEach(x => x.addEventListener('click', () => {
          localStorage.setItem('pardus.pj.size', x.dataset.size); haptic('select'); fin(x.dataset.size); close();
        })),
        onClose: () => fin(null),
      });
    });
  }

  // ------------------------------------------------------------------ editor lifecycle
  /** Start a new project: choose the canvas, then (optionally) lay the given library photos onto it. */
  async newPost(photoIds = [], { aspect = null } = {}) {
    if (!this.home.innerHTML) await this.renderHome();
    if (!aspect) aspect = await this.chooseSize();
    if (!aspect) return;
    const ids = photoIds.filter(x => x != null).slice(0, MAX_SLIDES * 6);
    const d = blankDoc(aspect, 1), H = hOf(d);
    if (ids.length && isStory(d)) {
      // a story: the photos become layers on its one page, a loose stack the hand can rearrange
      const recs = (await Promise.all(ids.slice(0, 6).map(id => photos.get(id)))).filter(Boolean), n = recs.length;
      recs.forEach((r, i) => {
        const ar = (r.w || 4) / (r.h || 3); let w = n > 1 ? 0.7 : 1, h = w / ar; if (h > H * (n > 1 ? 0.5 : 1)) { h = H * (n > 1 ? 0.5 : 1); w = h * ar; }
        const y = H / 2 + (n > 1 ? (i - (n - 1) / 2) * (H * 0.62 / Math.max(1, n - 1)) : 0);
        const e = { id: uid(), k: 'img', x: 0.5 - w / 2 + (n > 1 ? (i % 2 ? 0.05 : -0.05) : 0), y: clamp(y - h / 2, -h * 0.1, H - h * 0.9), w, h, rot: n > 1 ? (i % 2 ? 0.045 : -0.035) : 0, ph: { pid: r.id, z: 1, cx: 0.5, cy: 0.5 }, fr: 'none', shadow: n > 1 };
        if (n > 1) setFrame(e, 'border');
        d.els.push(e);
      });
    } else if (ids.length) {
      applyLayout(d, 'full', 0);
      const n = fillPhotos(d, ids, 0);
      if (n < ids.length) toast(`${ids.length - n} didn’t fit. A post holds up to 10 pages.`);
    }
    const id = await posts.add({ doc: d });
    return this.edit(id, { fresh: true });
  }
  async edit(id, { fresh = false } = {}) {
    const p = await posts.get(id); if (!p) return;
    if (this.editing) await this.closeEditor(true);
    this.rec = p; this.doc = JSON.parse(JSON.stringify(p.doc)); this.sel = null; this.swap = null; this.cur = 0; this.tray = null; this.crop = null;
    this.doc.layouts ||= []; for (let i = 0; i < this.doc.slides; i++) this.doc.layouts[i] ||= 'blank';
    this.hist = [JSON.stringify(this.doc)]; this.hi = 0; this.fresh = fresh;
    this.editing = true; this.buildEditor();
    this.ed.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => this.ed.classList.add('on'));
    for (const pid of pidsOf(this.doc)) this.load(pid);
  }
  async closeEditor(instant = false) {
    if (!this.editing) return;
    if (this.drawMode) this.endDraw(true);
    this.closeSheet();
    this.editing = false; this.sel = null;
    await this.flush();
    if (this.rec && isEmptyDoc(this.doc)) { await posts.del(this.rec.id); this.rec = null; }
    this.ed.classList.remove('on'); this.ed.setAttribute('aria-hidden', 'true');
    if (!instant) await this.renderHome();
    setTimeout(() => { if (!this.editing) { this.ed.innerHTML = ''; this.releaseImages(); } }, instant ? 0 : 480);
  }
  releaseImages() { for (const im of this.imgs.values()) im.bmp?.close?.(); this.imgs.clear(); this.loading.clear(); }

  // ------------------------------------------------------------------ history + saving
  commit() {
    const s = JSON.stringify(this.doc); if (s === this.hist[this.hi]) return;
    this.hist = this.hist.slice(0, this.hi + 1); this.hist.push(s); this.hi = this.hist.length - 1;
    if (this.hist.length > 80) { this.hist.shift(); this.hi--; }
    this.histUI(); this.saveSoon();
  }
  undo() { if (!this.drawMode && this.hi > 0) { this.hi--; this.restore(); } }
  redo() { if (!this.drawMode && this.hi < this.hist.length - 1) { this.hi++; this.restore(); } }
  restore() {
    this.doc = JSON.parse(this.hist[this.hi]); haptic('select');
    if (this.sel && !this.find(this.sel)) this.sel = null;
    this.swap = null; this.crop = null; this.rebuildTrack(); this.bar(); this.histUI(); this.saveSoon();
    for (const pid of pidsOf(this.doc)) this.load(pid);
    this.refilterAll();
  }
  histUI() {
    const u = this.ed.querySelector('[data-a="undo"]'), r = this.ed.querySelector('[data-a="redo"]');
    if (u) u.disabled = this.hi === 0; if (r) r.disabled = this.hi >= this.hist.length - 1;
  }
  saveSoon() { clearTimeout(this.saveT); this.saveT = setTimeout(() => this.flush(), 900); }
  async flush() {
    clearTimeout(this.saveT); if (!this.rec || !this.doc) return;
    const doc = JSON.parse(JSON.stringify(this.doc));
    doc.els = doc.els.filter(e => !(e.k === 'draw' && e.abs));          // a drawing still in progress is not saved yet
    let cover = this.rec.cover || null;
    try { cover = await this.coverBlob(); } catch { /* keep the old cover */ }
    this.rec = { ...this.rec, doc, cover };
    await posts.put(this.rec);
  }
  async coverBlob() {
    await this.stickerPics();
    const c = document.createElement('canvas'), H = hOf(this.doc); c.width = 360; c.height = Math.round(360 * H);
    drawDoc(c.getContext('2d'), this.doc, { x0: 0, k: 360, img: pid => this.imgs.get(pid) });
    return toBlob(c, 0.8);
  }
  find(id) { return this.doc.els.find(e => e.id === id); }

  // ------------------------------------------------------------------ images
  load(pid) {
    if (this.imgs.has(pid) || this.loading.has(pid)) return this.loading.get(pid);
    const p = (async () => {
      const r = await photos.get(pid); if (!r) return null;
      const bmp = await decode(r.render || r.original, EDIT_LONG);
      if (!this.editing) { bmp.close?.(); return null; }
      const im = { bmp, key: '' }; this.imgs.set(pid, im); this.requestDraw(true);
      if (this.filterKey()) { this.refilter(pid, im, r); return im; }
      // a photo edited in the darkroom but never developed: develop it in the background, then swap it in
      if (needsRender(r)) {
        this.devQ = this.devQ.then(async () => {
          if (!this.editing) return;
          const blob = await finalBlob(r); const nb = await decode(blob, EDIT_LONG);
          if (!this.editing || this.imgs.get(pid) !== im) { nb.close?.(); return; }
          im.bmp.close?.(); im.bmp = nb; this.requestDraw(true);
        }).catch(() => {});
      }
      return im;
    })().catch(() => null).finally(() => this.loading.delete(pid));
    this.loading.set(pid, p); return p;
  }
  imgOf(pid) { return this.imgs.get(pid) || null; }

  // A filter for the whole project: every photo is re-rendered with it on top of its own film and edits (one at a
  // time, in the background), so the editor shows exactly what the export will be.
  filterKey(d = this.doc) { const f = d?.filter; return f && lookById(f.id) ? f.id + ':' + Math.round(f.amount ?? 100) : ''; }
  refilter(pid, im, rec = null) {
    const key = this.filterKey();
    this.devQ = this.devQ.then(async () => {
      if (!this.editing || this.imgs.get(pid) !== im || key !== this.filterKey() || im.key === key) return;
      const r = rec || await photos.get(pid); if (!r) return;
      const c = await renderRecord(key ? { ...r, edit: { ...(r.edit || {}), filter: { ...this.doc.filter } } } : r, { maxLong: EDIT_LONG });
      const nb = await createImageBitmap(c);
      if (!this.editing || this.imgs.get(pid) !== im || key !== this.filterKey()) { nb.close?.(); return; }
      im.bmp.close?.(); im.bmp = nb; im.key = key; this.requestDraw(true);
    }).catch(() => {});
  }
  suggestFor(pid) {
    this.picks = { pid, ids: [] };
    const im = this.imgs.get(pid);
    (async () => {
      let src = im?.bmp;
      if (!src) { const r = await photos.get(pid); if (!r) return; src = await createImageBitmap(r.thumb || r.render || r.original); }
      const ids = suggest(analyse(src)).slice(0, 3).map(x => x.id);
      if (this.picks?.pid !== pid) return;
      this.picks = { pid, ids };
      if (this.editing && this.tray === 'canvas' && !this.sel) this.renderTray();
    })().catch(() => {});
  }
  refilterAll() { for (const [pid, im] of this.imgs) this.refilter(pid, im); }

  // ------------------------------------------------------------------ editor UI
  buildEditor() {
    this.ed.innerHTML = `
      <header class="pj-top">
        <button class="pj-round" data-a="close" aria-label="Back to Projects">${ic('i-chev-left')}</button>
        <div class="pj-hist"><button class="pj-round ghost" data-a="undo" aria-label="Undo">${ic('i-undo')}</button><button class="pj-round ghost" data-a="redo" aria-label="Redo">${ic('i-redo')}</button></div>
        <div class="pj-right"><button class="pj-round" data-a="more" aria-label="Project options">${ic('i-more')}</button><button class="pj-round" data-a="preview" aria-label="Preview">${ic('i-play')}</button><button class="pj-export" data-a="export">Export</button></div>
      </header>
      <div class="st-stage" data-stage><div class="st-track" data-track></div></div>
      <div class="pj-hint" data-hint aria-live="polite"></div>
      <div class="pj-pill" data-pill><div class="pj-pill-in" role="toolbar" aria-label="Layer"></div></div>
      <div class="pj-tray" data-tray></div>
      <footer class="pj-bottom" data-bottom></footer>`;
    this.stage = this.ed.querySelector('[data-stage]'); this.track = this.ed.querySelector('[data-track]');
    this.hint = this.ed.querySelector('[data-hint]'); this.pill = this.ed.querySelector('[data-pill]');
    this.trayEl = this.ed.querySelector('[data-tray]'); this.bottom = this.ed.querySelector('[data-bottom]');
    const act = {
      close: () => this.closeEditor(), undo: () => this.undo(), redo: () => this.redo(),
      more: () => this.postMenu(this.rec.id, true), export: () => this.exportMenu(), preview: () => this.preview(),
    };
    this.ed.querySelectorAll('.pj-top [data-a]').forEach(b => b.addEventListener('click', () => act[b.dataset.a]?.()));
    this.stage.addEventListener('scroll', () => { this.trackCurrent(); this.requestDraw(); this.placePill(); }, { passive: true });
    this.track.addEventListener('transitionend', e => { if (e.target === this.track) this.placePill(); });
    this.wireGestures();
    this.histUI(); this.layoutStage(); this.rebuildTrack(); this.bar();
  }
  /** Size the pages to the space between the top bar and the tools. */
  layoutStage() {
    // layout sizes, not getBoundingClientRect: the editor may be scaled back under a sheet
    const r = { width: this.stage.clientWidth, height: this.stage.clientHeight }, H = hOf(this.doc), head = isStory(this.doc) ? 0 : HEAD;
    const availH = Math.max(120, r.height - head - 14), availW = r.width - 64;
    this.sw = Math.floor(Math.min(availW, availH / H)); this.sh = Math.round(this.sw * H);
    this.pad = Math.round((r.width - this.sw) / 2);
    this.dpr = Math.min(3, devicePixelRatio || 1);
  }
  rebuildTrack() {
    const d = this.doc; this.layoutStage();
    const { sw, sh, pad, dpr } = this, head = !isStory(d);
    let html = '';
    for (let s = 0; s < d.slides; s++) {
      html += `<div class="pg" data-page="${s}" style="width:${sw}px">${head ? `<div class="pg-head">
          <button class="pg-grip" data-grip="${s}" aria-label="Move page ${s + 1}">${ic('i-grip')}</button><span class="pg-n num">${s + 1}</span>
          <button class="pg-more" data-pmore="${s}" aria-label="Page ${s + 1} options">${ic('i-more')}</button></div>` : ''}
        <div class="st-slide" style="width:${sw}px;height:${sh}px"><canvas width="${Math.round(sw * dpr)}" height="${Math.round(sh * dpr)}"></canvas></div></div>`;
    }
    const canAdd = head && d.slides < MAX_SLIDES;
    this.track.style.cssText = `padding:0 ${pad}px;height:${sh + (head ? HEAD : 0)}px`;
    this.track.innerHTML = html + (canAdd ? `<button class="st-add" data-a="add-slide" style="height:${sh}px;margin-top:${HEAD}px" aria-label="Add page">${ic('i-plus')}</button>` : '');
    this.track.style.setProperty('--seam', isDark(d.bg) ? 'rgba(255,255,255,.5)' : 'rgba(0,0,0,.28)');
    this.track.querySelector('[data-a="add-slide"]')?.addEventListener('click', () => this.addSlide());
    this.wirePageHeads();
    this.canvases = [...this.track.querySelectorAll('canvas')];
    this.cur = clamp(this.cur, 0, d.slides - 1);
    this.curSet = false; this.trackCurrent(); this.requestDraw(true);
    this.zoom = 1; this.track.style.transform = ''; this.fitStage();
  }
  scrollToSlide(s, smooth = true) { this.stage.scrollTo({ left: s * this.sw, behavior: smooth ? 'smooth' : 'auto' }); }
  trackCurrent() {
    const s = clamp(Math.round(this.stage.scrollLeft / this.sw), 0, this.doc.slides - 1);
    if (s !== this.cur || !this.curSet) {
      this.cur = s; this.curSet = true;
      this.track.querySelectorAll('.pg').forEach((el, i) => el.classList.toggle('cur', i === s));
    }
  }
  requestDraw(changed = false) {
    if (changed) this.ver++;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.drawVisible(); this.placePill(); });
  }
  drawVisible() {
    if (!this.editing || !this.canvases) return;
    const left = this.stage.scrollLeft - this.pad, right = left + this.stage.clientWidth;
    const ui = { sel: this.drawMode ? null : this.sel, guides: this.guides, dpr: this.dpr, swap: this.swap, crop: this.crop };
    this.canvases.forEach((c, s) => {
      const x = s * this.sw; if (x + this.sw < left - 4 || x > right + 4) return;
      if (+c.dataset.v === this.ver) return;
      drawDoc(c.getContext('2d'), this.doc, { x0: s, k: c.width, img: pid => this.imgOf(pid), ui });
      c.dataset.v = this.ver;
    });
  }
  /** A short instruction floating over the pages (swapping, cropping, drawing). */
  setHint(text) { this.hint.textContent = text || ''; this.hint.classList.toggle('on', !!text); }

  // ------------------------------------------------------------------ pages: the menu and dragging to reorder
  wirePageHeads() {
    this.track.querySelectorAll('[data-pmore]').forEach(b => b.addEventListener('click', () => this.pageMenu(+b.dataset.pmore)));
    this.track.querySelectorAll('[data-grip]').forEach(b => {
      b.addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
      b.addEventListener('pointerdown', e => {
        e.stopPropagation(); e.preventDefault();
        const s = +b.dataset.grip, pages = [...this.track.querySelectorAll('.pg')], pg = pages[s], st = { x: e.clientX, t: s };
        try { b.setPointerCapture(e.pointerId); } catch { /* fine */ }
        haptic('prepare'); haptic('light'); pg.classList.add('lift'); this.track.classList.add('reordering');
        const mv = ev => {
          const dx = ev.clientX - st.x; pg.style.transform = `translateX(${dx}px)`;
          const t = clamp(s + Math.round(dx / this.sw), 0, pages.length - 1);
          if (t === st.t) return;
          st.t = t; haptic('tick');
          pages.forEach((p, i) => { if (i === s) return; const sh = i > s && i <= t ? -1 : i < s && i >= t ? 1 : 0; p.style.transform = sh ? `translateX(${sh * this.sw}px)` : ''; });
        };
        const up = () => {
          b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up);
          this.track.classList.remove('reordering');
          const t = st.t;
          if (t === s) { pg.classList.remove('lift'); pages.forEach(p => { p.style.transform = ''; }); return; }
          for (let i = s; i !== t; i += Math.sign(t - s)) moveSlide(this.doc, i, Math.sign(t - s));
          haptic('detent'); this.commit(); this.cur = t; this.rebuildTrack(); this.scrollToSlide(t, false);
        };
        b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
      });
    });
  }
  async pageMenu(s) {
    const d = this.doc, room = d.slides < MAX_SLIDES;
    const actions = [
      ...(room ? [{ label: 'Add Page Left', value: 'addl' }, { label: 'Add Page Right', value: 'addr' }, { label: 'Duplicate Page', value: 'dup' }] : []),
      ...(s > 0 ? [{ label: 'Move Left', value: 'ml' }] : []), ...(s < d.slides - 1 ? [{ label: 'Move Right', value: 'mr' }] : []),
      ...(d.slides > 1 ? [{ label: 'Delete Page', value: 'del', destructive: true }] : []),
    ];
    const a = await actionSheet({ title: `Page ${s + 1}`, actions }); if (!a) return;
    if (a === 'addl') return this.addSlide(s);
    if (a === 'addr') return this.addSlide(s + 1);
    if (a === 'dup') { duplicateSlide(d, s); haptic('light'); this.commit(); this.rebuildTrack(); this.scrollToSlide(s + 1); return; }
    if (a === 'ml' || a === 'mr') { const dir = a === 'ml' ? -1 : 1; moveSlide(d, s, dir); haptic('select'); this.commit(); this.cur = s + dir; this.rebuildTrack(); this.scrollToSlide(s + dir); return; }
    if (a === 'del') {
      if (d.els.some(e => within(e, s) && (e.k !== 'cell' || e.ph))) {
        const ok = await actionSheet({ message: `Page ${s + 1} and everything on it is removed.`, actions: [{ label: 'Delete Page', value: 'y', destructive: true }] }); if (!ok) return;
      }
      deleteSlide(d, s); this.sel = null; haptic('rigid'); this.commit(); this.rebuildTrack(); this.bar();
    }
  }
  addSlide(at = this.doc.slides) {
    if (isStory(this.doc)) return toast('A story is a single page');
    if (this.doc.slides >= MAX_SLIDES) return toast('A post holds up to 10 pages');
    insertSlide(this.doc, at, null); haptic('light'); this.commit(); this.rebuildTrack(); this.scrollToSlide(at);
  }

  // ------------------------------------------------------------------ gestures on the canvas
  toUnits(e) { const r = this.canvases[0].getBoundingClientRect(), k = r.width || this.sw; return { u: (e.clientX - r.left) / k, v: (e.clientY - r.top) / k }; }
  hitTest(u, v) {
    const d = this.doc, els = d.els;
    const inside = (e, pad = 0) => {
      const b = boxOf(d, e), c = center(e), a = -(e.rot || 0);
      const dx = u - c.x, dy = v - c.y, lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      return Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad;
    };
    const tp = 12 / this.sw;
    for (let i = els.length - 1; i >= 0; i--) {
      const e = els[i]; if (e.hidden || (e.k === 'text' && !e.text)) continue;
      const pad = e.k === 'text' ? tp : e.k === 'shape' && isLine(e.shape) ? tp : 0;
      if (inside(e, pad)) return e;
    }
    return null;
  }
  handleHit(u, v) {
    const e = this.sel && this.find(this.sel); if (!e || e.k === 'cell' || this.crop === e.id) return false;
    const b = boxOf(this.doc, e), c = center(e), pad = e.k === 'text' ? 0.014 : 0, a = e.rot || 0;
    const hx = b.w / 2 + pad, hy = b.h / 2 + pad;
    const px = c.x + hx * Math.cos(a) - hy * Math.sin(a), py = c.y + hx * Math.sin(a) + hy * Math.cos(a);
    return Math.hypot(u - px, v - py) < 22 / this.sw;
  }
  grabbable(e) {
    if (this.drawMode) return true;
    const { u, v } = this.toUnits(e);
    if (this.handleHit(u, v)) return true;
    const h = this.hitTest(u, v);
    return !!h && (h.k !== 'cell' || (h.id === this.sel && !!h.ph));
  }
  wireGestures() {
    const t = this.track;
    // own the touch (no scrolling) when it lands on something we move; otherwise the row scrolls natively
    t.addEventListener('touchstart', e => {
      if (e.target.closest('.pg-head, .st-add')) return;
      if (this.gest && this.gest.mode !== 'tap') { e.preventDefault(); return; }
      if (e.touches.length === 1 && this.grabbable(e.touches[0])) e.preventDefault();
    }, { passive: false });
    t.addEventListener('pointerdown', e => this.down(e));
    t.addEventListener('pointermove', e => this.move(e));
    t.addEventListener('pointerup', e => this.up(e));
    t.addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); if (this.drawMode) { this.drawMode.cur = null; return; } if (this.gest?.mode === 'tap') this.gest = null; else if (!this.ptrs.size) this.endGesture(); });
    t.addEventListener('lostpointercapture', e => { if (this.ptrs.has(e.pointerId) && e.pointerType !== 'mouse') { this.ptrs.delete(e.pointerId); if (!this.ptrs.size && !this.drawMode) this.endGesture(); } });
  }
  down(e) {
    if (e.target.closest('.st-add, .pg-head')) return;
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.drawMode) {
      if (this.ptrs.size > 1) { this.drawMode.cur = null; return; }
      const { u, v } = this.toUnits(e), m = this.drawMode, el = m.e;
      m.cur = { c: m.color, wd: m.wd, pts: [+(u / el.w).toFixed(5), +(v / el.h).toFixed(5)] }; el.strokes.push(m.cur); m.last = { x: e.clientX, y: e.clientY };
      try { this.track.setPointerCapture(e.pointerId); } catch { /* fine */ }
      this.requestDraw(true); return;
    }
    if (this.ptrs.size === 1) {
      const { u, v } = this.toUnits(e);
      const resize = this.handleHit(u, v), hit = resize ? this.find(this.sel) : this.hitTest(u, v);
      let mode = 'tap';
      if (resize) mode = 'resize';
      else if (hit && hit.id === this.crop && hit.ph) mode = 'pan';
      else if (hit && hit.k !== 'cell') mode = 'move';
      else if (hit && hit.k === 'cell' && hit.id === this.sel && hit.ph && !this.swap) mode = 'pan';
      this.gest = { mode, hit, x0: e.clientX, y0: e.clientY, moved: false, wasSel: !!hit && hit.id === this.sel, snap: hit ? JSON.parse(JSON.stringify(hit)) : null };
      if (mode !== 'tap') {
        try { this.track.setPointerCapture(e.pointerId); } catch { /* fine */ }
        if (hit && hit.id !== this.sel) this.select(hit.id);
        haptic('prepare');
      }
    } else if (this.ptrs.size === 2 && this.gest && this.gest.mode !== 'tap' && this.gest.hit) {
      try { this.track.setPointerCapture(e.pointerId); } catch { /* fine */ }
      const [a, b] = [...this.ptrs.values()];
      Object.assign(this.gest, { mode: 'pinch', d0: Math.hypot(b.x - a.x, b.y - a.y) || 1, a0: Math.atan2(b.y - a.y, b.x - a.x), m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, snap: JSON.parse(JSON.stringify(this.gest.hit)), moved: true });
      this.guides = null;
    }
  }
  move(e) {
    if (!this.ptrs.has(e.pointerId)) return;
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.drawMode) {
      const m = this.drawMode; if (!m.cur || this.ptrs.size > 1) return;
      if (Math.hypot(e.clientX - m.last.x, e.clientY - m.last.y) < 1.5) return;
      m.last = { x: e.clientX, y: e.clientY };
      const { u, v } = this.toUnits(e); m.cur.pts.push(+(u / m.e.w).toFixed(5), +(v / m.e.h).toFixed(5)); this.requestDraw(true); return;
    }
    const g = this.gest; if (!g) return;
    const dxp = e.clientX - g.x0, dyp = e.clientY - g.y0;
    if (!g.moved && Math.hypot(dxp, dyp) > 6) { g.moved = true; this.pill.classList.remove('on'); }
    if (!g.moved || g.mode === 'tap') return;
    const el = g.hit, s0 = g.snap, sw = this.sw * (this.zoom || 1);
    if (g.mode === 'move') {
      el.x = s0.x + dxp / sw; el.y = s0.y + dyp / sw;
      this.snapMove(el);
    } else if (g.mode === 'pan') {
      const r = el.k === 'cell' ? cellBox(this.doc, el) : innerRect(el), im = this.imgOf(el.ph.pid); if (!im) return;
      const p = placement(r, s0.ph, im.bmp.width, im.bmp.height);
      el.ph.cx = s0.ph.cx - dxp / sw / p.dw; el.ph.cy = s0.ph.cy - dyp / sw / p.dh;
      clampCrop(el.ph, r, im.bmp.width, im.bmp.height);
    } else if (g.mode === 'resize') {
      const c = center(s0), r = this.canvases[0].getBoundingClientRect(), k = r.width;
      const cx = r.left + c.x * k, cy = r.top + c.y * k;
      const f = Math.hypot(e.clientX - cx, e.clientY - cy) / Math.max(8, Math.hypot(g.x0 - cx, g.y0 - cy));
      this.scaleEl(el, s0, f);
    } else if (g.mode === 'pinch' && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const f = Math.hypot(b.x - a.x, b.y - a.y) / g.d0, ang = Math.atan2(b.y - a.y, b.x - a.x) - g.a0;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (el.k === 'cell' || el.id === this.crop) {
        const r = el.k === 'cell' ? cellBox(this.doc, el) : innerRect(el), im = el.ph && this.imgOf(el.ph.pid); if (!im) return;
        el.ph.z = s0.ph.z * f;
        const p = placement(r, { ...s0.ph, z: clamp(s0.ph.z * f, 1, 8) }, im.bmp.width, im.bmp.height);
        el.ph.cx = s0.ph.cx - (m.x - g.m0.x) / sw / p.dw; el.ph.cy = s0.ph.cy - (m.y - g.m0.y) / sw / p.dh;
        clampCrop(el.ph, r, im.bmp.width, im.bmp.height);
      } else {
        this.scaleEl(el, s0, f);
        let rot = (s0.rot || 0) + ang; const deg = ((rot * 180) / Math.PI) % 90;
        const snap = Math.abs(deg) < 3 || Math.abs(Math.abs(deg) - 90) < 3;
        if (snap) rot = Math.round(rot / (Math.PI / 2)) * (Math.PI / 2);
        if (snap && !g.rotSnap) haptic('detent'); g.rotSnap = snap;
        el.rot = rot;
        const c0 = center(s0), du = (m.x - g.m0.x) / sw, dv = (m.y - g.m0.y) / sw;
        if (el.k === 'text') { el.x = c0.x + du; el.y = c0.y + dv; } else { el.x = c0.x + du - el.w / 2; el.y = c0.y + dv - el.h / 2; }
      }
    }
    this.requestDraw(true);
  }
  scaleEl(el, s0, f) {
    if (el.k === 'text') { el.size = clamp(s0.size * f, 0.018, 0.6); return; }
    const c = center(s0), w = clamp(s0.w * f, 0.03, MAX_SLIDES), h = (s0.h / s0.w) * w;
    el.w = w; el.h = h; el.x = c.x - w / 2; el.y = c.y - h / 2;
    if (el.k === 'draw') el.strokes.forEach((s, i) => { s.wd = s0.strokes[i].wd * (w / s0.w); });
  }
  /** Snap a moving layer's centre or edges to page centres, seams and the middle line. */
  snapMove(el) {
    const d = this.doc, H = hOf(d), th = 7 / this.sw, b = boxOf(d, el), c = center(el), xs = [], ys = [];
    const lines = []; for (let k = 0; k <= d.slides * 2; k++) lines.push(k / 2);
    let dx = 0, best = th;
    for (const L of lines) for (const p of [c.x, b.x, b.x + b.w]) { const dd = L - p; if (Math.abs(dd) < best) { best = Math.abs(dd); dx = dd; } }
    if (best < th) { el.x += dx; for (const L of lines) for (const p of [c.x + dx, b.x + dx, b.x + b.w + dx]) if (Math.abs(L - p) < 1e-6 && !xs.includes(L)) xs.push(L); }
    let dy = 0; best = th;
    for (const L of [H / 2, 0, H]) for (const p of L === H / 2 ? [c.y] : [b.y, b.y + b.h]) { const dd = L - p; if (Math.abs(dd) < best) { best = Math.abs(dd); dy = dd; } }
    if (best < th) { el.y += dy; for (const L of [H / 2, 0, H]) for (const p of L === H / 2 ? [c.y + dy] : [b.y + dy, b.y + b.h + dy]) if (Math.abs(L - p) < 1e-6 && !ys.includes(L)) ys.push(L); }
    const key = xs.join() + '|' + ys.join();
    if (key !== '|' && key !== this.snapKey) haptic('detent');
    this.snapKey = key; this.guides = xs.length || ys.length ? { xs, ys } : null;
  }
  up(e) {
    if (!this.ptrs.has(e.pointerId)) return;
    this.ptrs.delete(e.pointerId);
    if (this.drawMode) { this.drawMode.cur = null; return; }
    const g = this.gest; if (!g) return;
    if (g.mode === 'tap') { if (!g.moved && !this.ptrs.size) this.tap(e); this.gest = null; return; }
    if (this.ptrs.size === 0 || g.mode === 'pinch') this.endGesture();
  }
  endGesture() {
    const g = this.gest; this.gest = null; this.ptrs.clear();
    if (this.guides) { this.guides = null; this.snapKey = ''; this.requestDraw(true); }
    if (!g) return;
    if (g.moved) { this.commit(); if (this.tray) this.renderTray(); this.placePill(); }
    else if (g.hit?.k === 'text' && g.wasSel && g.mode === 'move') this.editText(g.hit);
    else if (g.hit?.k === 'img' && !g.hit.ph && g.mode === 'move') this.pick({ mode: 'replace', el: g.hit.id });
    else this.placePill();
  }
  tap(e) {
    const { u, v } = this.toUnits(e), hit = this.hitTest(u, v);
    if (this.swap) {
      if (hit && hit.k === 'cell' && hit.id !== this.swap) {
        const a = this.find(this.swap); [a.ph, hit.ph] = [hit.ph ? { ...hit.ph, z: 1, cx: 0.5, cy: 0.5 } : null, a.ph ? { ...a.ph, z: 1, cx: 0.5, cy: 0.5 } : null];
        haptic('medium'); this.sel = hit.ph ? hit.id : null; this.endSwap(); this.commit(); this.bar(); this.requestDraw(true);
      } else this.endSwap();
      return;
    }
    if (this.crop && (!hit || hit.id !== this.crop)) { this.setCrop(null); }
    if (!hit) { if (this.sel) this.select(null); return; }
    if (hit.k === 'cell' && !hit.ph) { this.select(null); return this.pick({ mode: 'fill', cell: hit.id }); }
    if (hit.k === 'text' && hit.id === this.sel) return this.editText(hit);
    this.select(hit.id);
  }
  select(id, { quiet = false } = {}) {
    if (id === this.sel) return;
    if (this.crop && this.crop !== id) this.setCrop(null, { quiet: true });
    this.sel = id; if (!quiet) haptic('select');
    this.bar(); this.requestDraw(true);
  }
  startSwap() { const e = this.find(this.sel); if (!e) return; this.swap = e.id; this.setHint('Tap another grid cell to swap'); this.requestDraw(true); }
  endSwap() { this.swap = null; this.setHint(''); this.requestDraw(true); }
  setCrop(id, { quiet = false } = {}) {
    this.crop = id; this.setHint(id ? 'Drag to reposition · pinch to zoom' : '');
    if (!quiet) haptic('select');
    if (this.tray === 'edit') this.renderTray(); this.requestDraw(true);
  }

  // ------------------------------------------------------------------ the bottom bar, the tray and the floating pill
  bar() {
    if (!this.bottom || this.drawMode) return;
    const e = this.sel && this.find(this.sel), mode = e ? 'sel' : 'add', f = this.bottom;
    const tool = (k, i, l, extra = '') => `<button class="pj-tool" data-t="${k}" ${extra}>${ic(i)}<span>${l}</span></button>`;
    if (f.dataset.mode !== mode) {
      f.dataset.mode = mode;
      f.innerHTML = e
        ? `<button class="pj-round lg accent" data-b="done" aria-label="Done">${ic('i-check')}</button>
           <nav class="pj-tools" aria-label="Layer tools">${tool('edit', 'i-pencil', 'Edit')}${tool('format', 'i-format', 'Format')}${tool('align', 'i-align', 'Align')}${tool('position', 'i-position', 'Position')}${tool('opacity', 'i-opacity', 'Opacity')}</nav>
           <button class="pj-round lg" data-b="layers" aria-label="Layers">${ic('i-layers')}</button>`
        : `<button class="pj-round lg" data-b="canvas" aria-label="Canvas">${ic('i-style')}</button>
           <nav class="pj-tools" aria-label="Add">${tool('media', 'i-image', 'Media')}${tool('text', 'i-type', 'Text')}${tool('sticker', 'i-sticker', 'Sticker')}${tool('shape', 'i-shape', 'Shape')}${tool('add', 'i-plus', 'More')}</nav>
           <button class="pj-round lg" data-b="layers" aria-label="Layers">${ic('i-layers')}</button>`;
      f.querySelector('.pj-tools').animate([{ opacity: 0, transform: 'translateY(8px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.23,1,.32,1)' });
      f.querySelectorAll('[data-t]').forEach(b => b.addEventListener('click', () => this.toolTap(b.dataset.t)));
      f.querySelectorAll('[data-b]').forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.b;
        if (k === 'done') { this.setCrop(null, { quiet: true }); this.select(null); }
        if (k === 'layers') this.layersSheet();
        if (k === 'canvas') this.toggleTray('canvas');
      }));
    }
    if (!e && this.tray && this.tray !== 'canvas') this.tray = null;
    if (e && (this.tray === 'canvas' || (this.tray && !this.tabOk(e, this.tray)))) this.tray = null;
    f.querySelectorAll('[data-t]').forEach(b => {
      if (e) b.disabled = !this.tabOk(e, b.dataset.t);
      b.setAttribute('aria-pressed', String(this.tray === b.dataset.t));
    });
    f.querySelector('[data-b="canvas"]')?.setAttribute('aria-pressed', String(this.tray === 'canvas'));
    this.renderTray(); this.renderPill();
  }
  tabOk(e, t) {
    if (e.k === 'cell') return t === 'edit' || t === 'format' || t === 'opacity';
    if (e.k === 'sticker') return t !== 'format';
    return true;
  }
  toolTap(t) {
    const e = this.sel && this.find(this.sel);
    if (!e) {
      haptic('select');
      return ({ media: () => this.mediaSheet(), text: () => this.addText(), sticker: () => this.stickerSheet(), shape: () => this.shapeSheet(), add: () => this.newLayerSheet() })[t]?.();
    }
    if (t === 'edit' && e.k === 'text') return this.editText(e);
    if (t === 'edit' && !e.ph && (e.k === 'cell' || e.k === 'img')) return this.pick({ mode: e.k === 'cell' ? 'fill' : 'replace', el: e.id, cell: e.k === 'cell' ? e.id : null });
    this.toggleTray(t);
  }
  toggleTray(t) { this.tray = this.tray === t ? null : t; haptic('select'); this.bar(); }
  renderTray() {
    const t = this.trayEl; if (!t) return;
    const e = this.sel && this.find(this.sel), tab = this.tray;
    if (!tab) { t.classList.remove('on'); t.setAttribute('aria-hidden', 'true'); this.fitStage(); return; }
    const html = this['tray_' + tab]?.(e); if (html == null) { this.tray = null; t.classList.remove('on'); this.fitStage(); return; }
    const was = t.classList.contains('on'), sc = t.querySelector('.pj-tiles')?.scrollLeft || 0;
    t.innerHTML = `<div class="pj-tray-in">${html}</div>`;
    if (was && t.dataset.tab === tab + (e?.id || '')) { const tl = t.querySelector('.pj-tiles'); if (tl) tl.scrollLeft = sc; }
    t.dataset.tab = tab + (e?.id || '');
    t.setAttribute('aria-hidden', 'false');
    this.wireTray(e);
    if (!was) requestAnimationFrame(() => t.classList.add('on'));
    this.fitStage();
  }
  /** While a tray is open the pages shrink to sit above it, the way Photos makes room for its editing panel. */
  fitStage() {
    if (!this.track) return;
    let z = 1;
    if (this.tray && this.trayEl.innerHTML) {
      const t = this.trayEl, trayTop = this.ed.clientHeight - parseFloat(getComputedStyle(t).bottom) - t.offsetHeight;
      const need = (isStory(this.doc) ? 0 : HEAD) + this.sh, avail = trayTop - this.stage.offsetTop - 12;
      z = clamp(avail / need, 0.5, 1);
    }
    if (Math.abs(z - (this.zoom || 1)) < 0.004 && this.track.style.transform) return;
    this.zoom = z;
    this.track.style.transformOrigin = `${this.pad + this.cur * this.sw + this.sw / 2}px 0`;
    this.track.style.transform = z < 0.999 ? `scale(${z.toFixed(4)})` : '';
  }
  renderPill() {
    const e = this.sel && this.find(this.sel), p = this.pill; if (!p) return;
    const inner = p.firstElementChild, b = (a, i, l, cls = '') => `<button data-p="${a}" class="${cls}" aria-label="${l}">${ic(i)}</button>`;
    if (!e || this.drawMode) { p.classList.remove('on'); p.dataset.for = ''; return; }
    if (p.dataset.for !== e.id) {
      p.dataset.for = e.id;
      inner.innerHTML = e.k === 'cell'
        ? `${b('replace', 'i-photos', e.ph ? 'Replace photo' : 'Choose photo')}${e.ph ? b('swap', 'i-swap', 'Swap with another cell') : ''}${e.ph ? b('clear', 'i-trash', 'Remove photo', 'danger') : ''}`
        : `${b('delete', 'i-trash', 'Delete layer', 'danger')}${b('dup', 'i-copy', 'Duplicate layer')}${b('more', 'i-more', 'More')}`;
      inner.querySelectorAll('[data-p]').forEach(x => x.addEventListener('click', () => this.layerAct(x.dataset.p)));
      p.classList.remove('on');
    }
    this.placePill();
  }
  placePill() {
    const p = this.pill, e = this.sel && this.find(this.sel);
    if (!p || !e || this.drawMode || !this.canvases?.length || e.hidden || this.gest?.moved || this.swap) { p?.classList.remove('on'); return; }
    const b = aabb(this.doc, e), r = this.canvases[0].getBoundingClientRect(), er = this.ed.getBoundingClientRect(), sr = this.stage.getBoundingClientRect(), k = r.width;
    const cx = r.left + (b.x + b.w / 2) * k - er.left;
    const visL = Math.max(sr.left, r.left + b.x * k), visR = Math.min(sr.right, r.left + (b.x + b.w) * k);
    if (visR - visL < 16) { p.classList.remove('on'); return; }
    let top = r.top + b.y * k - er.top - 52;
    if (top < sr.top - er.top + 2) top = r.top + (b.y + b.h) * k - er.top + 12;
    top = clamp(top, sr.top - er.top + 2, sr.bottom - er.top - 46);
    const pw = p.offsetWidth || 132, left = clamp(cx - pw / 2, 12, er.width - pw - 12);
    p.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    p.classList.add('on');
  }
  async layerAct(a) {
    const d = this.doc, e = this.sel && this.find(this.sel); if (!e) return;
    const done = () => { this.commit(); this.bar(); this.requestDraw(true); };
    if (a === 'delete') { d.els = d.els.filter(q => q !== e); this.sel = null; this.crop = null; haptic('rigid'); return done(); }
    if (a === 'dup') {
      const c = { ...JSON.parse(JSON.stringify(e)), id: uid(), x: e.x + 0.04, y: e.y + 0.04 };
      d.els.splice(d.els.indexOf(e) + 1, 0, c); this.sel = c.id; haptic('light'); return done();
    }
    if (a === 'replace') return this.pick({ mode: e.k === 'cell' && !e.ph ? 'fill' : 'replace', el: e.id, cell: e.id });
    if (a === 'swap') return this.startSwap();
    if (a === 'clear') { e.ph = null; haptic('rigid'); return done(); }
    if (a === 'more') {
      const r = await actionSheet({ title: layerName(e), actions: [{ label: 'Bring to Front', value: 'front' }, { label: 'Send to Back', value: 'back' }, { label: 'Hide Layer', value: 'hide' }] });
      if (r === 'front' || r === 'back') return this.restack(e, r);
      if (r === 'hide') { e.hidden = true; this.sel = null; haptic('select'); toast('Hidden. Show it again from Layers.', 1800); return done(); }
    }
  }
  restack(e, how) {
    const els = this.doc.els, i = els.indexOf(e);
    const j = how === 'front' ? els.length - 1 : how === 'back' ? 0 : how === 'fwd' ? i + 1 : i - 1;
    if (j < 0 || j >= els.length || j === i) { toast(how === 'front' || how === 'fwd' ? 'Already in front' : 'Already at the back', 1200); return; }
    els.splice(i, 1); els.splice(j, 0, e);
    haptic('select'); this.commit(); this.requestDraw(true); if (this.tray) this.renderTray();
  }

  // ------------------------------------------------------------------ trays
  slider(key, label, min, max, step, val, fmt, def = null) {
    const p = ((val - min) / (max - min)) * 100;
    return `<label class="st-sl inline"><span>${label}</span><input type="range" data-sl="${key}" min="${min}" max="${max}" step="${step}" value="${val}" ${def != null ? `data-default="${def}"` : ''} style="--p:${p}%${min < 0 && max > 0 ? `;--a:${(-min / (max - min)) * 100}%` : ''}" aria-label="${label}"><output class="num">${fmt(val)}</output></label>`;
  }
  swatches(key, val, { none = false } = {}) {
    val = (val || '').toLowerCase();
    const custom = val && !COLORS.some(s => s[0] === val);
    return `<div class="st-swatches" role="radiogroup">${none ? `<button class="st-sw none" data-${key}="" aria-label="None" aria-checked="${!val}" role="radio"></button>` : ''}${COLORS.map(([c, n]) => `<button class="st-sw" data-${key}="${c}" style="--c:${c}" aria-label="${n}" aria-checked="${c === val}" role="radio"></button>`).join('')}
      <label class="st-sw custom" aria-label="Custom colour" style="--c:${custom ? val : 'transparent'}" aria-checked="${!!custom}"><input type="color" data-${key}-custom value="${val || '#888888'}"></label></div>`;
  }
  acts(list) { return `<div class="st-acts">${list.map(([a, i, l, cls = '', on = false]) => `<button data-a="${a}" class="${cls}" aria-pressed="${on}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`; }
  tray_canvas() {
    const d = this.doc, f = d.filter && lookById(d.filter.id) ? d.filter : null;
    const first = pidsOf(d)[0], picks = this.picks?.pid === first ? this.picks.ids : [];
    if (first != null && this.picks?.pid !== first) this.suggestFor(first);
    const order = [...picks, ...LOOKS.map(l => l.id).filter(id => !picks.includes(id))];
    const cells = d.els.some(e => e.k === 'cell');
    return `<div class="pj-cap">Size</div>
      <div class="seg pj-seg" role="group" aria-label="Size">${SIZES.map(([a, n]) => `<button data-size="${a}" aria-pressed="${d.aspect === a}">${a === '9:16' ? 'Story' : a}</button>`).join('')}</div>
      <div class="pj-cap">Background</div>${this.swatches('bg', d.bg)}
      ${pidsOf(d).length ? `<div class="pj-cap">Filter for every photo</div><div class="pj-tiles st-fontrow">${[['none', 'None'], ...order.map(id => [id, lookById(id).name])].map(([id, n]) => `<button class="chip" data-filter="${id}" aria-pressed="${(f?.id || 'none') === id}">${picks.includes(id) ? '<i class="st-pick" aria-label="Suggested">✦</i>' : ''}${esc(n)}</button>`).join('')}</div>
      ${f ? this.slider('filterAmount', 'Amount', 0, 100, 1, f.amount ?? 100, v => String(Math.round(v)), 100) : ''}` : ''}
      ${cells ? `<div class="pj-cap">Grid</div>${this.gridSliders()}` : ''}`;
  }
  gridSliders() {
    const d = this.doc, px = v => Math.round(v * 1080) + ' px';
    return `${this.slider('margin', 'Border', 0, 0.1, 0.002, d.margin, px, 0)}${this.slider('gap', 'Spacing', 0, 0.06, 0.002, d.gap, px)}${this.slider('radius', 'Corners', 0, 0.08, 0.002, d.radius, px, 0)}`;
  }
  tray_edit(e) {
    if (e.k === 'cell' || e.k === 'img') {
      if (!e.ph) return null;
      return `${this.acts([['replace', 'i-photos', 'Replace'], ...(e.k === 'img' ? [['crop', 'i-crop', 'Crop', '', this.crop === e.id]] : [['swap', 'i-swap', 'Swap']]), ['reset', 'i-fit', 'Reset'], ...(e.k === 'cell' ? [['clear', 'i-close', 'Remove', 'danger']] : [])])}
        ${this.slider('zoom', 'Zoom', 1, 4, 0.01, e.ph.z, v => (+v).toFixed(2) + '×', 1)}`;
    }
    if (e.k === 'shape') {
      const grp = shapeOf(e.shape).group;
      return `<div class="pj-tiles">${SHAPES.filter(s => s.group === grp).map(s => `<button class="pj-tile" data-shape="${s.id}" aria-pressed="${e.shape === s.id}" aria-label="${s.label}"><canvas data-paint="shape:${s.id}"></canvas></button>`).join('')}</div>`;
    }
    if (e.k === 'sticker') {
      const a = e.adj || {}, sign = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v));
      return `${this.acts([['restk', 'i-swap', 'Replace'], ['adjreset', 'i-fit', 'Reset', '', false]])}
        ${STICKER_ADJUST.map(([k, l, min, max]) => this.slider('adj-' + k, l, min, max, 1, Math.round(a[k] || 0), sign, 0)).join('')}`;
    }
    if (e.k === 'widget') {
      const dt = new Date(e.ts || Date.now()), iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      return `<div class="pj-tiles">${WIDGETS.map(w => `<button class="pj-tile wide" data-wk="${w.id}" aria-pressed="${e.wk === w.id}" aria-label="${w.name}"><canvas data-paint="widget:${w.id}"></canvas></button>`).join('')}</div>
        <label class="pj-field"><span>Date</span><input type="date" data-date value="${iso}"></label>`;
    }
    if (e.k === 'draw') return `<p class="pj-note">A drawing moves, sizes and turns like any layer. To add more ink, start a new drawing.</p>${this.acts([['newdraw', 'i-draw', 'New Drawing']])}`;
    return null;
  }
  tray_format(e) {
    if (e.k === 'text') {
      return `<div class="pj-tiles st-fontrow">${Object.entries(FONTS).map(([k, F]) => `<button class="chip" data-setfont="${k}" aria-pressed="${e.font === k}"><span style="font:${F.font(14)}">${F.label}</span></button>`).join('')}</div>
        <div class="seg pj-seg" role="group" aria-label="Alignment">${['left', 'center', 'right'].map(a => `<button data-talign="${a}" aria-pressed="${e.align === a}" aria-label="Align ${a}">${ic('i-align-' + a)}</button>`).join('')}</div>
        <div class="pj-cap">Colour</div>${this.swatches('color', e.color)}
        <div class="pj-cap">Highlight</div>${this.swatches('hl', e.hl || '', { none: true })}
        ${this.slider('tsize', 'Size', 20, 400, 1, Math.round(e.size * 1080), v => Math.round(v) + ' px')}`;
    }
    if (e.k === 'shape') {
      const line = isLine(e.shape);
      return `<div class="pj-cap">Colour</div>${this.swatches('fill', e.fill)}
        ${line ? '' : `<div class="seg pj-seg" role="group" aria-label="Style"><button data-sfill="fill" aria-pressed="${!e.line}">Fill</button><button data-sfill="line" aria-pressed="${!!e.line}">Outline</button></div>`}
        ${line || e.line ? this.slider('sw', 'Weight', 2, 60, 1, Math.round((e.sw ?? (line ? 0.008 : 0.012)) * 1080), v => Math.round(v) + ' px') : ''}
        ${e.shape === 'rounded' ? this.slider('srad', 'Corners', 4, 50, 1, Math.round((e.rad ?? 0.18) * 100), v => Math.round(v) + '%') : ''}`;
    }
    if (e.k === 'img') {
      return `<div class="pj-cap">Frame</div><div class="pj-tiles">${FRAMES.map(([id, n, ar]) => `<button class="pj-tile frame" data-fr="${id}" aria-pressed="${(e.fr || 'none') === id}" aria-label="${n}"><canvas data-paint="frame:${id}:${ar}"></canvas><span>${n}</span></button>`).join('')}</div>
        <div class="seg pj-seg" role="group" aria-label="Shadow"><button data-shadow="0" aria-pressed="${!e.shadow}">No shadow</button><button data-shadow="1" aria-pressed="${!!e.shadow}">Shadow</button></div>`;
    }
    if (e.k === 'cell') return `<div class="pj-cap">Grid</div>${this.gridSliders()}`;
    if (e.k === 'widget') return `<div class="pj-cap">Colour</div>${this.swatches('wcolor', e.color || widgetOf(e.wk).color)}`;
    if (e.k === 'draw') {
      const wd = Math.max(...e.strokes.map(s => s.wd), 0.002);
      return `<div class="pj-cap">Ink</div>${this.swatches('dcolor', e.strokes[0]?.c || '#1c1c1e')}${this.slider('dwd', 'Weight', 2, 60, 1, Math.round(wd * 1080), v => Math.round(v) + ' px')}`;
    }
    return null;
  }
  tray_align(e) {
    if (e.k === 'cell') return null;
    const b = (a, i, l) => `<button data-al="${a}" aria-label="${l}">${ic(i)}<span>${l}</span></button>`;
    return `<div class="st-acts pj-align">${b('l', 'i-al-l', 'Left')}${b('c', 'i-al-ch', 'Centre')}${b('r', 'i-al-r', 'Right')}</div>
      <div class="st-acts pj-align">${b('t', 'i-al-t', 'Top')}${b('m', 'i-al-cv', 'Middle')}${b('b', 'i-al-b', 'Bottom')}</div>
      ${e.k === 'img' || e.k === 'shape' ? this.acts([['fillpage', 'i-expand', 'Fill Page']]) : ''}`;
  }
  tray_position(e) {
    if (e.k === 'cell') return null;
    const deg = Math.round(((((e.rot || 0) * 180) / Math.PI + 540) % 360) - 180);
    const size = e.k === 'text' ? this.slider('tsize', 'Size', 20, 400, 1, Math.round(e.size * 1080), v => Math.round(v) + ' px') : this.slider('lsize', 'Size', 5, 300, 1, Math.round(e.w * 100), v => Math.round(v) + '%');
    return `${this.acts([['front', 'i-front', 'Front'], ['fwd', 'i-chev-right', 'Forward'], ['bwd', 'i-chev-left', 'Backward'], ['back', 'i-back', 'Back'], ...(e.k !== 'text' ? [['flip', 'i-mirror', 'Flip', '', !!e.flip]] : [])])}
      ${this.slider('rot', 'Rotate', -180, 180, 1, deg, v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '°', 0)}${size}`;
  }
  tray_opacity(e) { return this.slider('op', 'Opacity', 0, 100, 1, Math.round((e.op ?? 1) * 100), v => Math.round(v) + '%', 100); }

  wireTray(e) {
    const b = this.trayEl, d = this.doc;
    const redraw = () => { this.requestDraw(true); };
    const after = () => { this.commit(); this.renderTray(); redraw(); };
    // thumbnails for shapes, stickers, widgets and frames
    b.querySelectorAll('canvas[data-paint]').forEach(c => this.paint(c, c.dataset.paint, e));
    // colours
    const colourKeys = { bg: v => { d.bg = v; this.track.style.setProperty('--seam', isDark(v) ? 'rgba(255,255,255,.5)' : 'rgba(0,0,0,.28)'); }, color: v => { e.color = v; }, hl: v => { e.hl = v || null; }, fill: v => { e.fill = v; }, wcolor: v => { e.color = v; }, dcolor: v => { e.strokes.forEach(s => { s.c = v; }); } };
    for (const [key, set] of Object.entries(colourKeys)) {
      b.querySelectorAll(`[data-${key}]`).forEach(x => x.addEventListener('click', () => { set(x.getAttribute(`data-${key}`)); haptic('select'); after(); }));
      const cc = b.querySelector(`[data-${key}-custom]`);
      if (cc) { cc.addEventListener('input', () => { set(cc.value); cc.parentElement.style.setProperty('--c', cc.value); redraw(); }); cc.addEventListener('change', after); }
    }
    // sliders: live while dragging, one undo step on release
    const S = {
      zoom: v => { e.ph.z = v; const im = this.imgOf(e.ph.pid); if (im) clampCrop(e.ph, e.k === 'cell' ? cellBox(d, e) : innerRect(e), im.bmp.width, im.bmp.height); return v.toFixed(2) + '×'; },
      rot: v => { e.rot = (v * Math.PI) / 180; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '°'; },
      tsize: v => { e.size = v / 1080; return Math.round(v) + ' px'; },
      lsize: v => { const s0 = JSON.parse(JSON.stringify(e)); this.scaleEl(e, s0, (v / 100) / e.w); return Math.round(v) + '%'; },
      op: v => { e.op = v / 100; return Math.round(v) + '%'; },
      sw: v => { e.sw = v / 1080; return Math.round(v) + ' px'; },
      srad: v => { e.rad = v / 100; return Math.round(v) + '%'; },
      dwd: v => { e.strokes.forEach(s => { s.wd = v / 1080; }); return Math.round(v) + ' px'; },
      filterAmount: v => { d.filter.amount = v; return String(Math.round(v)); },
      ...Object.fromEntries(STICKER_ADJUST.map(([k]) => ['adj-' + k, v => { e.adj = { ...(e.adj || {}), [k]: v }; if (!hasAdjust(e.adj)) e.adj = null; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v)); }])),
      margin: v => { d.margin = v; return Math.round(v * 1080) + ' px'; }, gap: v => { d.gap = v; return Math.round(v * 1080) + ' px'; }, radius: v => { d.radius = v; return Math.round(v * 1080) + ' px'; },
    };
    b.querySelectorAll('[data-sl]').forEach(x => {
      const k = x.dataset.sl, out = x.parentElement.querySelector('output');
      x.addEventListener('input', () => { const v = +x.value; x.style.setProperty('--p', ((v - x.min) / (x.max - x.min)) * 100 + '%'); out.textContent = S[k](v); if (k !== 'filterAmount') { redraw(); this.placePill(); } });
      x.addEventListener('change', () => { this.commit(); if (k === 'filterAmount') this.refilterAll(); });
    });
    // choices
    const on = (sel, fn) => b.querySelectorAll(sel).forEach(x => x.addEventListener('click', () => fn(x)));
    on('[data-size]', x => this.setAspect(x.dataset.size));
    on('[data-filter]', x => { const id = x.dataset.filter; d.filter = id === 'none' ? null : { id, amount: d.filter?.amount ?? 80 }; haptic('select'); this.commit(); this.renderTray(); this.refilterAll(); });
    on('[data-setfont]', x => { e.font = x.dataset.setfont; haptic('select'); after(); });
    on('[data-talign]', x => { e.align = x.dataset.talign; haptic('select'); after(); });
    on('[data-sfill]', x => { e.line = x.dataset.sfill === 'line'; haptic('select'); after(); });
    on('[data-shape]', x => { e.shape = x.dataset.shape; haptic('select'); after(); });

    on('[data-wk]', x => { const c = center(e), ar = widgetOf(x.dataset.wk).ar, h = e.h; e.wk = x.dataset.wk; e.color = widgetOf(e.wk).color; e.w = h * ar; e.x = c.x - e.w / 2; haptic('select'); after(); });
    on('[data-fr]', x => { setFrame(e, x.dataset.fr); haptic('select'); after(); });
    on('[data-shadow]', x => { e.shadow = x.dataset.shadow === '1'; haptic('select'); after(); });
    on('[data-al]', x => this.align(e, x.dataset.al));
    const dt = b.querySelector('[data-date]');
    if (dt) dt.addEventListener('change', () => { const [y, m, dd] = dt.value.split('-').map(Number); if (y) { const t = new Date(e.ts || Date.now()); t.setFullYear(y, m - 1, dd); e.ts = t.getTime(); after(); } });
    const act = {
      replace: () => this.pick({ mode: 'replace', el: e.id }), swap: () => this.startSwap(),
      crop: () => this.setCrop(this.crop === e.id ? null : e.id),
      reset: () => { e.ph.z = 1; e.ph.cx = 0.5; e.ph.cy = 0.5; haptic('select'); after(); },
      clear: () => this.layerAct('clear'),
      newdraw: () => { this.select(null); this.startDraw(); },
      restk: () => this.stickerSheet({ replace: e }),
      adjreset: () => { e.adj = null; haptic('select'); after(); },
      front: () => this.restack(e, 'front'), back: () => this.restack(e, 'back'), fwd: () => this.restack(e, 'fwd'), bwd: () => this.restack(e, 'bwd'),
      flip: () => { e.flip = !e.flip; haptic('select'); after(); },
      fillpage: () => { const H = hOf(d), s = clamp(Math.floor(center(e).x), 0, d.slides - 1); Object.assign(e, { x: s, y: 0, w: 1, h: H, rot: 0 }); haptic('select'); after(); },
    };
    on('[data-a]', x => act[x.dataset.a]?.());
  }
  paint(c, spec, e) {
    const [kind, id, ar] = spec.split(':');
    if (kind === 'shape') { const s = shapeOf(id); paintThumb(c, (g, w, h, k) => drawShape(g, { shape: id, fill: '#f5f3ef', sw: isLine(id) ? 0.05 : 0.02 }, w, h, k), Math.min(s.ar, 3)); }
    if (kind === 'sticker') paintThumb(c, (g, w, h) => drawSticker(g, { st: id }, w, h), stickerOf(id).ar);
    if (kind === 'widget') { const wd = widgetOf(id); paintThumb(c, (g, w, h) => drawWidget(g, { wk: id, ts: e?.ts || Date.now(), color: wd.color === '#1c1c1e' ? '#f5f3ef' : wd.color }, w, h), Math.min(wd.ar, 4)); }
    if (kind === 'frame') paintThumb(c, (g, w, h) => { g.translate(w / 2, h / 2); drawImgLayer(g, { w, h, fr: id, ph: null }, null, null, true, '#262628', 1); g.fillStyle = 'rgba(242,162,58,.5)'; const r = innerRect({ w, h, fr: id }); if (id === 'circle') { g.beginPath(); g.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); g.fill(); } else if (id === 'arch') { const R = Math.min(w / 2, h); g.beginPath(); g.moveTo(-w / 2, h / 2); g.lineTo(-w / 2, -h / 2 + R); g.arc(0, -h / 2 + R, w / 2, Math.PI, 0); g.lineTo(w / 2, h / 2); g.closePath(); g.fill(); } else { rr(g, r.x, r.y, r.w, r.h, id === 'round' ? Math.min(w, h) * 0.08 : 0); g.fill(); } }, +ar);
  }
  align(e, how) {
    const d = this.doc, H = hOf(d), s = clamp(Math.floor(center(e).x), 0, d.slides - 1), b = aabb(d, e);
    let dx = 0, dy = 0;
    if (how === 'l') dx = s - b.x; if (how === 'c') dx = s + 0.5 - (b.x + b.w / 2); if (how === 'r') dx = s + 1 - (b.x + b.w);
    if (how === 't') dy = -b.y; if (how === 'm') dy = H / 2 - (b.y + b.h / 2); if (how === 'b') dy = H - (b.y + b.h);
    e.x += dx; e.y += dy; haptic('detent'); this.commit(); this.requestDraw(true);
  }
  setAspect(a) {
    const d = this.doc; if (a === d.aspect) return;
    if (a === '9:16' && d.slides > 1) return toast('A story is a single page. Delete the other pages first.', 2200);
    setAspect(d, a); haptic('select'); this.commit(); this.rebuildTrack(); this.scrollToSlide(this.cur, false); this.renderTray();
  }

  // ------------------------------------------------------------------ sheets
  openSheet({ title, html, wire, cls = '', onClose = null }) {
    const sh = this.sheetEl, was = sh.classList.contains('on');
    const fill = () => {
      sh.className = `pj-sheet ${cls}${was ? ' on' : ''}`;
      sh.setAttribute('aria-label', title);
      sh.innerHTML = `<div class="pj-grab" aria-hidden="true"></div><header class="pj-shead"><h2>${title}</h2><button class="pj-x" data-sx aria-label="Close">${ic('i-close')}</button></header><div class="pj-sbody">${html}</div>`;
      sh.querySelector('[data-sx]').addEventListener('click', () => this.closeSheet());
    };
    this.sheetClose = onClose;
    if (was) {
      // one sheet leading to the next: the content changes in place and the sheet's height follows it
      const h0 = sh.offsetHeight; fill(); const h1 = sh.offsetHeight;
      sh.style.transition = 'none'; sh.style.height = h0 + 'px'; void sh.offsetHeight;
      sh.style.transition = 'height .4s var(--sheet)'; sh.style.height = h1 + 'px';
      sh.querySelector('.pj-sbody').animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.23,1,.32,1)' });
      clearTimeout(this.sheetT); this.sheetT = setTimeout(() => { sh.style.height = ''; sh.style.transition = ''; }, 420);
    } else {
      fill(); sh.style.transform = ''; this.sscrim.classList.add('on');
      requestAnimationFrame(() => sh.classList.add('on'));
    }
    wire?.(sh.querySelector('.pj-sbody'), () => this.closeSheet());
    haptic('soft');
  }
  closeSheet() {
    const sh = this.sheetEl; if (!sh.classList.contains('on')) return;
    sh.classList.remove('on'); sh.style.transform = ''; this.sscrim.classList.remove('on');
    const c = this.sheetClose; this.sheetClose = null; c?.();
  }
  wireSheetDrag() {
    const sh = this.sheetEl; let d = null;
    sh.addEventListener('pointerdown', e => {
      if (!e.target.closest('.pj-grab, .pj-shead') || e.target.closest('button')) return;
      d = { y: e.clientY, t: performance.now(), dy: 0 }; try { sh.setPointerCapture(e.pointerId); } catch { /* fine */ }
      sh.style.transition = 'none';
    });
    sh.addEventListener('pointermove', e => {
      if (!d) return; const raw = e.clientY - d.y;
      d.dy = raw > 0 ? raw : raw * 0.18;                   // a little give upwards, like rubber
      sh.style.transform = `translateY(${d.dy}px)`;
    });
    const end = () => {
      if (!d) return; const v = d.dy / Math.max(1, performance.now() - d.t);
      sh.style.transition = '';
      if (d.dy > 90 || v > 0.55) this.closeSheet(); else sh.style.transform = '';
      d = null;
    };
    sh.addEventListener('pointerup', end); sh.addEventListener('pointercancel', end);
  }
  newLayerSheet() {
    const T = [['media', 'i-image', 'Media'], ['text', 'i-type', 'Text'], ['sticker', 'i-sticker', 'Sticker'], ['frame', 'i-frame', 'Frame'], ['grid', 'i-grid', 'Grid'], ['draw', 'i-draw', 'Drawing'], ['widget', 'i-widget', 'Widget'], ['shape', 'i-shape', 'Shape']];
    this.openSheet({
      title: 'New Layer', cls: 'pj-kinds-sheet',
      html: `<div class="pj-kinds">${T.map(([k, i, l]) => `<button class="pj-kind" data-kind="${k}"><span>${ic(i)}</span><b>${l}</b></button>`).join('')}</div>`,
      wire: b => b.querySelectorAll('[data-kind]').forEach(x => x.addEventListener('click', () => {
        haptic('select');
        ({ media: () => this.mediaSheet(), text: () => { this.closeSheet(); this.addText(); }, sticker: () => this.stickerSheet(), frame: () => this.frameSheet(), grid: () => this.gridSheet(), draw: () => { this.closeSheet(); this.startDraw(); }, widget: () => this.widgetSheet(), shape: () => this.shapeSheet() })[x.dataset.kind]?.();
      })),
    });
  }
  mediaSheet() {
    const rows = [['lib', 'i-photos', 'Library', 'Photos taken or developed in Pardus'], ['photos', 'i-image', 'Photos', 'From your iPhone’s photo library'], ['file', 'i-file', 'File', 'An image saved in Files']];
    this.openSheet({
      title: 'Media',
      html: `<div class="pj-list">${rows.map(([k, i, l, s]) => `<button class="pj-row" data-m="${k}"><span class="pj-ic">${ic(i)}</span><span class="pj-rt"><b>${l}</b><span>${s}</span></span>${ic('i-chev-right', 'i chev')}</button>`).join('')}</div>`,
      wire: b => b.querySelectorAll('[data-m]').forEach(x => x.addEventListener('click', async () => {
        const m = x.dataset.m; this.closeSheet();
        if (m === 'lib') return this.pick({ mode: 'float' });
        const ids = await this.importFrom(m === 'file' ? 'file' : 'photos');
        if (ids.length) this.usePhotos(ids, { mode: 'float' });
      })),
    });
  }
  // Stickers come in drawers: Tape, Paper, Botanicals, Film, Stamps & Labels, Doodles, Classic. Search looks in all
  // of them. Thumbnails are painted a few per frame, only for the drawer that is open, so the sheet opens at once.
  stickerSheet({ replace = null } = {}) {
    preloadStickers(STICKERS.filter(s => s.img));   // the photographed ones start loading while the sheet rises
    const cur = this.stickerCat || STICKER_CATS[0].id;
    this.openSheet({
      title: replace ? 'Replace Sticker' : 'Stickers', cls: 'tall',
      html: `<label class="pj-search">${ic('i-search')}<input type="search" placeholder="Search stickers" enterkeyhint="search" autocomplete="off" autocorrect="off" aria-label="Search stickers"></label>
        <div class="pj-cats" role="tablist" aria-label="Sticker categories">${STICKER_CATS.map(c => `<button class="chip" role="tab" data-tab="${c.id}" aria-pressed="${c.id === cur}">${esc(c.name)}</button>`).join('')}</div>
        <div class="pj-grid3 pj-stk">${STICKERS.map(s => `<button class="pj-gtile paper" data-st="${s.id}" data-cat="${s.cat}" data-tags="${esc(s.name.toLowerCase() + ' ' + s.tags)}" aria-label="${esc(s.name)}" hidden><canvas></canvas></button>`).join('')}</div>
        <p class="pj-empty" hidden>No stickers match.</p>`,
      wire: (b, close) => {
        const tiles = [...b.querySelectorAll('[data-st]')], painted = new WeakSet(), q = b.querySelector('input'), empty = b.querySelector('.pj-empty'), grid = b.querySelector('.pj-stk');
        let cat = cur, queue = [], raf = 0;
        const pump = () => { raf = 0; const t0 = performance.now(); while (queue.length && performance.now() - t0 < 10) { const x = queue.shift(); if (x.hidden || painted.has(x)) continue; const s = stickerOf(x.dataset.st);
          if (!stickerReady(s)) { painted.add(x); preloadStickers([s]).then(() => { painted.delete(x); if (!x.hidden) { queue.push(x); if (!raf) raf = requestAnimationFrame(pump); } }); continue; }
          painted.add(x); paintThumb(x.querySelector('canvas'), (g, w, h) => drawSticker(g, { st: s.id }, w, h), s.ar); x.classList.add('on'); } if (queue.length) raf = requestAnimationFrame(pump); };
        const show = () => {
          const t = q.value.trim().toLowerCase(); let n = 0;
          tiles.forEach(x => { const hit = t ? x.dataset.tags.includes(t) : x.dataset.cat === cat; x.hidden = !hit; n += hit; });
          b.querySelectorAll('[data-tab]').forEach(c => c.setAttribute('aria-pressed', String(!t && c.dataset.tab === cat)));
          empty.hidden = n > 0; queue = tiles.filter(x => !x.hidden && !painted.has(x)); if (!raf) raf = requestAnimationFrame(pump);
        };
        b.querySelectorAll('[data-tab]').forEach(c => c.addEventListener('click', () => {
          if (cat === c.dataset.tab && !q.value) return;
          cat = this.stickerCat = c.dataset.tab; q.value = ''; haptic('select'); grid.scrollTop = 0; show();
          c.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
        }));
        q.addEventListener('input', show);
        tiles.forEach(x => x.addEventListener('click', () => { close(); if (replace) this.swapSticker(replace, x.dataset.st); else this.addSticker(x.dataset.st); }));
        show();
      },
    });
  }
  shapeSheet() {
    const tile = s => `<button class="pj-gtile${s.group === 'lines' ? ' line' : ''}" data-sh="${s.id}" aria-label="${s.label}"><canvas></canvas></button>`;
    this.openSheet({
      title: 'Shapes', cls: 'tall',
      html: `<div class="pj-cap">Basic</div><div class="pj-grid4">${SHAPES.filter(s => s.group === 'basic').map(tile).join('')}</div>
        <div class="pj-cap">Lines</div><div class="pj-grid3">${SHAPES.filter(s => s.group === 'lines').map(tile).join('')}</div>`,
      wire: (b, close) => b.querySelectorAll('[data-sh]').forEach(x => {
        this.paint(x.querySelector('canvas'), 'shape:' + x.dataset.sh);
        x.addEventListener('click', () => { close(); this.addShape(x.dataset.sh); });
      }),
    });
  }
  frameSheet() {
    this.openSheet({
      title: 'Frames',
      html: `<div class="pj-grid3">${FRAMES.filter(f => f[0] !== 'none').map(([id, n, ar]) => `<button class="pj-gtile labelled" data-frm="${id}:${ar}"><canvas></canvas><span>${n}</span></button>`).join('')}</div>
        <p class="pj-note">A frame is an empty photo layer. Tap it to choose the picture.</p>`,
      wire: (b, close) => b.querySelectorAll('[data-frm]').forEach(x => {
        this.paint(x.querySelector('canvas'), 'frame:' + x.dataset.frm);
        x.addEventListener('click', () => { close(); const [id, ar] = x.dataset.frm.split(':'); this.addFrame(id, +ar); });
      }),
    });
  }
  gridSheet() {
    const d = this.doc, H = hOf(d), cur = (d.layouts[this.cur] || '').split(':')[0];
    const tile = L => {
      const s = 100, w = 46 * L.span, h = 46 * H;
      const cells = L.cells(H).map(([x, y, cw, chh]) => `<rect x="${x * s + 4}" y="${y * s + 4}" width="${Math.max(1, cw * s - 8)}" height="${Math.max(1, chh * s - 8)}" rx="5"/>`).join('');
      const seams = Array.from({ length: L.span - 1 }, (_, i) => `<line x1="${(i + 1) * s}" y1="0" x2="${(i + 1) * s}" y2="${H * s}"/>`).join('');
      return `<button class="st-lay" data-layout="${L.id}" aria-pressed="${cur === L.id}" aria-label="${L.label}"><svg viewBox="0 0 ${L.span * s} ${H * s}" style="width:${w}px;height:${h}px">${cells}${seams}</svg><span>${L.label}</span></button>`;
    };
    const one = LAYOUTS.filter(l => l.span === 1), many = isStory(d) ? [] : LAYOUTS.filter(l => l.span > 1);
    this.openSheet({
      title: 'Grid', cls: 'tall',
      html: `<p class="pj-note">Photo cells for page ${this.cur + 1}. Tap a cell to fill it.</p><div class="pj-lays">${one.map(tile).join('')}</div>
        ${many.length ? `<div class="pj-cap">Across pages</div><div class="pj-lays">${many.map(tile).join('')}</div>` : ''}`,
      wire: (b, close) => b.querySelectorAll('[data-layout]').forEach(x => x.addEventListener('click', () => {
        const s = applyLayout(d, x.dataset.layout, this.cur); haptic('select'); this.commit(); close();
        this.rebuildTrack(); this.bar(); if (s !== this.cur) this.scrollToSlide(s);
      })),
    });
  }
  widgetSheet() {
    this.openSheet({
      title: 'Widgets',
      html: `<div class="pj-grid2">${WIDGETS.map(w => `<button class="pj-gtile labelled wide" data-wg="${w.id}"><canvas></canvas><span>${w.name}</span></button>`).join('')}</div>`,
      wire: (b, close) => b.querySelectorAll('[data-wg]').forEach(x => {
        this.paint(x.querySelector('canvas'), 'widget:' + x.dataset.wg, { ts: this.defaultTs() });
        x.addEventListener('click', () => { close(); this.addWidget(x.dataset.wg); });
      }),
    });
  }
  layersSheet() {
    this.openSheet({ title: 'Layers', cls: 'tall', html: '<div data-layers></div>', wire: (b, close) => this.renderLayers(b.querySelector('[data-layers]'), close) });
  }
  renderLayers(box, close) {
    const d = this.doc, rows = [...d.els].reverse();
    if (!rows.length) { box.innerHTML = '<p class="pj-empty">No layers yet. Add one with the tools below.</p>'; return; }
    const pg = e => { const s = clamp(Math.floor(center(e).x + EPS), 0, d.slides - 1); return d.slides > 1 ? `Page ${s + 1}` : ''; };
    box.innerHTML = `<div class="pj-layers">${rows.map(e => `<div class="pj-lrow${e.id === this.sel ? ' on' : ''}${e.hidden ? ' off' : ''}" data-lid="${e.id}">
        <span class="pj-lthumb">${e.ph ? `<img alt="" data-thumb="${e.ph.pid}">` : e.k === 'text' ? `<b style="font:${fontOf(e).font(15)};color:${esc(e.color)}">Aa</b>` : e.k === 'cell' || e.k === 'img' ? ic('i-frame') : '<canvas></canvas>'}</span>
        <span class="pj-lname"><b>${esc(layerName(e))}</b><small>${[e.k === 'cell' ? 'Grid' : '', pg(e), e.op != null && e.op < 1 ? Math.round(e.op * 100) + '%' : ''].filter(Boolean).join(' · ')}</small></span>
        <button class="pj-eye" data-eye aria-label="${e.hidden ? 'Show' : 'Hide'} layer" aria-pressed="${!e.hidden}">${ic(e.hidden ? 'i-eye-off' : 'i-eye')}</button>
        <span class="pj-lgrip" data-lgrip aria-label="Drag to reorder">${ic('i-grip-h')}</span></div>`).join('')}</div>`;
    box.querySelectorAll('[data-thumb]').forEach(async im => { const r = await photos.get(+im.dataset.thumb); if (r) im.src = blobURL('t' + r.id, r.thumb || r.render || r.original); });
    box.querySelectorAll('.pj-lrow').forEach(row => {
      const e = this.find(row.dataset.lid), c = row.querySelector('canvas');
      if (c) paintThumb(c, (g, w, h, k) => (e.k === 'shape' ? drawShape(g, { ...e, fill: e.fill === '#000000' || e.fill === '#1c1c1e' ? '#f5f3ef' : e.fill }, w, h, k / 4) : e.k === 'sticker' ? drawSticker(g, e, w, h) : e.k === 'widget' ? drawWidget(g, { ...e, color: e.color === '#1c1c1e' ? '#f5f3ef' : e.color }, w, h) : drawStrokes(g, { strokes: e.strokes.map(s => ({ ...s, c: s.c === '#1c1c1e' || s.c === '#000000' ? '#f5f3ef' : s.c })) }, w, h, (w / e.w))), e.w / e.h);
      row.querySelector('[data-eye]').addEventListener('click', ev => {
        ev.stopPropagation(); e.hidden = !e.hidden; if (e.hidden && this.sel === e.id) this.sel = null;
        haptic('select'); this.commit(); this.requestDraw(true); this.bar(); this.renderLayers(box, close);
      });
      row.addEventListener('click', ev => {
        if (ev.target.closest('[data-lgrip], [data-eye]') || row.dataset.dragged) return;
        if (e.hidden) { e.hidden = false; this.commit(); }
        close(); this.select(e.id); this.scrollToSlide(clamp(Math.floor(center(e).x + EPS), 0, d.slides - 1));
      });
      // drag the handle to reorder: the row follows the finger, the others make room
      const grip = row.querySelector('[data-lgrip]');
      grip.addEventListener('pointerdown', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const all = [...box.querySelectorAll('.pj-lrow')], i0 = all.indexOf(row), rh = row.offsetHeight, st = { y: ev.clientY, t: i0 };
        try { grip.setPointerCapture(ev.pointerId); } catch { /* fine */ }
        row.classList.add('lift'); haptic('light');
        const mv = m => {
          const dy = m.clientY - st.y; row.style.transform = `translateY(${dy}px)`;
          const t = clamp(i0 + Math.round(dy / rh), 0, all.length - 1); if (t === st.t) return;
          st.t = t; haptic('tick');
          all.forEach((r, i) => { if (i === i0) return; const s = i > i0 && i <= t ? -1 : i < i0 && i >= t ? 1 : 0; r.style.transform = s ? `translateY(${s * rh}px)` : ''; });
        };
        const up = () => {
          grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
          row.classList.remove('lift');
          if (st.t === i0) { all.forEach(r => { r.style.transform = ''; }); return; }
          const order = all.map(r => r.dataset.lid); order.splice(st.t, 0, order.splice(i0, 1)[0]);
          d.els = order.reverse().map(id => this.find(id));
          haptic('detent'); this.commit(); this.requestDraw(true); this.renderLayers(box, close);
        };
        grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
      });
    });
  }

  // ------------------------------------------------------------------ adding layers
  pageCentre() { return { x: this.cur + 0.5, y: hOf(this.doc) / 2 }; }
  defaultTs() { const first = this.doc.els.find(e => e.ph); return (first && this.tsOf?.get(first.ph.pid)) || Date.now(); }
  place(e) {
    // a new layer lands in the middle of the page in view, nudged if another one already sits exactly there
    const c = this.pageCentre(), H = hOf(this.doc);
    let x = c.x - e.w / 2, y = c.y - e.h / 2, n = 0;
    while (n < 6 && this.doc.els.some(q => q.k !== 'cell' && q.k !== 'text' && Math.abs(q.x - x) < 0.01 && Math.abs(q.y - y) < 0.01)) { x += 0.04; y += 0.04; n++; }
    e.x = x; e.y = clamp(y, -e.h * 0.2, H - e.h * 0.8);
    this.doc.els.push(e); this.sel = e.id; haptic('light'); this.commit(); this.bar(); this.requestDraw(true);
    this.popIn();
  }
  /** The selection outline grows in from slightly small: a new layer seems to land rather than blink on. */
  popIn() {
    const c = this.canvases?.[this.cur]; if (!c) return;
    c.animate([{ transform: 'scale(.985)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.23,1,.32,1)' });
  }
  // sized by area, so a tall sprig and a long strip of tape arrive looking the same weight on the page
  addSticker(id) {
    const s = stickerOf(id), A = s.ar > 2.5 ? 0.05 : 0.1; let w = Math.sqrt(A * s.ar), h = w / s.ar;
    const k = Math.min(1, 0.75 / w, 0.8 / h); w *= k; h *= k;
    this.place({ id: uid(), k: 'sticker', x: 0, y: 0, w, h, rot: s.cat === 'tape' || s.ar > 2.5 ? -0.08 : 0, st: id });
  }
  swapSticker(e, id) {
    const ar = stickerOf(id).ar, c = center(e), area = e.w * e.h;
    e.st = id; e.w = Math.sqrt(area * ar); e.h = e.w / ar; e.x = c.x - e.w / 2; e.y = c.y - e.h / 2;
    haptic('select'); this.commit(); this.renderTray(); this.requestDraw(true); this.placePill();
  }
  addShape(id) {
    const s = shapeOf(id), line = isLine(id), w = line ? 0.6 : 0.34, h = line ? Math.max(0.05, w / s.ar) : w / s.ar;
    this.place({ id: uid(), k: 'shape', x: 0, y: 0, w, h, rot: 0, shape: id, fill: line ? inkFor(this.doc) : '#f2a23a', line: false, sw: line ? 0.008 : 0.012, rad: 0.18 });
  }
  addFrame(fr, ar) {
    const H = hOf(this.doc), w = Math.min(0.62, H * 0.6 * ar);
    this.place({ id: uid(), k: 'img', x: 0, y: 0, w, h: w / ar, rot: 0, ph: null, fr, shadow: fr === 'polaroid' });
  }
  addWidget(wk) {
    const W = widgetOf(wk), w = { stamp: 0.36, calendar: 0.22, date: 0.6, time: 0.42, weekday: 0.46, edge: 0.86 }[wk] || 0.4;
    this.place({ id: uid(), k: 'widget', x: 0, y: 0, w, h: w / W.ar, rot: 0, wk, ts: this.defaultTs(), color: W.color === '#1c1c1e' ? inkFor(this.doc) : W.color });
  }

  // ------------------------------------------------------------------ drawing
  startDraw() {
    if (this.drawMode || !this.editing) return;
    const d = this.doc, H = hOf(d);
    const e = { id: uid(), k: 'draw', x: 0, y: 0, w: d.slides, h: H, rot: 0, strokes: [], abs: true };
    d.els.push(e); this.sel = null; this.tray = null;
    this.drawMode = { e, color: this.drawColor || inkFor(d), wd: this.drawWd || 0.01, cur: null };
    this.ed.classList.add('drawing'); this.renderPill(); this.renderTray();
    this.drawBar(); this.requestDraw(true); this.setHint('Draw with your finger');
    haptic('select');
  }
  drawBar() {
    const m = this.drawMode, f = this.bottom; f.dataset.mode = 'draw';
    const widths = [[0.005, 'Fine'], [0.01, 'Medium'], [0.022, 'Bold']], inks = ['#1c1c1e', '#ffffff', '#f2a23a', '#e5484d', '#3e7bfa', '#7c8a72'];
    f.innerHTML = `<button class="pj-round lg" data-d="undo" aria-label="Undo stroke">${ic('i-undo')}</button>
      <nav class="pj-tools pj-ink" aria-label="Ink">${widths.map(([w, l]) => `<button class="pj-wd" data-w="${w}" aria-label="${l}" aria-pressed="${m.wd === w}"><i style="--d:${Math.round(w * 600)}px"></i></button>`).join('')}<i class="pj-sep"></i>${inks.map(c => `<button class="pj-ink-c" data-c="${c}" style="--c:${c}" aria-label="Ink" aria-pressed="${m.color === c}"></button>`).join('')}</nav>
      <button class="pj-round lg accent" data-d="done" aria-label="Done drawing">${ic('i-check')}</button>`;
    f.querySelector('.pj-tools').animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.23,1,.32,1)' });
    f.querySelectorAll('[data-w]').forEach(b => b.addEventListener('click', () => { m.wd = this.drawWd = +b.dataset.w; haptic('select'); f.querySelectorAll('[data-w]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
    f.querySelectorAll('[data-c]').forEach(b => b.addEventListener('click', () => { m.color = this.drawColor = b.dataset.c; haptic('select'); f.querySelectorAll('[data-c]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
    f.querySelector('[data-d="undo"]').addEventListener('click', () => { if (m.e.strokes.pop()) { haptic('light'); this.requestDraw(true); } });
    f.querySelector('[data-d="done"]').addEventListener('click', () => this.endDraw(true));
  }
  endDraw(save = true) {
    const m = this.drawMode; if (!m) return;
    this.drawMode = null; this.ed.classList.remove('drawing'); this.setHint('');
    const d = this.doc, e = m.e;
    if (!save || !e.strokes.length) d.els = d.els.filter(q => q !== e);
    else {
      // fit the layer's box to the ink, so it moves and sizes like any other layer
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, pad = 0;
      for (const s of e.strokes) { pad = Math.max(pad, s.wd); for (let i = 0; i < s.pts.length; i += 2) { const u = s.pts[i] * e.w, v = s.pts[i + 1] * e.h; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); } }
      x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      const w = Math.max(0.02, x1 - x0), h = Math.max(0.02, y1 - y0);
      for (const s of e.strokes) for (let i = 0; i < s.pts.length; i += 2) { s.pts[i] = +((s.pts[i] * e.w - x0) / w).toFixed(4); s.pts[i + 1] = +((s.pts[i + 1] * e.h - y0) / h).toFixed(4); }
      Object.assign(e, { x: x0, y: y0, w, h }); delete e.abs;
      this.sel = e.id; haptic('success'); this.commit();
    }
    this.bottom.dataset.mode = ''; this.bar(); this.requestDraw(true);
  }

  // ------------------------------------------------------------------ text
  addText(font = 'modern') {
    const d = this.doc, H = hOf(d);
    // white over a photo, otherwise whatever reads on the background
    const overPhoto = [-0.2, -0.1, 0, 0.1, 0.2].some(dx => !!this.hitTest(this.cur + 0.5 + dx, H / 2)?.ph);
    const e = { id: uid(), k: 'text', x: this.cur + 0.5, y: H / 2, rot: 0, text: '', font, size: 0.085, color: overPhoto || isDark(d.bg) ? '#ffffff' : '#000000', align: 'center', hl: null };
    d.els.push(e); this.sel = e.id; this.bar();
    this.editText(e, true);
  }
  editText(e, isNew = false) {
    const t = this.textEl;
    t.innerHTML = `<div class="st-tbar"><button class="text-btn" data-t="cancel" style="color:var(--ink)">Cancel</button><b>Text</b><button class="text-btn" data-t="done" style="font-weight:600">Done</button></div>
      <div class="st-tiles st-fontrow">${Object.entries(FONTS).map(([k, G]) => `<button class="chip" data-tf="${k}" aria-pressed="${e.font === k}"><span style="font:${G.font(14)}">${G.label}</span></button>`).join('')}</div>
      <div class="st-twrap"><textarea rows="3" spellcheck="true" autocapitalize="sentences" placeholder="Your words" aria-label="Text">${esc(e.text)}</textarea></div>`;
    const ta = t.querySelector('textarea');
    const style = () => { const G = fontOf(e); ta.style.font = G.font(30); ta.style.textTransform = G.upper ? 'uppercase' : 'none'; ta.style.letterSpacing = G.track + 'em'; ta.style.textAlign = e.align; };
    style();
    const before = { text: e.text, font: e.font };
    t.hidden = false; requestAnimationFrame(() => t.classList.add('on'));
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 60);
    ta.addEventListener('input', () => { e.text = ta.value; this.requestDraw(true); });
    t.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => { e.font = b.dataset.tf; t.querySelectorAll('[data-tf]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); style(); haptic('select'); this.requestDraw(true); ta.focus(); }));
    const close = keep => {
      ta.blur(); t.classList.remove('on'); setTimeout(() => { t.hidden = true; t.innerHTML = ''; }, 260);
      if (!keep) { if (isNew) this.doc.els = this.doc.els.filter(q => q !== e); else Object.assign(e, before); }
      else { e.text = ta.value.replace(/\s+$/, ''); if (!e.text.trim()) this.doc.els = this.doc.els.filter(q => q !== e); else haptic('light'); }
      if (!this.find(e.id)) this.sel = null;
      this.commit(); this.bar(); this.requestDraw(true);
    };
    t.querySelector('[data-t="cancel"]').addEventListener('click', () => close(false));
    t.querySelector('[data-t="done"]').addEventListener('click', () => close(true));
  }

  // ------------------------------------------------------------------ photo picker
  /** mode: 'fill' (many, into empty grid cells), 'float' (many, as layers), 'replace' (one, into `el`). */
  async pick(opts) {
    this.pickOpts = opts; this.picked = [];
    const multi = opts.mode !== 'replace';
    const lib = (await photos.all()).sort((a, b) => b.ts - a.ts);
    this.tsOf = new Map(lib.map(p => [p.id, p.ts]));
    const sh = this.pickEl;
    sh.innerHTML = `<div class="grab"></div>
      <header><button class="text-btn" data-p="cancel" style="justify-self:start;color:var(--ink)">Cancel</button><h2>${opts.mode === 'replace' ? 'Choose Photo' : 'Add Photos'}</h2><button class="done" data-p="add" ${multi ? 'disabled' : 'hidden'}>Add</button></header>
      <div class="body"><div class="st-grid">
        <button class="st-import" data-p="import">${ic('i-plus')}<span>From Photos</span></button>
        ${lib.map(p => `<button class="st-pickph" data-id="${p.id}" aria-label="Photo" aria-selected="false"><img alt="" loading="lazy" src="${blobURL('t' + p.id, p.thumb || p.render || p.original)}"><span class="st-badge num"></span></button>`).join('')}
      </div>${lib.length ? '' : '<p class="footnote" style="text-align:center;padding-top:18px">Your library is empty. Bring photos in from Photos.</p>'}</div>`;
    if (!sh.dataset.wired) { sh.dataset.wired = '1'; sheetGestures(sh, () => this.closePick(null)); }
    this.scrim.classList.add('on'); sh.classList.add('on'); this.ed.classList.add('under'); haptic('soft');
    const update = () => {
      sh.querySelectorAll('[data-id]').forEach(b => { const i = this.picked.indexOf(+b.dataset.id); b.setAttribute('aria-selected', String(i >= 0)); b.querySelector('.st-badge').textContent = i >= 0 ? i + 1 : ''; });
      const add = sh.querySelector('[data-p="add"]'); add.disabled = !this.picked.length; add.textContent = this.picked.length ? `Add ${this.picked.length}` : 'Add';
    };
    this.pickUpdate = update;
    sh.querySelector('.st-grid').addEventListener('click', ev => {
      const b = ev.target.closest('[data-id]'); if (!b) return;
      const id = +b.dataset.id;
      if (!multi) return this.closePick([id]);
      const i = this.picked.indexOf(id); i >= 0 ? this.picked.splice(i, 1) : this.picked.push(id); haptic('select'); update();
    });
    sh.querySelector('[data-p="cancel"]').addEventListener('click', () => this.closePick(null));
    sh.querySelector('[data-p="add"]').addEventListener('click', () => this.closePick(this.picked.slice()));
    sh.querySelector('[data-p="import"]').addEventListener('click', () => this.importPhotos());
  }
  closePick(ids) {
    const sh = this.pickEl; if (!sh.classList.contains('on')) return;
    sh.classList.remove('on'); this.scrim.classList.remove('on'); this.ed.classList.remove('under');
    const o = this.pickOpts; this.pickOpts = null;
    if (ids && ids.length && o) this.usePhotos(ids, o);
  }
  async usePhotos(ids, o) {
    const d = this.doc;
    for (const pid of ids) this.load(pid);
    if (o.mode === 'replace') {
      const e = this.find(o.el); if (!e) return;
      if (e.k === 'img') {
        const im = await this.load(ids[0]); const r0 = innerRect(e), ar = im ? im.bmp.width / im.bmp.height : r0.w / r0.h;
        // an empty frame takes the photo's shape; a photo being replaced keeps its size
        const fr = e.fr || 'none', c = center(e), area = e.w * e.h;
        e.fr = 'none'; e.w = Math.sqrt(area * ar); e.h = e.w / ar; e.x = c.x - e.w / 2; e.y = c.y - e.h / 2;
        if (fr !== 'none') setFrame(e, fr);
      }
      e.ph = { pid: ids[0], z: 1, cx: 0.5, cy: 0.5 };
      this.sel = e.id;
    } else if (o.mode === 'float') {
      const H = hOf(d); let i = 0;
      for (const pid of ids) {
        const im = await this.load(pid); const ar = im ? im.bmp.width / im.bmp.height : 1;
        let w = ids.length > 1 ? 0.62 : 0.8, h = w / ar; if (h > H * 0.7) { h = H * 0.7; w = h * ar; }
        const off = (i++ % 5) * 0.035;
        const e = { id: uid(), k: 'img', x: this.cur + 0.5 - w / 2 + off, y: H / 2 - h / 2 + off, w, h, rot: 0, ph: { pid, z: 1, cx: 0.5, cy: 0.5 }, fr: 'none' };
        d.els.push(e); this.sel = e.id;
      }
      this.popIn();
    } else {
      const before = d.slides, n = fillPhotos(d, ids, this.cur, o.cell || null);
      if (n < ids.length) toast(isStory(d) ? `${ids.length - n} didn’t fit in the grid` : `${ids.length - n} didn’t fit. A post holds up to 10 pages.`);
      if (d.slides !== before) this.rebuildTrack();
    }
    haptic('success'); this.commit(); this.bar(); this.requestDraw(true);
  }
  /** Bring images in from the iPhone's library (native) or a file chooser. Returns the new library ids. */
  async importFrom(source = 'photos') {
    const added = [];
    const addBlob = async (blob, name) => {
      const bmp = await createImageBitmap(blob);
      const rec = { source: 'import', name: (name || 'Photo').replace(/\.[^.]+$/, ''), original: blob, edit: { film: null, adjust: null }, w: bmp.width, h: bmp.height };
      rec.thumb = await thumbBlob(bmp); bmp.close?.();
      added.push(await photos.add(rec));
    };
    try {
      if (native && source === 'photos') {
        const r = await nativeCall({ cmd: 'pick', limit: 0 });
        const items = r?.items || [];
        for (let i = 0; i < items.length; i++) { toast(`Importing ${i + 1} of ${items.length}`, 4000); try { await addBlob(await loadPublished(items[i].url), items[i].name); } catch { /* skip */ } }
      } else {
        const files = await new Promise(res => {
          const f = this.file; f.value = '';
          const done = () => { f.removeEventListener('change', done); res([...f.files]); };
          f.addEventListener('change', done); f.click();
        });
        for (let i = 0; i < files.length; i++) { toast(`Importing ${i + 1} of ${files.length}`, 4000); try { await addBlob(files[i], files[i].name); } catch { /* skip */ } }
      }
    } catch (e) { if (String(e?.message || e) !== 'cancelled') toast(String(e?.message || e)); }
    if (added.length) toast(`${added.length} photo${added.length === 1 ? '' : 's'} added to your library`);
    return added;
  }
  async importPhotos() {
    const added = await this.importFrom('photos'); if (!added.length) return;
    // reopen the picker with the new photos already chosen
    const o = this.pickOpts; if (!o) return;
    const keep = this.picked.slice();
    await this.pick(o);
    this.picked = o.mode === 'replace' ? [] : [...keep, ...added];
    if (o.mode === 'replace') return this.closePick([added[0]]);
    this.pickUpdate();
  }

  // ------------------------------------------------------------------ preview
  async preview() {
    const d = this.doc, p = this.prevEl, H = hOf(d), vw = Math.min(innerWidth, 520), dpr = this.dpr;
    const n = d.slides;
    p.innerHTML = `<div class="st-pbar"><button class="round ghost" data-x aria-label="Close preview">${ic('i-close')}</button><span class="num" data-pc>1 of ${n}</span><span></span></div>
      <div class="st-pwrap"><div class="st-pscroll" data-ps>${Array.from({ length: n }, () => `<div class="st-pslide"><canvas width="${Math.round(vw * dpr)}" height="${Math.round(vw * H * dpr)}" style="width:${vw}px;height:${vw * H}px"></canvas></div>`).join('')}</div></div>
      <div class="st-dots" aria-hidden="true">${n > 1 ? Array.from({ length: n }, (_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('') : ''}</div>
      <p class="st-pnote">${n > 1 ? 'Swipe through as people will see it.' : isStory(d) ? 'As it will look as a story.' : 'As it will look in the feed.'}</p>`;
    p.hidden = false; requestAnimationFrame(() => p.classList.add('on'));
    const cs = [...p.querySelectorAll('canvas')];
    cs.forEach((c, s) => drawDoc(c.getContext('2d'), d, { x0: s, k: c.width, img: pid => this.imgOf(pid) }));
    const sc = p.querySelector('[data-ps]'), dots = [...p.querySelectorAll('.st-dots i')], pc = p.querySelector('[data-pc]');
    sc.scrollLeft = this.cur * sc.clientWidth;
    let last = -1;
    const sync = () => { const i = clamp(Math.round(sc.scrollLeft / sc.clientWidth), 0, n - 1); if (i === last) return; if (last >= 0) haptic('tick'); last = i; dots.forEach((x, j) => x.classList.toggle('on', i === j)); pc.textContent = `${i + 1} of ${n}`; };
    sc.addEventListener('scroll', sync, { passive: true }); sync();
    p.querySelector('[data-x]').addEventListener('click', () => { p.classList.remove('on'); setTimeout(() => { p.hidden = true; p.innerHTML = ''; }, 280); });
  }

  // ------------------------------------------------------------------ export
  async exportMenu() {
    const d = this.doc, n = d.slides, H = hOf(d);
    if (isEmptyDoc(d)) return toast('Add something to the canvas first');
    const a = await actionSheet({
      title: `${isStory(d) ? 'Story' : n === 1 ? '1 page' : `${n} pages`} · ${OUT_W} × ${Math.round(OUT_W * H)}`,
      actions: [{ label: n === 1 ? 'Save to Photos' : `Save ${n} Pages to Photos`, value: 'save' }, ...(n > 1 ? [{ label: 'Scrolling Video', value: 'video' }] : []), { label: 'Share', value: 'share' }, ...(n > 1 ? [{ label: 'Save as One Image', value: 'strip' }] : [])],
    });
    if (a === 'video') return this.exportVideo();
    if (a) this.export(a);
  }
  /** Scrl's moving panorama: a video that holds on the first page, glides along the whole post, and holds on the last. */
  async exportVideo() {
    if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return toast('Video export needs a newer iOS');
    const d = JSON.parse(JSON.stringify(this.doc)), n = d.slides, H = hOf(d);
    const W = OUT_W, Hp = Math.round((W * H) / 2) * 2;
    const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported?.(t));
    if (!type) return toast('Video export isn’t available here');
    const cache = new Map(), c = document.createElement('canvas'); c.width = W; c.height = Hp;
    c.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;pointer-events:none'; document.body.appendChild(c);
    this.ed.classList.add('busy');
    try {
      toast('Preparing video', 60000);
      const img = await this.exportImages(0, n, W, cache), g = c.getContext('2d');
      const hold = 0.8, glide = (n - 1) * 1.9, total = hold * 2 + glide;
      const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      const at = sec => (sec <= hold ? 0 : sec >= hold + glide ? n - 1 : ease((sec - hold) / glide) * (n - 1));
      drawDoc(g, d, { x0: 0, k: W, img });
      const stream = c.captureStream(30), chunks = [];
      const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 14e6 });
      rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
      const stopped = new Promise(r => { rec.onstop = r; });
      rec.start(250);
      const t0 = performance.now();
      await new Promise(resolve => {
        const step = () => {
          const sec = (performance.now() - t0) / 1000;
          drawDoc(g, d, { x0: at(Math.min(sec, total)), k: W, img });
          toast(`Recording ${Math.min(100, Math.round((sec / total) * 100))}%`, 60000);
          if (sec >= total + 0.15) return resolve();
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      rec.stop(); await stopped; stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunks, { type: type.split(';')[0] });
      if (!blob.size) throw new Error('Nothing was recorded.');
      const name = fileName('Project').replace('.jpg', type.includes('webm') ? '.webm' : '.mp4');
      if (await saveVideoToPhotos(blob, name)) { toast(native ? 'Video saved to Photos' : 'Video ready'); haptic('success'); }
    } catch (e) {
      toast('Video export failed. ' + String(e?.message || e));
    } finally {
      for (const im of cache.values()) im.bmp.close?.();
      c.remove(); this.ed.classList.remove('busy');
    }
  }
  /** Bitmaps for every photo touching pages [lo, hi), each decoded only as large as it lands in the export. */
  /** Photo stickers draw from pictures that load on first use: have them in before anything is rendered to keep. */
  stickerPics() { return preloadStickers(this.doc.els.filter(e => e.k === 'sticker').map(e => stickerOf(e.st))); }
  async exportImages(lo, hi, k, cache) {
    await this.stickerPics();
    const d = this.doc, need = new Map();
    for (const e of d.els) {
      if (!e.ph || e.hidden) continue;
      const b = boxOf(d, e); if (b.x >= hi || b.x + b.w <= lo) continue;
      const rec = await photos.get(e.ph.pid); if (!rec) continue;
      const iw = rec.w || 4000, ih = rec.h || 3000;
      const r = e.k === 'cell' ? cellBox(d, e) : innerRect(e), s = Math.max(r.w / iw, r.h / ih) * (e.ph.z || 1);
      need.set(e.ph.pid, Math.max(need.get(e.ph.pid) || 0, Math.ceil(Math.max(iw, ih) * s * k * 1.05)));
    }
    for (const [pid, im] of cache) if (!need.has(pid)) { im.bmp.close?.(); cache.delete(pid); }
    for (const [pid, long] of need) {
      if (cache.has(pid) && cache.get(pid).long >= long) continue;
      const rec = await photos.get(pid); if (!rec) continue;
      const L = Math.max(256, long), filt = d.filter && lookById(d.filter.id) ? d.filter : null;
      const bmp = filt
        ? await createImageBitmap(await renderRecord({ ...rec, edit: { ...(rec.edit || {}), filter: { ...filt } } }, { maxLong: L }))
        : await decode(await finalBlob(rec), L);
      cache.get(pid)?.bmp.close?.();
      cache.set(pid, { bmp, long });
    }
    return pid => cache.get(pid) || null;
  }
  async export(kind) {
    const d = JSON.parse(JSON.stringify(this.doc)), n = d.slides, H = hOf(d), stamp = Date.now();
    const cache = new Map(), files = [];
    this.ed.classList.add('busy');
    try {
      if (kind === 'strip') {
        let k = OUT_W; const maxArea = 16e6; if (n * k * k * H > maxArea) k = Math.floor(Math.sqrt(maxArea / (n * H)));
        toast('Exporting', 60000);
        const img = await this.exportImages(0, n, k, cache);
        const c = document.createElement('canvas'); c.width = n * k; c.height = Math.round(k * H);
        drawDoc(c.getContext('2d'), d, { x0: 0, k, img });
        files.push(new File([await toBlob(c, 0.92)], fileName('Project', stamp).replace('.jpg', ' strip.jpg'), { type: 'image/jpeg' }));
        c.width = c.height = 0;
      } else {
        const c = document.createElement('canvas'); c.width = OUT_W; c.height = Math.round(OUT_W * H);
        for (let s = 0; s < n; s++) {
          toast(n > 1 ? `Exporting ${s + 1} of ${n}` : 'Exporting', 60000);
          const img = await this.exportImages(s, s + 1, OUT_W, cache);
          drawDoc(c.getContext('2d'), d, { x0: s, k: OUT_W, img });
          files.push(new File([await toBlob(c, 0.93)], fileName('Project', stamp).replace('.jpg', ` ${String(s + 1).padStart(2, '0')}.jpg`), { type: 'image/jpeg' }));
        }
        c.width = c.height = 0;
      }
    } catch (e) {
      toast('Export failed. ' + String(e?.message || e)); return;
    } finally {
      for (const im of cache.values()) im.bmp.close?.();
      this.ed.classList.remove('busy');
    }
    this.lastExport = files;
    const label = files.length === 1 ? (kind === 'strip' ? 'Image' : 'Page') : `${files.length} pages`;
    if (kind !== 'share' && native) {
      let ok = 0; for (const f of files) if (await saveToPhotos(f, f.name, { quiet: true })) ok++;
      toast(ok === files.length ? `${label} saved to Photos` : `${ok} of ${files.length} saved`); haptic('success'); return;
    }
    if (navigator.canShare?.({ files })) {
      toast('Ready', 700);
      try { await navigator.share({ files }); } catch { /* cancelled */ }
      return;
    }
    for (const f of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); await sleep(250); }
    toast(`${label} saved to Downloads`);
  }
}

// exposed for tests and tools
export const _studio = { blankDoc, applyLayout, setAspect, insertSlide, deleteSlide, duplicateSlide, moveSlide, fillPhotos, drawDoc, setFrame, innerRect, LAYOUTS, ASPECTS };
