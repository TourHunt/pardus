// Builds the physical parameters for one (stock, format, settings) combination and provides a
// reference implementation of the per-pixel chain, used for calibration and to test the GPU path.
//
// Chain (per pixel, after spatial effects which the GPU applies):
//   linear scene RGB --spectral upsampling + scene light + camera filter + layer sensitivities--> layer exposure H
//   log10 H --characteristic curve--> net dye density per layer --interimage (DIR) coupling--> densities
//   [+ grain in density domain]
//   reversal:  densities -> transmission spectrum -> x projector lamp -> XYZ
//   negative:  densities -> transmission spectrum (with orange mask) -> x printer light -> print layer exposures
//              -> print curves -> print transmission/reflection -> x viewing light -> XYZ
//   XYZ relative to the film's own white (adapted to D65) -> output RGB.
import * as S from './spectral.js';
import { STOCKS, PRINTS, FORMATS, stockById } from './stocks.js';

const LN10 = Math.LN10;
const softplus = x => (x > 30 ? x : Math.log1p(Math.exp(x)));

// ---- characteristic curve ------------------------------------------------------------------
// net density as a function of L = gamma * (signed log exposure offset)
export function curveNet(L, c) {
  const d1 = c.toe * softplus(L / c.toe);
  return c.span - c.shoulder * softplus((c.span - d1) / c.shoulder);
}
function curveInvL(dn, c) { // L such that curveNet(L) = dn
  dn = Math.min(Math.max(dn, 1e-6), c.span - 1e-6);
  const d1 = c.span - c.shoulder * Math.log(Math.expm1((c.span - dn) / c.shoulder));
  return c.toe * Math.log(Math.expm1(Math.max(d1, 1e-9) / c.toe));
}
// Curve with sign (+1 negative: density rises with exposure; -1 reversal) and log-exposure offset x0.
export const density = (x, c) => c.dmin + curveNet(c.gamma * c.sign * (x - c.x0), c);

// ---- spectra --------------------------------------------------------------------------------
const band = b => S.bandSpectrum(b);
function dyeSpectra(dyes, mainOnly) {
  return dyes.map(bands => S.bandSpectrum(mainOnly ? [bands[0]] : bands));
}
// Unwanted (secondary) absorptions of each dye, used to build the orange mask of colour negatives.
const unwanted = dyes => dyes.map(bands => S.bandSpectrum(bands.slice(1)));

// ---- build ------------------------------------------------------------------------------------
export const DEFAULTS = {
  stock: 'k40', format: null, light: 'auto', filter: 'auto', ev: 0, push: 0, age: null,
  grain: 1, halation: 1, lens: 1, crop: true, inputSpace: 'p3', flare: 0.004,
};

const LIGHTS = {
  daylight: { type: 'daylight', cct: 5500 }, shade: { type: 'daylight', cct: 7500 },
  tungsten: { type: 'blackbody', cct: 3200 }, household: { type: 'blackbody', cct: 2800 },
};

