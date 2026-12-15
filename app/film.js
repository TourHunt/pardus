// Film catalogue and develop helpers shared by the camera and the darkroom.
import { build, STOCKS, FORMATS } from './engine/model.js';
import { FilmRenderer } from './engine/gl.js';
export { STOCKS, FORMATS };

export const GROUPS = [
  ['Super 8 and cine', ['k40', 'e100d', 'e160a', 'trix7266', 'plusx7265', 'v50d', 'v200t', 'v500t']],
  ['Colour negative', ['portra400', 'gold200', 'ektar100', 'superia400', 'cinestill800t']],
  ['Slide', ['k64', 'velvia50', 'provia100f']],
  ['Black and white', ['hp5', 'trix400']],
];
export const ORDER = GROUPS.flatMap(g => g[1]);
export const LIGHTS = [
  ['auto', 'Auto', 'Colours stay true, as if the film matched the light you shot in.'],
  ['daylight', 'Sun', 'Sun and open sky. Tungsten film in a Super 8 camera uses its built-in orange filter here.'],
  ['shade', 'Shade', 'Bluish light from open sky. Film doesn’t correct it, so shade goes cool.'],
  ['tungsten', 'Bulbs', 'Old tungsten bulbs. Daylight film turns warm orange under them, as real film did.'],
  ['household', 'Lamp', 'Dim, very warm room light. Expect strong orange on daylight film.'],
];
// one plain line per film: when you would reach for it
export const BEST_FOR = {
  k40: 'Sunny days, rich reds', e100d: 'Daylight, clean modern colour', e160a: 'The 1970s home-movie look',
  trix7266: 'Bold, contrasty black and white', plusx7265: 'Gentle black and white',
  v50d: 'Bright daylight, finest grain', v200t: 'Indoors and dusk', v500t: 'Night and low light',
  portra400: 'People and skin tones', gold200: 'Warm everyday snapshots', ektar100: 'Landscapes, punchy colour',
  superia400: 'Everyday shots, cool greens', cinestill800t: 'City nights, glowing lights',
  k64: 'Travel in the sun', velvia50: 'Landscapes, vivid colour', provia100f: 'True-to-life colour',
  hp5: 'Black and white in low light', trix400: 'Gritty street photos',
};
export const FORMAT_NOTES = {
  regular8: 'The original home-movie frame: tiny, soft, big grain.',
  super8: 'A frame about 6 mm wide, so grain and glow look big.',
  '16mm': 'Documentary and indie film. Finer, still visibly grainy.',
  super16: 'Wide 16mm, the look of many TV shows.',
  super35: 'The cinema frame. Smooth grain, sharp.',
  '135': 'Standard 35mm still photo. Fine grain.',
  '120': 'Medium format. Very fine grain, smooth tones.',
};

export const FILM_DEFAULT = Object.freeze({ stock: 'k40', format: null, ev: 0, light: 'auto', grain: 1, halation: 1, lens: 1, age: null, push: 0 });
export const stockOf = id => STOCKS.find(s => s.id === id) || STOCKS[0];
export const formatOf = film => { const st = stockOf(film.stock); return st.formats.includes(film.format) ? film.format : st.defaultFormat; };
export const filmOnly = s => Object.fromEntries(Object.keys(FILM_DEFAULT).map(k => [k, s[k] ?? FILM_DEFAULT[k]]));

const kindWord = st => (st.bw ? 'Black & white' : st.kind === 'reversal' ? 'Slide film' : 'Negative film');
/** The two short lines that say what a film is and what it is for, e.g. "ISO 40 · Slide film" / "Made for indoor light". */
export function filmLines(film) {
  const st = stockOf(film.stock), iso = film.push ? Math.round(st.iso * 2 ** film.push) : st.iso;
  return [`ISO ${iso} · ${kindWord(st)}`, st.bw ? BEST_FOR[st.id] : st.balance < 4500 ? 'Made for indoor light' : 'Made for daylight'];
}
export const filmMeta = st => [`ISO ${st.iso}`, st.bw ? 'B&W' : st.kind === 'reversal' ? 'Slide' : 'Negative', st.bw ? null : st.balance < 4500 ? 'Tungsten' : 'Daylight', st.era].filter(Boolean).join(' · ');

