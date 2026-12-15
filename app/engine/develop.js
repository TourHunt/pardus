// Darkroom develop engine: Lightroom-style adjustments applied to a finished (display-referred) image.
// One main shader does geometry, tone, colour, detail and effects per output pixel. Wide-radius context
// (highlights/shadows base, clarity, dehaze, colour NR) comes from a low-res pyramid built once per input
// in source space, so it is identical for the preview and for every export tile. Small-radius detail
// (sharpen, texture, noise) is blurred per render at the working resolution.

export const HUES = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
// colour grading zones, as in Lightroom: a hue + saturation tint and a luminance shift for each tonal range
export const ZONES = ['shadows', 'midtones', 'highlights', 'global'];

const ID_CURVE = () => [[0, 0], [1, 1]];
export const DEFAULT_ADJUST = Object.freeze({
  exposure: 0,
  contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temp: 0, tint: 0,
  vibrance: 0, saturation: 0,
  texture: 0, clarity: 0, dehaze: 0,
  vignette: 0, vigMid: 50, vigFeather: 50, vigRound: 0,
  grain: 0, grainSize: 25, grainRough: 50,
  sharpen: 0, sharpenRadius: 1.0, sharpenMask: 0,
  noise: 0, colorNoise: 0,
  hsl: Object.freeze(Object.fromEntries(HUES.map(h => [h, Object.freeze({ h: 0, s: 0, l: 0 })]))),
  curve: Object.freeze({ rgb: ID_CURVE(), r: ID_CURVE(), g: ID_CURVE(), b: ID_CURVE() }),
  grade: Object.freeze(Object.fromEntries(ZONES.map(z => [z, Object.freeze({ h: 0, s: 0, l: 0 })]))),
  gradeBlend: 50, gradeBalance: 0,
  rot90: 0,
  flipH: false,
  angle: 0,
  crop: null,
});

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const cleanCurve = p => (Array.isArray(p) && p.length >= 2 ? p.map(q => [num(q[0], 0), num(q[1], 0)]) : ID_CURVE());

export function cloneAdjust(a = {}) {
  const o = {};
  for (const [k, d] of Object.entries(DEFAULT_ADJUST)) {
    if (k === 'hsl' || k === 'curve' || k === 'crop' || k === 'grade') continue;
    o[k] = typeof d === 'boolean' ? !!(a[k] ?? d) : num(a[k], d);
  }
  o.hsl = {};
  for (const h of HUES) { const b = a.hsl?.[h] || {}; o.hsl[h] = { h: num(b.h, 0), s: num(b.s, 0), l: num(b.l, 0) }; }
  o.grade = {};
  for (const z of ZONES) { const b = a.grade?.[z] || {}; o.grade[z] = { h: num(b.h, 0), s: num(b.s, 0), l: num(b.l, 0) }; }
  o.curve = {};
  for (const c of ['rgb', 'r', 'g', 'b']) o.curve[c] = cleanCurve(a.curve?.[c]);
  const c = a.crop;
  o.crop = c && [c.x, c.y, c.w, c.h].every(Number.isFinite) ? { x: c.x, y: c.y, w: c.w, h: c.h } : null;
  return o;
}

const gradeOn = a => ZONES.some(z => a.grade[z].s || a.grade[z].l);
const curveIsId = p => { const l = curveLUT(p, 64); for (let i = 0; i < 64; i++) if (Math.abs(l[i] - i / 63) > 1e-4) return false; return true; };
const fullCrop = c => !c || (Math.abs(c.x) < 1e-6 && Math.abs(c.y) < 1e-6 && Math.abs(c.w - 1) < 1e-6 && Math.abs(c.h - 1) < 1e-6);

export function isIdentity(a) {
  a = cloneAdjust(a);
  for (const k of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'vibrance', 'saturation',
    'texture', 'clarity', 'dehaze', 'vignette', 'grain', 'sharpen', 'noise', 'colorNoise', 'angle']) if (a[k] !== 0) return false;
  if (a.rot90 % 4 !== 0 || a.flipH || !fullCrop(a.crop)) return false;
  for (const h of HUES) if (a.hsl[h].h || a.hsl[h].s || a.hsl[h].l) return false;
  if (gradeOn(a)) return false;
  return ['rgb', 'r', 'g', 'b'].every(c => curveIsId(a.curve[c]));
}

// Monotone cubic (Fritsch–Carlson). Flat beyond the end points, like a point curve.
export function curveLUT(points, n = 256) {
  const p = [...(points || [])].filter(q => Number.isFinite(q[0]) && Number.isFinite(q[1])).sort((a, b) => a[0] - b[0]);
  const xs = [], ys = [];
  for (const [x, y] of p) { if (xs.length && x - xs[xs.length - 1] < 1e-6) { ys[ys.length - 1] = y; continue; } xs.push(x); ys.push(y); }
  const out = new Float32Array(n);
  if (xs.length < 2) { for (let i = 0; i < n; i++) out[i] = xs.length ? Math.min(1, Math.max(0, ys[0])) : i / (n - 1); return out; }
  const k = xs.length, d = [], m = new Array(k);
  for (let i = 0; i < k - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[k - 1] = d[k - 2];
  for (let i = 1; i < k - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < k - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const al = m[i] / d[i], be = m[i + 1] / d[i], s = al * al + be * be;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * al * d[i]; m[i + 1] = t * be * d[i]; }
  }
  let j = 0;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1); let y;
    if (x <= xs[0]) y = ys[0]; else if (x >= xs[k - 1]) y = ys[k - 1];
    else {
      while (x > xs[j + 1]) j++;
      const h = xs[j + 1] - xs[j], t = (x - xs[j]) / h, t2 = t * t, t3 = t2 * t;
      y = (2 * t3 - 3 * t2 + 1) * ys[j] + (t3 - 2 * t2 + t) * h * m[j] + (-2 * t3 + 3 * t2) * ys[j + 1] + (t3 - t2) * h * m[j + 1];
    }
    out[i] = Math.min(1, Math.max(0, y));
  }
  return out;
}

