// Opening. Every launch: amber light comes up in the dark like a darkroom safelight, and the black panther is
// seen against it, turning in from a slight angle as if it had just walked into frame. Then light shows through
// the one rosette on its coat, tracing the P, and the wordmark settles. It covers camera start-up; on leaving,
// the light flares and the layer fades. First launch only: the mark rises
// and a welcome page explains Pardus in three lines, with a plain Continue button.
import { pantherSVG, PANTHER_W, PANTHER_H } from './panther.js';

const FEATURES = [
  ['i-film', 'Real film, from the physics', 'Every stock is modelled from its dyes, grain and curves. It isn’t a filter.'],
  ['i-sliders', 'A darkroom for every photo', 'Edit like a pro, or group photos into a project and give them one look.'],
  ['i-moon', 'Made for the dark', 'Night mode for dim scenes. Night sky for the Moon and the stars.'],
];

export function launch({ firstRun = false, ready = Promise.resolve(), minMs = 1500 } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.className = 'launch' + (reduce ? ' still' : '');
  el.innerHTML = `
    <div class="launch-mark" aria-hidden="true">
      <div class="launch-glow"></div>
      <svg class="launch-cat" viewBox="0 0 ${PANTHER_W} ${PANTHER_H}">${pantherSVG({ rosette: '#FFD089', pClass: 'launch-p' })}</svg>
      <div class="launch-word">${[...'PARDUS'].map((c, i) => `<span style="--i:${i}">${c}</span>`).join('')}</div>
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
      setTimeout(() => el.classList.add('welcoming'), reduce ? 0 : 1300);
      const btn = el.querySelector('.btn-primary');
      btn.addEventListener('click', leave, { once: true });
    } else {
      Promise.all([ready.catch(() => {}), new Promise(r => setTimeout(r, Math.max(0, (reduce ? 0 : minMs) - (performance.now() - t0))))])
        .then(() => setTimeout(leave, 0));
      setTimeout(leave, 4000);                  // never hold the camera hostage
    }
  });
}
