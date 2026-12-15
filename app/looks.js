// Looks: graded colour treatments that sit on top of a photo's own edits (and its film, if any), with an amount.
// Each is a set of offsets for the Darkroom engine (tone, curves, HSL, colour grading), so a look is a real grade,
// not an overlay, and stays editable underneath. A photo stores `edit.filter = { id, amount }`.
//
// Suggestions ("For this photo") rank the looks from a few measurements of the photo itself:
//   - colourfulness, Hasler & Süsstrunk (2003): M = σ_rgyb + 0.3·μ_rgyb on 0–255 values; < 15 reads as
//     "not colourful", 33–59 "moderately/averagely", > 82 "highly colourful"
//   - skin share, Chai & Ngan (1999): pixels with Cb 77–127 and Cr 133–173 (and not too dark)
//   - key and contrast: mean luma, and the 5th–95th percentile spread of luma
//   - colour cast: mean of R − B (warm vs cool light)
//   - scene content: share of foliage (hue 70–170°) and of sky (hue 190–240° in the top third)
// The rules follow common grading practice: keep skin natural (soft, warm, low-saturation looks for people),
// don't add colour to an already loud photo, lean into the light that is there (warm light → golden looks,
// cool → cool looks), don't lift the blacks of a dark night photo, and offer black and white when the colour
// isn't carrying the picture.
import { cloneAdjust, curveLUT } from './engine/develop.js';

const S_CURVE = [[0, 0], [0.25, 0.215], [0.75, 0.785], [1, 1]];
const SOFT_S = [[0, 0], [0.25, 0.232], [0.75, 0.768], [1, 1]];
const FADE = [[0, 0.065], [0.25, 0.275], [0.75, 0.76], [1, 0.97]];
const LIFT = [[0, 0.035], [0.5, 0.51], [1, 0.985]];

export const LOOKS = [
  { id: 'clean', name: 'Clean', a: { contrast: 8, vibrance: 14, clarity: 6, curve: { rgb: SOFT_S } } },
  { id: 'soft', name: 'Soft', a: { highlights: -18, shadows: 12, temp: 5, saturation: -6, clarity: -8, hsl: { orange: { s: -6, l: 6 } }, curve: { rgb: LIFT } } },
  { id: 'warmfade', name: 'Warm Fade', a: { temp: 10, tint: 2, saturation: -12, contrast: -6, curve: { rgb: FADE }, grade: { shadows: { h: 30, s: 12 }, highlights: { h: 45, s: 8 } } } },
  { id: 'golden', name: 'Golden', a: { temp: 16, vibrance: 12, highlights: -10, grade: { highlights: { h: 42, s: 22 }, midtones: { h: 32, s: 8 } }, hsl: { yellow: { h: -6 }, green: { h: -12, s: -10 } } } },
  { id: 'cinematic', name: 'Cinematic', a: { contrast: 14, blacks: -8, highlights: -12, saturation: -6, vignette: -12, gradeBalance: 10, grade: { shadows: { h: 195, s: 28 }, highlights: { h: 38, s: 20 } }, hsl: { orange: { s: 8, l: 4 }, aqua: { h: -8 }, blue: { h: -10, s: -6 }, green: { s: -20 } } } },
  { id: 'moody', name: 'Moody', a: { exposure: -0.15, contrast: 16, highlights: -28, shadows: -8, saturation: -18, clarity: 10, vignette: -18, curve: { rgb: S_CURVE }, grade: { shadows: { h: 215, s: 14 } }, hsl: { green: { h: 18, s: -30, l: -10 }, blue: { s: -20 } } } },
  { id: 'nordic', name: 'Nordic', a: { temp: -12, tint: -2, saturation: -16, contrast: -4, clarity: 8, curve: { rgb: [[0, 0.05], [0.25, 0.265], [0.75, 0.76], [1, 0.98]] }, grade: { shadows: { h: 210, s: 10 }, highlights: { h: 200, s: 4 } }, hsl: { blue: { s: -10, l: 6 } } } },
  { id: 'vivid', name: 'Vivid', a: { vibrance: 32, contrast: 16, clarity: 10, dehaze: 8, blacks: -6, whites: 6, saturation: 4 } },
  { id: 'pastel', name: 'Pastel', a: { exposure: 0.18, contrast: -16, highlights: -12, shadows: 22, saturation: -10, vibrance: 8, curve: { rgb: [[0, 0.08], [0.5, 0.55], [1, 0.97]] }, grade: { highlights: { h: 330, s: 8 }, shadows: { h: 190, s: 6 } } } },
  { id: 'neon', name: 'Neon Night', a: { temp: -10, tint: 10, highlights: -22, contrast: 10, vibrance: 18, blacks: -6, grade: { shadows: { h: 235, s: 22 }, highlights: { h: 320, s: 14 } } } },
  { id: 'noir', name: 'Noir', a: { saturation: -100, contrast: 28, clarity: 16, blacks: -16, whites: 10, vignette: -16, grain: 18, hsl: { red: { l: 10 }, orange: { l: 12 }, blue: { l: -22 } } } },
  { id: 'silver', name: 'Silver', a: { saturation: -100, contrast: -8, clarity: 6, grain: 10, curve: { rgb: [[0, 0.06], [0.25, 0.27], [0.75, 0.77], [1, 0.98]] }, grade: { global: { h: 38, s: 7 } } } },
];
export const lookById = id => LOOKS.find(l => l.id === id) || null;
export const lookName = look => lookById(look?.id)?.name || '';

