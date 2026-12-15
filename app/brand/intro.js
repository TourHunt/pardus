// Opening. Every launch: amber light comes up in the dark like a darkroom safelight, and the black panther is
// seen against it, turning in from a slight angle as if it had just walked into frame. It is the P, and the light
// shows through its counter, which is the panther's head. Then the wordmark settles. It covers camera start-up; on leaving,
// the light flares and the layer fades. First launch only: the mark rises
// and a welcome page explains Pardus in three lines, with a plain Continue button.
import { FIT, pPath, pantherSVG, counterSVG } from './pmark.js';

// The reveal is one SVG rig in the mark's coordinates: amber on black, nothing else. The full walking panther
// is drawn with its head exactly on the P's head-shaped counter, at the same scale, so the head is the shared
// shape of a match cut. The P crossfades into the panther around it (short, as icon morphs on iOS are), while the
// rig makes one glide to centre and levels by 6°. No zoom, no glow, no wipe: in-between frames stay clean.
const STAGE = { w: 3000, h: 1240 };
const K = 1.134;                                             // one scale throughout: the panther ends 230px wide
const START = { ax: 603, ay: 470, rot: 0 };                  // the P's centre
const END = { ax: -91.5, ay: 550, rot: -FIT.rot };           // the panther's centre, level
const T = { fade: [460, 780], move: [700, 1480], total: 1500 };
const inOut = t => (t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2), out = t => 1 - (1 - t) ** 3;
const span = (t, [a, b]) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const lerp = (a, b, t) => a + (b - a) * t;

function rigSVG() {
  return `<svg class="launch-cat" viewBox="${-STAGE.w / 2} ${-STAGE.h / 2} ${STAGE.w} ${STAGE.h}" overflow="visible">
  <defs><mask id="lr-p" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000"><rect width="1000" height="1000" fill="#fff"/>${counterSVG('lr')}</mask></defs>
  <g class="lr-rig"><path class="lr-p" d="${pPath(FIT)}" fill="currentColor" mask="url(#lr-p)"/><g class="lr-b" opacity="0">${pantherSVG('currentColor')}</g></g></svg>`;
}
function pose(el, t) {
  const f = inOut(span(t, T.fade)), m = inOut(span(t, T.move));
  el.querySelector('.lr-p').setAttribute('opacity', (1 - f).toFixed(3));
  el.querySelector('.lr-b').setAttribute('opacity', f.toFixed(3));
  const ax = lerp(START.ax, END.ax, inOut(m)), ay = lerp(START.ay, END.ay, m), rot = lerp(START.rot, END.rot, m);
  el.querySelector('.lr-rig').setAttribute('transform', `scale(${K}) rotate(${rot.toFixed(3)}) translate(${(-ax).toFixed(2)},${(-ay).toFixed(2)})`);
}
function play(el, reduce) {
  if (location.search.includes('launchdebug')) { window.__pose = t => pose(el, t); return pose(el, 0); }   // tools/launch-probe.mjs steps frames
  if (reduce) return pose(el, T.total);
  pose(el, 0);
  const t0 = performance.now();
  const tick = now => { const t = now - t0; pose(el, t); if (t < T.total && el.isConnected) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

const FEATURES = [
  ['i-film', 'Real film, from the physics', 'Every stock is modelled from its dyes, grain and curves. It isn’t a filter.'],
  ['i-sliders', 'A darkroom for every photo', 'Edit like a pro, or group photos into a project and give them one look.'],
  ['i-moon', 'Made for the dark', 'Night mode for dim scenes. Night sky for the Moon and the stars.'],
];

export function launch({ firstRun = false, ready = Promise.resolve(), minMs = 1800 } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.className = 'launch' + (reduce ? ' still' : '');
  el.innerHTML = `
    <div class="launch-mark" aria-hidden="true">
      ${rigSVG()}
      <div class="launch-word">PARDUS</div>
    </div>
    ${firstRun ? `
    <section class="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <h1 id="welcome-title">Welcome to Pardus</h1>
      <ul>${FEATURES.map(([icon, t, d]) => `<li><svg class="i" aria-hidden="true"><use href="#${icon}"/></svg><div><b>${t}</b><span>${d}</span></div></li>`).join('')}</ul>
      <div class="welcome-foot">
        <p>Your photos stay on this iPhone.</p>
        <button class="btn-primary" type="button">Continue</button>
      </div>
    </section>` : ''}`;
  document.body.appendChild(el);
  play(el, reduce);
  requestAnimationFrame(() => el.classList.add('in'));
  const t0 = performance.now();

  return new Promise(resolve => {
    let gone = false;
    const leave = () => {
      if (gone) return; gone = true;
      el.classList.add('out');
      setTimeout(() => { el.remove(); resolve(); }, reduce ? 10 : 460);
    };
    if (firstRun) {
      setTimeout(() => el.classList.add('welcoming'), reduce ? 0 : 1800);
      const btn = el.querySelector('.btn-primary');
      btn.addEventListener('click', leave, { once: true });
    } else {
      Promise.all([ready.catch(() => {}), new Promise(r => setTimeout(r, Math.max(0, (reduce ? 0 : minMs) - (performance.now() - t0))))])
        .then(() => setTimeout(leave, 0));
      setTimeout(leave, 4000);                  // never hold the camera hostage
    }
  });
}
