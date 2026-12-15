// Pardus mark: a solid geometric P whose counter is the panther's head in profile, cut out as negative space.
// The head is the CC0 PhyloPic leopard's own (app/brand/panther.js), tilted 6° so its brow runs level with
// the top of the bowl, and the bowl is sized round it so its walls are near even (tools/head-fit.mjs measures). Its outline is the inside of the bowl, cut square along the stem and across the throat,
// so the counter keeps a P's straight left side and flat floor. 1000 × 1000 box.
import { PANTHER_D, PANTHER_TRANSFORM } from './panther.js';

// head: panther point (1262, 130), just behind the ear, lands at (ax, ay); then rotate and scale about it.
// cut: the counter's straight left side and floor, in mark coords.
export const FIT = { ax: 478, ay: 330, rot: 6, s: 1.1, cutX: 478, cutY: 490, top: 80, bot: 615, right: 907, foot: 860 };
export const pPath = f => { const r = (f.bot - f.top) / 2, cx = f.right - r; return `M300 ${f.top} H${cx} A${r} ${r} 0 0 1 ${cx} ${f.bot} H480 V${f.foot} H300 Z`; };
export const PM_BOX = { x: 300, y: FIT.top, w: FIT.right - 300, h: FIT.foot - FIT.top };

// the full panther, placed so its head is exactly the counter (the launch turns one into the other)
export const pantherT = (f = FIT) => `translate(${f.ax},${f.ay}) rotate(${f.rot}) scale(${f.s}) translate(-1262,-130)`;
export const pantherSVG = (fill, f = FIT) => `<g transform="${pantherT(f)}"><g transform="${PANTHER_TRANSFORM}"><path fill="${fill}" d="${PANTHER_D}"/></g></g>`;
// the head cut out of the P, as mask content (black on the mask's white), clipped to the counter
export const counterSVG = (id, f = FIT) => `<clipPath id="${id}c"><path d="M${f.cutX} 0 H1000 V${f.cutY} H${f.cutX} Z"/></clipPath><g clip-path="url(#${id}c)">${pantherSVG('#000', f)}</g>`;

let uid = 0;
export function pmarkSVG({ fill = 'currentColor', fit = FIT } = {}) {
  const id = 'pm' + (++uid);
  return `<mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000"><rect width="1000" height="1000" fill="#fff"/>${counterSVG(id, fit)}</mask>
<path d="${pPath(fit)}" fill="${fill}" mask="url(#${id}m)"/>`;
}