// ---------------------------------------------------------------- renderers
let R = null;
/** One off-screen film renderer for thumbnails and full develops. */
export function renderer() { R ??= new FilmRenderer(document.createElement('canvas')); return R; }
export const inputSpace = () => (renderer().p3 ? 'p3' : 'srgb');
export function params(film, over = {}) {
  return build({ ...filmOnly(film), format: formatOf(film), inputSpace: inputSpace(), ...over });
}

/** Develop `src` (bitmap/canvas) on `film` at full size. `crop` false keeps the whole picture (the darkroom crops). */
export async function developFilm(src, film, { maxLong = 4096, crop = true, onProgress, seed } = {}) {
  const r = renderer(), P = params(film);
  r.setSource(src, { mipmap: false });
  const fr0 = r.frame(P, 1000, crop);
  const longSrc = Math.max(fr0.crop[2] * src.width, fr0.crop[3] * src.height);
  const outLong = Math.min(maxLong, r.maxTex, Math.round(longSrc));
  let out = null, g = null;
  await r.renderAsync(P, {
    outW: outLong, crop, seed: seed ?? 1 + Math.floor(Math.random() * 4000), tile: 1024, onProgress,
    onTile: t => {
      if (!out) { out = document.createElement('canvas'); out.width = t.W; out.height = t.H; g = out.getContext('2d', { colorSpace: r.p3 ? 'display-p3' : 'srgb' }); }
      g.putImageData(tileData(t, r.p3), t.x, t.y);
    },
  });
  return out;
}
/** The film's strength, like a Lightroom profile's Amount: the developed picture over the original at amount/100. */
export function mixFilm(src, dev, amount) {
  if (amount == null || amount >= 100 || !dev) return dev;
  const c = document.createElement('canvas'); c.width = dev.width; c.height = dev.height;
  const g = c.getContext('2d', { colorSpace: renderer().p3 ? 'display-p3' : 'srgb' });
  g.drawImage(src, 0, 0, c.width, c.height); g.globalAlpha = Math.max(0, amount) / 100; g.drawImage(dev, 0, 0);
  return c;
}
/** A small developed picture, synchronously (thumbnails, film strips). */
export function developSmall(src, film, outW = 240, crop = true) {
  const r = renderer(), P = params(film);
  r.setSource(src);
  let out = null;
  r.render(P, { outW, crop, seed: 3, tile: 4096, onTile: t => {
    out = document.createElement('canvas'); out.width = t.W; out.height = t.H;
    out.getContext('2d', { colorSpace: r.p3 ? 'display-p3' : 'srgb' }).putImageData(tileData(t, r.p3), 0, 0);
  } });
  return out;
}
function tileData(t, p3) {
  const id = new ImageData(t.w, t.h, p3 ? { colorSpace: 'display-p3' } : undefined);
  for (let y = 0; y < t.h; y++) id.data.set(t.pixels.subarray((t.h - 1 - y) * t.w * 4, (t.h - y) * t.w * 4), y * t.w * 4);
  return id;
}
/** The film's frame crop for a source of this size, as a normalised rect. */
export function frameRect(film, w, h) {
  const r = renderer(); r.srcW = w; r.srcH = h;
  const c = r.frame(params(film), 100, true).crop;
  return { x: c[0], y: c[1], w: c[2], h: c[3] };
}

/** Cover-draw `src` into `canvas` (thumbnails). */
export function cover(canvas, src) {
  const g = canvas.getContext('2d'), cw = canvas.width, ch = canvas.height;
  const s = Math.max(cw / src.width, ch / src.height), w = src.width * s, h = src.height * s;
  g.drawImage(src, (cw - w) / 2, (ch - h) / 2, w, h);
}
export const toBlob = (c, q = 0.93) => new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', q));
/** A square-ish thumbnail blob, long edge `size`. */
export async function thumbBlob(src, size = 360) {
  const s = Math.min(1, size / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return toBlob(c, 0.82);
}

let sampleP = null;
/** The example scene for film previews (a CC0 portrait), at thumbnail size. */
export function sample() {
  sampleP ??= fetch('samples/sample.jpg').then(r => r.blob()).then(b => createImageBitmap(b, { resizeWidth: 480, resizeQuality: 'high' }));
  return sampleP;
}
