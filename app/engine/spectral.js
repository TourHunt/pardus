// Spectral colour science for the film engine. Everything here runs once per settings change, in JS;
// the per-pixel work in the shaders only uses the small matrices and tables produced here.
//
// Wavelength grid: 380..730 nm in 10 nm steps (36 bins).
export const L0 = 380, DL = 10, NL = 36;
export const WL = Array.from({ length: NL }, (_, i) => L0 + i * DL);

// CIE 1931 2-degree colour-matching functions, multi-lobe Gaussian fit
// (Wyman, Sloan & Shirley 2013, "Simple Analytic Approximations to the CIE XYZ Color Matching Functions").
const g = (x, mu, s1, s2) => { const t = (x - mu) / (x < mu ? s1 : s2); return Math.exp(-0.5 * t * t); };
export const CMF = WL.map(l => [
  1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2),
  0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1),
  1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8),
]);

// Planck blackbody, relative spectral power (normalised to 1 at 560 nm).
export function blackbody(T) {
  const c2 = 1.4388e7; // nm*K
  const p = l => 1 / (l ** 5 * (Math.exp(c2 / (l * T)) - 1));
  const n = p(560);
  return WL.map(l => p(l) / n);
}

// CIE daylight illuminant from correlated colour temperature, using the CIE S0/S1/S2 basis at 10 nm.
const S0 = [63.4,65.8,94.8,104.8,105.9,96.8,113.9,125.6,125.5,121.3,121.3,113.5,113.1,110.8,106.5,108.8,105.3,104.4,100,96,95.1,89.1,90.5,90.3,88.4,84,85.1,81.9,82.6,84.9,81.3,71.9,74.3,76.4,63.3,71.7];
const S1 = [38.5,35,43.4,46.3,43.9,37.1,36.7,35.9,32.6,27.9,24.3,20.1,16.2,13.2,8.6,6.1,4.2,1.9,0,-1.6,-3.5,-3.5,-5.8,-7.2,-8.6,-9.5,-10.9,-10.7,-12,-14,-13.6,-12,-13.3,-12.9,-10.6,-11.6];
const S2 = [3,1.2,-1.1,-0.5,-0.7,-1.2,-2.6,-2.9,-2.8,-2.6,-2.6,-1.8,-1.5,-1.3,-1.2,-1,-0.5,-0.3,0,0.2,0.5,2.1,3.2,4.1,4.7,5.1,6.7,7.3,8.6,9.8,10.2,8.3,9.6,8.5,7,7.6];
export function daylight(cct) {
  const t = 1e3 / cct;
  const xd = cct <= 7000 ? 0.244063 + 0.09911 * t + 2.9678 * t * t - 4.607 * t ** 3 : 0.23704 + 0.24748 * t + 1.9018 * t * t - 2.0064 * t ** 3;
  const yd = -3 * xd * xd + 2.87 * xd - 0.275;
  const m = 0.0241 + 0.2562 * xd - 0.7341 * yd;
  const m1 = (-1.3515 - 1.7703 * xd + 5.9114 * yd) / m, m2 = (0.03 - 31.4424 * xd + 30.0717 * yd) / m;
  const s = WL.map((_, i) => S0[i] + m1 * S1[i] + m2 * S2[i]);
  const n = s[18]; // 560 nm
  return s.map(v => v / n);
}

export function illuminant(spec) {
  if (spec.type === 'daylight') return daylight(spec.cct);
  if (spec.type === 'blackbody') return blackbody(spec.cct);
  throw new Error('unknown illuminant ' + spec.type);
}

// ---- small linear algebra -------------------------------------------------------------------
export function solve(A, b) { // Gaussian elimination with partial pivoting; A is n x n (array of rows)
  const n = A.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c]; if (Math.abs(d) < 1e-14) throw new Error('singular system');
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / d; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
export const mul3 = (A, B) => A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
export const mv3 = (A, v) => A.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
export function inv3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g2, h, i] = m[2];
  const A = e * i - f * h, B = f * g2 - d * i, C = d * h - e * g2, det = a * A + b * B + c * C;
  return [[A / det, (c * h - b * i) / det, (b * f - c * e) / det], [B / det, (a * i - c * g2) / det, (c * d - a * f) / det], [C / det, (b * g2 - a * h) / det, (a * e - b * d) / det]];
}

