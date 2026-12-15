// Full-resolution render of a library photo: the film develop first (if any), then the darkroom adjustments.
import { Developer, isIdentity, cloneAdjust } from './engine/develop.js';
import { developFilm, developSmall, frameRect, renderer, toBlob, mixFilm } from './film.js';
import { photos } from './store.js';
import { applyLook, lookById } from './looks.js';

/** The adjustments to render: the photo’s own, with its filter (a look from looks.js, if any) graded on top. */
export const effectiveAdjust = edit => (edit?.filter && lookById(edit.filter.id) ? applyLook(edit.adjust, edit.filter) : edit?.adjust || null);

export const hasEdits = e => !!(e?.film || (e?.filter && lookById(e.filter.id) && (e.filter.amount ?? 100) > 0) || (e?.adjust && !isIdentity(e.adjust)));
/** The photo needs a full render before it can be shown or saved as edited. */
export const needsRender = rec => !rec.render && hasEdits(rec.edit);

/** The JPEG to save or share: the original if unedited, else the stored render, else a fresh one (stored unless store:false). */
export async function finalBlob(rec, { store = true, onProgress } = {}) {
  if (!hasEdits(rec.edit)) return rec.original;
  if (rec.render) return rec.render;
  const blob = await toBlob(await renderRecord(rec, { onProgress }), 0.93);
  if (store && rec.id != null) { await photos.patch(rec.id, { render: blob }); rec.render = blob; }
  return blob;
}

let TD = null;
/** A small thumbnail of the photo with its edits (no full render). */
export async function thumbFor(rec, decoded = null) {
  const bmp = decoded || await createImageBitmap(rec.original);
  const s = Math.min(1, 720 / Math.max(bmp.width, bmp.height));
  let src = s < 1 ? await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * s), resizeHeight: Math.round(bmp.height * s), resizeQuality: 'medium' }) : bmp;
  const f = rec.edit?.film, a = effectiveAdjust(rec.edit);
  if (f) src = mixFilm(src, developSmall(src, f, 720, false), f.amount);
  let out = src;
  if (a && !isIdentity(a)) {
    TD ??= new Developer(document.createElement('canvas'), { colorSpace: renderer().p3 ? 'display-p3' : 'srgb' });
    TD.setInput(src); TD.render(a, { longEdge: 400 }); out = TD.canvas;
  }
  const k = Math.min(1, 400 / Math.max(out.width, out.height)), c = document.createElement('canvas');
  c.width = Math.round(out.width * k); c.height = Math.round(out.height * k);
  c.getContext('2d').drawImage(out, 0, 0, c.width, c.height);
  return toBlob(c, 0.8);
}

let D = null;
/** One shared off-screen Developer for exports. */
export function exporter() {
  D ??= new Developer(document.createElement('canvas'), { colorSpace: renderer().p3 ? 'display-p3' : 'srgb' });
  return D;
}

const near = (a, b) => Math.abs(a - b) < 2e-4;
/** True when the only adjustment is the film format's own crop (a fresh camera shot): the film engine can crop itself. */
export function formatCropOnly(edit, w, h) {
  const a = edit?.adjust, f = edit?.film;
  if (!f || !a?.crop || (f.amount != null && f.amount < 100) || edit?.filter) return false;
  const rest = cloneAdjust({ ...a, crop: null });
  if (!isIdentity(rest)) return false;
  const r = frameRect(f, w, h);
  return near(r.x, a.crop.x) && near(r.y, a.crop.y) && near(r.w, a.crop.w) && near(r.h, a.crop.h);
}

/** Render a photo record (or {original, edit}) to a canvas. `src` may pass an already-decoded original. */
export async function renderRecord(rec, { src = null, maxLong = 4096, onProgress } = {}) {
  const bmp = src || await createImageBitmap(rec.original);
  const film = rec.edit?.film || null, adj = effectiveAdjust(rec.edit);
  const prog = (a, b) => p => onProgress?.(a + (b - a) * p);
  if (film && formatCropOnly(rec.edit, bmp.width, bmp.height)) return developFilm(bmp, film, { maxLong, crop: true, onProgress: prog(0, 1) });
  const needAdjust = adj && !isIdentity(adj);
  let base = bmp;
  if (film) base = mixFilm(bmp, await developFilm(bmp, film, { maxLong: needAdjust ? Math.max(maxLong, 4096) : maxLong, crop: false, onProgress: prog(0, needAdjust ? 0.6 : 1) }), film.amount);
  if (!needAdjust) {
    if (base !== bmp) return base;
    const c = document.createElement('canvas'), s = Math.min(1, maxLong / Math.max(bmp.width, bmp.height));
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    onProgress?.(1); return c;
  }
  const d = exporter();
  d.setInput(base);
  return d.renderFull(adj, { maxLong, tile: 512, onProgress: prog(film ? 0.6 : 0, 1) });
}
