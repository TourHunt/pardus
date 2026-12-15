// Pardus mark: a panther's eye built as a camera aperture. The amber iris is cut into aperture blades round a
// vertical slit pupil, set in a black lens barrel, on a tile of black panther coat whose rosettes only show where
// a raking band of light crosses it. One deterministic geometry feeds the app icon (SVG), the opening film and the
// in-app coats (canvas), so every rendering of the mark is the same drawing.

export const AMBER = '#F2A23A', AMBER_DEEP = '#9A4F0E', COAT = '#0E0C0B';

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Leopard rosettes: broken rings of 3-5 thick arcs on a jittered, offset grid. Unit: `size` px square.
// `wrap` keeps only the cells inside the square (rows must be even), for a seamless repeating tile.
export function rosettes({ seed = 7, cols = 5, rows = 5, size = 1, wrap = false } = {}) {
  const R = rng(seed), out = [], e = wrap ? 0 : 1;
  const cw = size / cols, ch = size / rows;
  for (let j = -e; j < rows + e; j++) for (let i = -e; i < cols + e; i++) {
    const cx = (i + 0.5 + (j % 2 ? 0.5 : 0) + (R() - 0.5) * 0.45) * cw;
    const cy = (j + 0.5 + (R() - 0.5) * 0.45) * ch;
    const r = Math.min(cw, ch) * (0.27 + R() * 0.08);
    const n = 3 + Math.floor(R() * 3), spots = [];
    let a = R() * Math.PI * 2;
    for (let k = 0; k < n; k++) {
      const step = Math.PI * 2 / n, span = step * (0.62 + R() * 0.2), rr = r * (0.9 + R() * 0.2);
      spots.push({ arc: true, cx, cy, r: rr, a0: a, a1: a + span, w: r * (0.46 + R() * 0.16) });
      a += step + (R() - 0.5) * 0.3;
    }
    out.push({ cx, cy, r, spots });
  }
  return out;
}

// One rosette segment as a closed outline: a crescent, thick in the middle, tapering to soft points.
export function spotOutline(s, k = 0, N = 14) {
  const outer = [], inner = [], bow = ((k * 37) % 11 - 5) / 60;
  for (let i = 0; i <= N; i++) {
    const t = i / N, a = s.a0 + (s.a1 - s.a0) * t, th = Math.pow(Math.sin(Math.PI * t), 0.55) * s.w / 2 + s.w * 0.06;
    const rr = s.r * (1 + bow * Math.sin(Math.PI * t));
    outer.push([s.cx + Math.cos(a) * (rr + th), s.cy + Math.sin(a) * (rr + th)]);
    inner.push([s.cx + Math.cos(a) * (rr - th), s.cy + Math.sin(a) * (rr - th)]);
  }
  return outer.concat(inner.reverse());
}

// The eye. `open` 0 is a hairline slit, 0.2 the resting slit of the mark, 1 a wide round pupil.
// Returns point lists: the pupil, and one closed outline and one seam per aperture blade.
export function eye({ cx, cy, r, open = 0.2, rot = 0, blades = 7, twist = 1.05 }) {
  const pw = r * (0.035 + 0.6 * open ** 1.2), ph = r * (0.74 - 0.12 * open);
  const sharp = 1.6 - 0.6 * open;                                    // pointed ends on a slit, round when open
  const P = phi => { const c = Math.cos(phi), s = Math.sin(phi); return [cx + pw * Math.sign(c) * Math.abs(c) ** sharp, cy + ph * s]; };
  const pupil = []; for (let i = 0; i < 96; i++) pupil.push(P(i / 96 * Math.PI * 2));
  const rim = a => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  // seam k runs from the pupil edge to the rim, swept round by `twist`, so the blades read as a turning iris
  // the pupil point lying in direction `th` (blades are spaced evenly by angle, not by the slit's parameter)
  const seamCache = [];
  const ang = th => Math.atan2(Math.sin(th), Math.cos(th));
  const pupilAt = th => {
    let best = 0, bd = 9;
    for (let i = 0; i < 720; i++) {
      const phi = i / 720 * Math.PI * 2, p = P(phi), dd = Math.abs(ang(Math.atan2(p[1] - cy, p[0] - cx) - th));
      if (dd < bd) { bd = dd; best = phi; }
    }
    return best;
  };
  const seamAt = k => {
    const th = rot + k / blades * Math.PI * 2 - Math.PI / 2;
    let phi = pupilAt(th); const p0 = P(phi);
    if (k > 0) { const prev = seamCache[k - 1].phi; while (phi <= prev) phi += Math.PI * 2; }       // keep phi increasing
    const a1 = th + twist, p1 = rim(a1);
    const am = th + twist * 0.47, rm = (Math.hypot(p0[0] - cx, p0[1] - cy) + r) * 0.52;
    const c = [cx + Math.cos(am) * rm, cy + Math.sin(am) * rm], pts = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16, u = 1 - t; pts.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]); }
    return { phi, a1, pts };
  };
  for (let k = 0; k <= blades; k++) seamCache.push(seamAt(k));
  const seams = seamCache;
  const out = [];
  for (let k = 0; k < blades; k++) {
    const A = seams[k], B = seams[k + 1], pts = [...A.pts];
    for (let i = 1; i < 12; i++) pts.push(rim(A.a1 + (B.a1 - A.a1) * i / 12));
    pts.push(...[...B.pts].reverse());
    for (let i = 1; i < 12; i++) pts.push(P(B.phi + (A.phi - B.phi) * i / 12));
    out.push({ pts, from: A.pts[8], to: B.pts[8] });
  }
  return { pupil, blades: out, seams: seams.slice(0, blades).map(s => s.pts), r, cx, cy };
}

