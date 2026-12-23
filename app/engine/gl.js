// WebGL2 renderer for the film model. All maths mirrors model.js; spatial effects (lens, film MTF,
// halation, DIR adjacency, grain) live only here. Renders the frame in tiles so full-resolution
// exports never need more than one tile's worth of float buffers.
import * as S from './spectral.js';

const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;

const COMMON = `#version 300 es
precision highp float; precision highp int;
in vec2 v; out vec4 o;
uniform vec4 uTile;      // x0, y0 (global px of tile texel 0), w, h (tile texture size)
uniform vec2 uFull;      // full output frame size in px
vec2 gpx(){ return uTile.xy + gl_FragCoord.xy; }   // global pixel centre
vec2 guv(){ return gpx() / uFull; }
`;

// ---- pass 1: lens + exposure ------------------------------------------------------------------
const FS_EXPOSE = COMMON + `
uniform sampler2D uSrc;
uniform vec4 uCrop;       // source uv rect: x0, y0, w, h
uniform float uLinear;    // 1 = source already scene-linear
uniform float uLevel;     // input scale on linear values (used for already-linear sources)
uniform mat3 uLayerM;     // linear input RGB -> layer exposure (grey at box speed = 1)
uniform float uEV;
uniform float uVignette;  // stops at the frame corner
uniform float uCA;        // lateral chromatic aberration, fraction of the half-diagonal
uniform float uExpand;    // midtone slope of the camera tone curve to undo (display-referred input)
uniform float uAspect;    // frame width / height
uniform float uFlipY;
float eotf(float c){ return c <= 0.04045 ? c/12.92 : pow((c+0.055)/1.055, 2.4); }
vec3 tap(vec2 uv){ uv = clamp(uv, 0., 1.); if (uFlipY > .5) uv.y = 1. - uv.y; return texture(uSrc, uCrop.xy + uv*uCrop.zw).rgb; }
void main(){
  vec2 uv = guv();
  vec2 c = uv - .5;
  vec3 rgb = vec3(tap(.5 + c*(1.+uCA)).r, tap(uv).g, tap(.5 + c*(1.-uCA)).b);
  if (uLinear < .5) {
    rgb = vec3(eotf(rgb.r), eotf(rgb.g), eotf(rgb.b));
    // Display-referred input (a phone JPEG/HEIC) already carries the camera's tone curve. Invert a typical one
    // so the film sees scene light: in stops from grey, display y = A*x below grey and Ymax*tanh(A*x/Ymax) above.
    // Applied to the max channel and scaled through, so hue is preserved.
    float m = max(max(rgb.r, rgb.g), rgb.b);
    float y = log2(max(m, 1e-6) / .18);
    const float YMAX = 2.4739; // log2(1/0.18): display white
    float x = y < 0. ? y / uExpand
                     : YMAX * atanh(min(y / YMAX, .985)) / uExpand;
    rgb *= exp2(x - y);
  } else rgb *= uLevel;
  vec2 q = vec2(c.x*uAspect, c.y) / length(vec2(.5*uAspect,.5));
  float r2 = dot(q,q);
  float vig = exp2(-uVignette * r2 * r2 * .6 - uVignette * r2 * .4);
  vec3 H = max(uLayerM * rgb, 0.) * exp2(uEV) * vig;
  o = vec4(H, 1.);
}`;