const RANGE = { exposure: [-5, 5], vigMid: [0, 100], vigFeather: [0, 100], grain: [0, 100], grainSize: [0, 100], grainRough: [0, 100], sharpen: [0, 150], noise: [0, 100], colorNoise: [0, 100], gradeBlend: [0, 100] };
const clamp = (v, [a, b] = [-100, 100]) => Math.min(b, Math.max(a, v));
const isId = p => p.length === 2 && p[0][0] === 0 && p[0][1] === 0 && p[1][0] === 1 && p[1][1] === 1;

/** The adjustments with `look` ({id, amount 0–100}) applied on top. Unknown or empty looks return them unchanged. */
export function applyLook(adjust, look) {
  const L = lookById(look?.id), t = Math.max(0, Math.min(1, (look?.amount ?? 100) / 100));
  const out = cloneAdjust(adjust || {});
  if (!L || t === 0) return out;
  for (const [k, v] of Object.entries(L.a)) {
    // a black-and-white look stays black and white at any amount: the amount scales its tone, not its colour
    if (typeof v === 'number') out[k] = clamp(out[k] + (k === 'saturation' && v <= -100 ? -200 : v * t), RANGE[k]);
  }
  for (const [h, d] of Object.entries(L.a.hsl || {})) for (const c of ['h', 's', 'l']) if (d[c]) out.hsl[h][c] = clamp(out.hsl[h][c] + d[c] * t);
  for (const [z, d] of Object.entries(L.a.grade || {})) {
    const g = out.grade[z];
    if (d.s) { if (!g.s) g.h = d.h; g.s = clamp(g.s + d.s * t, [0, 100]); }
    if (d.l) g.l = clamp(g.l + d.l * t);
  }
  for (const [ch, pts] of Object.entries(L.a.curve || {})) {
    // the look's curve, eased toward straight by the amount, then the photo's own curve on top of it
    const lc = pts.map(([x, y]) => [x, x + (y - x) * t]);
    const own = out.curve[ch];
    if (isId(own)) { out.curve[ch] = lc; continue; }
    const lut = curveLUT(lc, 256), ulut = curveLUT(own, 256);
    out.curve[ch] = Array.from({ length: 9 }, (_, i) => { const x = i / 8, y = lut[Math.round(x * 255)]; return [x, ulut[Math.round(Math.min(1, Math.max(0, y)) * 255)]]; });
  }
  return out;
}

/** Measurements of a photo for suggestions. `src` is anything drawable (bitmap, canvas, image). */
export function analyse(src) {
  const N = 64, c = document.createElement('canvas'); c.width = N; c.height = N;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data;
  const lum = new Float32Array(N * N);
  let srg = 0, syb = 0, srg2 = 0, syb2 = 0, skin = 0, leaf = 0, sky = 0, warm = 0, n = N * N;
  for (let i = 0; i < n; i++) {
    const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
    const y = 0.299 * r + 0.587 * gg + 0.114 * b; lum[i] = y / 255;
    const rg = r - gg, yb = 0.5 * (r + gg) - b; srg += rg; syb += yb; srg2 += rg * rg; syb2 += yb * yb;
    const cb = 128 - 0.168736 * r - 0.331264 * gg + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * gg - 0.081312 * b;
    if (y > 50 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) skin++;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), s = mx ? (mx - mn) / mx : 0;
    if (s > 0.18 && mx > 40) {
      let h = mx === r ? (gg - b) / (mx - mn) : mx === gg ? 2 + (b - r) / (mx - mn) : 4 + (r - gg) / (mx - mn); h = (h * 60 + 360) % 360;
      if (h >= 70 && h <= 170) leaf++;
      if (h >= 190 && h <= 240 && i < n / 3) sky++;
    }
    warm += (r - b) / 255;
  }
  const mrg = srg / n, myb = syb / n;
  const colourful = Math.sqrt(Math.max(0, srg2 / n - mrg * mrg) + Math.max(0, syb2 / n - myb * myb)) + 0.3 * Math.hypot(mrg, myb);
  const sorted = Float32Array.from(lum).sort();
  const p = q => sorted[Math.min(n - 1, Math.floor(q * n))];
  const mean = lum.reduce((a, b) => a + b, 0) / n;
  return { colourful, skin: skin / n, leaf: leaf / n, sky: sky / (n / 3), mean, spread: p(0.95) - p(0.05), warm: warm / n, highs: p(0.98) };
}

