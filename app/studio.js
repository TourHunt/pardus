// Studio: lay photos and words across a row of slides so a carousel swipes as one continuous picture,
// then export every slide at Instagram size. One post is a document in canvas units, where 1 = a slide's width:
//   doc = { v, aspect: '4:5', slides: n, bg: '#rrggbb', margin, gap, radius, layouts: [id per slide], els: [...] }
//   cell (a frame from a layout): { id, k: 'cell', x, y, w, h, ph: { pid, z, cx, cy } | null }
//   free photo:                   { id, k: 'img',  x, y, w, h, rot, ph: { pid, z, cx, cy } }      x, y = top left
//   text:                         { id, k: 'text', x, y, rot, text, font, size, color, align }      x, y = centre
// A photo's crop is a zoom (1 = just covers its frame) and the image point (cx, cy) that sits at the frame's centre.
import { photos, posts, blobURL } from './store.js';
import { thumbBlob, toBlob } from './film.js';
import { needsRender, finalBlob, renderRecord } from './pipeline.js';
import { LOOKS, lookById, analyse, suggest } from './looks.js';
import { loadPublished } from './camera.js';
import { native, nativeCall, haptic, toast, actionSheet, saveToPhotos, saveVideoToPhotos, fileName, esc, sleep, when, sheetGestures, edgeSwipe } from './ui.js';

const ic = (id, cls = 'i') => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const uid = () => Math.random().toString(36).slice(2, 10);
const EPS = 1e-4;
const OUT_W = 1080, MAX_SLIDES = 10, EDIT_LONG = 1800;

// height of a slide, per unit of width
const ASPECTS = [['1:1', 1, 'Square'], ['4:5', 5 / 4, 'Portrait'], ['3:4', 4 / 3, 'Tall'], ['9:16', 16 / 9, 'Story'], ['16:9', 9 / 16, 'Wide']];
const hOf = d => (ASPECTS.find(a => a[0] === d.aspect) || ASPECTS[1])[1];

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
};
const fontOf = e => FONTS[e.font] || FONTS.modern;
const SWATCHES = [['#000000', 'Black'], ['#ffffff', 'White'], ['#f3eee4', 'Paper'], ['#d9cbb3', 'Sand'], ['#c4622d', 'Film base'], ['#7c8a72', 'Sage'], ['#2e3946', 'Slate'], ['#1c1c1e', 'Charcoal']];
const isDark = hex => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) < 140; };