// ---------------------------------------------------------------- canvas -------------------------------------
const trace = (g, pts) => { g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); };

// Paint the eye into a 2D context. `lit` 0..1 brings the amber up out of black; `barrel` draws the lens body.
export function paintEye(g, { cx, cy, r, open = 0.2, rot = 0, lit = 1, barrel = 1 }) {
  const e = eye({ cx, cy, r, open, rot });
  g.save();
  if (barrel > 0) {
    g.globalAlpha = barrel;
    g.fillStyle = '#050403'; g.beginPath(); g.arc(cx, cy, r * 1.24, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(122,106,88,.55)'; g.lineWidth = Math.max(1, r * 0.018); g.beginPath(); g.arc(cx, cy, r * 1.24, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(0,0,0,1)'; g.lineWidth = r * 0.07; g.beginPath(); g.arc(cx, cy, r * 1.06, 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1;
  }
  const iris = g.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
  iris.addColorStop(0, '#FFD996'); iris.addColorStop(0.42, AMBER); iris.addColorStop(0.84, '#C2650F'); iris.addColorStop(1, '#6E3507');
  g.fillStyle = iris; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  for (const b of e.blades) {          // each blade darkens away from its leading seam: a faceted, turning iris
    const lg = g.createLinearGradient(b.from[0], b.from[1], b.to[0], b.to[1]);
    lg.addColorStop(0, 'rgba(40,16,0,.34)'); lg.addColorStop(0.55, 'rgba(40,16,0,.06)'); lg.addColorStop(1, 'rgba(255,230,180,.08)');
    g.fillStyle = lg; g.beginPath(); trace(g, b.pts); g.fill();
  }
  g.strokeStyle = 'rgba(60,24,2,.85)'; g.lineWidth = Math.max(0.75, r * 0.016); g.lineCap = 'round';
  for (const s of e.seams) { g.beginPath(); g.moveTo(s[0][0], s[0][1]); for (const p of s) g.lineTo(p[0], p[1]); g.stroke(); }
  const limb = g.createRadialGradient(cx, cy, r * 0.8, cx, cy, r);
  limb.addColorStop(0, 'rgba(20,8,0,0)'); limb.addColorStop(1, 'rgba(20,8,0,.75)');
  g.fillStyle = limb; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#040302'; g.beginPath(); trace(g, e.pupil); g.fill();
  if (lit < 1) { g.fillStyle = `rgba(5,4,3,${1 - lit})`; g.beginPath(); g.arc(cx, cy, r * 1.001, 0, Math.PI * 2); g.fill(); }
  g.globalAlpha = 0.9 * lit; g.fillStyle = '#FFF4E0';
  g.beginPath(); g.ellipse(cx - r * 0.4, cy - r * 0.44, r * 0.13, r * 0.075, -0.62, 0, Math.PI * 2); g.fill();
  g.globalAlpha = 0.22 * lit; g.beginPath(); g.ellipse(cx + r * 0.5, cy + r * 0.5, r * 0.06, r * 0.035, -0.62, 0, Math.PI * 2); g.fill();
  g.restore();
  return e;
}

// ---------------------------------------------------------------- SVG (icons) --------------------------------
// `size` px; `tile` false draws the eye alone (for use on a dark page).
export function markSVG({ size = 1024, tile = true, corner = 0.225 } = {}) {
  const S = size, f = v => v.toFixed(1), d = pts => 'M' + pts.map(p => f(p[0]) + ' ' + f(p[1])).join('L') + 'Z';
  const cx = S / 2, cy = S / 2, r = S * (tile ? 0.255 : 0.4);
  const e = eye({ cx, cy, r, open: 0.2, rot: 0.08 });
  const spots = tile ? rosettes({ seed: 5, cols: 4, rows: 4, size: S }).flatMap(q => q.spots).map((s, k) => `<path d="${d(spotOutline({ ...s, w: s.w * 0.62, a1: s.a1 + 0.12 }, k))}"/>`).join('') : '';
  const blades = e.blades.map((b, k) => `<linearGradient id="b${k}" gradientUnits="userSpaceOnUse" x1="${f(b.from[0])}" y1="${f(b.from[1])}" x2="${f(b.to[0])}" y2="${f(b.to[1])}"><stop offset="0" stop-color="#281000" stop-opacity=".34"/><stop offset=".55" stop-color="#281000" stop-opacity=".06"/><stop offset="1" stop-color="#FFE6B4" stop-opacity=".08"/></linearGradient>`).join('');
  const seams = e.seams.map(s => 'M' + s.map(p => f(p[0]) + ' ' + f(p[1])).join('L')).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">
<defs>
  <radialGradient id="coat" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="#17130F"/><stop offset=".7" stop-color="${COAT}"/><stop offset="1" stop-color="#060504"/></radialGradient>
  <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
    <stop offset=".18" stop-color="#5A442C" stop-opacity="0"/><stop offset=".36" stop-color="#5A442C" stop-opacity=".9"/><stop offset=".52" stop-color="#5A442C" stop-opacity="0"/>
  </linearGradient>
  <radialGradient id="iris" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${f(r)}"><stop offset=".12" stop-color="#FFD996"/><stop offset=".42" stop-color="${AMBER}"/><stop offset=".84" stop-color="#C2650F"/><stop offset="1" stop-color="#6E3507"/></radialGradient>
  <radialGradient id="limb" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${f(r)}"><stop offset=".8" stop-color="#140800" stop-opacity="0"/><stop offset="1" stop-color="#140800" stop-opacity=".75"/></radialGradient>
  ${blades}
  ${tile ? `<clipPath id="body"><rect width="${S}" height="${S}" rx="${f(S * corner)}"/></clipPath>` : ''}
</defs>
<g ${tile ? 'clip-path="url(#body)"' : ''}>
  ${tile ? `<rect width="${S}" height="${S}" fill="url(#coat)"/><rect width="${S}" height="${S}" fill="url(#sheen)"/><g fill="#070605" opacity=".94">${spots}</g>` : ''}
  <circle cx="${cx}" cy="${cy}" r="${f(r * 1.24)}" fill="#050403" stroke="#7A6A58" stroke-opacity=".55" stroke-width="${f(Math.max(1, r * 0.018))}"/>
  <circle cx="${cx}" cy="${cy}" r="${f(r * 1.06)}" fill="none" stroke="#000" stroke-width="${f(r * 0.07)}"/>
  <circle cx="${cx}" cy="${cy}" r="${f(r)}" fill="url(#iris)"/>
  ${e.blades.map((b, k) => `<path d="${d(b.pts)}" fill="url(#b${k})"/>`).join('')}
  <path d="${seams}" fill="none" stroke="#3C1802" stroke-opacity=".85" stroke-width="${f(Math.max(0.75, r * 0.016))}" stroke-linecap="round"/>
  <circle cx="${cx}" cy="${cy}" r="${f(r)}" fill="url(#limb)"/>
  <path d="${d(e.pupil)}" fill="#040302"/>
  <ellipse cx="${f(cx - r * 0.4)}" cy="${f(cy - r * 0.44)}" rx="${f(r * 0.13)}" ry="${f(r * 0.075)}" transform="rotate(-35.5 ${f(cx - r * 0.4)} ${f(cy - r * 0.44)})" fill="#FFF4E0" opacity=".9"/>
  <ellipse cx="${f(cx + r * 0.5)}" cy="${f(cy + r * 0.5)}" rx="${f(r * 0.06)}" ry="${f(r * 0.035)}" transform="rotate(-35.5 ${f(cx + r * 0.5)} ${f(cy + r * 0.5)})" fill="#FFF4E0" opacity=".22"/>
</g>
</svg>`;
}