// Output frame -> source mapping. Forward order: source -> rot90 (clockwise) -> flipH -> straighten about the
// centre (positive = clockwise) -> crop, where the crop is normalised to the straightened image's bounding box.
// A null crop with a non-zero angle uses maxCrop, so a straightened photo never shows empty corners.
export function geometry(a, srcW, srcH, ignoreCrop = false) {
  const k = (((Math.round(a?.rot90 || 0)) % 4) + 4) % 4, flip = !!a?.flipH;
  const rw = k % 2 ? srcH : srcW, rh = k % 2 ? srcW : srcH;
  const th = (num(a?.angle, 0) * Math.PI) / 180, c = Math.cos(th), s = Math.sin(th), ac = Math.abs(c), as = Math.abs(s);
  const BW = rw * ac + rh * as, BH = rw * as + rh * ac;
  // largest centred rect with the photo's own aspect that fits inside the rotated photo
  const asp = rw / rh, hh = Math.min(rw / (asp * ac + as), rh / (asp * as + ac)), ww = asp * hh;
  const maxCrop = { x: (1 - ww / BW) / 2, y: (1 - hh / BH) / 2, w: ww / BW, h: hh / BH };
  const cr = ignoreCrop ? { x: 0, y: 0, w: 1, h: 1 } : a?.crop ? a.crop : th ? maxCrop : { x: 0, y: 0, w: 1, h: 1 };
  const toSource = (u, v) => {
    const px = (cr.x + u * cr.w - 0.5) * BW, py = (cr.y + v * cr.h - 0.5) * BH;
    let x = (c * px + s * py) / rw + 0.5, y = (-s * px + c * py) / rh + 0.5;
    if (flip) x = 1 - x;
    return k === 0 ? [x, y] : k === 1 ? [y, 1 - x] : k === 2 ? [1 - x, 1 - y] : [1 - y, x];
  };
  const o = toSource(0, 0), ex = toSource(1, 0), ey = toSource(0, 1);
  // affine rows: su = U·(u,v,1), sv = V·(u,v,1)
  const U = [ex[0] - o[0], ey[0] - o[0], o[0]], V = [ex[1] - o[1], ey[1] - o[1], o[1]];
  return { W: Math.max(1, Math.round(cr.w * BW)), H: Math.max(1, Math.round(cr.h * BH)), toSource, maxCrop, crop: cr, bbox: { W: BW, H: BH }, U, V };
}

// ---- colour helpers (JS side) -------------------------------------------------------------------
const dec = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const enc = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function oklabHue(r, g, b) {
  [r, g, b] = [r, g, b].map(dec);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = Math.atan2(B, A); return h < 0 ? h + 2 * Math.PI : h;
}
function hsv(hDeg) { const f = n => { const k = (n + hDeg / 60) % 6; return 1 - Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)]; }
// Lightroom's band centres, expressed as OKLCh hue angles of the corresponding sRGB colours
const HUE_C = [0, 30, 60, 120, 180, 240, 270, 300].map(d => oklabHue(...hsv(d)));
const GAP_NEXT = HUE_C.map((h, i) => { const g = HUE_C[(i + 1) % 8] - h; return g <= 0 ? g + 2 * Math.PI : g; });
const GAP_PREV = HUE_C.map((h, i) => GAP_NEXT[(i + 7) % 8]);
const HUE_W = HUE_C.map((_, i) => 0.6 * (GAP_NEXT[i] + GAP_PREV[i]) / 2);
const SKIN_H = oklabHue(0.87, 0.66, 0.54);

const mul3 = (A, B) => A.map((r, i) => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const BRAD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
const BRAD_I = [[0.9869929, -0.1470543, 0.1599627], [0.4323053, 0.5183603, 0.0492912], [-0.0085287, 0.0400428, 0.9684867]];
const RGB2XYZ = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.072175], [0.0193339, 0.119192, 0.9503041]];
const XYZ2RGB = [[3.2404542, -1.5371385, -0.4985314], [-0.969266, 1.8760108, 0.041556], [0.0556434, -0.2040259, 1.0572252]];
function planck(T) { // Kim et al. cubic fit of the Planckian locus, CIE xy
  T = Math.min(25000, Math.max(1667, T));
  const x = T <= 4000 ? -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.17991
    : -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.24039;
  const y = T <= 2222 ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
    : T <= 4000 ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
      : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}
const xy2uv = (x, y) => { const d = -2 * x + 12 * y + 3; return [4 * x / d, 6 * y / d]; };
const uv2xy = (u, v) => { const d = 2 * u - 8 * v + 4; return [3 * u / d, 2 * v / d]; };
// Relative white balance as a Bradford adaptation from a 5500K reference to a shifted white:
// temp ±100 = ±100 mired (+100 ≈ 5500K -> 3500K, warmer), tint ±100 = ∓0.02 Duv (+ = magenta). Grey luminance kept.
function wbMatrix(temp, tint) {
  if (!temp && !tint) return null;
  const T0 = 5500, T1 = 1e6 / Math.max(40, 1e6 / T0 + temp);
  const w0 = xy2uv(...planck(T0)); let w1 = xy2uv(...planck(T1));
  const w2 = xy2uv(...planck(T1 * 1.01)), tu = w2[0] - w1[0], tv = w2[1] - w1[1], tl = Math.hypot(tu, tv) || 1;
  let nu = -tv / tl, nv = tu / tl; if (nv > 0) { nu = -nu; nv = -nv; } // normal pointing below the locus (magenta)
  w1 = [w1[0] + nu * 0.02 * tint / 100, w1[1] + nv * 0.02 * tint / 100];
  const lms = uv => { const [x, y] = uv2xy(...uv); const X = [x / y, 1, (1 - x - y) / y]; return BRAD.map(r => r[0] * X[0] + r[1] * X[1] + r[2] * X[2]); };
  const L0 = lms(w0), L1 = lms(w1);
  const D = [[L1[0] / L0[0], 0, 0], [0, L1[1] / L0[1], 0], [0, 0, L1[2] / L0[2]]];
  const M = mul3(XYZ2RGB, mul3(BRAD_I, mul3(D, mul3(BRAD, RGB2XYZ))));
  const g = [0, 1, 2].reduce((s, i) => s + [0.2126, 0.7152, 0.0722][i] * (M[i][0] + M[i][1] + M[i][2]), 0);
  return M.map(r => r.map(v => v / g));
}

