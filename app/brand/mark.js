// Pardus mark: a solid P whose counter is the panther's head in profile (app/brand/pmark.js), on an amber tile.
// Minimal by intent: one shape, one colour. Every icon file is generated from here by
// tools/make-icons.mjs.
import { pmarkSVG, PM_BOX } from './pmark.js';

export const AMBER = '#F2A23A', INK = '#F4EFE8', COAT = '#0B0A09';
const B = PM_BOX;

// tile: amber square (corner radius as a fraction; iOS masks its own, so icons use 0). tile false: the bare
// mark in currentColor, for use on any background.
export function markSVG({ size = 1024, tile = true, corner = 0.225 } = {}) {
  const S = size;
  if (!tile) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${B.x} ${B.y} ${B.w} ${B.h}" width="${B.w}" height="${B.h}">${pmarkSVG({ fill: 'currentColor' })}</svg>`;
  const k = S * 0.6 / B.h, x = S / 2 - (B.x + B.w / 2) * k, y = S / 2 - (B.y + B.h / 2) * k;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">
<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F5AC48"/><stop offset="1" stop-color="#EC982E"/></linearGradient></defs>
<rect width="${S}" height="${S}" rx="${(S * corner).toFixed(1)}" fill="url(#t)"/>
<g transform="translate(${x.toFixed(2)},${y.toFixed(2)}) scale(${k.toFixed(5)})">${pmarkSVG({ fill: COAT })}</g>
</svg>`;
}
