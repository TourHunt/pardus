// The Pardus opening. A black screen with live film grain; a raking band of light crosses a black panther's coat
// and shows the rosettes that were always there; light finds the eye, the amber comes up and the pupil narrows to
// a slit; the wordmark settles and the line appears. "Open camera" dilates the pupil until it becomes the
// viewfinder. First run plays the whole film; later launches play only the eye, which covers camera start-up.
import { paintEye } from './mark.js';
import { makeCoat, fillCoat, drawGrain } from './coat.js';

const BG = '#090807', INK = '244,239,232', SHEEN = '90,68,44';
const TAG = 'see it on film.';
const sm = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const out = x => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

export function playIntro({ short = false, onOpen = () => {}, onDone = () => {} } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.className = 'intro'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Pardus');
  el.innerHTML = '<canvas aria-hidden="true"></canvas><button class="intro-open" type="button" hidden><span class="intro-dot" aria-hidden="true"></span>Open camera</button>';
  document.body.appendChild(el);
  const cv = el.querySelector('canvas'), g = cv.getContext('2d'), openBtn = el.querySelector('.intro-open'), dot = el.querySelector('.intro-dot');

  // timeline (s): grain 0, light sweep 0.4-3.0, eye lit 1.7, pupil narrows 1.9-2.9, word 2.7, line 3.4, button 3.9
  const T = short ? { sweep: -9, eye: -0.2, pupil: 0, word: 9, tag: 9, btn: 9, auto: 0.7 }
                  : { sweep: 0.4, eye: 1.7, pupil: 1.9, word: 2.7, tag: 3.4, btn: 3.9, auto: Infinity };
  let W, H, eyeC, coat, t0 = performance.now(), pressAt = -1, irisAt = -1, done = false, orbit = 0, last = 0;

  function layout() {
    const dpr = Math.min(devicePixelRatio || 1, 3);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = Math.min(W * 0.25, H * 0.14);
    eyeC = { x: W / 2, y: H * (short ? 0.5 : 0.4), r };
    coat = makeCoat(Math.max(220, Math.min(W, H) * 0.62), 5, 4);
  }

  function frame(now) {
    if (done) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    const t = (now - t0) / 1000;
    if (irisAt < 0 && t > T.auto) { irisAt = now; onOpen(); }
    const I = irisAt < 0 ? -1 : (now - irisAt) / 1000;
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.fillStyle = BG; g.fillRect(0, 0, W, H);

    // 1. the coat: fur sheen where the light is, rosettes cut out of it (black on black is invisible in the dark)
    const sweep = (t - T.sweep) / 2.6;                          // band centre runs corner to corner
    const settle = sm((t - T.sweep - 2.0) / 1.0);               // afterwards, a soft pool of light stays round the eye
    const lg = g.createLinearGradient(0, 0, W, H), c = sweep * 1.5 - 0.25;
    for (let k = -2; k <= 2; k += 0.5) { const p = c + k * 0.09; if (p >= 0 && p <= 1) lg.addColorStop(p, `rgba(${SHEEN},${(0.62 * Math.exp(-k * k * 1.4) * (1 - settle)).toFixed(3)})`); }
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    const pool = g.createRadialGradient(eyeC.x, eyeC.y, eyeC.r * 1.2, eyeC.x, eyeC.y, Math.min(W, H) * 0.78);
    pool.addColorStop(0, `rgba(${SHEEN},${(0.3 * (short ? 1 : settle)).toFixed(3)})`); pool.addColorStop(1, `rgba(${SHEEN},0)`);
    g.fillStyle = pool; g.fillRect(0, 0, W, H);
    g.fillStyle = BG;
    fillCoat(g, coat, W, H, coat.size * 0.4, coat.size * 0.3);

    // 2. the eye: amber comes up as the light reaches it, the pupil narrows from wide to a slit
    const lit = sm((t - T.eye) / 0.8), np = out((t - T.pupil) / 1.0);
    let open = 0.95 - 0.75 * np, rot = 0.6 * (1 - np) + 0.08, barrel = sm((t - T.eye + 0.3) / 0.6);
    if (pressAt >= 0) open = Math.max(open, 0.2 + 0.8 * out(((now - pressAt) / 1000) / 0.32));
    // 3. iris out: the pupil keeps dilating past the screen edges and the camera shows through it
    let hole = 0;
    if (I >= 0) { hole = Math.pow(out(I / 0.7), 1.4); open = 1; }
    if (barrel > 0 || lit > 0) paintEye(g, { cx: eyeC.x, cy: eyeC.y, r: eyeC.r, open, rot, lit, barrel });

    // 4. wordmark and line
    const wk = out((t - T.word) / 0.9), fade = pressAt >= 0 ? 1 - sm(((now - pressAt) / 1000) / 0.25) : 1;
    if (wk > 0) {
      const size = Math.min(W * 0.15, 60), y = eyeC.y + eyeC.r * 1.24 + size * 1.25;
      g.save(); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.font = `800 ${size}px "Bricolage Grotesque", system-ui, sans-serif`;
      if ('letterSpacing' in g) g.letterSpacing = `${(0.16 * (1 - wk) - 0.01) * size}px`;
      g.fillStyle = `rgba(${INK},${(wk * fade).toFixed(3)})`; g.fillText('Pardus', W / 2, y + (1 - wk) * 10);
      if ('letterSpacing' in g) g.letterSpacing = '0px';
      const tk = out((t - T.tag) / 0.7);
      g.font = `400 ${Math.round(size * 0.29)}px -apple-system, system-ui, sans-serif`;
      g.fillStyle = `rgba(${INK},${(0.62 * tk * fade).toFixed(3)})`; g.fillText(TAG, W / 2, y + size * 0.62 + (1 - tk) * 6);
      g.restore();
    }

    // 5. grain over everything, like the whole opening is on film
    if (!reduce) drawGrain(g, W, H, short ? 0.05 : 0.07 * sm(t / 0.5) + 0.03);

    if (hole > 0) {
      const R = eyeC.r * 0.62 + (Math.hypot(W, H) - eyeC.r * 0.62) * hole;
      g.save(); g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(eyeC.x, eyeC.y, R, 0, Math.PI * 2); g.fill(); g.restore();
      el.style.opacity = String(1 - sm((I - 0.45) / 0.3));
      if (I > 0.8) finish();
    }

    // 6. the button, with an amber point travelling round its edge
    if (t > T.btn && pressAt < 0) {
      if (openBtn.hidden) { openBtn.hidden = false; openBtn.getBoundingClientRect(); openBtn.classList.add('in'); }
      if (!reduce) orbit = (orbit + dt / 2.4) % 1;
      const b = openBtn.getBoundingClientRect(), w = b.width, h = b.height, rr = h / 2, straight = w - h, per = 2 * straight + Math.PI * h;
      let d = orbit * per, x, y;
      if (d < straight) { x = rr + d; y = 0; }
      else if ((d -= straight) < Math.PI * rr) { const a = -Math.PI / 2 + d / rr; x = w - rr + Math.cos(a) * rr; y = rr + Math.sin(a) * rr; }
      else if ((d -= Math.PI * rr) < straight) { x = w - rr - d; y = h; }
      else { d -= straight; const a = Math.PI / 2 + d / rr; x = rr + Math.cos(a) * rr; y = rr + Math.sin(a) * rr; }
      dot.style.transform = `translate(${x}px,${y}px)`;
    }
  }

  function finish() { if (done) return; done = true; el.remove(); removeEventListener('resize', layout); onDone(); }

  const press = () => {
    const t = (performance.now() - t0) / 1000;
    if (t < T.btn) { t0 = performance.now() - (T.btn + 0.9) * 1000; return; }   // a tap during the film skips to its end
    if (pressAt >= 0) return;
    pressAt = performance.now(); openBtn.classList.remove('in');
    if (reduce) { onOpen(); el.style.transition = 'opacity .2s'; el.style.opacity = '0'; setTimeout(finish, 220); return; }
    setTimeout(() => { irisAt = performance.now(); onOpen(); }, 300);
  };
  el.addEventListener('pointerdown', e => { if (e.target.closest('.intro-open')) return; press(); });
  openBtn.addEventListener('click', press);
  addEventListener('resize', layout);

  // reduced motion: later launches skip straight in; the first run shows the finished frame as a still and waits
  if (reduce && short) { onOpen(); finish(); return; }
  (document.fonts?.load ? document.fonts.load('800 40px "Bricolage Grotesque"').catch(() => {}) : Promise.resolve()).then(() => {
    layout(); t0 = performance.now() - (reduce ? (T.btn + 2) * 1000 : 0); requestAnimationFrame(frame);
  });
}