// ---- shaders --------------------------------------------------------------------------------------
const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;

const COMMON = `#version 300 es
precision highp float; precision highp int;
in vec2 v; out vec4 o;
uniform vec4 uTile;      // x0, y0 (global px of tile texel 0, GL orientation), w, h
uniform vec2 uFull;      // output frame size in px
vec2 gpx(){ return uTile.xy + gl_FragCoord.xy; }
const vec3 LW = vec3(.2126, .7152, .0722);
const float E = 1./1024.;  // log offset: keeps deep blacks from dominating log-domain maths
vec3 dec3(vec3 c){ return mix(c/12.92, pow((max(c,0.)+.055)/1.055, vec3(2.4)), step(.04045, c)); }
vec3 enc3(vec3 c){ return mix(12.92*c, 1.055*pow(max(c,0.), vec3(1./2.4))-.055, step(.0031308, c)); }
float dec1(float c){ return c <= .04045 ? c/12.92 : pow((c+.055)/1.055, 2.4); }
float enc1(float c){ return c <= .0031308 ? 12.92*c : 1.055*pow(c, 1./2.4)-.055; }
`;

// geometry: output px -> source uv; constant gradients so every pass picks the same mip level
const GEO = `
uniform sampler2D uSrc;
uniform vec3 uGeoU, uGeoV;
vec2 srcUV(vec2 gp){ vec3 h = vec3(gp.x/uFull.x, 1. - gp.y/uFull.y, 1.); return vec2(dot(uGeoU,h), dot(uGeoV,h)); }
vec3 srcTap(vec2 suv){
  vec2 dx = vec2(uGeoU.x, uGeoV.x)/uFull.x, dy = -vec2(uGeoU.y, uGeoV.y)/uFull.y;
  return textureGrad(uSrc, suv, dx, dy).rgb;
}
bool inside(vec2 suv){ return all(greaterThanEqual(suv, vec2(-1e-4))) && all(lessThanEqual(suv, vec2(1.0001))); }
`;

// ---- low-res context: LD = (logY, logY², dark channel, Y) ; LC = (linear rgb, Y) --------------------
const FS_LOW = COMMON + `
uniform sampler2D uSrc; uniform float uMode;
void main(){
  vec3 rgb = dec3(texture(uSrc, gl_FragCoord.xy/uFull).rgb);
  float Y = dot(rgb, LW), I = log2(Y + E);
  o = uMode < .5 ? vec4(I, I*I, min(min(rgb.r, rgb.g), rgb.b), Y) : vec4(rgb, Y);
}`;

// guided filter coefficients (self-guided on log luminance): a = var/(var+eps), b = mean*(1-a)
const FS_GUIDE = COMMON + `
uniform sampler2D uIn; uniform float uEps;
void main(){
  vec4 m = texelFetch(uIn, ivec2(gl_FragCoord.xy), 0);
  float var = max(m.g - m.r*m.r, 0.), a = var/(var + uEps);
  o = vec4(a, m.r*(1.-a), 0., 1.);
}`;

// separable gaussian with a sigma per channel (clamp-to-edge)
const FS_BLUR = COMMON + `
uniform sampler2D uIn; uniform vec2 uDir; uniform vec4 uSigma;
void main(){
  ivec2 tc = ivec2(gl_FragCoord.xy), sz = textureSize(uIn, 0), d = ivec2(uDir);
  vec4 sig = max(uSigma, vec4(1e-3));
  int R = int(min(ceil(max(max(sig.x, sig.y), max(sig.z, sig.w))*3.), 63.));
  vec4 acc = texelFetch(uIn, tc, 0), ws = vec4(1.), inv = -.5/(sig*sig);
  for (int i = 1; i <= 63; i++) {
    if (i > R) break;
    float fi = float(i); vec4 w = exp(inv*fi*fi);
    acc += w*(texelFetch(uIn, clamp(tc + d*i, ivec2(0), sz-1), 0) + texelFetch(uIn, clamp(tc - d*i, ivec2(0), sz-1), 0));
    ws += 2.*w;
  }
  o = acc/ws;
}`;

// working-resolution perceptual luma for the small-radius detail passes; pixels beyond the frame
// replicate the frame edge so tiles and the single-pass preview see the same neighbourhood
const FS_PRE = COMMON + GEO + `
void main(){
  vec2 suv = srcUV(clamp(gpx(), vec2(.5), uFull - .5));
  vec3 c = inside(suv) ? srcTap(suv) : vec3(0.);
  float P = enc1(dot(dec3(c), LW));
  o = vec4(P, P, P, P*P);
}`;