export function build(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const st = stockById(o.stock); if (!st) throw new Error('unknown stock ' + o.stock);
  const fmt = FORMATS[o.format || st.defaultFormat];
  const age = o.age ?? st.defaultAge ?? 0;
  const tungstenFilm = st.balance < 4500;
  const balanceIllum = st.balance < 4500 ? S.blackbody(st.balance) : S.daylight(st.balance);

  // Scene light: 'auto' means the photo was lit the way the film is balanced (camera-corrected input).
  const lightKey = o.light === 'auto' ? null : o.light;
  const sceneIllum = lightKey ? S.illuminant(LIGHTS[lightKey]) : balanceIllum;
  // Camera filter: Super 8 cameras engage a built-in 85 filter for tungsten stock in daylight.
  let filter = o.filter;
  if (filter === 'auto') filter = tungstenFilm && lightKey && LIGHTS[lightKey].type === 'daylight' ? '85' : 'none';
  const filt = S.filterSpectrum(filter);

  // Spectral upsampling basis for the input colour space (reflectances under D65-like white).
  // Basis is fitted for sRGB primaries (reachable by real reflectances); wider P3 input is converted into it
  // linearly, so saturated P3 colours become sRGB coefficients outside 0..1 — exact for any linear integral.
  const { basis } = upsampling('srgb');
  const toSrgb = o.inputSpace === 'p3'
    ? S.mul3(S.inv3(S.rgbToXyzMatrix(S.PRIMARIES.srgb, S.D65_XY)), S.rgbToXyzMatrix(S.PRIMARIES.p3, S.D65_XY))
    : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  // ---- layer exposure matrix (input linear RGB -> per-layer exposure, grey at box speed = 1) -------
  const sens = st.sens.map(band);
  const exposureMatrix = (illum, f) => {
    // Scene light changes overall level too: normalise by luminance so only colour + filter loss remain.
    const levelFix = lum(balanceIllum) / lum(illum);
    return [0, 1, 2].map(j => {
      let norm = 0; for (let i = 0; i < S.NL; i++) norm += balanceIllum[i] * 0.18 * sens[j][i];
      return [0, 1, 2].map(k => { let s = 0; for (let i = 0; i < S.NL; i++) s += illum[i] * f[i] * basis[k][i] * sens[j][i]; return levelFix * s / norm; });
    });
  };
  // Calibration happens under the balance light; the scene light is swapped in afterwards so casts survive.
  const layerM = S.mul3(exposureMatrix(balanceIllum, S.filterSpectrum('none')), toSrgb);
  const sceneLayerM = S.mul3(exposureMatrix(sceneIllum, filt), toSrgb);

  // ---- curves (with push processing) ------------------------------------------------------------
  const pushGamma = 1 + 0.10 * o.push, pushSpeed = o.push * 0.85; // stops of effective speed gained
  const curves = st.curves.map(c0 => {
    const c = { ...c0, gamma: c0.gamma * pushGamma, sign: st.kind === 'reversal' ? -1 : 1, dmin: c0.dmin + Math.max(0, o.push) * 0.03 };
    return c;
  });
  // place each curve so 18% grey at box speed gives the aim net density
  for (const c of curves) c.x0 = -c.sign * curveInvL(c.grey, c) / c.gamma;

  // ---- dyes, base, mask ---------------------------------------------------------------------------
  // B&W: the three "layers" are one silver record, so each carries a third of the density.
  const bwScale = a => st.bw ? a.map(d => d.map(v => v / 3)) : a;
  const dyes = bwScale(dyeSpectra(st.dyes, !!st.mask));
  const base = S.WL.map(() => st.base);
  if (st.mask) { const u = unwanted(st.dyes); for (let j = 0; j < 3; j++) for (let i = 0; i < S.NL; i++) base[i] += curves[j].span * u[j][i]; }
  // Ageing: dye loss and base stain (yellowing).
  const fade = st.fade.map(f => Math.max(0, 1 - f * age));
  const stainY = (st.stain || 0) * age;
  const yellow = S.bandSpectrum([st.dyes[0][0]]);
  for (let i = 0; i < S.NL; i++) base[i] += stainY * yellow[i];

  const isCine = ['regular8', 'super8', '16mm', 'super16', 'super35'].includes(o.format || st.defaultFormat);
  const P = {
    stock: st, format: fmt, formatId: o.format || st.defaultFormat, opts: o, age, filter,
    bw: !!st.bw, kind: st.kind, layerM, curves, dyes, base, fade,
    interimage: interimageMatrix(0.6 * (st.dir || 0)), edge: st.edge || 0,
    // Slide films are rated ~1/3 stop under to hold highlights (they have ~2.5 stops of headroom).
    ev: o.ev + pushSpeed + (st.kind === 'reversal' ? -0.33 : 0), grain: grainParams(st, o, pushGamma), halation: { ...st.halation, amount: st.halation.amount * o.halation },
    flare: o.flare,
  };

  // ---- viewing / print stage ---------------------------------------------------------------------
  if (st.kind === 'reversal') {
    const lamp = isCine ? S.blackbody(3300) : S.daylight(5000);
    P.view = viewing(lamp);
    P.print = null;
  } else {
    const pr = PRINTS[st.print];
    const printerLamp = S.blackbody(3200);
    P.print = {
      def: pr,
      sens: pr.sens.map(band).map(s => s.map((v, i) => v * printerLamp[i])),
      curves: pr.curves.map(c => ({ ...c, sign: 1 })),
      dyes: pr.bw ? dyeSpectra(pr.dyes, false).map(d => d.map(v => v / 3)) : dyeSpectra(pr.dyes, false), base: S.WL.map(() => pr.base), offsets: [0, 0, 0],
      reflection: !!pr.reflection,
    };
    for (const c of P.print.curves) c.x0 = -curveInvL(c.grey, c) / c.gamma;
    P.view = viewing(S.illuminant(pr.lamp));
  }
  // White: maximum-exposure (reversal) or unexposed (print) transmission.
  calibrate(P);
  P.layerM = sceneLayerM;
  return P;
}