// ---- RGB colour spaces ----------------------------------------------------------------------
export const PRIMARIES = {
  srgb: [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]],
  p3: [[0.680, 0.320], [0.265, 0.690], [0.150, 0.060]],
};
export const D65_XY = [0.3127, 0.3290];
export function rgbToXyzMatrix(prim, whiteXY) {
  const cols = prim.map(([x, y]) => [x / y, 1, (1 - x - y) / y]);
  const P = [[cols[0][0], cols[1][0], cols[2][0]], [cols[0][1], cols[1][1], cols[2][1]], [cols[0][2], cols[1][2], cols[2][2]]];
  const W = [whiteXY[0] / whiteXY[1], 1, (1 - whiteXY[0] - whiteXY[1]) / whiteXY[1]];
  const S = mv3(inv3(P), W);
  return P.map(r => r.map((v, j) => v * S[j]));
}
// Bradford chromatic adaptation between two XYZ whites.
const BRAD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
export function bradford(srcXYZ, dstXYZ) {
  const s = mv3(BRAD, srcXYZ), d = mv3(BRAD, dstXYZ);
  const D = [[d[0] / s[0], 0, 0], [0, d[1] / s[1], 0], [0, 0, d[2] / s[2]]];
  return mul3(inv3(BRAD), mul3(D, BRAD));
}

// Spectrum -> XYZ (unnormalised; callers normalise by a white).
export function specToXYZ(s) {
  const o = [0, 0, 0];
  for (let i = 0; i < NL; i++) for (let k = 0; k < 3; k++) o[k] += s[i] * CMF[i][k];
  return o;
}
export const xyzToXy = v => [v[0] / (v[0] + v[1] + v[2]), v[1] / (v[0] + v[1] + v[2])];