const FS_MAIN = COMMON + GEO + `
uniform sampler2D uT0, uT1, uABL, uDM, uCS, uLUT;
uniform vec4 uFlags;        // x: detail passes, y: tone, z: colour, w: curve
uniform float uEV; uniform mat3 uWB; uniform float uHasWB;
uniform float uHi, uSh, uWh, uBl, uConK, uKnee;
uniform float uTex, uCla, uDehaze; uniform vec3 uAir;
uniform float uSharp, uSharpMask, uNR, uNRsig, uCNR;
uniform float uVib, uSat, uSkinH;
uniform float uHueC[8], uHueW[8]; uniform vec3 uHSL[8];
uniform vec4 uVig; uniform vec3 uGrain; uniform float uDither;
uniform vec3 uGrS, uGrM, uGrH, uGrG; uniform vec3 uGrB;   // zone (a, b, L) offsets; blending width, balance, on

uint hash(uvec3 x){ x = x*1664525u + 1013904223u; x.x += x.y*x.z; x.y += x.z*x.x; x.z += x.x*x.y; x ^= x>>16u; x.x += x.y*x.z; x.y += x.z*x.x; x.z += x.x*x.y; return x.x ^ x.y ^ x.z; }
float u01(uvec3 x){ return (float(hash(x) >> 8u) + .5) / 16777216.; }
float vnoise(vec2 x, uint s){
  vec2 i = floor(x), f = x - i; f = f*f*(3.-2.*f);
  uvec2 b = uvec2(ivec2(i) + 65536);
  float a = u01(uvec3(b, s)), c = u01(uvec3(b + uvec2(1,0), s)), d = u01(uvec3(b + uvec2(0,1), s)), e = u01(uvec3(b + uvec2(1,1), s));
  return mix(mix(a, c, f.x), mix(d, e, f.x), f.y) - .5;
}
float lut(float x, float row){ return texture(uLUT, vec2((clamp(x,0.,1.)*255. + .5)/256., (row + .5)/4.)).r; }
float sq(float x){ return x*x; }
float cbrt(float x){ return sign(x)*pow(abs(x), 1./3.); }
vec3 toLab(vec3 c){
  float l = cbrt(dot(c, vec3(.4122214708, .5363325363, .0514459929)));
  float m = cbrt(dot(c, vec3(.2119034982, .6806995451, .1073969566)));
  float s = cbrt(dot(c, vec3(.0883024619, .2817188376, .6299787005)));
  return vec3(.2104542553*l + .7936177850*m - .0040720468*s, 1.9779984951*l - 2.4285922050*m + .4505937099*s, .0259040371*l + .7827717662*m - .8086757660*s);
}
vec3 fromLab(vec3 L){
  float l = L.x + .3963377774*L.y + .2158037573*L.z, m = L.x - .1055613458*L.y - .0638541728*L.z, s = L.x - .0894841775*L.y - 1.2914855480*L.z;
  l = l*l*l; m = m*m*m; s = s*s*s;
  return vec3(4.0767416621*l - 3.3077115913*m + .2309699292*s, -1.2684380046*l + 2.6097574011*m - .3413193965*s, -.0041960863*l - .7034186147*m + 1.7076147010*s);
}
float adiff(float a, float b){ float d = mod(a - b + 3.14159265, 6.2831853) - 3.14159265; return d; }
float soft(float x){ return x < uKnee ? x : uKnee + (1.-uKnee)*tanh((x - uKnee)/max(1.-uKnee, 1e-4)); }

void main(){
  vec2 gp = gpx();
  vec2 suv = srcUV(gp);
  if (!inside(suv)) { o = vec4(0., 0., 0., 1.); return; }
  vec3 rgb = dec3(srcTap(suv));
  float Y0 = dot(rgb, LW), I0 = log2(Y0 + E);

  // colour noise: borrow chroma from the low-res blur where luminance agrees (keeps colour edges)
  if (uCNR > 0.) {
    vec4 cs = texture(uCS, suv);
    float g = exp(-2.*abs(I0 - log2(cs.a + E)));
    rgb = mix(rgb, Y0 * cs.rgb / max(cs.a, 1e-5), uCNR * g);
  }
  vec4 dm = texture(uDM, suv);
  // dehaze: dark-channel prior with a smooth transmission map; negative adds a veil
  if (uDehaze > 0.) {
    float amax = max(max(uAir.r, uAir.g), max(uAir.b, 1e-3));
    float dk = mix(min(min(rgb.r, rgb.g), rgb.b), dm.b, .6) / amax;
    float t = max(1. - .9*uDehaze*dk, .2);
    rgb = max((rgb - uAir)/t + uAir, 0.);
  } else if (uDehaze < 0.) {
    // per-pixel only (no blurred terms, so no halos); the veil takes the haze hue at a soft fixed brightness,
    // because in night shots the "airlight" estimate is often a lit subject, not sky
    float t = 1. + .4*uDehaze;
    rgb = rgb*t + uAir * (.25/max(dot(uAir, LW), 1e-3)) * (1.-t);
  }
  rgb *= exp2(uEV);
  if (uHasWB > .5) rgb = max(uWB * rgb, 0.);

  if (uFlags.y > .5) {
    float Y1 = dot(rgb, LW), I1 = log2(Y1 + E);
    vec4 ab = texture(uABL, suv);
    float Bc = I1 - (I0 - (ab.r*I0 + ab.g));  // edge-aware base, carried through exposure/WB
    float dI = 0.;
    dI += uHi * .9 * smoothstep(-2.8, 0., Bc) * (1. + .5*max(Bc, 0.));
    dI += uSh * 1.5 * (1. - smoothstep(-6.5, -2., Bc)) * smoothstep(-11., -7.5, Bc);
    float dmI = I0 - dm.r;
    float mz = (Bc + 2.5)/3., mid = exp(-mz*mz);
    dI += uCla * .9 * mid * dmI / (1. + .6*abs(dmI));
    float P = enc1(max(exp2(I1 + dI) - E, 0.));

    if (uFlags.x > .5) {
      ivec2 tc = ivec2(gl_FragCoord.xy);
      float P0 = texelFetch(uT0, tc, 0).r; vec4 b = texelFetch(uT1, tc, 0);
      if (uNR > 0.) { float var = max(b.a - b.b*b.b, 0.), s2 = uNRsig*uNRsig; P += (b.b - P0) * uNR * s2/(var + s2); }
      float dt = P0 - b.g;
      P += uTex * dt / (1. + 8.*abs(dt));
      if (uSharp > 0.) {
        float w = smoothstep(0., .03*uSharpMask + 1e-4, abs(dt));
        P += uSharp * (P0 - b.r) * w;
      }
    }
    // contrast: power S-curve about mid-grey in the encoded (perceptual) domain, endpoints fixed
    const float m = .46;
    if (uConK != 1.) P = P < m ? m*pow(max(P, 0.)/m, uConK) : P < 1. ? 1. - (1.-m)*pow((1.-P)/(1.-m), uConK) : P;
    P += uWh * .25 * smoothstep(.25, 1., P) * min(P, 1.);
    if (uBl != 0.) { float s = 1. - smoothstep(0., .45, P); P += uBl * (uBl > 0. ? .1 : .08) * s; if (uBl < 0.) P = .5*(P + sqrt(P*P + 4e-4)); }
    float Y3 = dec1(max(P, 0.));
    rgb = Y1 > 1e-6 ? rgb * (Y3 / Y1) : vec3(Y3);
  }

  if (uFlags.z > .5) {
    vec3 L = toLab(rgb);
    float C = length(L.yz), h = atan(L.z, L.y), C0 = C;
    float wv = 1. - smoothstep(.02, .25, C);
    float skin = uVib > 0. ? 1. - .6*exp(-sq(adiff(h, uSkinH)/.35)) : 1.;
    C *= max(1. + uVib*.8*wv*skin, 0.);
    C *= 1. + uSat;
    vec3 acc = vec3(0.); float ws = 0.;
    for (int i = 0; i < 8; i++) { float w = exp(-sq(adiff(h, uHueC[i])/uHueW[i])); acc += w*uHSL[i]; ws += w; }
    acc /= max(ws, 1e-6);
    h += acc.x; C *= max(1. + acc.y, 0.);
    L.x *= max(1. + acc.z*.35*smoothstep(0., .08, C0), 0.);
    vec2 ab = vec2(C*cos(h), C*sin(h));
    if (uGrB.z > .5) {
      // colour grading: tints weighted by tonal zone; blending widens the overlap, balance moves the split
      float t = L.x - uGrB.y, w = uGrB.x;
      float ws = 1. - smoothstep(.22 - w, .52 + w, t), wh = smoothstep(.48 - w, .8 + w, t), wm = max(1. - ws - wh, 0.);
      vec3 d = ws*uGrS + wm*uGrM + wh*uGrH + uGrG;
      ab += d.xy * smoothstep(0., .12, L.x);
      L.x = max(L.x + d.z, 0.);
    }
    rgb = fromLab(vec3(L.x, ab));
  }
  // out of gamut below zero: pull toward luminance (keeps hue and brightness) instead of clipping channels
  float Yg = dot(rgb, LW), mn = min(min(rgb.r, rgb.g), rgb.b);
  if (mn < 0.) rgb = Yg > 0. ? Yg + (rgb - Yg) * Yg/(Yg - mn) : vec3(0.);
  rgb = vec3(soft(rgb.r), soft(rgb.g), soft(rgb.b));
  rgb = enc3(clamp(rgb, 0., 1.));

  if (uFlags.w > .5) {
    rgb = vec3(lut(rgb.r, 0.), lut(rgb.g, 0.), lut(rgb.b, 0.));
    rgb = vec3(lut(rgb.r, 1.), lut(rgb.g, 2.), lut(rgb.b, 3.));
  }

  vec2 ouv = vec2(gp.x/uFull.x, 1. - gp.y/uFull.y);
  if (uVig.x != 0.) {
    // post-crop vignette; roundness 0 = frame-shaped ellipse, + circle, - towards a rectangle
    vec2 q = 2.*(ouv - .5);
    vec2 qc = q * uFull / min(uFull.x, uFull.y);
    q = mix(q, qc * .8, max(uVig.w, 0.));
    float pn = mix(2., 7., max(-uVig.w, 0.));
    float d = pow(pow(abs(q.x), pn) + pow(abs(q.y), pn), 1./pn);
    // the falloff starts at the midpoint and eases in (no visible edge even at low feather); amount is eased too,
    // so the first part of the slider makes fine changes and the far end reaches about 1.8 stops at the corners
    float r0 = mix(.2, 1.2, uVig.y), fw = mix(.18, 1.5, uVig.z);
    float t = clamp((d - r0 + fw*.35) / fw, 0., 1.);
    t = t*t*t*(t*(t*6. - 15.) + 10.);
    float k = sign(uVig.x) * pow(abs(uVig.x), 1.35);
    vec3 lin = dec3(rgb);
    lin = k < 0. ? lin * exp2(1.8*k*t) : mix(lin, vec3(1.) * max(1., max(lin.r, max(lin.g, lin.b))), k*.6*t);
    rgb = enc3(lin);
  }
  if (uGrain.x > 0.) {
    // value-noise grain defined in frame coordinates: preview and export sample the same field; below a pixel
    // per cell it averages down the way a downscaled export would
    vec2 x = gp / uGrain.y;
    float n = vnoise(x, 11u) + uGrain.z * vnoise(x*2.17 + 17.3, 29u);
    n *= 5.2 / sqrt(1. + uGrain.z*uGrain.z) * min(uGrain.y, 1.);
    float Pl = dot(rgb, LW);
    rgb += n * uGrain.x * (.3 + .7*sqrt(max(4.*Pl*(1.-Pl), 0.)));
  }
  rgb += uDither * (u01(uvec3(uvec2(gp + 65536.), 99u)) - .5) / 255.;
  o = vec4(clamp(rgb, 0., 1.), 1.);
}`;

