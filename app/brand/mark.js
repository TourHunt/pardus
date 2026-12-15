// Pardus mark: a camera tile cut from a black panther's coat. Its rosettes are only visible where a raking
// band of light crosses the tile (the latent image); the lens is the amber eye. One deterministic generator
// feeds the app icon, the in-app mark and the ASCII intro.

export const AMBER = '#F2A23A', AMBER_DEEP = '#9A4F0E', COAT = '#0E0C0B';

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Leopard rosettes: broken rings of 3-6 irregular spots around a slightly darker centre, on a jittered grid.
// Coordinates in a unit square; returns {cx, cy, spots: [{x, y, rx, ry, rot}], r}.
export function rosettes({ seed = 7, cols = 5, rows = 5, size = 1 } = {}) {
  const R = rng(seed), out = [];
  const cw = size / cols, ch = size / rows;
  for (let j = -1; j <= rows; j++) for (let i = -1; i <= cols; i++) {
    const cx = (i + 0.5 + (j % 2 ? 0.5 : 0) + (R() - 0.5) * 0.45) * cw;
    const cy = (j + 0.5 + (R() - 0.5) * 0.45) * ch;
    const r = Math.min(cw, ch) * (0.27 + R() * 0.08);
    // A rosette is a broken ring: 3-5 thick arcs with gaps, each a little off-radius, plus a few loose spots.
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

// SVG of the full mark. `size` in px; `tile` false draws without the rounded body (for use on a dark page).
export function markSVG({ size = 1024, tile = true, corner = 0.225 } = {}) {
  const S = size, rs = rosettes({ seed: 5, cols: 3, rows: 3, size: S });
  const lens = { x: S * 0.5, y: S * 0.53, r: S * 0.255 };
  const f = v => v.toFixed(1);
  // Each rosette segment is a crescent: thick in the middle, tapering to soft points, slightly bowed off its ring.
  const spots = rs.flatMap(r => r.spots).map((s, k) => {
    const N = 14, outer = [], inner = [], bow = ((k * 37) % 11 - 5) / 60;
    for (let i = 0; i <= N; i++) {
      const t = i / N, a = s.a0 + (s.a1 - s.a0) * t, th = Math.pow(Math.sin(Math.PI * t), 0.55) * s.w / 2 + s.w * 0.06;
      const rr = s.r * (1 + bow * Math.sin(Math.PI * t));
      outer.push([s.cx + Math.cos(a) * (rr + th), s.cy + Math.sin(a) * (rr + th)]);
      inner.push([s.cx + Math.cos(a) * (rr - th), s.cy + Math.sin(a) * (rr - th)]);
    }
    const pts = outer.concat(inner.reverse());
    return `<path d="M${pts.map(p => f(p[0]) + ' ' + f(p[1])).join('L')}Z"/>`;
  }).join('');
  const rad = S * corner;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">
<defs>
  <linearGradient id="sweep" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity="0"/>
    <stop offset=".34" stop-color="#fff" stop-opacity="0"/>
    <stop offset=".5" stop-color="#fff" stop-opacity="1"/>
    <stop offset=".66" stop-color="#fff" stop-opacity="0"/>
    <stop offset="1" stop-color="#fff" stop-opacity="0"/>
  </linearGradient>
  <mask id="offlens"><rect width="${S}" height="${S}" fill="#fff"/><circle cx="${lens.x}" cy="${lens.y}" r="${lens.r * 1.2}" fill="#000"/><circle cx="${S * 0.78}" cy="${S * 0.215}" r="${S * 0.085}" fill="#000"/></mask>
  <mask id="lit"><rect width="${S}" height="${S}" fill="url(#sweep)"/></mask>
  <radialGradient id="coat" cx=".3" cy=".22" r="1">
    <stop offset="0" stop-color="#1B1714"/><stop offset=".6" stop-color="${COAT}"/><stop offset="1" stop-color="#070605"/>
  </radialGradient>
  <radialGradient id="iris" cx=".5" cy=".5" r=".5">
    <stop offset="0" stop-color="#FFD58A"/><stop offset=".38" stop-color="${AMBER}"/><stop offset=".82" stop-color="#C46A12"/><stop offset="1" stop-color="${AMBER_DEEP}"/>
  </radialGradient>
  <radialGradient id="glass" cx=".5" cy=".5" r=".5">
    <stop offset=".78" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/>
  </radialGradient>
  ${tile ? `<clipPath id="body"><rect width="${S}" height="${S}" rx="${rad}"/></clipPath>` : ''}
</defs>
<g ${tile ? 'clip-path="url(#body)"' : ''}>
  ${tile ? `<rect width="${S}" height="${S}" fill="url(#coat)"/>` : ''}
  <g mask="url(#offlens)"><g fill="#000" opacity=".62">${spots}</g>
  <g fill="#A07E50" mask="url(#lit)" opacity=".78">${spots}</g></g>
  <circle cx="${lens.x}" cy="${lens.y}" r="${lens.r * 1.08}" fill="none" stroke="#3A322A" stroke-width="${S * 0.012}"/>
  <circle cx="${lens.x}" cy="${lens.y}" r="${lens.r}" fill="#050403"/>
  <circle cx="${lens.x}" cy="${lens.y}" r="${lens.r * 0.78}" fill="url(#iris)"/>
  <circle cx="${lens.x}" cy="${lens.y}" r="${lens.r * 0.78}" fill="url(#glass)"/>
  <circle cx="${lens.x}" cy="${lens.y}" r="${lens.r * 0.3}" fill="#050403"/>
  <ellipse cx="${lens.x - lens.r * 0.27}" cy="${lens.y - lens.r * 0.3}" rx="${lens.r * 0.12}" ry="${lens.r * 0.075}" transform="rotate(-35 ${lens.x - lens.r * 0.27} ${lens.y - lens.r * 0.3})" fill="#FFF4E0" opacity=".9"/>
  <circle cx="${S * 0.78}" cy="${S * 0.215}" r="${S * 0.038}" fill="${AMBER}"/>
</g>
</svg>`;
}