// ---- RGB -> reflectance spectral upsampling ------------------------------------------------
// Finds three smooth, non-negative basis reflectances rho_r, rho_g, rho_b (one per RGB primary) such that
//   * rho_r + rho_g + rho_b = 1 at every wavelength (RGB white is a perfectly flat reflector), and
//   * under the reference illuminant, each basis reflectance reproduces its primary's XYZ exactly.
// A pixel's reflectance is then r*rho_r + g*rho_g + b*rho_b. This is linear, so any spectral
// integral over it (such as exposure of a film layer) reduces to a 3x3 matrix on linear RGB.
// Parameterisation: rho_k = softmax_k(z_k) per wavelength, so non-negativity and sum-to-one hold by construction;
// the logits z are fitted by Levenberg-Marquardt to the 9 XYZ targets plus a smoothness penalty on z.
// Wide-gamut primaries (P3) cannot all be met exactly by reflectances; the fit then lands on the nearest smooth set.
export function upsamplingBasis(primaries, refIllum) {
  const white = specToXYZ(refIllum);
  const M = rgbToXyzMatrix(primaries, xyzToXy(white));
  const Yw = white[1];
  const target = [0, 1, 2].map(k => [0, 1, 2].map(c => M[c][k] * Yw));
  const W = refIllum.map((e, i) => CMF[i].map(c => e * c / Yw)); // per-wavelength XYZ weights, white Y = 1
  const N = 3 * NL, SMOOTH = 0.02;
  // initial logits: each primary dominant in its own third of the spectrum
  let z = new Array(N);
  for (let k = 0; k < 3; k++) for (let i = 0; i < NL; i++) { const c = [610, 545, 450][k]; z[k * NL + i] = -(((WL[i] - c) / 60) ** 2); }
  const basisOf = zz => {
    const b = [[], [], []];
    for (let i = 0; i < NL; i++) {
      const m = Math.max(zz[i], zz[NL + i], zz[2 * NL + i]);
      const e = [0, 1, 2].map(k => Math.exp(zz[k * NL + i] - m)), s = e[0] + e[1] + e[2];
      for (let k = 0; k < 3; k++) b[k][i] = e[k] / s;
    }
    return b;
  };
  const resid = zz => {
    const b = basisOf(zz), r = [];
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) { let s = 0; for (let i = 0; i < NL; i++) s += b[k][i] * W[i][c]; r.push(s - target[k][c] / Yw); }
    for (let k = 0; k < 3; k++) for (let i = 1; i < NL - 1; i++) r.push(SMOOTH * (zz[k * NL + i - 1] - 2 * zz[k * NL + i] + zz[k * NL + i + 1]));
    return r;
  };
  let lambda = 1e-2, r = resid(z), cost = r.reduce((a, v) => a + v * v, 0);
  for (let it = 0; it < 200; it++) {
    const J = r.map(() => new Array(N)); const h = 1e-5;
    for (let p = 0; p < N; p++) { const zz = z.slice(); zz[p] += h; const r2 = resid(zz); for (let q = 0; q < r.length; q++) J[q][p] = (r2[q] - r[q]) / h; }
    const JtJ = Array.from({ length: N }, () => new Array(N).fill(0)), Jtr = new Array(N).fill(0);
    for (let q = 0; q < r.length; q++) { const row = J[q]; for (let a = 0; a < N; a++) { if (!row[a]) continue; Jtr[a] += row[a] * r[q]; for (let b2 = 0; b2 < N; b2++) JtJ[a][b2] += row[a] * row[b2]; } }
    let improved = false;
    for (let tries = 0; tries < 8 && !improved; tries++) {
      const A = JtJ.map((row, a) => row.map((v, b2) => v + (a === b2 ? lambda * (1 + v) : 0)));
      const dz = solve(A, Jtr.map(v => -v));
      const zn = z.map((v, p) => v + dz[p]); const rn = resid(zn); const cn = rn.reduce((a, v) => a + v * v, 0);
      if (cn < cost) { z = zn; r = rn; lambda = Math.max(lambda / 3, 1e-7); improved = cn > cost * (1 - 1e-10) ? false : true; cost = cn; }
      else lambda *= 4;
    }
    if (!improved) break;
  }
  const basis = basisOf(z);
  const xyzErr = Math.sqrt(r.slice(0, 9).reduce((a, v) => a + v * v, 0));
  return { basis, rgbToXyz: M, xyzErr };
}

// Gaussian helpers for sensitivity / dye spectra described by peak and widths (possibly skewed).
export function bandSpectrum(bands) {
  // bands: [{peak, w (FWHM nm) | wl/wr for skewed, amp}]
  return WL.map(l => bands.reduce((s, b) => {
    const fw = l < b.peak ? (b.wl ?? b.w) : (b.wr ?? b.w);
    const sd = fw / 2.3548, t = (l - b.peak) / sd;
    return s + (b.amp ?? 1) * Math.exp(-0.5 * t * t);
  }, 0));
}

// Wratten-style filter transmissions, used for camera filters (85 conversion) and the built-in Super 8 daylight filter.
export function filterSpectrum(name) {
  if (!name || name === 'none') return WL.map(() => 1);
  // Conversion filters are designed as a mired shift: transmission follows the ratio of two blackbodies,
  // scaled to a peak transmission of ~0.9 (85: 5500K -> 3400K, +112 mired; 80A: 3200K -> 5500K, -131 mired).
  // Scaled so the filter passes ~90% at the long-wave end of its pass band (85: ~620 nm, 80A: ~450 nm).
  const ratio = (from, to, at) => { const a = blackbody(to), b = blackbody(from), r = a.map((v, i) => v / b[i]); const m = r[(at - L0) / DL]; return r.map(v => Math.min(0.92, 0.9 * v / m)); };
  if (name === '85') return ratio(5500, 3400, 620);
  if (name === '80A') return ratio(3200, 5500, 450);
  throw new Error('unknown filter ' + name);
}