// ---- engine -------------------------------------------------------------------------------------
const LOW = 512;          // long edge of the low-res context
const SIG_L = 0.025, SIG_M = 0.010, SIG_S = 0.004;   // context blur sigmas, fractions of the long edge
const GUIDE_EPS = 0.12;   // log2² : edges stronger than ~1/3 stop keep the base sharp

export class Developer {
  constructor(canvas, { colorSpace = 'srgb' } = {}) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false });
    if (!gl) throw new Error('Darkroom needs WebGL2, which this browser does not provide');
    this.gl = gl; this.canvas = canvas;
    this.f32 = !!gl.getExtension('EXT_color_buffer_float');
    if (!this.f32 && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('Darkroom needs float render targets, which this device does not support');
    this.colorSpace = colorSpace === 'display-p3' && 'drawingBufferColorSpace' in gl ? 'display-p3' : 'srgb';
    if (this.colorSpace === 'display-p3') { gl.drawingBufferColorSpace = 'display-p3'; if ('unpackColorSpace' in gl) gl.unpackColorSpace = 'display-p3'; }
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const vb = this.vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.prog = {};
    for (const [k, fs] of Object.entries({ low: FS_LOW, guide: FS_GUIDE, blur: FS_BLUR, pre: FS_PRE, main: FS_MAIN })) this.prog[k] = this.#program(fs);
    this.targets = new Map();
    this.dummy = this.#tex2d(1, 1, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.NEAREST);
    this.lutTex = this.#tex2d(256, 4, gl.R16F, gl.RED, gl.FLOAT, null, gl.LINEAR);
    this.lutKey = '';
    this.srcTex = null; this.low = null;
  }

  #program(fs) {
    const gl = this.gl;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => i + 1 + ': ' + l).join('\n')); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  #tex2d(w, h, ifmt, fmt, type, data, filter) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // kind: 'h' half float, 'f' full float (falls back to half), '8' RGBA8 (export read-back)
  #target(key, w, h, kind = 'h', filter = false) {
    const gl = this.gl; let t = this.targets.get(key);
    if (t && t.w === w && t.h === h && t.kind === kind) return t;
    if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    const f = filter ? gl.LINEAR : gl.NEAREST;
    const tex = kind === '8' ? this.#tex2d(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, f)
      : kind === 'f' && this.f32 ? this.#tex2d(w, h, gl.RGBA32F, gl.RGBA, gl.FLOAT, null, f)
        : this.#tex2d(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, f);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete');
    t = { tex, fb, w, h, kind }; this.targets.set(key, t); return t;
  }

  #draw(prog, target, w, h, setup) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, w, h);
    let unit = 0;
    const L = n => prog.u[n];
    const api = {
      tex: (name, tex) => { if (L(name) == null) return; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(L(name), unit); unit++; },
      f: (name, ...v) => { const l = L(name); if (l == null) return; [gl.uniform1f, gl.uniform2f, gl.uniform3f, gl.uniform4f][v.length - 1].call(gl, l, ...v); },
      fv: (name, a) => { const l = L(name); if (l != null) gl.uniform1fv(l, a); },
      v3: (name, a) => { const l = L(name); if (l != null) gl.uniform3fv(l, a); },
      m3: (name, m) => { const l = L(name); if (l != null) gl.uniformMatrix3fv(l, false, [m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]]); },
    };
    setup(api);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  #blur(src, tmp, dst, sigma) {
    const pass = (from, to, dir) => this.#draw(this.prog.blur, to, to.w, to.h, a => { a.tex('uIn', from.tex); a.f('uDir', ...dir); a.f('uSigma', ...sigma); });
    pass(src, tmp, [1, 0]); pass(tmp, dst, [0, 1]);
  }

  setInput(source) {
    const gl = this.gl;
    let src = source, w = source.naturalWidth || source.videoWidth || source.width, h = source.naturalHeight || source.videoHeight || source.height;
    if (!w || !h) throw new Error('Darkroom input has no size');
    if (Math.max(w, h) > this.maxTex) { // too big for one texture: downscale on the CPU once
      const s = this.maxTex / Math.max(w, h), c = document.createElement('canvas');
      c.width = Math.max(1, Math.floor(w * s)); c.height = Math.max(1, Math.floor(h * s));
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(source, 0, 0, c.width, c.height);
      src = c; w = c.width; h = c.height;
    }
    if (!this.srcTex) this.srcTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.srcW = w; this.srcH = h;
    this.low = null; // rebuilt lazily by the first render that needs wide context
    this.air = airlight(src);
  }

  #buildLow() {
    const s = Math.min(1, LOW / Math.max(this.srcW, this.srcH));
    const w = Math.max(1, Math.round(this.srcW * s)), h = Math.max(1, Math.round(this.srcH * s)), L = Math.max(w, h);
    const t = k => this.#target(k, w, h, 'h', true);
    const LD = t('LD'), LC = t('LC'), tmp = t('Ltmp'), DL = t('DL'), AB = t('AB'), ABL = t('ABL'), DM = t('DM'), CS = t('CS');
    for (const [tg, mode] of [[LD, 0], [LC, 1]]) this.#draw(this.prog.low, tg, w, h, a => { a.tex('uSrc', this.srcTex); a.f('uFull', w, h); a.f('uMode', mode); });
    const sl = SIG_L * L, sm = SIG_M * L, ss = SIG_S * L;
    this.#blur(LD, tmp, DL, [sl, sl, sl, sl]);
    this.#draw(this.prog.guide, AB, w, h, a => { a.tex('uIn', DL.tex); a.f('uEps', GUIDE_EPS); });
    this.#blur(AB, tmp, ABL, [sl, sl, sl, sl]);
    this.#blur(LD, tmp, DM, [sm, sm, sm, sm]);
    this.#blur(LC, tmp, CS, [ss, ss, ss, ss]);
    this.low = { ABL, DM, CS };
  }

  #lut(a) {
    const key = JSON.stringify(a.curve);
    if (key === this.lutKey) return this.lutOn;
    const gl = this.gl, data = new Float32Array(256 * 4);
    ['rgb', 'r', 'g', 'b'].forEach((c, i) => data.set(curveLUT(a.curve[c], 256), i * 256));
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 256, 4, 0, gl.RED, gl.FLOAT, data);
    this.lutKey = key; this.lutOn = !['rgb', 'r', 'g', 'b'].every(c => curveIsId(a.curve[c]));
    return this.lutOn;
  }

  // Everything that depends on the adjustment and the output size, shared by render() and renderFull().
  #plan(a, g, W, H) {
    const n = v => v / 100, sc = Math.max(W, H) / Math.max(g.W, g.H);
    const detail = a.sharpen > 0 || a.texture !== 0 || a.noise > 0;
    const sig = detail ? [
      a.sharpen > 0 ? Math.max(a.sharpenRadius * sc, 0.5) : 1e-3,
      Math.max(0.0009 * Math.max(W, H), 0.7),
      a.noise > 0 ? Math.max(1.2 * sc, 0.6) : 1e-3,
    ] : null;
    if (sig) sig.push(sig[2]);
    const wide = a.highlights || a.shadows || a.clarity || a.dehaze || a.colorNoise;
    const tone = detail || a.highlights || a.shadows || a.clarity || a.contrast || a.whites || a.blacks;
    let colour = a.vibrance || a.saturation;
    for (const h of HUES) if (a.hsl[h].h || a.hsl[h].s || a.hsl[h].l) colour = true;
    const grading = gradeOn(a); if (grading) colour = true;
    const soft = Math.min(1, Math.max(a.exposure, 0) * 1.5 + Math.max(a.whites, 0) / 50 + Math.max(a.contrast, 0) / 80
      + Math.max(a.shadows, 0) / 150 + Math.max(a.highlights, 0) / 50 + Math.max(a.dehaze, 0) / 60 + Math.max(a.saturation, 0) / 100 + Math.max(a.vibrance, 0) / 150);
    return {
      detail, sig, wide, tone, colour, wb: wbMatrix(a.temp, a.tint),
      margin: detail ? Math.ceil(3 * Math.max(...sig)) + 2 : 0,
      hsl: HUES.flatMap((h, i) => { const b = a.hsl[h]; return [n(b.h) * 0.5 * (b.h > 0 ? GAP_NEXT[i] : GAP_PREV[i]), n(b.s), n(b.l)]; }),
      knee: 1 - 0.22 * soft, grading,
      // hue in degrees (0 = red, as on the colour wheel) onto the Oklab a/b plane, whose red sits near 25°
      grade: Object.fromEntries(ZONES.map(z => { const g = a.grade[z], r = (g.h + 25) * Math.PI / 180, k = g.s / 100 * 0.07; return [z, [Math.cos(r) * k, Math.sin(r) * k, g.l / 100 * 0.09]]; })),
      grainCell: (0.00035 + n(a.grainSize) * 0.0012) * Math.max(W, H),
    };
  }

  // Renders one region (the whole frame, or a tile plus margin) of a W x H output.
  #frame(a, g, W, H, P, region, target) {
    const { x, y, w, h } = region;
    if (P.wide && !this.low) this.#buildLow();
    const curveOn = this.#lut(a);
    let T0 = null, T1 = null;
    if (P.detail) {
      const kind = a.noise > 0 ? 'f' : 'h'; // variance for NR needs float precision
      T0 = this.#target('T0', w, h, kind); T1 = this.#target('T1', w, h, kind);
      const tmp = this.#target('Ttmp', w, h, kind);
      this.#draw(this.prog.pre, T0, w, h, s => { s.tex('uSrc', this.srcTex); s.f('uTile', x, y, w, h); s.f('uFull', W, H); s.v3('uGeoU', g.U); s.v3('uGeoV', g.V); });
      this.#blur(T0, tmp, T1, P.sig);
    }
    const low = this.low, d = this.dummy;
    this.#draw(this.prog.main, target, w, h, s => {
      s.tex('uSrc', this.srcTex);
      s.tex('uT0', T0 ? T0.tex : d); s.tex('uT1', T1 ? T1.tex : d);
      s.tex('uABL', P.wide ? low.ABL.tex : d); s.tex('uDM', P.wide ? low.DM.tex : d); s.tex('uCS', P.wide ? low.CS.tex : d);
      s.tex('uLUT', this.lutTex);
      s.f('uTile', x, y, w, h); s.f('uFull', W, H); s.v3('uGeoU', g.U); s.v3('uGeoV', g.V);
      s.f('uFlags', P.detail ? 1 : 0, P.tone ? 1 : 0, P.colour ? 1 : 0, curveOn ? 1 : 0);
      s.f('uEV', a.exposure); s.f('uHasWB', P.wb ? 1 : 0); if (P.wb) s.m3('uWB', P.wb);
      s.f('uHi', a.highlights / 100); s.f('uSh', a.shadows / 100); s.f('uWh', a.whites / 100); s.f('uBl', a.blacks / 100);
      s.f('uConK', 2 ** (0.7 * a.contrast / 100)); s.f('uKnee', P.knee);
      s.f('uTex', a.texture / 100 * 1.3); s.f('uCla', a.clarity / 100); s.f('uDehaze', a.dehaze / 100); s.v3('uAir', this.air);
      s.f('uSharp', a.sharpen / 100 * 1.4); s.f('uSharpMask', a.sharpenMask / 100);
      s.f('uNR', Math.min(1, a.noise / 60)); s.f('uNRsig', 0.005 + 0.07 * a.noise / 100); s.f('uCNR', a.colorNoise / 100);
      s.f('uVib', a.vibrance / 100); s.f('uSat', a.saturation / 100); s.f('uSkinH', SKIN_H);
      s.fv('uHueC', HUE_C); s.fv('uHueW', HUE_W); s.v3('uHSL', P.hsl);
      s.f('uVig', a.vignette / 100, a.vigMid / 100, a.vigFeather / 100, a.vigRound / 100);
      s.f('uGrain', a.grain / 100 * 0.055, P.grainCell, a.grainRough / 100);
      s.f('uDither', 1);
      s.v3('uGrS', P.grade.shadows); s.v3('uGrM', P.grade.midtones); s.v3('uGrH', P.grade.highlights); s.v3('uGrG', P.grade.global);
      s.f('uGrB', a.gradeBlend / 100 * 0.16, a.gradeBalance / 100 * 0.25, P.grading ? 1 : 0);
    });
  }

  render(adjust, { longEdge = 1600, ignoreCrop = false } = {}) {
    if (!this.srcTex) throw new Error('setInput first');
    const a = cloneAdjust(adjust), g = geometry(a, this.srcW, this.srcH, ignoreCrop);
    const s = Math.min(1, longEdge / Math.max(g.W, g.H));
    const W = Math.max(1, Math.round(g.W * s)), H = Math.max(1, Math.round(g.H * s));
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.#frame(a, g, W, H, this.#plan(a, g, W, H), { x: 0, y: 0, w: W, h: H }, null);
    return { W, H };
  }

  async renderFull(adjust, { maxLong = 4096, tile = 1024, onProgress } = {}) {
    if (!this.srcTex) throw new Error('setInput first');
    const gl = this.gl, a = cloneAdjust(adjust), g = geometry(a, this.srcW, this.srcH);
    const s = Math.min(1, maxLong / Math.max(g.W, g.H));
    const W = Math.max(1, Math.round(g.W * s)), H = Math.max(1, Math.round(g.H * s));
    const P = this.#plan(a, g, W, H), pad = P.margin;
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const ctx = out.getContext('2d', { colorSpace: this.colorSpace });
    const T = Math.max(64, tile | 0), nt = Math.ceil(W / T) * Math.ceil(H / T);
    let done = 0;
    for (let ty = 0; ty < H; ty += T) for (let tx = 0; tx < W; tx += T) {
      const iw = Math.min(T, W - tx), ih = Math.min(T, H - ty), tw = iw + 2 * pad, th = ih + 2 * pad;
      const tgt = this.#target('out8', tw, th, '8');
      this.#frame(a, g, W, H, P, { x: tx - pad, y: ty - pad, w: tw, h: th }, tgt);
      const px = new Uint8Array(iw * ih * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, tgt.fb);
      gl.readPixels(pad, pad, iw, ih, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const img = new ImageData(iw, ih, { colorSpace: this.colorSpace }), row = iw * 4; // GL rows are bottom-up
      for (let r = 0; r < ih; r++) img.data.set(px.subarray((ih - 1 - r) * row, (ih - r) * row), r * row);
      ctx.putImageData(img, tx, H - ty - ih);
      onProgress?.(++done / nt);
      await new Promise(r => setTimeout(r));
    }
    // tile targets can be large; free them rather than keep them for the next preview
    for (const k of ['out8', 'T0', 'T1', 'Ttmp']) { const t = this.targets.get(k); if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); this.targets.delete(k); } }
    return out;
  }

  dispose() {
    const gl = this.gl;
    for (const t of this.targets.values()) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    this.targets.clear();
    for (const t of [this.srcTex, this.dummy, this.lutTex]) if (t) gl.deleteTexture(t);
    for (const p of Object.values(this.prog)) gl.deleteProgram(p.p);
    gl.deleteBuffer(this.vb);
    this.srcTex = null; this.low = null;
  }
}