function lum(spec) { let y = 0; for (let i = 0; i < S.NL; i++) y += spec[i] * S.CMF[i][1]; return y; }

const upCache = {};
function upsampling(space) {
  if (!upCache[space]) upCache[space] = S.upsamplingBasis(S.PRIMARIES[space], S.daylight(6504));
  return upCache[space];
}

function viewing(lamp) {
  // premultiplied lamp x CMF, normalised so the bare lamp has Y = 1
  const vc = S.WL.map((_, i) => S.CMF[i].map(c => c * lamp[i]));
  const y = vc.reduce((a, r) => a + r[1], 0);
  return { cmf: vc.map(r => r.map(v => v / y)), lamp };
}

function interimageMatrix(k) {
  // DIR inhibition: each layer's development is inhibited by the others. Rows sum to 1 so neutrals are kept.
  return [[1 + 2 * k, -k, -k], [-k, 1 + 2 * k, -k], [-k, -k, 1 + 2 * k]];
}

function grainParams(st, o, pushGamma) {
  // Selwyn: sigma_D^2 * A = const; Nutting/Siedentopf: sigma_D^2 grows ~linearly with net density.
  // Datasheet RMS granularity is sigma_D x1000 at net density 1.0 through a 48 um diameter aperture.
  const A48 = Math.PI * 24 * 24;
  const pushGrain = 1 + 0.2 * Math.max(0, o.push);
  // Visible grain is clumps of dye clouds (or silver), ~4–7 um, not the ~1–2 um clouds themselves; the layers of a
  // colour film are largely co-located, so ~75% of their fluctuation is shared (it reads as luminance grain).
  return { rms: st.rms.map(r => (r / 1000) * pushGrain * o.grain), A48, clumpUm: st.bw ? 4 : 6, corr: st.bw ? 1 : 0.75 };
}

// ---- reference per-pixel functions -------------------------------------------------------------
export function exposureFromRGB(P, rgb) { return S.mv3(P.layerM, rgb).map(v => v * 2 ** P.ev); }

export function netDensities(P, H) {
  return H.map((h, j) => curveNet(P.curves[j].gamma * P.curves[j].sign * (Math.log10(Math.max(h, 1e-8)) - P.curves[j].x0), P.curves[j]));
}
export function coupled(P, dn) { // interimage effect, keeping each layer inside its range
  return S.mv3(P.interimage, dn).map((v, j) => Math.min(Math.max(v, 0), P.curves[j].span * 1.02));
}

function transmission(dyes, base, D, fade) {
  const t = new Array(S.NL);
  for (let i = 0; i < S.NL; i++) {
    let d = base[i];
    for (let j = 0; j < 3; j++) d += D[j] * dyes[j][i] * (fade ? fade[j] : 1);
    t[i] = 10 ** -d;
  }
  return t;
}

// From total layer densities (dmin + net, after coupling + grain) to XYZ relative to the lamp.
export function filmToXYZ(P, Dtot) {
  const T = transmission(P.dyes, P.base, Dtot, P.fade);
  if (!P.print) return integrate(T, P.view.cmf);
  const pr = P.print;
  const Dp = [0, 1, 2].map(j => {
    let e = 0; for (let i = 0; i < S.NL; i++) e += T[i] * pr.sens[j][i];
    const x = Math.log10(Math.max(e * 10 ** pr.offsets[j], 1e-10));
    return pr.curves[j].dmin + curveNet(pr.curves[j].gamma * (x - pr.curves[j].x0), pr.curves[j]);
  });
  let Tp = transmission(pr.dyes, pr.base, Dp);
  if (pr.reflection) Tp = Tp.map(t => t * t); // light passes the paper's dye layer twice
  return integrate(Tp, P.view.cmf);
}
function integrate(T, cmf) { const o = [0, 0, 0]; for (let i = 0; i < S.NL; i++) for (let k = 0; k < 3; k++) o[k] += T[i] * cmf[i][k]; return o; }

export function totalDensity(P, dn) { return dn.map((v, j) => P.curves[j].dmin + v); }