// ---- separable gaussian (per-channel sigma, grows toward frame edges) --------------------------
const FS_BLUR = COMMON + `
uniform sampler2D uIn;
uniform vec2 uDir;          // (1,0) or (0,1)
uniform vec3 uSigma;        // per-channel sigma in px at frame centre
uniform float uEdgeGrow;    // multiplier on sigma at the corner (1 = uniform)
uniform float uAspect;
void main(){
  vec2 tc = gl_FragCoord.xy;
  vec2 c = guv() - .5; vec2 q = vec2(c.x*uAspect, c.y) / length(vec2(.5*uAspect,.5));
  vec3 sig = max(uSigma * mix(1., uEdgeGrow, dot(q,q)), vec3(1e-3));
  float smax = max(max(sig.r, sig.g), sig.b);
  int R = int(min(ceil(smax*3.), 63.));
  vec3 acc = texelFetch(uIn, ivec2(tc), 0).rgb; vec3 wsum = vec3(1.);
  vec3 inv = -.5/(sig*sig);
  ivec2 sz = textureSize(uIn, 0);
  for (int i = 1; i <= 63; i++) {
    if (i > R) break;
    float fi = float(i);
    vec3 w = exp(inv*fi*fi);
    ivec2 a = clamp(ivec2(tc + uDir*fi), ivec2(0), sz-1), b = clamp(ivec2(tc - uDir*fi), ivec2(0), sz-1);
    acc += w*(texelFetch(uIn, a, 0).rgb + texelFetch(uIn, b, 0).rgb); wsum += 2.*w;
  }
  o = vec4(acc/wsum, 1.);
}`;

// ---- characteristic curve shared code -----------------------------------------------------------
const CURVE = `
vec3 softplus(vec3 x){ return mix(log(1. + exp(min(x, 30.))), x, step(30., x)); }
vec3 curveNet(vec3 L, vec3 toe, vec3 sh, vec3 span){
  vec3 d1 = toe * softplus(L / toe);
  return span - sh * softplus((span - d1) / sh);
}`;

// ---- pass: develop (log exposure -> net density per layer) --------------------------------------
const FS_DEVELOP = COMMON + CURVE + `
uniform sampler2D uIn; uniform sampler2D uHalo;
uniform vec3 uHaloW;      // halation added to each layer, per unit of halo drive
uniform vec3 uG, uX0, uToe, uSh, uSpan;   // uG = gamma * sign
void main(){
  vec3 H = texelFetch(uIn, ivec2(gl_FragCoord.xy), 0).rgb;
  float halo = texture(uHalo, guv()).r;
  H += uHaloW * halo;
  vec3 x = log(max(H, vec3(1e-8))) / log(10.);
  vec3 dn = curveNet(uG * (x - uX0), uToe, uSh, uSpan);
  o = vec4(dn, 1.);
}`;

// ---- halation drive at low resolution --------------------------------------------------------------
const FS_HALODRIVE = COMMON + `
uniform sampler2D uIn; uniform vec3 uDriveW;
void main(){ vec3 H = texelFetch(uIn, ivec2(gl_FragCoord.xy), 0).rgb; o = vec4(dot(H, uDriveW), 0., 0., 1.); }`;