/** Looks ranked for this photo: [{ id, name, score, why }], best first. */
export function suggest(f) {
  const people = f.skin > 0.08, nature = f.leaf + f.sky * 0.5 > 0.28, night = f.mean < 0.22, low = f.mean < 0.32, high = f.mean > 0.6;
  const dull = f.colourful < 22, loud = f.colourful > 75, flat = f.spread < 0.45, punchy = f.spread > 0.82;
  const warmLight = f.warm > 0.08, coolLight = f.warm < -0.03;
  const s = Object.fromEntries(LOOKS.map(l => [l.id, 0])), why = {};
  const add = (id, v, reason) => { s[id] += v; if (v > 0 && reason && (!why[id] || v > why[id][0])) why[id] = [v, reason]; };

  if (people) {
    add('soft', 3, 'Keeps skin soft and natural'); add('warmfade', 2, 'Warm, gentle on skin'); add('golden', 1.5, 'Flattering warm light on faces');
    add('vivid', -2.5); add('neon', -1.5); add('cinematic', 0.5, 'Warm skin against cool shadows');
  }
  if (nature) { add('vivid', 2, 'Brings out greens and skies'); add('nordic', 1.5, 'Clean, cool landscape tones'); add('moody', 1.2, 'Deep, quiet greens'); add('clean', 1, 'True to the scene'); }
  if (dull) { add('noir', 2.5, 'The colour isn’t carrying it: try black and white'); add('silver', 2, 'Soft black and white'); add('vivid', 1.2, 'Gives muted colour some life'); }
  if (loud) { add('vivid', -3); add('clean', 1.5, 'Already colourful: a light touch'); add('moody', 1.5, 'Calms busy colour'); add('pastel', 1, 'Softens strong colour'); }
  if (night) { add('neon', 3, 'Made for city lights at night'); add('moody', 1.5, 'Keeps the dark dark'); add('noir', 1.5, 'Night in black and white'); add('pastel', -3); add('warmfade', -2); add('silver', -1); }
  else if (low) { add('moody', 1.5, 'Suits a low-key photo'); add('cinematic', 1.5, 'Film-like contrast for darker scenes'); add('pastel', -1.5); }
  if (high) { add('pastel', 2, 'Airy and bright'); add('clean', 1, 'Bright and fresh'); add('nordic', 1, 'Light, cool and clean'); add('moody', -2); add('neon', -2); }
  if (flat) { add('clean', 1.5, 'Adds the contrast it’s missing'); add('vivid', 1, 'Adds punch to a flat photo'); add('noir', 1); }
  if (punchy) { add('soft', 1.5, 'Tames harsh contrast'); add('warmfade', 1, 'Softens hard light'); add('pastel', 1); add('noir', -0.5); }
  if (warmLight) { add('golden', 2.5, 'Leans into the warm light'); add('warmfade', 1, 'Matches the warm light'); add('nordic', -1.5); add('neon', -1); }
  if (coolLight) { add('nordic', 2, 'Matches the cool light'); add('cinematic', 1.5, 'Cool shadows, warm highlights'); add('golden', -1); }
  add('clean', 0.6, 'A safe start for any photo');                     // always a sensible option

  const ranked = LOOKS.map(l => ({ id: l.id, name: l.name, score: s[l.id], why: why[l.id]?.[1] || '' })).sort((a, b) => b.score - a.score);
  // Three near-identical fades aren't a choice. Pick the top three greedily, docking a look for each pick already
  // made from its family (maximal marginal relevance), so the suggestions are distinct directions.
  const top = [], pool = ranked.slice();
  while (top.length < 3 && pool.length) {
    let bi = 0, bv = -Infinity;
    pool.forEach((r, i) => { const v = r.score - 1.6 * top.filter(t => FAMILY[t.id] === FAMILY[r.id]).length; if (v > bv) { bv = v; bi = i; } });
    top.push(pool.splice(bi, 1)[0]);
  }
  return [...top, ...pool];
}
const FAMILY = { clean: 'true', vivid: 'true', soft: 'soft', warmfade: 'soft', pastel: 'soft', golden: 'warm', nordic: 'cool', cinematic: 'drama', moody: 'drama', neon: 'night', noir: 'mono', silver: 'mono' };
