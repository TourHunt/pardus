// Pardus mark: the panther silhouette (app/brand/panther.js, CC0) on an amber tile, with one rosette on its flank
// drawn as a P. Minimal by intent: one shape, one colour, no ornament. Every icon file is generated from here by tools/make-icons.mjs.
import { pantherSVG, PANTHER_W, PANTHER_H } from './panther.js';

export const AMBER = '#F2A23A', INK = '#F4EFE8', COAT = '#0B0A09';

// The panther sits slightly below centre so its visual mass (the body, not the tail) reads as centred.
function placement(S, widthFrac) {
  const w = S * widthFrac, h = w * PANTHER_H / PANTHER_W;
  return { x: (S - w) / 2, y: (S - h) / 2 + S * 0.02, w };
}

// tile: amber square (corner radius as a fraction; iOS masks its own, so icons use 0). tile false: the bare
// silhouette in currentColor, for use on any background.
export function markSVG({ size = 1024, tile = true, corner = 0.225 } = {}) {
  const S = size;
  if (!tile) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PANTHER_W} ${PANTHER_H}" width="${PANTHER_W}" height="${PANTHER_H}">${pantherSVG({ fill: 'currentColor', rosette: 'var(--rosette, #000)' })}</svg>`;
  }
  const p = placement(S, 0.72);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">
<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F5AC48"/><stop offset="1" stop-color="#EC982E"/></linearGradient></defs>
<rect width="${S}" height="${S}" rx="${(S * corner).toFixed(1)}" fill="url(#t)"/>
${pantherSVG({ ...p, fill: COAT, rosette: AMBER })}
</svg>`;
}