// ---- final: coupling, grain, dyes, print, output -------------------------------------------------
const FS_FINAL = COMMON + CURVE + `
uniform sampler2D uDen, uDenBlur;
uniform mat3 uInter;      // interimage (DIR) coupling
uniform float uEdge;      // DIR adjacency strength
uniform vec3 uDmin, uSpan;
uniform vec3 uGrain;      // density sigma at net density 1.0 for this pixel footprint, per layer
uniform float uGrainR;    // grain correlation radius in px (0 = white)
uniform float uBW;
uniform float uSeed;
uniform vec4 uDye[36];    // xyz: dye density per layer at this wavelength (fade applied), w: base density
uniform vec4 uView[36];   // xyz: viewing lamp x CMF
uniform float uHasPrint;
uniform vec4 uPSens[36];  // xyz: printer light x print layer sensitivity
uniform vec4 uPDye[36];   // xyz: print dye densities, w: print base
uniform vec3 uPX0, uPToe, uPSh, uPSpan, uPDmin, uPG; // print curves (offsets folded into uPX0)
uniform float uReflect;
uniform mat3 uOut; uniform float uFlare;
uniform float uDither;

uint hash(uvec3 x){ x = x*1664525u + 1013904223u; x.x += x.y*x.z; x.y += x.z*x.x; x.z += x.x*x.y; x ^= x>>16u; x.x += x.y*x.z; x.y += x.z*x.x; x.z += x.x*x.y; return x.x ^ x.y ^ x.z; }
float u01(uvec3 x){ return (float(hash(x) >> 8u) + .5) / 16777216.; }
vec4 gauss4(ivec2 p){
  uvec3 k = uvec3(uvec2(p + 32768), uint(uSeed));
  float a = u01(k), b = u01(k + uvec3(0u,0u,7919u)), c = u01(k + uvec3(0u,0u,15887u)), d = u01(k + uvec3(0u,0u,23753u));
  float r1 = sqrt(-2.*log(a)), r2 = sqrt(-2.*log(c));
  return vec4(r1*cos(6.2831853*b), r1*sin(6.2831853*b), r2*cos(6.2831853*d), r2*sin(6.2831853*d));
}
// Grain as the eye sees it: soft clumps of dye clouds, not pixels. Unit-variance Gaussian-correlated noise with
// correlation radius uGrainR px (at least ~0.8 px, so it is never single-pixel speckle), made by sparse convolution
// on a lattice that scales with the radius (constant cost, no truncation at large radii). The three layers sit on
// top of one another in the emulsion and are seen through the same blur, so their grain is largely shared: most
// of it reads as brightness texture, with only a faint colour component, as on real colour film.
uniform float uGrainCorr;
vec3 grainNoise(){
  float r = max(uGrainR, .8), k = max(1., r / 1.1), rr = r / k;
  vec2 q = gpx() / k; ivec2 b = ivec2(floor(q));
  vec4 acc = vec4(0.); float w2 = 0.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 d = q - (vec2(b + ivec2(i, j)) + .5);
    float w = exp(-.5 * dot(d, d) / (rr * rr));
    acc += w * gauss4(b + ivec2(i, j)); w2 += w * w;
  }
  acc /= sqrt(max(w2, 1e-6));
  return sqrt(uGrainCorr) * acc.www + sqrt(1. - uGrainCorr) * acc.xyz;
}
void main(){
  ivec2 tc = ivec2(gl_FragCoord.xy);
  vec3 dn = texelFetch(uDen, tc, 0).rgb;
  vec3 db = texelFetch(uDenBlur, tc, 0).rgb;
  vec3 D = uInter * dn + uEdge * (dn - db);
  D = clamp(D, vec3(0.), uSpan*1.02);
  vec3 n = grainNoise(); if (uBW > .5) n = n.rrr;
  D += n * uGrain * sqrt(max(D, 0.));
  D += uDmin;

  vec3 xyz = vec3(0.);
  if (uHasPrint < .5) {
    for (int i = 0; i < 36; i++) { float t = exp2(-3.3219281*(dot(D, uDye[i].xyz) + uDye[i].w)); xyz += t*uView[i].xyz; }
  } else {
    vec3 e = vec3(0.);
    for (int i = 0; i < 36; i++) { float t = exp2(-3.3219281*(dot(D, uDye[i].xyz) + uDye[i].w)); e += t*uPSens[i].xyz; }
    vec3 x = log(max(e, vec3(1e-10)))/log(10.);
    vec3 Dp = uPDmin + curveNet(uPG*(x - uPX0), uPToe, uPSh, uPSpan);
    for (int i = 0; i < 36; i++) { float d = dot(Dp, uPDye[i].xyz) + uPDye[i].w; float t = exp2(-3.3219281*d*(1. + uReflect)); xyz += t*uView[i].xyz; }
  }
  vec3 rgb = (uOut * xyz + uFlare) / (1. + uFlare);
  rgb = clamp(rgb, 0., 1.);
  rgb = mix(12.92*rgb, 1.055*pow(rgb, vec3(1./2.4)) - .055, step(.0031308, rgb));
  rgb += uDither * (u01(uvec3(uvec2(gpx()+32768.), 99u)) - .5) / 255.;
  o = vec4(rgb, 1.);
}`;