// Full reference pixel: linear input RGB -> output linear RGB (no spatial effects, no grain).
export function pixel(P, rgb) {
  const H = exposureFromRGB(P, rgb);
  const D = totalDensity(P, coupled(P, netDensities(P, H)));
  return xyzToOut(P, filmToXYZ(P, D));
}
export function xyzToOut(P, xyz) {
  const a = S.mv3(P.out.M, xyz);
  return a.map(v => (v + P.flare) / (1 + P.flare));
}

// ---- calibration ----------------------------------------------------------------------------
// Balances the system so an 18% grey, exposed at box speed under the film's balance light, prints
// neutral (as the manufacturer balances the emulsion, or the lab sets printer lights), then sets up
// the output transform: XYZ of the film's white -> D65 white = RGB 1.
function calibrate(P) {
  const evSave = P.ev, fadeSave = P.fade, baseSave = P.base;
  P.ev = 0; P.fade = [1, 1, 1];
  // remove stain while calibrating so ageing still shows as a cast
  const st = P.stock;
  P.base = P.base.map(v => v); // copy
  const stainY = (st.stain || 0) * P.age;
  const yellow = S.bandSpectrum([st.dyes[0][0]]);
  for (let i = 0; i < S.NL; i++) P.base[i] -= stainY * yellow[i];

  const greyRGB = [0.18, 0.18, 0.18];
  const white = whiteXYZ(P);
  const target = P.print ? (P.print.reflection ? 0.19 : 0.16) : 0.15;
  const goal = white.map(v => v * target);
  // unknowns: per-layer log-exposure shifts (reversal: curve x0; negative: printer offsets)
  const get = () => P.print ? P.print.offsets : P.curves.map(c => c.x0);
  const set = v => { if (P.print) P.print.offsets = v.slice(); else v.forEach((x, j) => P.curves[j].x0 = x); };
  const f = () => { const H = exposureFromRGB(P, greyRGB); return filmToXYZ(P, totalDensity(P, coupled(P, netDensities(P, H)))); };
  if (P.bw) {
    // one record: shift all together until Y matches
    for (let it = 0; it < 40; it++) {
      const y = f()[1], v = get(), h = 1e-3;
      set(v.map(x => x + h)); const y2 = f()[1]; set(v);
      const dv = (goal[1] - y) / ((y2 - y) / h);
      set(v.map(x => x + Math.max(-0.5, Math.min(0.5, dv))));
      if (Math.abs(goal[1] - y) < 1e-6) break;
    }
  } else {
    for (let it = 0; it < 40; it++) {
      const v = get(), y0 = f(), J = [[], [], []], h = 1e-3;
      for (let k = 0; k < 3; k++) { const w = v.slice(); w[k] += h; set(w); const y = f(); for (let r = 0; r < 3; r++) J[r][k] = (y[r] - y0[r]) / h; }
      set(v);
      const dv = S.solve(J, y0.map((y, r) => goal[r] - y));
      set(v.map((x, k) => x + Math.max(-0.5, Math.min(0.5, dv[k]))));
      if (Math.max(...y0.map((y, r) => Math.abs(goal[r] - y))) < 1e-7) break;
    }
  }
  // Output: adapt film white to D65 and normalise so the film's white is RGB 1.
  const M = S.rgbToXyzMatrix(S.PRIMARIES[P.opts.inputSpace === 'srgb' ? 'srgb' : 'p3'], S.D65_XY);
  const d65 = [S.D65_XY[0] / S.D65_XY[1], 1, (1 - S.D65_XY[0] - S.D65_XY[1]) / S.D65_XY[1]];
  const wn = white.map(v => v / white[1]);
  const A = S.bradford(wn, d65);
  P.out = { M: S.mul3(S.inv3(M), A).map(r => r.map(v => v / white[1])), white };
  P.ev = evSave; P.fade = fadeSave; P.base = baseSave;
}

function whiteXYZ(P) {
  // Reversal: clear film (minimum density). Negative: unexposed film gives clear print paper/film.
  if (!P.print) return filmToXYZ(P, P.curves.map(c => c.dmin));
  const Tp = transmission(P.print.dyes, P.print.base, P.print.curves.map(c => c.dmin));
  return integrate(P.print.reflection ? Tp.map(t => t * t) : Tp, P.view.cmf);
}

export { STOCKS, PRINTS, FORMATS };