// Layouts: cells in slide units for a slide of height H, over `span` slides.
const LAYOUTS = [
  { id: 'blank', label: 'Blank', span: 1, cells: () => [] },
  { id: 'full', label: 'Single', span: 1, cells: H => [[0, 0, 1, H]] },
  { id: 'inset', label: 'Inset', span: 1, cells: H => [[0.1, 0.1, 0.8, H - 0.2]] },
  { id: 'halves', label: 'Halves', span: 1, cells: H => [[0, 0, 0.5, H], [0.5, 0, 0.5, H]] },
  { id: 'stack', label: 'Stack', span: 1, cells: H => [[0, 0, 1, H / 2], [0, H / 2, 1, H / 2]] },
  { id: 'thirds', label: 'Thirds', span: 1, cells: H => [0, 1, 2].map(i => [i / 3, 0, 1 / 3, H]) },
  { id: 'rows', label: 'Rows', span: 1, cells: H => [0, 1, 2].map(i => [0, (i * H) / 3, 1, H / 3]) },
  { id: 'feature', label: 'Feature', span: 1, cells: H => [[0, 0, 0.62, H], [0.62, 0, 0.38, H / 2], [0.62, H / 2, 0.38, H / 2]] },
  { id: 'grid', label: 'Grid', span: 1, cells: H => [[0, 0, 0.5, H / 2], [0.5, 0, 0.5, H / 2], [0, H / 2, 0.5, H / 2], [0.5, H / 2, 0.5, H / 2]] },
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
const isEmptyDoc = d => !d.els.some(e => e.ph || (e.k === 'text' && e.text.trim()));
const within = (e, s) => { if (e.k === 'text') return e.x >= s && e.x < s + 1; return e.x >= s - EPS && e.x + e.w <= s + 1 + EPS; };

function blankDoc(aspect = '4:5', slides = 3) {
  const d = { v: 1, aspect, slides, bg: '#f3eee4', margin: 0, gap: 0.012, radius: 0, layouts: [], els: [] };
  for (let s = 0; s < slides; s++) applyLayout(d, 'full', s);
  return d;
}

/** The frame a cell actually occupies: outer edges (slide edges) get the border, inner edges half the spacing. */
function cellBox(d, e) {
  const H = hOf(d), m = d.margin, g = d.gap / 2;
  const onSeam = x => Math.abs(x - Math.round(x)) < EPS;
  const l = onSeam(e.x) ? m : g, r = onSeam(e.x + e.w) ? m : g;
  const t = e.y < EPS ? m : g, b = e.y + e.h > H - EPS ? m : g;
  return { x: e.x + l, y: e.y + t, w: Math.max(0.01, e.w - l - r), h: Math.max(0.01, e.h - t - b) };
}
const boxOf = (d, e) => (e.k === 'cell' ? cellBox(d, e) : e.k === 'img' ? { x: e.x, y: e.y, w: e.w, h: e.h } : textBox(e));

/** Replace the frames on slides [s, s + span) with a layout, carrying their photos across in reading order. */
function applyLayout(d, id, s, { keepCrop = false } = {}) {
  const L = layoutOf(id) || LAYOUTS[1], H = hOf(d);
  if (s + L.span > d.slides) d.slides = Math.min(MAX_SLIDES, s + L.span);
  if (s + L.span > d.slides) s = Math.max(0, d.slides - L.span);
  const lo = s, hi = s + L.span;
  const hit = e => e.k === 'cell' && e.x < hi - EPS && e.x + e.w > lo + EPS;
  const old = d.els.filter(hit).sort((a, b) => Math.floor(a.x + EPS) - Math.floor(b.x + EPS) || a.y - b.y || a.x - b.x);
  // slides outside the range that lose a spanning frame get a plain single frame back
  const orphaned = new Set();
  for (const e of old) for (let k = Math.floor(e.x + EPS); k < Math.ceil(e.x + e.w - EPS); k++) if (k < lo || k >= hi) orphaned.add(k);
  const phs = old.map(e => e.ph).filter(Boolean);
  d.els = d.els.filter(e => !hit(e));
  const cells = L.cells(H).map(([x, y, w, h], i) => ({ id: uid(), k: 'cell', x: x + lo, y, w, h, ph: phs[i] ? (keepCrop ? { ...phs[i] } : { pid: phs[i].pid, z: 1, cx: 0.5, cy: 0.5 }) : null }));
  for (const k of orphaned) { cells.push({ id: uid(), k: 'cell', x: k, y: 0, w: 1, h: H, ph: null }); d.layouts[k] = 'full'; }
  d.els = [...cells, ...d.els];
  for (let i = lo; i < hi; i++) d.layouts[i] = L.span > 1 ? `${id}:${i - lo}` : id;
  d.layouts.length = d.slides;
  return lo;
}
function setAspect(d, aspect) {
  const H0 = hOf(d); d.aspect = aspect; const H1 = hOf(d), k = H1 / H0;
  for (const e of d.els) {
    if (e.k === 'img') { const cy = e.y + e.h / 2; e.y = clamp(cy * k, 0, H1) - e.h / 2; }
    if (e.k === 'text') e.y = clamp(e.y * k, 0, H1);
  }
  // rebuild every layout at the new shape, keeping the photos and their crops
  for (let s = 0; s < d.slides; s++) {
    const id = d.layouts[s] || 'full', [base, part] = id.split(':');
    if (part && part !== '0') continue;
    applyLayout(d, base, s, { keepCrop: true });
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
function insertSlide(d, at, layout = 'full') {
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
/** Put photos into empty frames from slide `from` on, then into new single-frame slides. Returns how many fit. */
function fillPhotos(d, pids, from = 0, cellId = null) {
  const empty = d.els.filter(e => e.k === 'cell' && !e.ph).sort((a, b) => Math.floor(a.x + EPS) - Math.floor(b.x + EPS) || a.y - b.y || a.x - b.x);
  const start = cellId ? empty.findIndex(e => e.id === cellId) : empty.findIndex(e => e.x + EPS >= from);
  const order = start > 0 ? [...empty.slice(start), ...empty.slice(0, start)] : empty;
  let i = 0;
  for (const c of order) { if (i >= pids.length) break; c.ph = { pid: pids[i++], z: 1, cx: 0.5, cy: 0.5 }; }
  while (i < pids.length && d.slides < MAX_SLIDES) {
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
function textBox(e) { const L = textLayout(e); return { x: e.x - L.w / 2, y: e.y - L.h / 2, w: L.w, h: L.h }; }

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

/**
 * Draw the document into a canvas showing units [x0, x0 + width / k). `img(pid)` gives { bmp } or null.
 * `ui` (editor only) adds empty-frame placeholders, the selection, and snap guides.
 */
function drawDoc(g, d, { x0, k, img, ui = null }) {
  const cw = g.canvas.width, ch = g.canvas.height, x1 = x0 + cw / k, rad = d.radius;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = d.bg; g.fillRect(0, 0, cw, ch);
  const unit = () => g.setTransform(k, 0, 0, k, -x0 * k, 0);
  const seen = (x, w) => x < x1 && x + w > x0;
  const dark = isDark(d.bg);
  unit();
  for (const e of d.els) {
    if (e.k !== 'cell') continue;
    const r = cellBox(d, e); if (!seen(r.x, r.w)) continue;
    if (e.ph) drawPhoto(g, r, rad, e.ph, img(e.ph.pid), dark);
    else if (ui) {
      rr(g, r.x, r.y, r.w, r.h, rad); g.fillStyle = dark ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.06)'; g.fill();
      const s = Math.min(0.05, r.w * 0.16, r.h * 0.16), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      g.strokeStyle = dark ? 'rgba(255,255,255,.42)' : 'rgba(0,0,0,.34)'; g.lineWidth = 1.6 * ui.dpr / k; g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx - s / 2, cy); g.lineTo(cx + s / 2, cy); g.moveTo(cx, cy - s / 2); g.lineTo(cx, cy + s / 2); g.stroke();
    }
  }
  for (const e of d.els) {
    if (e.k !== 'img' || !seen(e.x - e.w, e.w * 3)) continue;
    g.save(); g.translate(e.x + e.w / 2, e.y + e.h / 2); g.rotate(e.rot || 0);
    drawPhoto(g, { x: -e.w / 2, y: -e.h / 2, w: e.w, h: e.h }, rad, e.ph, img(e.ph.pid), dark);
    g.restore();
  }
  for (const e of d.els) {
    if (e.k !== 'text' || !e.text) continue;
    const L = textLayout(e); if (!seen(e.x - L.w, L.w * 2)) continue;
    const F = fontOf(e), px = e.size * k;
    g.save(); g.setTransform(1, 0, 0, 1, (e.x - x0) * k, e.y * k); g.rotate(e.rot || 0);
    g.font = F.font(px); setTrack(g, F, px); g.fillStyle = e.color; g.textBaseline = 'middle'; g.textAlign = e.align;
    const ax = e.align === 'left' ? -L.w / 2 : e.align === 'right' ? L.w / 2 : 0;
    // letter spacing adds a trailing space after the last glyph; centre on the visible text
    const shift = e.align === 'center' && F.track > 0 && 'letterSpacing' in g ? (F.track * px) / 2 : 0;
    L.lines.forEach((line, i) => g.fillText(line, ax * k + shift, (-L.h / 2 + L.lh * (i + 0.5)) * k));
    g.restore(); unit();
  }
  if (!ui) return;
  unit();
  const lw = ui.dpr / k;
  if (ui.swap) {
    g.setLineDash([4 * lw, 4 * lw]); g.strokeStyle = 'rgba(242,162,58,.9)'; g.lineWidth = 1.5 * lw;
    for (const e of d.els) if (e.k === 'cell' && e.id !== ui.sel) { const r = cellBox(d, e); rr(g, r.x, r.y, r.w, r.h, rad); g.stroke(); }
    g.setLineDash([]);
  }
  const sel = ui.sel && d.els.find(e => e.id === ui.sel);
  if (sel) {
    g.strokeStyle = '#f2a23a'; g.lineWidth = 2 * lw;
    if (sel.k === 'cell') { const r = cellBox(d, sel); rr(g, r.x + lw, r.y + lw, r.w - 2 * lw, r.h - 2 * lw, Math.max(0, rad - lw)); g.stroke(); }
    else {
      const b = boxOf(d, sel), c = center(sel), pad = sel.k === 'text' ? 0.018 : 0;
      g.save(); g.translate(c.x, c.y); g.rotate(sel.rot || 0);
      const w = b.w + pad * 2, h = b.h + pad * 2;
      g.strokeRect(-w / 2, -h / 2, w, h);
      // the resize handle, bottom right
      g.beginPath(); g.arc(w / 2, h / 2, 7 * lw, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1.5 * lw; g.stroke();
      g.restore();
    }
  }
  if (ui.guides) {
    g.strokeStyle = '#f2a23a'; g.lineWidth = lw; const H = hOf(d);
    for (const x of ui.guides.xs) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (const y of ui.guides.ys) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); }
  }
}
function drawPhoto(g, r, rad, ph, im, dark) {
  g.save(); rr(g, r.x, r.y, r.w, r.h, rad); g.clip();
  if (im?.bmp) {
    const p = placement(r, ph, im.bmp.width, im.bmp.height);
    g.imageSmoothingQuality = 'high'; g.drawImage(im.bmp, p.dx, p.dy, p.dw, p.dh);
  } else { g.fillStyle = dark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.08)'; g.fill(); }
  g.restore();
}

/** Decode a blob to a bitmap no larger than `maxLong` on its long edge. */
async function decode(blob, maxLong) {
  const full = await createImageBitmap(blob);
  const s = Math.min(1, maxLong / Math.max(full.width, full.height));
  if (s >= 1) return full;
  const out = await createImageBitmap(full, { resizeWidth: Math.round(full.width * s), resizeHeight: Math.round(full.height * s), resizeQuality: 'high' });
  full.close?.(); return out;
}

// ======================================================================================== Studio
// Seamless, as in Scrl: the photos run along one long canvas at alternating sizes and heights, so the slides
// only make sense swiped together: every seam cuts through a photo. All of it stays freely editable.
function seamlessDoc(aspect, items) {
  const d = { v: 1, aspect, slides: 1, bg: '#f3eee4', margin: 0, gap: 0.012, radius: 0, layouts: [], els: [] };
  const H = hOf(d), big = Math.min(0.74, 0.9 / H) * H, small = big * 0.62;
  let x = 0.12, i = 0, placed = 0;
  for (const { pid, ar } of items) {
    let h = i % 2 ? small : big, w = h * ar;
    if (w > 1.35) { w = 1.35; h = w / ar; }
    if (w < 0.42) { w = 0.42; h = w / ar; if (h > H * 0.86) { h = H * 0.86; w = h * ar; } }
    if (Math.ceil(x + w + 0.12) > MAX_SLIDES) break;
    const y = i % 2 ? H * 0.5 - h / 2 + H * 0.13 : H * 0.5 - h / 2 - H * 0.07;
    d.els.push({ id: uid(), k: 'img', x, y: Math.max(H * 0.05, Math.min(H * 0.95 - h, y)), w, h, rot: 0, ph: { pid, z: 1, cx: 0.5, cy: 0.5 } });
    x += w + (i % 2 ? 0.1 : 0.07); i++; placed++;
  }
  d.slides = clamp(Math.ceil(x - 0.07 + 0.1), 1, MAX_SLIDES);
  d.layouts = Array(d.slides).fill('blank');
  if (placed < items.length) toast(`${items.length - placed} didn’t fit. A post holds up to 10 slides.`);
  return d;
}

// The start of a post, as in Scrl: pick its shape and how the photos flow. Everything stays editable after.
const START_FORMATS = [['4:5', 'Post', '4:5'], ['1:1', 'Square', '1:1'], ['9:16', 'Story', '9:16']];
const START_STYLES = [
  ['carousel', 'Carousel', 'One photo to a slide.', [[.06, .1, .88, .8], [1.06, .1, .88, .8], [2.06, .1, .88, .8]]],
  ['seamless', 'Seamless', 'Photos run across the seams, so it swipes as one.', [[.12, .14, .9, .56], [1.12, .44, .62, .44], [1.82, .1, .96, .62]]],
  ['panorama', 'Panorama', 'The first photo stretches across the slides.', [[0, 0, 3, 1]]],
];
export function chooseStart(count) {
  let aspect = localStorage.getItem('pardus.st.aspect') || '4:5', style = localStorage.getItem('pardus.st.style') || (count > 1 ? 'seamless' : 'carousel');
  const el = document.createElement('div'); el.className = 'st-start';
  const pic = (rects, ar) => {
    const h = 34 * ar, W = 3 * 34;
    return `<svg viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" aria-hidden="true"><rect width="${W}" height="${h}" rx="3" class="pg"/>${rects.map(([x, y, w, hh]) => `<rect x="${x * 34}" y="${y * h}" width="${w * 34}" height="${hh * h}" rx="2" class="ph"/>`).join('')}<line x1="34" y1="0" x2="34" y2="${h}" class="seam"/><line x1="68" y1="0" x2="68" y2="${h}" class="seam"/></svg>`;
  };
  const render = () => {
    const ar = (START_FORMATS.find(f => f[0] === aspect) ? hOf({ aspect }) : 1.25);
    el.innerHTML = `<div class="st-start-box" role="dialog" aria-modal="true" aria-label="New post">
      <div class="st-start-head"><button class="text-btn" data-x>Cancel</button><b>New Post</b><button class="text-btn strong" data-go>Create</button></div>
      <div class="st-start-sub">${count} photo${count === 1 ? '' : 's'}</div>
      <div class="seg" role="group" aria-label="Format">${START_FORMATS.map(([v, l]) => `<button data-f="${v}" aria-pressed="${v === aspect}">${l}</button>`).join('')}</div>
      <div class="st-styles">${START_STYLES.map(([v, l, note, rects]) => `<button class="st-style" data-s="${v}" aria-pressed="${v === style}"><span class="st-style-pic">${pic(rects, Math.min(ar, 1.5))}</span><span class="st-style-txt"><b>${l}</b><span>${note}</span></span></button>`).join('')}</div>
    </div>`;
  };
  render(); document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('on'));
  return new Promise(res => {
    const done = v => { el.classList.remove('on'); setTimeout(() => el.remove(), 300); res(v); };
    el.addEventListener('click', e => {
      if (e.target === el) return done(null);
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-x')) return done(null);
      if (b.hasAttribute('data-go')) { localStorage.setItem('pardus.st.aspect', aspect); localStorage.setItem('pardus.st.style', style); haptic('select'); return done({ aspect, style }); }
      if (b.dataset.f) aspect = b.dataset.f;
      if (b.dataset.s) style = b.dataset.s;
      haptic('select'); render();
    });
  });
}

export class Studio {
  constructor({ el, onBack, backLabel = 'Camera' }) {
    this.el = el; this.onBack = onBack; this.backLabel = backLabel;
    this.doc = null; this.rec = null; this.sel = null; this.tab = 'layout'; this.cur = 0;
    this.imgs = new Map(); this.loading = new Map(); this.ver = 0; this.raf = 0; this.devQ = Promise.resolve();
    this.ptrs = new Map(); this.gest = null; this.swap = null; this.guides = null; this.snapKey = '';
    this.file = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    document.body.appendChild(this.file);
    el.classList.add('studio');
    el.innerHTML = `<div class="st-home" data-home></div>
      <div class="st-ed" data-ed aria-hidden="true"></div>
      <div class="scrim st-scrim" data-scrim></div>
      <section class="sheet st-pick" data-pick role="dialog" aria-modal="true" aria-label="Choose photos"></section>
      <div class="st-text" data-text role="dialog" aria-modal="true" aria-label="Edit text" hidden></div>
      <div class="st-prev" data-prev role="dialog" aria-modal="true" aria-label="Preview" hidden></div>`;
    this.home = el.querySelector('[data-home]'); this.ed = el.querySelector('[data-ed]');
    this.scrim = el.querySelector('[data-scrim]'); this.pickEl = el.querySelector('[data-pick]');
    this.textEl = el.querySelector('[data-text]'); this.prevEl = el.querySelector('[data-prev]');
    // edge swipe: the editor slides off to the post list; the list slides off to wherever Studio came from
    edgeSwipe(this.ed, () => this.closeEditor());
    edgeSwipe(el, () => { if (!this.editing) this.onBack(); });
    for (const o of [this.ed, this.pickEl, this.textEl, this.prevEl]) o.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    this.scrim.addEventListener('click', () => this.closePick(null));
    addEventListener('resize', () => { if (this.editing) { this.layoutStage(); this.requestDraw(true); } });
  }

  // ------------------------------------------------------------------ home
  async open() {
    if (this.editing) await this.closeEditor(true);
    await this.renderHome();
  }
  async renderHome() {
    const list = await posts.all();
    const card = p => {
      const d = p.doc, n = d.slides, [aw, ah] = d.aspect.split(':').map(Number);
      return `<button class="st-post" data-post="${p.id}" aria-label="Post with ${n} slide${n === 1 ? '' : 's'}, edited ${esc(when(p.updated))}">
        <div class="st-cover" style="--ar:${aw}/${ah}">${p.cover ? `<img alt="" src="${blobURL('post' + p.id, p.cover)}">` : ''}${n > 1 ? `<span class="st-multi">${ic('i-slides')}</span>` : ''}</div>
        <b>${n} slide${n === 1 ? '' : 's'} · ${d.aspect}</b><span>${esc(when(p.updated))}</span></button>`;
    };
    this.home.innerHTML = `
      <div class="nav">
        <button class="back" data-a="back">${ic('i-chev-left')}${esc(this.backLabel)}</button>
        <h1 class="nav-title">Studio</h1>
        <div class="nav-actions"><button class="nav-btn" data-a="new" aria-label="New post">${ic('i-plus')}</button></div>
      </div>
      <div class="scroll" data-scroll>
        <h1 class="large-title">Studio</h1>
        <div class="st-posts">
          <button class="st-post new" data-a="new"><div class="st-cover">${ic('i-plus')}</div><b>New Post</b><span>Carousel or single</span></button>
          ${list.map(card).join('')}
        </div>
        ${list.length ? '' : '<p class="footnote st-foot">Lay photos and words across up to ten slides that line up as one picture when swiped.</p>'}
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
    const a = await actionSheet({ actions: [{ label: 'Duplicate', value: 'dup' }, { label: 'Delete Post', value: 'del', destructive: true }] });
    if (a === 'dup') {
      if (inEditor) await this.flush();
      const p = await posts.get(id); if (!p) return;
      const nid = await posts.add({ doc: p.doc, cover: p.cover });
      toast('Post duplicated');
      if (inEditor) await this.edit(nid); else this.renderHome();
    }
    if (a === 'del') {
      const ok = await actionSheet({ message: 'The post is deleted. Its photos stay in your library.', actions: [{ label: 'Delete Post', value: 'y', destructive: true }] });
      if (!ok) return;
      await posts.del(id); haptic('rigid');
      if (inEditor) { this.rec = null; await this.closeEditor(true); }
      this.renderHome();
    }
  }

  // ------------------------------------------------------------------ editor lifecycle
  /** Start a new post, optionally filled with library photos (in order). */
  async newPost(photoIds = [], { aspect = '4:5', style = 'carousel' } = {}) {
    if (!this.home.innerHTML) await this.renderHome();
    const ids = photoIds.filter(x => x != null).slice(0, MAX_SLIDES * 6);
    let d;
    if (style === 'seamless' && ids.length) {
      const recs = await Promise.all(ids.map(id => photos.get(id)));
      d = seamlessDoc(aspect, ids.map((pid, i) => ({ pid, ar: (recs[i]?.w || 4) / (recs[i]?.h || 3) })));
    } else {
      const pano = style === 'panorama' && ids.length;
      d = blankDoc(aspect, pano ? (ids.length > 1 ? 3 : 2) : ids.length ? clamp(ids.length, 1, MAX_SLIDES) : 3);
      if (pano) applyLayout(d, ids.length > 1 ? 'pano3' : 'pano2', 0);
      if (ids.length) {
        const n = fillPhotos(d, ids, 0);
        if (n < ids.length) toast(`${ids.length - n} didn’t fit. A post holds up to 10 slides.`);
      }
    }
    const id = await posts.add({ doc: d });
    return this.edit(id, { fresh: true });
  }
  async edit(id, { fresh = false } = {}) {
    const p = await posts.get(id); if (!p) return;
    if (this.editing) await this.closeEditor(true);
    this.rec = p; this.doc = JSON.parse(JSON.stringify(p.doc)); this.sel = null; this.swap = null; this.cur = 0;
    this.hist = [JSON.stringify(this.doc)]; this.hi = 0; this.fresh = fresh;
    this.tab = 'layout';
    this.editing = true; this.buildEditor();
    this.ed.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => this.ed.classList.add('on'));
    for (const pid of pidsOf(this.doc)) this.load(pid);
  }
  async closeEditor(instant = false) {
    if (!this.editing) return;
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
  undo() { if (this.hi > 0) { this.hi--; this.restore(); } }
  redo() { if (this.hi < this.hist.length - 1) { this.hi++; this.restore(); } }
  restore() {
    this.doc = JSON.parse(this.hist[this.hi]); haptic('select');
    if (this.sel && !this.find(this.sel)) this.sel = null;
    this.swap = null; this.rebuildTrack(); this.panel(); this.histUI(); this.saveSoon();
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
    let cover = this.rec.cover || null;
    try { cover = await this.coverBlob(); } catch { /* keep the old cover */ }
    this.rec = { ...this.rec, doc, cover };
    await posts.put(this.rec);
  }
  async coverBlob() {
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

  // A filter for the whole post: every photo is re-rendered with it on top of its own film and edits (one at a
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
      if (this.editing && this.tab === 'style' && !this.sel) this.panel();
    })().catch(() => {});
  }
  refilterAll() { for (const [pid, im] of this.imgs) this.refilter(pid, im); }

  // ------------------------------------------------------------------ editor UI
  buildEditor() {
    this.ed.innerHTML = `
      <header class="ed-bar st-bar">
        <button class="back" data-a="close">${ic('i-chev-left')}Posts</button>
        <div class="ed-hist"><button class="nav-btn" data-a="undo" aria-label="Undo">${ic('i-undo')}</button><button class="nav-btn" data-a="redo" aria-label="Redo">${ic('i-redo')}</button></div>
        <div><button class="nav-btn" data-a="more" aria-label="More" style="color:var(--ink)">${ic('i-more')}</button><button class="ed-done" data-a="export">Export</button></div>
      </header>
      <div class="st-stage" data-stage><div class="st-track" data-track></div></div>
      <div class="st-meta">
        <button class="st-chip" data-a="format" aria-label="Format">${ic('i-aspect')}<span data-aspect></span></button>
        <div class="st-mid"><div class="st-count num" data-count></div><div class="st-hint" data-hint aria-live="polite"></div></div>
        <button class="st-chip" data-a="preview">${ic('i-play')}<span>Preview</span></button>
      </div>
      <div class="ed-panel st-panel">
        <div class="st-body" data-body></div>
        <nav class="ed-tools st-tabs" role="tablist">${[['layout', 'Layout', 'i-layout'], ['photos', 'Photos', 'i-photos'], ['text', 'Text', 'i-type'], ['style', 'Style', 'i-style'], ['slides', 'Slides', 'i-slides']].map(([k, l, i]) => `<button role="tab" data-tab="${k}">${ic(i)}<span>${l}</span></button>`).join('')}</nav>
      </div>`;
    this.stage = this.ed.querySelector('[data-stage]'); this.track = this.ed.querySelector('[data-track]');
    this.body = this.ed.querySelector('[data-body]'); this.hint = this.ed.querySelector('[data-hint]');
    const act = {
      close: () => this.closeEditor(), undo: () => this.undo(), redo: () => this.redo(),
      more: () => this.postMenu(this.rec.id, true), export: () => this.exportMenu(),
      format: () => this.formatMenu(), preview: () => this.preview(),
    };
    this.ed.querySelectorAll('.st-bar [data-a], .st-meta [data-a]').forEach(b => b.addEventListener('click', () => act[b.dataset.a]?.()));
    this.ed.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
      if (this.swap) this.endSwap();
      this.tab = b.dataset.tab; this.sel = null; haptic('select'); this.panel(); this.requestDraw(true);
    }));
    this.stage.addEventListener('scroll', () => { this.trackCurrent(); this.requestDraw(); }, { passive: true });
    this.wireGestures(); this.countSet = false;
    this.histUI(); this.layoutStage(); this.rebuildTrack(); this.panel();
  }
  /** Size the slides to the space between the bar and the panel. */
  layoutStage() {
    // layout sizes, not getBoundingClientRect: the editor may be scaled back under a sheet
    const r = { width: this.stage.clientWidth, height: this.stage.clientHeight }, H = hOf(this.doc);
    const availH = Math.max(120, r.height - 34), availW = r.width - 72;
    this.sw = Math.floor(Math.min(availW, availH / H)); this.sh = Math.round(this.sw * H);
    this.pad = Math.round((r.width - this.sw) / 2);
    this.dpr = Math.min(3, devicePixelRatio || 1);
  }
  rebuildTrack() {
    const d = this.doc; this.layoutStage();
    const { sw, sh, pad, dpr } = this;
    let html = '';
    for (let s = 0; s < d.slides; s++) html += `<div class="st-slide" style="width:${sw}px;height:${sh}px"><canvas width="${Math.round(sw * dpr)}" height="${Math.round(sh * dpr)}"></canvas><span class="st-num num">${s + 1}</span></div>`;
    const canAdd = d.slides < MAX_SLIDES;
    this.track.style.cssText = `padding:0 ${pad}px;height:${sh + 30}px`;
    this.track.innerHTML = html + (canAdd ? `<button class="st-add" data-a="add-slide" style="height:${sh}px" aria-label="Add slide">${ic('i-plus')}</button>` : '');
    this.track.style.setProperty('--seam', isDark(d.bg) ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.4)');
    this.track.querySelector('[data-a="add-slide"]')?.addEventListener('click', () => this.addSlide());
    this.canvases = [...this.track.querySelectorAll('canvas')];
    this.cur = clamp(this.cur, 0, d.slides - 1);
    this.ed.querySelector('[data-aspect]').textContent = d.aspect;
    this.trackCurrent(); this.requestDraw(true);
  }
  scrollToSlide(s, smooth = true) { this.stage.scrollTo({ left: s * this.sw, behavior: smooth ? 'smooth' : 'auto' }); }
  trackCurrent() {
    const s = clamp(Math.round(this.stage.scrollLeft / this.sw), 0, this.doc.slides - 1);
    if (s !== this.cur || !this.countSet) {
      this.cur = s; this.countSet = true;
      this.ed.querySelector('[data-count]').textContent = this.doc.slides > 1 ? `Slide ${s + 1} of ${this.doc.slides}` : '1 slide';
      this.track.querySelectorAll('.st-slide').forEach((el, i) => el.classList.toggle('cur', i === s));
      if (!this.sel && (this.tab === 'layout' || this.tab === 'slides')) this.panel();
    }
  }
  requestDraw(changed = false) {
    if (changed) this.ver++;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.drawVisible(); });
  }
  drawVisible() {
    if (!this.editing || !this.canvases) return;
    const left = this.stage.scrollLeft - this.pad, right = left + this.stage.clientWidth;
    const ui = { sel: this.sel, guides: this.guides, dpr: this.dpr, swap: this.swap };
    this.canvases.forEach((c, s) => {
      const x = s * this.sw; if (x + this.sw < left - 4 || x > right + 4) return;
      if (+c.dataset.v === this.ver) return;
      drawDoc(c.getContext('2d'), this.doc, { x0: s, k: c.width, img: pid => this.imgOf(pid), ui });
      c.dataset.v = this.ver;
    });
  }
  /** A short instruction shown in place of the slide count (e.g. while swapping). */
  setHint(text) {
    this.hint.textContent = text || ''; this.hint.classList.toggle('on', !!text);
    this.ed.querySelector('[data-count]')?.classList.toggle('hidden', !!text);
  }

  // ------------------------------------------------------------------ gestures on the canvas
  toUnits(e) { const r = this.track.getBoundingClientRect(); return { u: (e.clientX - r.left - this.pad) / this.sw, v: (e.clientY - r.top) / this.sw }; }
  hitTest(u, v) {
    const d = this.doc, els = d.els;
    const inside = (e, pad = 0) => {
      const b = boxOf(d, e), c = center(e), a = -(e.rot || 0);
      const dx = u - c.x, dy = v - c.y, lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      return Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad;
    };
    const tp = 12 / this.sw;
    for (let i = els.length - 1; i >= 0; i--) if (els[i].k === 'text' && els[i].text && inside(els[i], tp)) return els[i];
    for (let i = els.length - 1; i >= 0; i--) if (els[i].k === 'img' && inside(els[i])) return els[i];
    for (let i = els.length - 1; i >= 0; i--) if (els[i].k === 'cell' && inside(els[i])) return els[i];
    return null;
  }
  handleHit(u, v) {
    const e = this.sel && this.find(this.sel); if (!e || e.k === 'cell') return false;
    const b = boxOf(this.doc, e), c = center(e), pad = e.k === 'text' ? 0.018 : 0, a = e.rot || 0;
    const hx = b.w / 2 + pad, hy = b.h / 2 + pad;
    const px = c.x + hx * Math.cos(a) - hy * Math.sin(a), py = c.y + hx * Math.sin(a) + hy * Math.cos(a);
    return Math.hypot(u - px, v - py) < 22 / this.sw;
  }
  grabbable(e) {
    const { u, v } = this.toUnits(e);
    if (this.handleHit(u, v)) return true;
    const h = this.hitTest(u, v);
    return !!h && (h.k !== 'cell' || (h.id === this.sel && !!h.ph));
  }
  wireGestures() {
    const t = this.track;
    // own the touch (no scrolling) when it lands on something we move; otherwise the row scrolls natively
    t.addEventListener('touchstart', e => { if (this.gest && this.gest.mode !== 'tap') { e.preventDefault(); return; } if (e.touches.length === 1 && this.grabbable(e.touches[0])) e.preventDefault(); }, { passive: false });
    t.addEventListener('pointerdown', e => this.down(e));
    t.addEventListener('pointermove', e => this.move(e));
    t.addEventListener('pointerup', e => this.up(e));
    t.addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); if (this.gest?.mode === 'tap') this.gest = null; else if (!this.ptrs.size) this.endGesture(); });
    t.addEventListener('lostpointercapture', e => { if (this.ptrs.has(e.pointerId) && e.pointerType !== 'mouse') { this.ptrs.delete(e.pointerId); if (!this.ptrs.size) this.endGesture(); } });
  }
  down(e) {
    if (e.target.closest('.st-add')) return;
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.ptrs.size === 1) {
      const { u, v } = this.toUnits(e);
      const resize = this.handleHit(u, v), hit = resize ? this.find(this.sel) : this.hitTest(u, v);
      let mode = 'tap';
      if (resize) mode = 'resize';
      else if (hit && hit.k !== 'cell') mode = 'move';
      else if (hit && hit.k === 'cell' && hit.id === this.sel && hit.ph && !this.swap) mode = 'pan';
      this.gest = { mode, hit, x0: e.clientX, y0: e.clientY, moved: false, wasSel: !!hit && hit.id === this.sel, snap: hit ? JSON.parse(JSON.stringify(hit)) : null };
      if (mode !== 'tap') {
        try { this.track.setPointerCapture(e.pointerId); } catch { /* fine */ }
        if (hit && hit.id !== this.sel) { this.sel = hit.id; this.panel(); this.requestDraw(true); }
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
    const g = this.gest; if (!g) return;
    const dxp = e.clientX - g.x0, dyp = e.clientY - g.y0;
    if (!g.moved && Math.hypot(dxp, dyp) > 6) g.moved = true;
    if (!g.moved || g.mode === 'tap') return;
    const el = g.hit, s0 = g.snap, sw = this.sw;
    if (g.mode === 'move') {
      el.x = s0.x + dxp / sw; el.y = s0.y + dyp / sw;
      this.snapMove(el);
    } else if (g.mode === 'pan') {
      const r = cellBox(this.doc, el), im = this.imgOf(el.ph.pid); if (!im) return;
      const p = placement(r, s0.ph, im.bmp.width, im.bmp.height);
      el.ph.cx = s0.ph.cx - dxp / sw / p.dw; el.ph.cy = s0.ph.cy - dyp / sw / p.dh;
      clampCrop(el.ph, r, im.bmp.width, im.bmp.height);
    } else if (g.mode === 'resize') {
      const c = center(s0), tr = this.track.getBoundingClientRect();
      const cx = tr.left + this.pad + c.x * sw, cy = tr.top + c.y * sw;
      const k = Math.hypot(e.clientX - cx, e.clientY - cy) / Math.max(8, Math.hypot(g.x0 - cx, g.y0 - cy));
      this.scaleEl(el, s0, k);
    } else if (g.mode === 'pinch' && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const k = Math.hypot(b.x - a.x, b.y - a.y) / g.d0, ang = Math.atan2(b.y - a.y, b.x - a.x) - g.a0;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (el.k === 'cell') {
        const r = cellBox(this.doc, el), im = this.imgOf(el.ph.pid); if (!im) return;
        el.ph.z = s0.ph.z * k;
        const p = placement(r, { ...s0.ph, z: clamp(s0.ph.z * k, 1, 8) }, im.bmp.width, im.bmp.height);
        el.ph.cx = s0.ph.cx - (m.x - g.m0.x) / sw / p.dw; el.ph.cy = s0.ph.cy - (m.y - g.m0.y) / sw / p.dh;
        clampCrop(el.ph, r, im.bmp.width, im.bmp.height);
      } else {
        this.scaleEl(el, s0, k);
        let rot = (s0.rot || 0) + ang; const deg = ((rot * 180) / Math.PI) % 90;
        if (Math.abs(deg) < 3 || Math.abs(Math.abs(deg) - 90) < 3) rot = Math.round(rot / (Math.PI / 2)) * (Math.PI / 2);
        el.rot = rot;
        const c0 = center(s0), du = (m.x - g.m0.x) / sw, dv = (m.y - g.m0.y) / sw;
        if (el.k === 'text') { el.x = c0.x + du; el.y = c0.y + dv; } else { el.x = c0.x + du - el.w / 2; el.y = c0.y + dv - el.h / 2; }
      }
    }
    this.requestDraw(true);
  }
  scaleEl(el, s0, k) {
    if (el.k === 'text') el.size = clamp(s0.size * k, 0.025, 0.6);
    else {
      const c = center(s0), w = clamp(s0.w * k, 0.08, MAX_SLIDES), h = (s0.h / s0.w) * w;
      el.w = w; el.h = h; el.x = c.x - w / 2; el.y = c.y - h / 2;
    }
  }
  /** Snap a moving element's centre or edges to slide centres, seams and the middle line. */
  snapMove(el) {
    const d = this.doc, H = hOf(d), th = 7 / this.sw, b = boxOf(d, el), c = center(el), xs = [], ys = [];
    const lines = []; for (let k = 0; k <= d.slides * 2; k++) lines.push(k / 2);
    let dx = 0, best = th;
    for (const L of lines) for (const p of [c.x, b.x, b.x + b.w]) { const dd = L - p; if (Math.abs(dd) < best) { best = Math.abs(dd); dx = dd; } }
    if (best < th) { el.x += dx; for (const L of lines) for (const p of [c.x + dx, b.x + dx, b.x + b.w + dx]) if (Math.abs(L - p) < 1e-6 && !xs.includes(L)) xs.push(L); }
    let dy = 0; best = th;
    for (const L of [H / 2]) { const dd = L - c.y; if (Math.abs(dd) < best) { best = Math.abs(dd); dy = dd; } }
    if (best < th) { el.y += dy; ys.push(H / 2); }
    const key = xs.join() + '|' + ys.join();
    if (key !== '|' && key !== this.snapKey) haptic('select');
    this.snapKey = key; this.guides = xs.length || ys.length ? { xs, ys } : null;
  }
  up(e) {
    if (!this.ptrs.has(e.pointerId)) return;
    this.ptrs.delete(e.pointerId);
    const g = this.gest; if (!g) return;
    if (g.mode === 'tap') { if (!g.moved && !this.ptrs.size) this.tap(e); this.gest = null; return; }
    if (this.ptrs.size === 0 || g.mode === 'pinch') this.endGesture();
  }
  endGesture() {
    const g = this.gest; this.gest = null; this.ptrs.clear();
    if (this.guides) { this.guides = null; this.snapKey = ''; this.requestDraw(true); }
    if (!g) return;
    if (g.moved) { this.commit(); if (this.sel) this.panel(); }
    else if (g.hit?.k === 'text' && g.wasSel && g.mode === 'move') this.editText(g.hit);
  }
  tap(e) {
    const { u, v } = this.toUnits(e), hit = this.hitTest(u, v);
    if (this.swap) {
      if (hit && hit.k === 'cell' && hit.id !== this.swap) {
        const a = this.find(this.swap); [a.ph, hit.ph] = [hit.ph ? { ...hit.ph, z: 1, cx: 0.5, cy: 0.5 } : null, a.ph ? { ...a.ph, z: 1, cx: 0.5, cy: 0.5 } : null];
        haptic('medium'); this.sel = hit.ph ? hit.id : null; this.endSwap(); this.commit(); this.panel(); this.requestDraw(true);
      } else this.endSwap();
      return;
    }
    if (!hit) { if (this.sel) { this.sel = null; this.panel(); this.requestDraw(true); } return; }
    if (hit.k === 'cell' && !hit.ph) { this.sel = null; this.panel(); this.requestDraw(true); return this.pick({ mode: 'fill', cell: hit.id }); }
    if (hit.k === 'text' && hit.id === this.sel) return this.editText(hit);
    haptic('select'); this.sel = hit.id; this.panel(); this.requestDraw(true);
  }
  startSwap() { const e = this.find(this.sel); if (!e) return; this.swap = e.id; this.setHint('Tap another frame to swap'); this.requestDraw(true); }
  endSwap() { this.swap = null; this.setHint(''); this.requestDraw(true); }

  // ------------------------------------------------------------------ panel (tabs and the selection)
  panel() {
    const b = this.body; if (!b) return;
    this.ed.querySelectorAll('[data-tab]').forEach(t => t.setAttribute('aria-selected', String(!this.sel && t.dataset.tab === this.tab)));
    const e = this.sel && this.find(this.sel);
    b.innerHTML = e ? this.selBody(e) : this[this.tab + 'Body']();
    b.scrollTop = 0;
    this.wirePanel(e);
    const sc = b.querySelector('.st-tiles [aria-pressed="true"]'); if (sc) sc.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  slider(key, label, min, max, step, val, fmt, inline = false) {
    const p = ((val - min) / (max - min)) * 100;
    return `<label class="st-sl${inline ? ' inline' : ''}"><span>${label}</span><output class="num">${fmt(val)}</output><input type="range" data-sl="${key}" min="${min}" max="${max}" step="${step}" value="${val}" style="--p:${p}%" aria-label="${label}"></label>`;
  }
  layoutBody() {
    const d = this.doc, H = hOf(d), cur = (d.layouts[this.cur] || '').split(':')[0];
    const tile = L => {
      const th = 66, sw = Math.min(54, th / H), w = sw * L.span, h = sw * H, s = 100;
      const cells = L.cells(H).map(([x, y, cw, chh]) => `<rect x="${x * s + 3}" y="${y * s + 3}" width="${Math.max(1, cw * s - 6)}" height="${Math.max(1, chh * s - 6)}" rx="4"/>`).join('');
      const seams = Array.from({ length: L.span - 1 }, (_, i) => `<line x1="${(i + 1) * s}" y1="0" x2="${(i + 1) * s}" y2="${H * s}"/>`).join('');
      return `<button class="st-lay" data-layout="${L.id}" aria-pressed="${cur === L.id}" aria-label="${L.label}"><svg viewBox="0 0 ${L.span * s} ${H * s}" style="width:${w}px;height:${h}px">${cells}${seams}</svg><span>${L.label}</span></button>`;
    };
    return `<div class="st-cap">Layout for slide ${this.cur + 1}</div>
      <div class="st-tiles">${LAYOUTS.filter(l => l.span === 1).map(tile).join('')}<i class="st-div"></i>${LAYOUTS.filter(l => l.span > 1).map(tile).join('')}</div>`;
  }
  photosBody() {
    const pids = pidsOf(this.doc);
    return `<div class="st-cap">Photos in this post</div>
      <div class="st-tiles st-tray">
        <button class="st-add-tile" data-a="fill">${ic('i-plus')}<span>Add</span></button>
        <button class="st-add-tile" data-a="float">${ic('i-float')}<span>Floating</span></button>
        ${pids.map(pid => `<button class="st-ph" data-pid="${pid}" aria-label="Show photo"><img alt="" data-thumb="${pid}"></button>`).join('')}
      </div>
      <p class="st-note">Add fills empty frames, then adds slides. A floating photo can sit across a seam.</p>`;
  }
  textBody() {
    return `<div class="st-cap">Add text</div>
      <div class="st-tiles">${Object.entries(FONTS).map(([k, F]) => `<button class="st-font" data-font="${k}"><b style="font:${F.font(26)};${F.upper ? 'text-transform:uppercase;letter-spacing:.2em;font-size:15px' : ''}">${F.upper ? 'Aa' : 'Aa'}</b><span>${F.label}</span></button>`).join('')}</div>
      <p class="st-note">Drag text to move it. Pinch or use the corner to resize.</p>`;
  }
  styleBody() {
    const d = this.doc, f = d.filter && lookById(d.filter.id) ? d.filter : null;
    // suggestions come from the post's first photo (see looks.js for the criteria); they lead the row, marked
    const first = pidsOf(d)[0], picks = this.picks?.pid === first ? this.picks.ids : [];
    if (first != null && this.picks?.pid !== first) this.suggestFor(first);
    const order = [...picks, ...LOOKS.map(l => l.id).filter(id => !picks.includes(id))];
    const filters = `<div class="st-cap">Filter for the whole post</div><div class="st-tiles st-fontrow">${[['none', 'None'], ...order.map(id => [id, lookById(id).name])].map(([id, n]) => `<button class="chip" data-filter="${id}" aria-pressed="${(f?.id || 'none') === id}">${picks.includes(id) ? '<i class="st-pick" aria-label="Suggested">✦</i>' : ''}${esc(n)}</button>`).join('')}</div>
      ${f ? this.slider('filterAmount', 'Amount', 0, 100, 1, f.amount ?? 100, v => String(Math.round(v)), true) : ''}`;
    return `${filters}<div class="st-cap">Background</div>${this.swatches('bg', d.bg)}
      ${this.slider('margin', 'Border', 0, 0.1, 0.002, d.margin, v => Math.round(v * 1080) + ' px', true)}
      ${this.slider('gap', 'Spacing', 0, 0.06, 0.002, d.gap, v => Math.round(v * 1080) + ' px', true)}
      ${this.slider('radius', 'Corners', 0, 0.08, 0.002, d.radius, v => Math.round(v * 1080) + ' px', true)}`;
  }
  swatches(key, val) {
    const custom = !SWATCHES.some(s => s[0] === val.toLowerCase());
    return `<div class="st-swatches" role="radiogroup">${SWATCHES.map(([c, n]) => `<button class="st-sw" data-${key}="${c}" style="--c:${c}" aria-label="${n}" aria-checked="${c === val.toLowerCase()}" role="radio"></button>`).join('')}
      <label class="st-sw custom" aria-label="Custom colour" style="--c:${custom ? val : 'transparent'}" aria-checked="${custom}"><input type="color" data-${key}-custom value="${val}"></label></div>`;
  }
  slidesBody() {
    const d = this.doc, s = this.cur;
    return `<div class="seg st-aspects" role="group" aria-label="Format">${ASPECTS.map(([a]) => `<button data-aspect="${a}" aria-pressed="${d.aspect === a}">${a}</button>`).join('')}</div>
      <div class="st-cap">Slide ${s + 1} of ${d.slides}</div>
      <div class="st-acts">
        <button data-a="slide-left" ${s === 0 ? 'disabled' : ''}>${ic('i-chev-left')}<span>Move left</span></button>
        <button data-a="slide-right" ${s >= d.slides - 1 ? 'disabled' : ''}>${ic('i-chev-right')}<span>Move right</span></button>
        <button data-a="slide-dup" ${d.slides >= MAX_SLIDES ? 'disabled' : ''}>${ic('i-copy')}<span>Duplicate</span></button>
        <button data-a="slide-add" ${d.slides >= MAX_SLIDES ? 'disabled' : ''}>${ic('i-plus')}<span>Add</span></button>
        <button data-a="slide-del" ${d.slides <= 1 ? 'disabled' : ''} class="danger">${ic('i-trash')}<span>Delete</span></button>
      </div>`;
  }
  selBody(e) {
    const head = (t, extra = '') => `<div class="st-selhead"><b>${t}</b>${extra}<button class="text-btn" data-a="deselect">Done</button></div>`;
    const act = (a, i, l, cls = '') => `<button data-a="${a}" class="${cls}">${ic(i)}<span>${l}</span></button>`;
    if (e.k === 'cell') return `${head('Frame')}
      <div class="st-acts">${act('replace', 'i-photos', 'Replace')}${act('swap', 'i-swap', 'Swap')}${act('reset', 'i-fit', 'Reset')}${act('clear', 'i-close', 'Remove', 'danger')}</div>
      ${this.slider('zoom', 'Zoom', 1, 4, 0.01, e.ph.z, v => v.toFixed(2) + '×')}`;
    if (e.k === 'img') return `${head('Floating photo')}
      <div class="st-acts">${act('replace', 'i-photos', 'Replace')}${act('forward', 'i-front', 'Forward')}${act('backward', 'i-back', 'Back')}${act('dup', 'i-copy', 'Duplicate')}${act('delete', 'i-trash', 'Delete', 'danger')}</div>
      ${this.slider('rot', 'Rotate', -45, 45, 0.5, Math.round(((e.rot || 0) * 180) / Math.PI * 2) / 2, v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '°')}`;
    const tool = (a, i, l, cls = '') => `<button class="st-hbtn ${cls}" data-a="${a}" aria-label="${l}">${ic(i)}</button>`;
    const alignName = e.align === 'left' ? 'Align left' : e.align === 'right' ? 'Align right' : 'Align centre';
    return `${head('Text', `<span class="st-htools">${tool('edit-text', 'i-pencil', 'Edit text')}${tool('align', 'i-align-' + e.align, alignName)}${tool('dup', 'i-copy', 'Duplicate')}${tool('delete', 'i-trash', 'Delete', 'danger')}</span>`)}
      <div class="st-tiles st-fontrow">${Object.entries(FONTS).map(([k, F]) => `<button class="chip" data-setfont="${k}" aria-pressed="${e.font === k}"><span style="font:${F.font(14)}">${F.label}</span></button>`).join('')}</div>
      ${this.swatches('color', e.color)}`;
  }
  wirePanel(e) {
    const b = this.body, d = this.doc;
    b.querySelectorAll('[data-thumb]').forEach(async im => { const r = await photos.get(+im.dataset.thumb); if (r) im.src = blobURL('t' + r.id, r.thumb || r.render || r.original); });
    b.querySelectorAll('[data-layout]').forEach(x => x.addEventListener('click', () => {
      const s = applyLayout(d, x.dataset.layout, this.cur); haptic('select'); this.commit();
      this.rebuildTrack(); this.panel();
      if (s !== this.cur) this.scrollToSlide(s);
    }));
    b.querySelectorAll('[data-font]').forEach(x => x.addEventListener('click', () => this.addText(x.dataset.font)));
    b.querySelectorAll('[data-setfont]').forEach(x => x.addEventListener('click', () => { e.font = x.dataset.setfont; haptic('select'); this.commit(); this.panel(); this.requestDraw(true); }));
    b.querySelectorAll('[data-pid]').forEach(x => x.addEventListener('click', () => {
      const el = d.els.find(q => q.ph?.pid === +x.dataset.pid); if (!el) return;
      this.sel = el.id; this.scrollToSlide(Math.floor(center(el).x)); this.panel(); this.requestDraw(true);
    }));
    b.querySelectorAll('[data-aspect]').forEach(x => x.addEventListener('click', () => this.setAspect(x.dataset.aspect)));
    const colour = (key, v) => {
      if (key === 'bg') { d.bg = v; this.track.style.setProperty('--seam', isDark(v) ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.4)'); }
      else e.color = v;
      this.requestDraw(true);
    };
    for (const key of ['bg', 'color']) {
      b.querySelectorAll(`[data-${key}]`).forEach(x => x.addEventListener('click', () => { colour(key, x.getAttribute(`data-${key}`)); haptic('select'); this.commit(); this.panel(); }));
      const cc = b.querySelector(`[data-${key}-custom]`);
      if (cc) { cc.addEventListener('input', () => { colour(key, cc.value); cc.parentElement.style.setProperty('--c', cc.value); }); cc.addEventListener('change', () => { this.commit(); this.panel(); }); }
    }
    b.querySelectorAll('[data-sl]').forEach(x => {
      const k = x.dataset.sl, out = x.parentElement.querySelector('output');
      const set = () => {
        const v = +x.value; x.style.setProperty('--p', ((v - x.min) / (x.max - x.min)) * 100 + '%');
        if (k === 'zoom') { e.ph.z = v; const im = this.imgOf(e.ph.pid); if (im) clampCrop(e.ph, cellBox(d, e), im.bmp.width, im.bmp.height); out.textContent = v.toFixed(2) + '×'; }
        else if (k === 'rot') { e.rot = (v * Math.PI) / 180; out.textContent = (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '°'; }
        else if (k === 'filterAmount') { d.filter.amount = v; out.textContent = String(Math.round(v)); return; }
        else { d[k] = v; out.textContent = Math.round(v * 1080) + ' px'; }
        this.requestDraw(true);
      };
      x.addEventListener('input', set); x.addEventListener('change', () => { this.commit(); if (k === 'filterAmount') this.refilterAll(); });
    });
    b.querySelectorAll('[data-filter]').forEach(x => x.addEventListener('click', () => {
      const id = x.dataset.filter; d.filter = id === 'none' ? null : { id, amount: d.filter?.amount ?? 80 };
      haptic('select'); this.commit(); this.panel(); this.refilterAll();
    }));
    const act = {
      deselect: () => { this.sel = null; this.panel(); this.requestDraw(true); },
      fill: () => this.pick({ mode: 'fill' }),
      float: () => this.pick({ mode: 'float' }),
      replace: () => this.pick({ mode: 'replace', el: e.id }),
      swap: () => this.startSwap(),
      reset: () => { e.ph.z = 1; e.ph.cx = 0.5; e.ph.cy = 0.5; this.commit(); this.panel(); this.requestDraw(true); },
      clear: () => { e.ph = null; this.sel = null; haptic('rigid'); this.commit(); this.panel(); this.requestDraw(true); },
      delete: () => { d.els = d.els.filter(q => q !== e); this.sel = null; haptic('rigid'); this.commit(); this.panel(); this.requestDraw(true); },
      dup: () => {
        const c = { ...JSON.parse(JSON.stringify(e)), id: uid(), x: e.x + 0.04, y: e.y + 0.04 };
        d.els.push(c); this.sel = c.id; this.commit(); this.panel(); this.requestDraw(true);
      },
      forward: () => this.restack(e, 1), backward: () => this.restack(e, -1),
      'edit-text': () => this.editText(e),
      align: () => { e.align = { left: 'center', center: 'right', right: 'left' }[e.align]; haptic('select'); this.commit(); this.panel(); this.requestDraw(true); },
      'slide-left': () => this.moveSlide(-1), 'slide-right': () => this.moveSlide(1),
      'slide-dup': () => { duplicateSlide(d, this.cur); this.commit(); this.rebuildTrack(); this.scrollToSlide(this.cur + 1); this.panel(); },
      'slide-add': () => this.addSlide(this.cur + 1),
      'slide-del': () => this.deleteSlide(),
    };
    b.querySelectorAll('[data-a]').forEach(x => x.addEventListener('click', () => act[x.dataset.a]?.()));
  }
  restack(e, dir) {
    const els = this.doc.els, same = els.filter(q => q.k === e.k), i = same.indexOf(e), j = i + dir;
    if (j < 0 || j >= same.length) return toast(dir > 0 ? 'Already in front' : 'Already at the back', 1400);
    const a = els.indexOf(e), b = els.indexOf(same[j]); [els[a], els[b]] = [els[b], els[a]];
    haptic('select'); this.commit(); this.requestDraw(true);
  }
  setAspect(a) {
    if (a === this.doc.aspect) return;
    setAspect(this.doc, a); haptic('select'); this.commit(); this.rebuildTrack(); this.scrollToSlide(this.cur, false); this.panel();
  }
  async formatMenu() {
    const a = await actionSheet({ title: 'Format', message: 'Every slide exports 1080 pixels wide.', actions: ASPECTS.map(([k, , n]) => ({ label: `${n}  ${k}`, value: k })) });
    if (a) this.setAspect(a);
  }
  addSlide(at = this.doc.slides) {
    if (this.doc.slides >= MAX_SLIDES) return toast('A post holds up to 10 slides');
    insertSlide(this.doc, at, 'full'); haptic('select'); this.commit(); this.rebuildTrack(); this.scrollToSlide(at); this.panel();
  }
  moveSlide(dir) {
    if (!moveSlide(this.doc, this.cur, dir)) return;
    haptic('select'); this.commit(); const to = this.cur + dir; this.rebuildTrack(); this.cur = to; this.scrollToSlide(to); this.panel();
  }
  async deleteSlide() {
    if (this.doc.slides <= 1) return;
    const ok = await actionSheet({ actions: [{ label: `Delete Slide ${this.cur + 1}`, value: 'y', destructive: true }] }); if (!ok) return;
    deleteSlide(this.doc, this.cur); this.sel = null; haptic('rigid'); this.commit(); this.rebuildTrack(); this.panel();
  }

  // ------------------------------------------------------------------ text
  addText(font = 'modern') {
    const d = this.doc, H = hOf(d);
    // white over a photo, otherwise whatever reads on the background
    const overPhoto = [-0.2, -0.1, 0, 0.1, 0.2].some(dx => !!this.hitTest(this.cur + 0.5 + dx, H / 2)?.ph);
    const e = { id: uid(), k: 'text', x: this.cur + 0.5, y: H / 2, rot: 0, text: '', font, size: font === 'spaced' ? 0.045 : 0.085, color: overPhoto || isDark(d.bg) ? '#ffffff' : '#000000', align: 'center' };
    d.els.push(e); this.sel = e.id; this.panel();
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
      else { e.text = ta.value.replace(/\s+$/, ''); if (!e.text.trim()) this.doc.els = this.doc.els.filter(q => q !== e); }
      if (!this.find(e.id)) this.sel = null;
      this.commit(); this.panel(); this.requestDraw(true);
    };
    t.querySelector('[data-t="cancel"]').addEventListener('click', () => close(false));
    t.querySelector('[data-t="done"]').addEventListener('click', () => close(true));
  }

  // ------------------------------------------------------------------ photo picker
  /** mode: 'fill' (many, into empty frames), 'float' (many, floating), 'replace' (one, into `el`). */
  async pick(opts) {
    this.pickOpts = opts; this.picked = [];
    const multi = opts.mode !== 'replace';
    const lib = (await photos.all()).sort((a, b) => b.ts - a.ts);
    const sh = this.pickEl;
    sh.innerHTML = `<div class="grab"></div>
      <header><button class="text-btn" data-p="cancel" style="justify-self:start;color:var(--ink)">Cancel</button><h2>${opts.mode === 'replace' ? 'Replace Photo' : opts.mode === 'float' ? 'Floating Photos' : 'Add Photos'}</h2><button class="done" data-p="add" ${multi ? 'disabled' : 'hidden'}>Add</button></header>
      <div class="body"><div class="st-grid">
        <button class="st-import" data-p="import">${ic('i-plus')}<span>From Photos</span></button>
        ${lib.map(p => `<button class="st-pickph" data-id="${p.id}" aria-label="Photo" aria-selected="false"><img alt="" loading="lazy" src="${blobURL('t' + p.id, p.thumb || p.render || p.original)}"><span class="st-badge num"></span></button>`).join('')}
      </div>${lib.length ? '' : '<p class="footnote" style="text-align:center;padding-top:18px">Your library is empty. Bring photos in from Photos.</p>'}</div>`;
    if (!sh.dataset.wired) { sh.dataset.wired = '1'; sheetGestures(sh, () => this.closePick(null)); }
    this.scrim.classList.add('on'); sh.classList.add('on'); this.ed.classList.add('under');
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
        const im = await this.load(ids[0]); const c = center(e), ar = im ? im.bmp.width / im.bmp.height : e.w / e.h, area = e.w * e.h;
        e.w = Math.sqrt(area * ar); e.h = e.w / ar; e.x = c.x - e.w / 2; e.y = c.y - e.h / 2;
      }
      e.ph = { pid: ids[0], z: 1, cx: 0.5, cy: 0.5 };
    } else if (o.mode === 'float') {
      const H = hOf(d); let i = 0;
      for (const pid of ids) {
        const im = await this.load(pid); const ar = im ? im.bmp.width / im.bmp.height : 1;
        let w = 0.62, h = w / ar; if (h > H * 0.62) { h = H * 0.62; w = h * ar; }
        const off = (i++ % 5) * 0.035;
        const e = { id: uid(), k: 'img', x: this.cur + 0.5 - w / 2 + off, y: H / 2 - h / 2 + off, w, h, rot: 0, ph: { pid, z: 1, cx: 0.5, cy: 0.5 } };
        d.els.push(e); this.sel = e.id;
      }
    } else {
      const before = d.slides, n = fillPhotos(d, ids, this.cur, o.cell || null);
      if (n < ids.length) toast(`${ids.length - n} didn’t fit. A post holds up to 10 slides.`);
      if (d.slides !== before) this.rebuildTrack();
    }
    haptic('success'); this.commit(); this.panel(); this.requestDraw(true);
  }
  async importPhotos() {
    const added = [];
    const addBlob = async (blob, name) => {
      const bmp = await createImageBitmap(blob);
      const rec = { source: 'import', name: (name || 'Photo').replace(/\.[^.]+$/, ''), original: blob, edit: { film: null, adjust: null }, w: bmp.width, h: bmp.height };
      rec.thumb = await thumbBlob(bmp); bmp.close?.();
      added.push(await photos.add(rec));
    };
    try {
      if (native) {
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
    if (!added.length) return;
    toast(`${added.length} photo${added.length === 1 ? '' : 's'} added to your library`);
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
      <p class="st-pnote">${n > 1 ? 'Swipe through as people will see it.' : 'As it will look in the feed.'}</p>`;
    p.hidden = false; requestAnimationFrame(() => p.classList.add('on'));
    const cs = [...p.querySelectorAll('canvas')];
    cs.forEach((c, s) => drawDoc(c.getContext('2d'), d, { x0: s, k: c.width, img: pid => this.imgOf(pid) }));
    const sc = p.querySelector('[data-ps]'), dots = [...p.querySelectorAll('.st-dots i')], pc = p.querySelector('[data-pc]');
    sc.scrollLeft = this.cur * sc.clientWidth;
    let last = -1;
    const sync = () => { const i = clamp(Math.round(sc.scrollLeft / sc.clientWidth), 0, n - 1); if (i === last) return; last = i; dots.forEach((x, j) => x.classList.toggle('on', i === j)); pc.textContent = `${i + 1} of ${n}`; };
    sc.addEventListener('scroll', sync, { passive: true }); sync();
    p.querySelector('[data-x]').addEventListener('click', () => { p.classList.remove('on'); setTimeout(() => { p.hidden = true; p.innerHTML = ''; }, 280); });
  }

  // ------------------------------------------------------------------ export
  async exportMenu() {
    const d = this.doc, n = d.slides, H = hOf(d);
    if (isEmptyDoc(d)) return toast('Add a photo or some text first');
    const a = await actionSheet({
      title: `${n} slide${n === 1 ? '' : 's'} · ${OUT_W} × ${Math.round(OUT_W * H)}`,
      actions: [{ label: n === 1 ? 'Save to Photos' : `Save ${n} Slides to Photos`, value: 'save' }, ...(n > 1 ? [{ label: 'Scrolling Video', value: 'video' }] : []), { label: 'Share', value: 'share' }, ...(n > 1 ? [{ label: 'Save as One Image', value: 'strip' }] : [])],
    });
    if (a === 'video') return this.exportVideo();
    if (a) this.export(a);
  }
  /** Scrl's moving panorama: a video that holds on the first slide, glides along the whole post, and holds on the last.
   *  Same shape as the slides, so a Story post makes a 1080 × 1920 Story video. */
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
      const name = fileName('Studio').replace('.jpg', type.includes('webm') ? '.webm' : '.mp4');
      if (await saveVideoToPhotos(blob, name)) { toast(native ? 'Video saved to Photos' : 'Video ready'); haptic('success'); }
    } catch (e) {
      toast('Video export failed. ' + String(e?.message || e));
    } finally {
      for (const im of cache.values()) im.bmp.close?.();
      c.remove(); this.ed.classList.remove('busy');
    }
  }
  /** Bitmaps for every photo touching slides [lo, hi), each decoded only as large as it lands in the export. */
  async exportImages(lo, hi, k, cache) {
    const d = this.doc, need = new Map();
    for (const e of d.els) {
      if (!e.ph) continue;
      const b = boxOf(d, e); if (b.x >= hi || b.x + b.w <= lo) continue;
      const rec = await photos.get(e.ph.pid); if (!rec) continue;
      const iw = rec.w || 4000, ih = rec.h || 3000;
      const r = e.k === 'cell' ? cellBox(d, e) : b, s = Math.max(r.w / iw, r.h / ih) * (e.ph.z || 1);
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
        files.push(new File([await toBlob(c, 0.92)], fileName('Studio', stamp).replace('.jpg', ' strip.jpg'), { type: 'image/jpeg' }));
        c.width = c.height = 0;
      } else {
        const c = document.createElement('canvas'); c.width = OUT_W; c.height = Math.round(OUT_W * H);
        for (let s = 0; s < n; s++) {
          toast(n > 1 ? `Exporting ${s + 1} of ${n}` : 'Exporting', 60000);
          const img = await this.exportImages(s, s + 1, OUT_W, cache);
          drawDoc(c.getContext('2d'), d, { x0: s, k: OUT_W, img });
          files.push(new File([await toBlob(c, 0.93)], fileName('Studio', stamp).replace('.jpg', ` ${String(s + 1).padStart(2, '0')}.jpg`), { type: 'image/jpeg' }));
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
    const label = files.length === 1 ? (kind === 'strip' ? 'Image' : 'Slide') : `${files.length} slides`;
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
export const _studio = { blankDoc, applyLayout, setAspect, insertSlide, deleteSlide, duplicateSlide, moveSlide, fillPhotos, drawDoc, LAYOUTS, ASPECTS };