export class FilmRenderer {
  constructor(canvas, { p3 = true } = {}) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl; this.canvas = canvas;
    this.floatExt = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    if (!this.floatExt) throw new Error('Float render targets are not supported on this device');
    gl.getExtension('OES_texture_float_linear');
    this.p3 = p3 && 'drawingBufferColorSpace' in gl;
    if (this.p3) { gl.drawingBufferColorSpace = 'display-p3'; if ('unpackColorSpace' in gl) gl.unpackColorSpace = 'display-p3'; }
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const vb = this.vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.prog = {};
    for (const [k, fs] of Object.entries({ expose: FS_EXPOSE, blur: FS_BLUR, develop: FS_DEVELOP, halo: FS_HALODRIVE, final: FS_FINAL })) this.prog[k] = this.#program(fs);
    this.targets = new Map();
    this.src = null;
  }

  #program(fs) {
    const gl = this.gl;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => i + 1 + ': ' + l).join('\n')); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const name = info.name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  // Source: ImageBitmap / HTMLImageElement / HTMLVideoElement / HTMLCanvasElement, or {linear: Float32Array|Uint16Array, width, height}.
  setSource(src, { mipmap = true } = {}) {
    const gl = this.gl;
    if (!this.srcTex) this.srcTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (src.linear) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, src.width, src.height, 0, gl.RGBA, src.linear instanceof Float32Array ? gl.FLOAT : gl.HALF_FLOAT, src.linear);
      this.srcLinear = true; this.srcW = src.width; this.srcH = src.height;
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
      this.srcLinear = false;
      this.srcW = src.videoWidth || src.naturalWidth || src.width; this.srcH = src.videoHeight || src.naturalHeight || src.height;
    }
    const mip = mipmap && !src.linear;
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  #target(key, w, h, filter) {
    const gl = this.gl; let t = this.targets.get(key);
    if (t && t.w === w && t.h === h) return t;
    if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const f = filter ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete');
    t = { tex, fb, w, h }; this.targets.set(key, t); return t;
  }

  #draw(prog, target, w, h, setup) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, w, h);
    let unit = 0;
    const api = {
      tex: (name, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(prog.u[name], unit); unit++; },
      f: (name, ...v) => { const l = prog.u[name]; if (l == null) return; [gl.uniform1f, gl.uniform2f, gl.uniform3f, gl.uniform4f][v.length - 1].call(gl, l, ...v); },
      v3: (name, a) => { const l = prog.u[name]; if (l != null) gl.uniform3fv(l, a); },
      v4a: (name, a) => { const l = prog.u[name]; if (l != null) gl.uniform4fv(l, a); },
      m3: (name, m) => { const l = prog.u[name]; if (l != null) gl.uniformMatrix3fv(l, false, [m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]]); },
    };
    setup(api);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // Frame geometry: crop the source to the format's aspect ratio (centred) and compute film scale.
  frame(P, outW, crop = true) {
    const fmt = P.format, sa = this.srcW / this.srcH;
    // Upright photos get an upright frame (camera turned on its side); the film's long edge stays the long edge.
    const portrait = sa < 1;
    const filmAspect = fmt.proj[0] / fmt.proj[1];
    const aspect = crop ? (portrait ? 1 / filmAspect : filmAspect) : sa;
    let cw = 1, ch = 1;
    if (crop) { if (sa > aspect) cw = aspect / sa; else ch = sa / aspect; }
    // outW is the long edge of the output.
    const W = Math.round(aspect >= 1 ? outW : outW * aspect), H = Math.round(aspect >= 1 ? outW / aspect : outW);
    return { crop: [(1 - cw) / 2, (1 - ch) / 2, cw, ch], W, H, aspect, umPerPx: fmt.proj[0] * 1000 / Math.max(W, H) };
  }

  // Render the whole frame at outW wide. If `onTile` is given, tiles are read back and passed to it
  // (for exports); otherwise the result is drawn to the canvas, which must then be one tile.
  render(P, opts = {}) {
    const it = this.#tiles(P, opts); let r;
    while (!(r = it.next()).done);
    return r.value;
  }
  // Same as render with onTile, but yields to the event loop between tiles so a full-resolution develop never
  // freezes the live viewfinder for more than one tile's work.
  async renderAsync(P, opts = {}) {
    const it = this.#tiles(P, opts); let r;
    while (!(r = it.next()).done) { opts.onProgress?.(r.value); await new Promise(res => setTimeout(res, 0)); }
    return r.value;
  }

  *#tiles(P, { outW, crop = true, seed = 1, tile = 0, onTile = null } = {}) {
    const gl = this.gl;
    const fr = this.frame(P, outW, crop);
    const { W, H, umPerPx } = fr;
    const lens = P.format.lens, lensAmt = P.opts.lens;
    const sigLens = lensAmt * lens.blurUm / umPerPx;
    const sigFilm = P.stock.mtf50.map(f => 187.4 / f / umPerPx); // MTF50 -> gaussian sigma (um), to px
    const sigPhys = sigFilm.map(s => Math.sqrt(s * s + sigLens * sigLens));
    // Rendered as a sharp scan, not a projector blow-up: a small gauge (8mm is ~5 mm wide) enlarged to a phone-sized
    // photo would be blurred by several pixels and read as out of focus. Softness is capped relative to the output
    // (~0.75 px at 3000 px, so preview and full size match) with a soft knee; 35mm and larger stay physical.
    const long = Math.max(W, H), cap = 0.25 * long / 1000, knee = s => s / Math.sqrt(1 + (s / cap) ** 2);
    const sigma = sigPhys.map(knee);
    const edgeGrow = 1 + (lens.edgeBlur - 1) * lensAmt * (sigLens / Math.max(...sigPhys));
    // DIR inhibitor diffusion (~12 um) gives film its edge acutance; kept to a pixel or so, and at half strength in
    // the final pass, it reads as crispness rather than drawn outlines and halos.
    const edgeSig = Math.min(12 / umPerPx, 0.35 * long / 1000);
    // Grain is drawn fine and crisp (as a good scan shows it), at most ~1.2 px at 3000 px but never single-pixel.
    // Selwyn: sigma^2 x area is constant, so the datasheet RMS (48 um aperture) sets the per-pixel sigma from the
    // rendered clump's area (4*pi*r^2 for this Gaussian field, or the pixel itself if larger): smaller, sharper
    // clumps, the same overall graininess.
    const grainR = Math.min(P.grain.clumpUm / umPerPx, Math.max(1, 0.4 * long / 1000));
    const aPx = umPerPx * umPerPx, aClump = 4 * Math.PI * (grainR * umPerPx) ** 2;
    const grainSig = P.grain.rms.map(r => r * Math.sqrt(P.grain.A48 / Math.max(aPx, aClump)));

    // ---- halation: drive at low resolution over the full frame, blurred wide --------------------
    const hs = Math.max(1, Math.round(W / 512));
    const hw = Math.ceil(W / hs), hh = Math.ceil(H / hs);
    const hal = P.halation, halOn = hal.amount > 0;
    const halTex = this.#target('halo1', hw, hh, true);
    if (halOn) {
      const e = this.#target('haloE', hw, hh, false), t1 = this.#target('halo0', hw, hh, false);
      this.#expose(P, fr, e, { x: 0, y: 0, w: hw, h: hh, scale: hs });
      this.#draw(this.prog.halo, t1, hw, hh, a => { a.tex('uIn', e.tex); a.f('uTile', 0, 0, hw, hh); a.f('uFull', hw, hh); a.v3('uDriveW', [0, 0.25, 1]); });
      // Two gaussian lobes approximate the halation ring + scattered tail (~0.4 R and ~R).
      const sR = hal.radius / umPerPx / hs;
      const tmp = this.#target('halo2', hw, hh, false);
      this.#blur(t1, tmp, e, hw, hh, [sR * 0.45, sR * 0.45, sR * 0.45], 1, fr.aspect);
      this.#blur(e, tmp, halTex, hw, hh, [sR * 0.6, sR * 0.6, sR * 0.6], 1, fr.aspect); // cumulative sigma ~0.75 R
    }
    const warm = hal.warm ? [0.0, 0.32, 1] : [0.0, 0.12, 1];
    const haloW = halOn ? warm.map(w => w * hal.amount) : [0, 0, 0];

    // ---- tiles ---------------------------------------------------------------------------------
    const halo = Math.ceil(3 * Math.max(...sigma) * Math.max(1, edgeGrow) + 3 * edgeSig + 6);
    const T = tile || Math.max(W, H);
    if (!onTile && T < Math.max(W, H)) throw new Error('canvas render must be a single tile');
    if (!onTile) { this.canvas.width = W; this.canvas.height = H; }
    for (let ty = 0; ty < H; ty += T) for (let tx = 0; tx < W; tx += T) {
      const iw = Math.min(T, W - tx), ih = Math.min(T, H - ty);
      const single = !onTile;
      const pad = single ? 0 : halo;
      const tw = iw + 2 * pad, th = ih + 2 * pad;
      const region = { x: tx - pad, y: ty - pad, w: tw, h: th, scale: 1 };
      const A = this.#target('A', tw, th), B = this.#target('B', tw, th), C = this.#target('C', tw, th);
      this.#expose(P, fr, A, region);
      this.#blur(A, B, C, tw, th, sigma, edgeGrow, fr.aspect, region, W, H); // C = blurred exposure
      this.#draw(this.prog.develop, A, tw, th, a => {
        a.tex('uIn', C.tex); a.tex('uHalo', halTex.tex);
        a.f('uTile', region.x, region.y, tw, th); a.f('uFull', W, H);
        a.v3('uHaloW', haloW);
        const c = P.curves;
        a.v3('uG', c.map(k => k.gamma * k.sign)); a.v3('uX0', c.map(k => k.x0)); a.v3('uToe', c.map(k => k.toe)); a.v3('uSh', c.map(k => k.shoulder)); a.v3('uSpan', c.map(k => k.span));
      });
      // DIR adjacency: blurred density
      const s = edgeSig;
      this.#blur(A, B, C, tw, th, [s, s, s], 1, fr.aspect, region, W, H);
      if (!single) { // final pass into an RGBA8-equivalent target for read back
        if (!this.outTex || this.outW !== tw || this.outH !== th) this.#makeOut(tw, th);
      }
      this.#draw(this.prog.final, single ? null : this.outT, tw, th, a => {
        a.tex('uDen', A.tex); a.tex('uDenBlur', C.tex);
        a.f('uTile', region.x, region.y, tw, th); a.f('uFull', W, H);
        this.#finalUniforms(a, P, grainSig, grainR, seed);
      });
      if (!single) {
        const px = new Uint8Array(iw * ih * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.outT.fb);
        gl.readPixels(pad, pad, iw, ih, gl.RGBA, gl.UNSIGNED_BYTE, px);
        onTile({ x: tx, y: H - ty - ih, w: iw, h: ih, pixels: px, flipY: true, W, H });
        yield Math.min(1, (ty * W + (tx + iw) * ih) / (W * H));   // fraction of the frame done
      }
    }
    return { W, H, umPerPx, sigma, grainSig, grainR, edgeGrow };
  }

  #makeOut(w, h) {
    const gl = this.gl;
    if (this.outT) { gl.deleteTexture(this.outT.tex); gl.deleteFramebuffer(this.outT.fb); }
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    this.outT = { tex, fb }; this.outTex = tex; this.outW = w; this.outH = h;
  }

  #expose(P, fr, target, region) {
    const fmt = P.format, lensAmt = P.opts.lens;
    // region.scale > 1 renders a downscaled version (halation drive)
    this.#draw(this.prog.expose, target, region.w, region.h, a => {
      a.tex('uSrc', this.srcTex);
      a.f('uTile', region.x, region.y, region.w, region.h);
      a.f('uFull', fr.W / region.scale, fr.H / region.scale);
      a.f('uCrop', ...fr.crop);
      a.f('uLinear', this.srcLinear ? 1 : 0); a.f('uLevel', 1);
      a.m3('uLayerM', P.layerM); a.f('uEV', P.ev);
      a.f('uVignette', fmt.lens.vignette * lensAmt); a.f('uCA', fmt.lens.ca * lensAmt);
      a.f('uExpand', P.opts.inputContrast ?? 1.3); // slope of the camera tone curve being undone
      a.f('uAspect', fr.aspect);
      a.f('uFlipY', 1); // GL rows run bottom-up
    });
  }

  #blur(src, tmp, dst, w, h, sigma, edgeGrow, aspect, region = { x: 0, y: 0 }, W = w, H = h) {
    const tiny = sigma.every(s => s < 0.25);
    const pass = (from, to, dir) => this.#draw(this.prog.blur, to, w, h, a => {
      a.tex('uIn', from.tex); a.f('uDir', ...dir); a.v3('uSigma', tiny ? [1e-3, 1e-3, 1e-3] : sigma); a.f('uEdgeGrow', edgeGrow);
      a.f('uTile', region.x, region.y, w, h); a.f('uFull', W, H); a.f('uAspect', aspect);
    });
    pass(src, tmp, [1, 0]); pass(tmp, dst, [0, 1]);
  }

  #finalUniforms(a, P, grainSig, grainR, seed) {
    a.m3('uInter', P.interimage); a.f('uEdge', P.edge * 0.5);
    a.v3('uDmin', P.curves.map(c => c.dmin)); a.v3('uSpan', P.curves.map(c => c.span));
    a.v3('uGrain', grainSig); a.f('uGrainR', grainR); a.f('uGrainCorr', P.grain.corr ?? 0.75); a.f('uBW', P.bw ? 1 : 0); a.f('uSeed', seed);
    const dye = [], view = [];
    for (let i = 0; i < S.NL; i++) {
      dye.push(P.dyes[0][i] * P.fade[0], P.dyes[1][i] * P.fade[1], P.dyes[2][i] * P.fade[2], P.base[i]);
      view.push(...P.view.cmf[i], 0);
    }
    a.v4a('uDye', dye); a.v4a('uView', view);
    a.f('uHasPrint', P.print ? 1 : 0);
    if (P.print) {
      const pr = P.print, ps = [], pd = [];
      for (let i = 0; i < S.NL; i++) { ps.push(pr.sens[0][i], pr.sens[1][i], pr.sens[2][i], 0); pd.push(pr.dyes[0][i], pr.dyes[1][i], pr.dyes[2][i], pr.base[i]); }
      a.v4a('uPSens', ps); a.v4a('uPDye', pd);
      const c = pr.curves;
      a.v3('uPX0', c.map((k, j) => k.x0 - pr.offsets[j])); a.v3('uPToe', c.map(k => k.toe)); a.v3('uPSh', c.map(k => k.shoulder));
      a.v3('uPSpan', c.map(k => k.span)); a.v3('uPDmin', c.map(k => k.dmin)); a.v3('uPG', c.map(k => k.gamma));
      a.f('uReflect', pr.reflection ? 1 : 0);
    }
    a.m3('uOut', P.out.M); a.f('uFlare', P.flare); a.f('uDither', 1);
  }
}