// Haze colour: mean of the pixels with the brightest dark channel (He et al.), from a 64 px thumbnail.
function airlight(src) {
  try {
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height, s = Math.min(1, 64 / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data, px = [];
    for (let i = 0; i < d.length; i += 4) { const r = dec(d[i] / 255), g = dec(d[i + 1] / 255), b = dec(d[i + 2] / 255); px.push([Math.min(r, g, b), r, g, b]); }
    px.sort((p, q) => q[0] - p[0]);
    const top = px.slice(0, Math.max(1, Math.round(px.length * 0.01)));
    const m = [1, 2, 3].map(j => top.reduce((s, p) => s + p[j], 0) / top.length);
    return m.map(v => Math.min(1, Math.max(0.3, v)));
  } catch { return [0.85, 0.87, 0.9]; }
}

// ---- analysis / Auto ------------------------------------------------------------------------------
export function analyze(source) {
  const w = source.naturalWidth || source.width, h = source.naturalHeight || source.height, s = Math.min(1, 256 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(source, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const hist = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256) };
  let N = 0, chroma = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    hist.r[r]++; hist.g[g]++; hist.b[b]++;
    const Y = 0.2126 * dec(r / 255) + 0.7152 * dec(g / 255) + 0.0722 * dec(b / 255);
    hist.l[Math.min(255, Math.round(enc(Y) * 255))]++;
    chroma += (Math.max(r, g, b) - Math.min(r, g, b)) / 255; N++;
  }
  const pct = q => { let acc = 0; const t = q * N; for (let i = 0; i < 256; i++) { acc += hist.l[i]; if (acc >= t) return i / 255; } return 1; };
  const med = pct(0.5);
  // exposure: move the median toward mid-grey, partially and within ±1 stop so low-key moods survive
  let ev = 0.6 * Math.log2(dec(0.46) / dec(Math.max(med, 0.02)));
  ev = Math.max(-1, Math.min(1, ev));
  const sh = p => enc(Math.min(4, dec(p) * 2 ** ev));
  const hi = sh(pct(0.99)), top = sh(pct(0.995)), lo = sh(pct(0.05)), bot = sh(pct(0.005));
  let clipped = 0; for (let i = 250; i < 256; i++) clipped += hist.l[i]; clipped /= N;
  const highlights = hi > 0.9 ? -Math.min(60, (hi - 0.9) * 500 + clipped * 400) : 0;
  const whites = top < 0.88 ? Math.min(35, (0.95 - top) * 220) : top >= 0.99 ? -Math.min(25, clipped * 500) : 0;
  const shadows = lo < 0.14 ? Math.min(50, (0.14 - lo) * 420) : 0;
  const blacks = bot > 0.06 ? -Math.min(30, (bot - 0.03) * 300) : 0;
  // contrast from the post-exposure luminance spread
  let m1 = 0, m2 = 0;
  for (let i = 0; i < 256; i++) { const v = sh(i / 255); m1 += v * hist.l[i]; m2 += v * v * hist.l[i]; }
  m1 /= N; const std = Math.sqrt(Math.max(0, m2 / N - m1 * m1));
  const contrast = Math.max(-15, Math.min(20, (0.21 - std) * 120));
  const vibrance = Math.max(5, Math.min(25, (0.3 - chroma / N) * 100));
  const R = v => Math.round(v) || 0;
  return { hist, auto: { exposure: Math.round(ev * 20) / 20, contrast: R(contrast), highlights: R(highlights), shadows: R(shadows), whites: R(whites), blacks: R(blacks), vibrance: R(vibrance) } };
}
