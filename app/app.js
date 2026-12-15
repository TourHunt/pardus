// Pardus app controller: camera, film choice, settings, darkroom, roll.
import { build, STOCKS, FORMATS } from './engine/model.js';
import { FilmRenderer } from './engine/gl.js';
import { playIntro } from './brand/intro.js';
import { makeCoat, drawCoat, drawLatent, band } from './brand/coat.js';

const $ = id => document.getElementById(id);
// inside the Pardus iPhone app the page talks to native camera code through this handler; in Safari it is absent
const native = window.webkit?.messageHandlers?.pardus || null;
const nativeCall = msg => native.postMessage(msg);           // resolves with the app's reply, rejects with its error
async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer()); let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const frameWait = () => new Promise(r => requestAnimationFrame(() => r()));

// ---------------------------------------------------------------- state ------------------------------
const DEFAULT = { stock: 'k40', format: null, ev: 0, light: 'auto', grain: 1, halation: 1, lens: 1, age: null, push: 0, facing: 'environment' };
const state = { ...DEFAULT, ...safeJSON(localStorage.getItem('pardus.settings')) };
if (native && state.hq === undefined) state.hq = true;      // in the app, full-resolution capture costs no extra tap
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function save() { localStorage.setItem('pardus.settings', JSON.stringify(state)); }
const stockOf = () => STOCKS.find(s => s.id === state.stock) || STOCKS[0];
const formatId = () => { const st = stockOf(); return st.formats.includes(state.format) ? state.format : st.defaultFormat; };

const GROUPS = [
  ['8mm and cine film', ['k40', 'e100d', 'e160a', 'trix7266', 'plusx7265', 'v50d', 'v200t', 'v500t']],
  ['Colour negative', ['portra400', 'gold200', 'ektar100', 'superia400', 'cinestill800t']],
  ['Slide film', ['k64', 'velvia50', 'provia100f']],
  ['Black and white', ['hp5', 'trix400']],
];
const LIGHTS = [
  ['auto', 'Auto light', 'Colours stay true, as if the film matched the light you shot in.', 'Auto'],
  ['daylight', 'Sunlight', 'Sun and open sky. Tungsten film in a Super 8 camera uses its built-in orange filter here.', 'Sun'],
  ['shade', 'Shade', 'Bluish light from open sky. Film does not correct it, so shade goes cool.', 'Shade'],
  ['tungsten', 'Bulbs', 'Old-style tungsten bulbs. Daylight film turns warm orange under them, exactly as real film did.', 'Bulbs'],
  ['household', 'Warm lamp', 'Dim, very warm room light. Expect strong orange on daylight film.', 'Lamp'],
];
// one plain line per film: when a beginner would reach for it
const BEST_FOR = {
  k40: 'Sunny days, rich reds', e100d: 'Daylight, clean modern colour', e160a: 'Indoors, the 1970s home-movie look',
  trix7266: 'Bold, contrasty black and white', plusx7265: 'Gentle black and white in good light',
  v50d: 'Bright daylight, the finest grain', v200t: 'Indoors and dusk', v500t: 'Night and low light',
  portra400: 'People and skin tones', gold200: 'Warm everyday snapshots', ektar100: 'Landscapes, punchy colour',
  superia400: 'Everyday shots, cool greens', cinestill800t: 'City nights, glowing lights',
  k64: 'Travel in the sun, classic slides', velvia50: 'Landscapes, very saturated colour', provia100f: 'True-to-life colour',
  hp5: 'Black and white in low light', trix400: 'Street photos, gritty black and white',
};
const FORMAT_NOTES = {
  regular8: 'The original home-movie frame: tiny, soft, big grain.',
  super8: 'A frame about 6 mm wide, so grain and glow look big. The classic home-movie look.',
  '16mm': 'Documentary and indie film. Finer than 8mm, still visibly grainy.',
  super16: 'Wide 16mm, the look of many TV shows and indie films.',
  super35: 'Cinema frame. Smooth grain, sharp.',
  '135': 'Standard 35mm still photo. Fine grain.',
  '120': 'Medium format. Very fine grain, very smooth tones.',
};

// ---------------------------------------------------------------- engine -----------------------------
const vf = $('vf');
let vfR = null, exR = null, thumbR = null, P = null, buildKey = '';
try {
  vfR = new FilmRenderer(vf);
  exR = new FilmRenderer(document.createElement('canvas'));
  thumbR = exR;
} catch (e) { showGateMsg('This phone can’t run the film engine', String(e.message || e), null); }
const inputSpace = () => (vfR && vfR.p3 ? 'p3' : 'srgb');
function params(over = {}) {
  return build({ stock: state.stock, format: formatId(), ev: state.ev, light: state.light, grain: state.grain, halation: state.halation, lens: state.lens, age: state.age, push: state.push, inputSpace: inputSpace(), ...over });
}
function rebuild() {
  const key = JSON.stringify([state.stock, formatId(), state.ev, state.light, state.grain, state.halation, state.lens, state.age, state.push, inputSpace()]);
  if (key !== buildKey) { P = params(); buildKey = key; }
  return P;
}

// ---------------------------------------------------------------- camera -----------------------------
const video = document.createElement('video');
video.playsInline = true; video.muted = true; video.setAttribute('playsinline', '');
let stream = null, imageCapture = null, live = false, paused = false, frameN = 1, lastFrame = 0;

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { showGateMsg('No camera access here', 'Open Pardus from its Home Screen icon or in Safari over HTTPS.', null); return; }
  try {
    stopCamera();
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: state.facing, width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30 } } });
    video.srcObject = stream; await video.play();
    const track = stream.getVideoTracks()[0];
    imageCapture = 'ImageCapture' in window ? new ImageCapture(track) : null;
    live = true; hideGateMsg();
    vf.style.transform = state.facing === 'user' ? 'scaleX(-1)' : '';
    setupZoom(track);
  } catch (e) {
    live = false;
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    showGateMsg(denied ? 'Camera access is off' : 'Camera didn’t start', denied ? 'Allow camera access for this site in Settings › Safari › Camera, then try again.' : 'Another app may be using it. Close it and try again.', 'Try again');
  }
}
// zoom buttons, only where the browser exposes camera zoom (otherwise they stay hidden rather than pretend)
function setupZoom(track) {
  const box = $('zooms'), cap = track.getCapabilities?.().zoom;
  box.innerHTML = ''; box.hidden = true;
  if (!cap || !(cap.max > cap.min)) return;
  const steps = [cap.min < 0.9 ? cap.min : null, 1, cap.max >= 2 ? 2 : null, cap.max >= 5 ? 5 : null].filter(v => v != null && v >= cap.min && v <= cap.max);
  if (steps.length < 2) return;
  const cur = track.getSettings?.().zoom ?? 1;
  for (const z of steps) {
    const b = document.createElement('button'); b.textContent = (z < 1 ? String(+z.toFixed(1)).replace(/^0/, '') : z) + (Math.abs(z - cur) < 0.05 ? '×' : '');
    b.setAttribute('aria-label', `${z}× zoom`); b.setAttribute('aria-pressed', String(Math.abs(z - cur) < 0.05));
    b.addEventListener('click', async () => {
      try { await track.applyConstraints({ advanced: [{ zoom: z }] }); } catch { return; }
      box.querySelectorAll('button').forEach((x, i) => { const on = x === b; x.setAttribute('aria-pressed', String(on)); x.textContent = (steps[i] < 1 ? String(+steps[i].toFixed(1)).replace(/^0/, '') : steps[i]) + (on ? '×' : ''); });
    });
    box.appendChild(b);
  }
  box.hidden = false;
}
function stopCamera() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; live = false; }

function showGateMsg(title, text, action) {
  $('gate-title').textContent = title; $('gate-text').textContent = text;
  $('btn-start').hidden = !action; if (action) $('btn-start').textContent = action;
  $('gate-msg').hidden = false;
}
function hideGateMsg() { $('gate-msg').hidden = true; }
$('btn-start').addEventListener('click', startCamera);

function previewSize() {
  const g = $('gate'), dpr = Math.min(devicePixelRatio || 1, 2);
  return Math.max(320, Math.round(Math.max(g.clientWidth, g.clientHeight) * dpr));
}
function updateGateShape() {
  if (!vfR || !video.videoWidth) return;
  vfR.srcW = video.videoWidth; vfR.srcH = video.videoHeight;
  const fr = vfR.frame(rebuild(), 100), ar = fr.W / fr.H;
  if (Math.abs(ar - gateAR) > 1e-3) { gateAR = ar; fitGate(); }
}
// contain-fit the gate in the stage at the film frame's exact aspect (CSS aspect-ratio + max-* distorts it)
let gateAR = 0.734;
function fitGate() {
  const g = $('gate'), st = g.parentElement, cw = st.clientWidth - 24, ch = st.clientHeight;
  if (cw <= 0 || ch <= 0) return;
  let w = cw, h = w / gateAR; if (h > ch) { h = ch; w = h * gateAR; }
  g.style.width = Math.round(w) + 'px'; g.style.height = Math.round(h) + 'px';
}
fitGate();

function loop(now) {
  requestAnimationFrame(loop);
  if (!vfR || !live || paused || video.readyState < 2) return;
  if (now - lastFrame < 31) return;           // ~30 fps
  lastFrame = now;
  const p = rebuild();
  vfR.setSource(video);
  updateGateShape();
  vfR.render(p, { outW: previewSize(), seed: (frameN++ % 4093) + 1 });
}
requestAnimationFrame(loop);

// ---------------------------------------------------------------- labels -----------------------------
function refreshLabels() {
  const st = stockOf(), f = FORMATS[formatId()];
  $('pill-stock').textContent = st.name; $('pill-format').textContent = f.name;
  $('chip-hq').setAttribute('aria-pressed', String(!!state.hq));
  $('chip-ev-v').textContent = evText(state.ev);
  $('chip-light-v').textContent = LIGHTS.find(l => l[0] === state.light)[1];
  $('meta-l').textContent = `ISO ${state.push ? Math.round(st.iso * 2 ** state.push) : st.iso} · ${st.bw ? 'black & white' : st.kind === 'reversal' ? 'slide film' : 'negative film'}`;
  $('meta-r').textContent = st.bw ? '' : st.balance < 4500 ? 'made for indoor light' : 'made for daylight';
  document.querySelectorAll('#stock-list .stock').forEach(b => b.setAttribute('aria-checked', String(b.dataset.id === state.stock)));
}
function evHint(v) {
  if (Math.abs(v) < 0.05) return 'Brightness as metered.';
  const stops = Math.abs(v), f = 2 ** stops;
  return `Brightness ${evText(v)} stop${stops === 1 ? '' : 's'}: the film gets ${v > 0 ? `${+f.toFixed(1)}× the light` : `${Math.round(100 / f)}% of the light`}.`;
}
const evText = v => (Math.abs(v) < 0.05 ? '±0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1));

let hintTimer = 0;
function hint(text, ms = 3800) { $('hint').textContent = text; clearTimeout(hintTimer); hintTimer = setTimeout(() => ($('hint').textContent = ''), ms); }
function toast(text, ms = 2400) { const t = $('toast'); t.textContent = text; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), ms); }

// ---------------------------------------------------------------- chips + dial -------------------------
// light and frame size are choices with explanations, so the chips open Settings at that row (never cycle silently)
function showSetting(name) {
  showSheet('sheet-adjust');
  const row = $('adjust-body').querySelector(`[data-set="${name}"]`)?.closest('.set');
  if (row) { row.scrollIntoView({ block: 'start' }); row.animate([{ boxShadow: '0 0 0 2px var(--amber)' }, { boxShadow: '0 0 0 2px transparent' }], { duration: 1200, easing: 'ease-out' }); }
}
$('chip-light').addEventListener('click', () => showSetting('light'));
// Full quality: the shutter hands off to the iPhone's own camera (full resolution, its processing), then Pardus develops
// that photo. Off: instant capture from the live preview. Safari only opens the camera from a direct tap, so the
// shutter's click handler opens it synchronously.
$('chip-hq').addEventListener('click', () => {
  state.hq = !state.hq; save(); refreshLabels();
  hint(state.hq
    ? (native ? 'Full quality on: each photo is a full 24-megapixel shot from the camera, developed on your film.' : 'Full quality on: the shutter opens the iPhone camera for a full-resolution photo, then Pardus develops it.')
    : 'Full quality off: photos come instantly from the live preview, at lower resolution.', 5000);
});

const dial = $('dial'), dialCanvas = dial.querySelector('canvas'), coat = makeCoat(192, 9, 3);
const PX_PER_STOP = 64;
function drawDial() {
  const w = dial.clientWidth, h = dial.clientHeight; if (!w) return;
  const off = state.ev * PX_PER_STOP;
  // the coat slides with the dial; light falls on the fur under the index mark
  drawCoat(dialCanvas, coat, { offset: off, ghost: 0.06, light: g => band(g, 0, 0, w, 0, 0.5, 0.1, 0.7) });
  const g = dialCanvas.getContext('2d');
  // the coat lives in the tick band; numbers sit on clean ground above it
  g.save(); g.globalCompositeOperation = 'destination-out';
  const fade = g.createLinearGradient(0, 0, 0, 34); fade.addColorStop(0, '#000'); fade.addColorStop(0.8, '#000'); fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fade; g.fillRect(0, 0, w, 34); g.restore();
  g.font = '500 11px ui-monospace, Menlo, monospace'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  for (let s = -3; s <= 3 + 1e-6; s += 1 / 3) {
    const x = w / 2 + (s - state.ev) * PX_PER_STOP; if (x < -10 || x > w + 10) continue;
    const major = Math.abs(s - Math.round(s)) < 1e-6;
    g.fillStyle = major ? 'rgba(244,239,232,.85)' : 'rgba(244,239,232,.35)';
    g.fillRect(Math.round(x) - 0.5, h - (major ? 22 : 16), 1, major ? 12 : 6);
    const r = Math.round(s);
    if (major) g.fillText(r === 0 ? '0' : (r > 0 ? '+' : '−') + Math.abs(r), x, h - 30);
  }
}
$('chip-ev').addEventListener('click', () => {
  const open = !dial.classList.contains('open');
  dial.classList.toggle('open', open); $('chip-ev').setAttribute('aria-expanded', String(open)); fitGate();
  if (open) { drawDial(); hint('Brightness: drag to give the film more or less light. Slide film loses bright areas quickly.'); }
});
let drag = null;
dial.addEventListener('pointerdown', e => { drag = { x: e.clientX, ev: state.ev }; dial.setPointerCapture(e.pointerId); });
dial.addEventListener('pointermove', e => {
  if (!drag) return;
  const v = Math.max(-3, Math.min(3, drag.ev - (e.clientX - drag.x) / PX_PER_STOP));
  const snapped = Math.round(v * 3) / 3;
  if (snapped !== state.ev) { state.ev = snapped; refreshLabels(); dial.setAttribute('aria-valuenow', String(snapped)); hint(evHint(snapped), 2500); }
  drawDial();
});
dial.addEventListener('pointerup', () => { drag = null; save(); });
dial.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { state.ev = Math.max(-3, Math.min(3, state.ev + (e.key === 'ArrowRight' ? 1 / 3 : -1 / 3))); refreshLabels(); drawDial(); save(); } });

// ---------------------------------------------------------------- sheets -----------------------------
let openSheet = null;
function showSheet(id) {
  closeSheet(); openSheet = $(id); openSheet.classList.remove('full'); openSheet.classList.add('on');
  $('scrim').classList.toggle('clear', openSheet.classList.contains('detent')); $('scrim').classList.add('on');
  if (id === 'sheet-stock') { thumbsLive(); hint(''); liftGate(true); }
  if (id === 'sheet-adjust') renderAdjust();
}
function closeSheet() { if (!openSheet) return; openSheet.classList.remove('on'); $('scrim').classList.remove('on'); openSheet = null; liftGate(false); }
// with the film list at half height, the frame lifts (and shrinks if needed) into the space above it, still live
function liftGate(on) {
  const g = $('gate');
  if (!on) { g.style.transform = ''; return; }
  const st = g.parentElement.getBoundingClientRect(), top = st.top + 8, bottom = innerHeight * 0.48 - 10;
  const s = Math.min(1, (bottom - top) / g.offsetHeight), cy = (top + bottom) / 2 - (st.top + st.height / 2);
  g.style.transform = `translate(-50%, -50%) translateY(${cy.toFixed(1)}px) scale(${s.toFixed(3)})`;
}
$('scrim').addEventListener('click', closeSheet);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeSheet));
// drag the header: down dismisses (or drops a full detent sheet back to half), up expands a half sheet
document.querySelectorAll('.sheet').forEach(sh => {
  let y0 = null, dy = 0;
  const head = sh.querySelector('header'), grab = sh.querySelector('.grab');
  const start = e => { if (sh.querySelector('.body').scrollTop > 0 && e.currentTarget !== grab) return; y0 = e.touches[0].clientY; dy = 0; };
  head.addEventListener('touchstart', start, { passive: true }); grab.addEventListener('touchstart', start, { passive: true });
  sh.addEventListener('touchmove', e => { if (y0 == null) return; dy = e.touches[0].clientY - y0; sh.style.transition = 'none'; sh.style.transform = `translateY(${Math.max(0, dy)}px)`; }, { passive: true });
  sh.addEventListener('touchend', () => {
    if (y0 == null) return; y0 = null; sh.style.transition = ''; sh.style.transform = '';
    if (sh.classList.contains('detent')) {
      if (dy < -40) return sh.classList.add('full');
      if (dy > 80 && sh.classList.contains('full')) return sh.classList.remove('full');
    }
    if (dy > 110) closeSheet();
  });
  if (sh.classList.contains('detent')) grab.addEventListener('click', () => sh.classList.toggle('full'));
});
$('btn-stock').addEventListener('click', () => showSheet('sheet-stock'));
$('btn-adjust').addEventListener('click', () => showSheet('sheet-adjust'));

// stock list
(function buildStockList() {
  const list = $('stock-list');
  for (const [title, ids] of GROUPS) {
    const h = document.createElement('div'); h.className = 'group-title'; h.textContent = title; list.appendChild(h);
    const box = document.createElement('div'); box.className = 'stocks'; box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', title);
    for (const id of ids) {
      const st = STOCKS.find(s => s.id === id);
      const b = document.createElement('button'); b.className = 'stock'; b.dataset.id = id; b.setAttribute('role', 'radio');
      b.innerHTML = `<canvas width="184" height="128" aria-hidden="true"></canvas><div><div class="name">${st.name}</div><div class="meta">${BEST_FOR[id] || ''}</div><div class="blurb">ISO ${st.iso} ${st.bw ? 'black and white' : st.kind === 'reversal' ? 'slide' : 'negative'} film. ${st.blurb}</div></div><svg class="i check"><use href="#i-check"/></svg>`;
      // choosing a film tries it on the live viewfinder above; Done (or a swipe) puts the list away
      b.addEventListener('click', () => {
        state.stock = id; if (!st.formats.includes(state.format)) state.format = null; state.age = null;
        save(); refreshLabels();
      });
      box.appendChild(b);
    }
    list.appendChild(box);
  }
})();

// live thumbnails: the current scene developed on every stock
let thumbJob = 0;
async function stockThumbSource() {
  if (live && video.readyState >= 2) return createImageBitmap(video, { resizeWidth: 360, resizeQuality: 'medium' });
  if (dr.small) return dr.small;
  return null;
}
// while the film list is open, the visible thumbnails keep re-developing the live scene (about once a second)
async function thumbsLive() {
  const job = ++thumbJob, sheet = $('sheet-stock');
  let first = true;
  while (job === thumbJob && sheet.classList.contains('on')) {
    await renderStockThumbs(job, !first); first = false;
    await sleep(900);
  }
}
async function renderStockThumbs(job = ++thumbJob, visibleOnly = false) {
  const src = await stockThumbSource(); if (!src || !thumbR) return;
  thumbR.setSource(src);
  const body = $('stock-list').getBoundingClientRect();
  for (const b of document.querySelectorAll('#stock-list .stock')) {
    if (job !== thumbJob) return;
    if (visibleOnly) { const r = b.getBoundingClientRect(); if (r.bottom < body.top || r.top > body.bottom) continue; }
    const st = STOCKS.find(s => s.id === b.dataset.id);
    const fmt = st.formats.includes(formatId()) ? formatId() : st.defaultFormat;
    drawThumb(b.querySelector('canvas'), params({ stock: st.id, format: fmt, age: null }), 184 / 128);
    await frameWait();
  }
}
function drawThumb(canvas, p, aspect) {
  // render the frame, cover-crop into the thumbnail canvas
  let img = null;
  thumbR.render(p, { outW: 240, seed: 3, tile: 4096, onTile: t => { img = t; } });
  if (!img) return;
  const id = new ImageData(img.w, img.h);
  for (let y = 0; y < img.h; y++) id.data.set(img.pixels.subarray((img.h - 1 - y) * img.w * 4, (img.h - y) * img.w * 4), y * img.w * 4);
  const oc = new OffscreenCanvas(img.w, img.h); oc.getContext('2d').putImageData(id, 0, 0);
  const g = canvas.getContext('2d'), cw = canvas.width, chh = canvas.height;
  const s = Math.max(cw / img.w, chh / img.h), w = img.w * s, h = img.h * s;
  g.drawImage(oc, (cw - w) / 2, (chh - h) / 2, w, h);
  void aspect;
}

// settings sheet
function renderAdjust() {
  const st = stockOf(), body = $('adjust-body');
  const seg = (name, options, cur) => `<div class="seg" role="group" aria-label="${name}">${options.map(([v, l]) => `<button data-set="${name}" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${l}</button>`).join('')}</div>`;
  const slider = (name, min, max, step, val, fmt) => `<input type="range" data-range="${name}" min="${min}" max="${max}" step="${step}" value="${val}" style="--p:${((val - min) / (max - min) * 100).toFixed(1)}%" aria-label="${name}"><span hidden data-fmt="${fmt}"></span>`;
  const age = state.age ?? st.defaultAge ?? 0;
  body.innerHTML = `
    <div class="set"><div class="row"><span class="label">Frame size<span class="term">format</span></span></div>
      <p>${FORMAT_NOTES[formatId()]}</p>${seg('format', st.formats.map(f => [f, FORMATS[f].name]), formatId())}</div>
    <div class="set"><div class="row"><span class="label">Brightness<span class="term">exposure, EV</span></span><span class="val" id="v-ev">${evText(state.ev)}</span></div>
      <p>How much light reaches the film. Slide film loses bright areas quickly; negative film forgives a lot.</p>${slider('ev', -3, 3, 1 / 3, state.ev)}</div>
    <div class="set"><div class="row"><span class="label">Light<span class="term">scene colour temperature</span></span></div>
      <p>${LIGHTS.find(l => l[0] === state.light)[2]}</p>${seg('light', LIGHTS.map(l => [l[0], l[3]]), state.light)}</div>
    <div class="set"><div class="row"><span class="label">Development<span class="term">push / pull</span></span><span class="val" id="v-push">${state.push > 0 ? '+' : state.push < 0 ? '−' : '±'}${Math.abs(state.push)}</span></div>
      <p>Pushing develops longer so the film acts faster: brighter in the dark, with more contrast and grain.</p>${seg('push', [[-1, 'Pull 1'], [0, 'Normal'], [1, 'Push 1'], [2, 'Push 2']], state.push)}</div>
    <div class="set"><div class="row"><span class="label">Grain</span><span class="val" id="v-grain">${state.grain.toFixed(1)}×</span></div>
      <p>1× is this film’s real measured grain at this frame size.</p>${slider('grain', 0, 2, 0.1, state.grain)}</div>
    <div class="set"><div class="row"><span class="label">Glow<span class="term">halation</span></span><span class="val" id="v-halation">${state.halation.toFixed(1)}×</span></div>
      <p>Light bouncing off the back of the film, a red glow around bright lights. 1× is real for this film.</p>${slider('halation', 0, 3, 0.1, state.halation)}</div>
    <div class="set"><div class="row"><span class="label">Lens character</span><span class="val" id="v-lens">${state.lens.toFixed(1)}×</span></div>
      <p>The softness, dark corners and colour fringes of the cameras this format was shot on.</p>${slider('lens', 0, 2, 0.1, state.lens)}</div>
    <div class="set"><div class="row"><span class="label">Age</span><span class="val" id="v-age">${age ? `${age} decade${age === 1 ? '' : 's'}` : 'New'}</span></div>
      <p>How long the developed film has sat in a box. Each film’s dyes fade in their own way.</p>${slider('age', 0, 6, 0.5, age)}</div>
    <button class="wide-btn" id="btn-reset">Reset this film</button>`;
  body.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.set, v = b.dataset.v; state[k] = k === 'push' ? +v : v; save(); refreshLabels(); renderAdjust();
  }));
  body.querySelectorAll('[data-range]').forEach(r => r.addEventListener('input', () => {
    const k = r.dataset.range, v = +r.value; state[k] = v; save(); refreshLabels();
    r.style.setProperty('--p', ((v - r.min) / (r.max - r.min) * 100).toFixed(1) + '%');
    const out = $('v-' + k); if (out) out.textContent = k === 'ev' ? evText(v) : k === 'age' ? (v ? `${v} decade${v === 1 ? '' : 's'}` : 'New') : v.toFixed(1) + '×';
  }));
  $('btn-reset').addEventListener('click', () => { Object.assign(state, { format: null, ev: 0, light: 'auto', grain: 1, halation: 1, lens: 1, age: null, push: 0 }); save(); refreshLabels(); renderAdjust(); });
}

// ---------------------------------------------------------------- capture + develop ---------------------
$('shutter').addEventListener('click', shoot);
async function shoot() {
  if (state.hq && !native) { $('file-snap').click(); return; }
  if (!live || $('shutter').getAttribute('aria-busy') === 'true') return;
  if (native && state.hq && state.facing === 'environment') return shootNative();
  $('shutter').setAttribute('aria-busy', 'true');
  const fl = $('flash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on');
  let bmp = null;
  try { if (imageCapture?.takePhoto) bmp = await createImageBitmap(await imageCapture.takePhoto()); } catch { bmp = null; }
  if (!bmp) bmp = await createImageBitmap(video);
  await develop(bmp, rebuild());
  $('shutter').setAttribute('aria-busy', 'false');
}
// in the app: the preview hands the camera to native code for one full-resolution still, then takes it back
async function shootNative() {
  const p = rebuild();
  $('shutter').setAttribute('aria-busy', 'true');
  const fl = $('flash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on');
  stopCamera();
  try {
    const r = await nativeCall({ cmd: 'capture' });
    const bmp = await createImageBitmap(await (await fetch(r.url)).blob());
    await develop(bmp, p);
  } catch (e) { toast(String(e?.message || e || 'The photo couldn’t be taken.')); }
  finally { $('shutter').setAttribute('aria-busy', 'false'); startCamera(); }
}
$('file-snap').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await develop(await createImageBitmap(f), rebuild()); } catch { toast('That photo couldn’t be opened.'); } });

let lastShot = null;
// the viewer is shared by the camera, the darkroom and the roll; its buttons say what they do from each place
function viewerFor(from) {
  $('dev-close').textContent = from === 'camera' ? 'Keep shooting' : 'Done';
  $('dev-del').hidden = from !== 'roll';
}
async function develop(bmp, p) {
  const dev = $('develop'), img = $('dev-img'), grain = $('dev-grain');
  viewerFor(screen ? 'darkroom' : 'camera');
  paused = true; dev.classList.add('on'); $('dev-status').textContent = 'Developing…';
  img.style.opacity = '0'; img.removeAttribute('src'); grain.style.opacity = '1';
  // the latent image: the shot forming in the tray under amber safelight while the film is processed
  const box = dev.querySelector('.frame'), fr0 = exR.frame(p, 1000, true);
  exR.srcW = bmp.width; exR.srcH = bmp.height;
  const fr = exR.frame(p, 1000, true), bw = box.clientWidth, bh = box.clientHeight;
  const sc = Math.min(bw / fr.W, bh / fr.H), w = Math.round(fr.W * sc), h = Math.round(fr.H * sc);
  const cropC = new OffscreenCanvas(240, Math.round(240 * fr.H / fr.W));
  cropC.getContext('2d').drawImage(bmp, fr.crop[0] * bmp.width, fr.crop[1] * bmp.height, fr.crop[2] * bmp.width, fr.crop[3] * bmp.height, 0, 0, cropC.width, cropC.height);
  grain.style.width = w + 'px'; grain.style.height = h + 'px';
  let latent = true; const lt0 = performance.now();
  (async () => { while (latent) { drawLatent(grain, cropC, { k: 1 - Math.exp(-(performance.now() - lt0) / 1400), w, h }); await sleep(70); } })();
  void fr0;
  await frameWait(); await sleep(60);
  let blob;
  try { blob = await renderFull(bmp, p); }
  catch (e) { latent = false; $('dev-status').textContent = 'The film couldn’t be developed. Try a smaller photo.'; return; }
  const url = URL.createObjectURL(blob);
  img.src = url; img.hidden = false; await img.decode().catch(() => {});
  latent = false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { img.style.opacity = '1'; grain.style.opacity = '0'; }
  else {
    img.animate([{ opacity: 0, filter: 'brightness(.15) contrast(1.4)' }, { opacity: 1, filter: 'brightness(1) contrast(1)' }], { duration: 1100, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'forwards' });
    grain.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: 'ease-out', fill: 'forwards' });
  }
  const st = p.stock, f = p.format;
  $('dev-status').textContent = `${st.name} · ${f.name}`;
  lastShot = { blob, url, name: `Pardus ${st.name} ${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg` };
  await rollAdd(lastShot.blob, st.name, f.name);
}
$('dev-close').addEventListener('click', () => { $('develop').classList.remove('on'); paused = !!screen; });
$('dev-save').addEventListener('click', () => {
  if (!lastShot) return;
  if (!native && !localStorage.getItem('pardus.saveTip')) { localStorage.setItem('pardus.saveTip', '1'); toast('Choose “Save Image” to put it in Photos.', 3600); }
  shareBlob(lastShot.blob, lastShot.name);
});
$('dev-del').addEventListener('click', async () => {
  if (lastShot?.id == null) return;
  await rollTx('readwrite', s => s.delete(lastShot.id)); lastShot = null;
  $('develop').classList.remove('on'); refreshRollThumb(); showRoll();
});

async function renderFull(bmp, p, maxLong = 4096) {
  exR.setSource(bmp, { mipmap: false });
  const fr0 = exR.frame(p, 1000, true);
  const longSrc = Math.max(fr0.crop[2] * bmp.width, fr0.crop[3] * bmp.height);
  const outLong = Math.min(maxLong, exR.maxTex, Math.round(longSrc));
  let out = null, g = null;
  const seed = 1 + Math.floor(Math.random() * 4000);
  exR.render(p, { outW: outLong, seed, tile: 1024, onTile: t => {
    if (!out) { out = document.createElement('canvas'); out.width = t.W; out.height = t.H; g = out.getContext('2d', { colorSpace: exR.p3 ? 'display-p3' : 'srgb' }); }
    const id = new ImageData(t.w, t.h, exR.p3 ? { colorSpace: 'display-p3' } : undefined);
    for (let y = 0; y < t.h; y++) id.data.set(t.pixels.subarray((t.h - 1 - y) * t.w * 4, (t.h - y) * t.w * 4), y * t.w * 4);
    g.putImageData(id, t.x, t.y);
  } });
  return new Promise((res, rej) => out.toBlob(b => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.94));
}

async function shareBlob(blob, name) {
  if (native) {
    try { await nativeCall({ cmd: 'save', data: await blobToBase64(blob) }); toast('Saved to Photos'); }
    catch (e) { toast(String(e?.message || e)); }
    return;
  }
  const file = new File([blob], name, { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  toast('Saved to Downloads');
}

// ---------------------------------------------------------------- roll (IndexedDB) ----------------------
const dbp = new Promise((res, rej) => { const r = indexedDB.open('pardus', 1); r.onupgradeneeded = () => r.result.createObjectStore('roll', { keyPath: 'id', autoIncrement: true }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function rollTx(mode, fn) { const db = await dbp; return new Promise((res, rej) => { const tx = db.transaction('roll', mode); const out = fn(tx.objectStore('roll')); tx.oncomplete = () => res(out?.result ?? out); tx.onerror = () => rej(tx.error); }); }
async function rollAdd(blob, stock, format) { await rollTx('readwrite', s => s.add({ ts: Date.now(), stock, format, blob })); refreshRollThumb(); }
async function rollAll() { return rollTx('readonly', s => s.getAll()); }
async function refreshRollThumb() {
  const all = await rollAll().catch(() => []); const last = all[all.length - 1];
  const b = $('btn-roll');
  if (!last) { b.innerHTML = '<svg class="i"><use href="#i-photos"/></svg>'; return; }
  b.innerHTML = ''; const im = new Image(); im.alt = ''; im.src = URL.createObjectURL(last.blob); b.appendChild(im);
}
async function showRoll() {
  const all = (await rollAll().catch(() => [])).reverse(), grid = $('roll-grid'); grid.innerHTML = '';
  if (!all.length) grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><h2>No photos yet</h2><p>Developed photos stay here on your phone until you save them to Photos.</p></div>';
  for (const r of all) {
    const b = document.createElement('button'); b.setAttribute('aria-label', `${r.stock}, ${new Date(r.ts).toLocaleString()}`);
    const im = new Image(); im.src = URL.createObjectURL(r.blob); im.alt = ''; b.appendChild(im);
    b.addEventListener('click', () => {
      lastShot = { id: r.id, blob: r.blob, name: `Pardus ${r.stock} ${r.ts}.jpg` }; viewerFor('roll');
      const img = $('dev-img'); img.src = im.src; img.hidden = false; img.style.opacity = '1'; img.getAnimations().forEach(a => a.cancel());
      $('dev-grain').style.opacity = '0'; $('dev-status').textContent = `${r.stock} · ${r.format}`; $('develop').classList.add('on'); paused = true;
    });
    grid.appendChild(b);
  }
  if (screen?.id !== 'screen-roll') showScreen('screen-roll');
}
$('btn-roll').addEventListener('click', showRoll);

// ---------------------------------------------------------------- screens + modes ---------------------
let screen = null;
function showScreen(id) { screen = $(id); screen.classList.add('on'); paused = true; setMode(id === 'screen-darkroom' ? 'darkroom' : id === 'screen-night' ? 'night' : 'film'); }
function closeScreen() { if (!screen) return; screen.classList.remove('on'); screen = null; paused = false; setMode('film'); if (!live && !document.hidden) startCamera(); }
document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', closeScreen));
// iOS edge-swipe back: drag from the left edge, the screen follows the finger, past 35% or a quick flick goes back
document.querySelectorAll('.screen').forEach(sc => {
  let x0 = null, t0 = 0, dx = 0;
  sc.addEventListener('touchstart', e => { const t = e.touches[0]; if (t.clientX > 20) return; x0 = t.clientX; t0 = performance.now(); dx = 0; sc.style.transition = 'none'; }, { passive: true });
  sc.addEventListener('touchmove', e => { if (x0 == null) return; dx = Math.max(0, e.touches[0].clientX - x0); sc.style.transform = `translateX(${dx}px)`; }, { passive: true });
  sc.addEventListener('touchend', () => {
    if (x0 == null) return; x0 = null; sc.style.transition = ''; sc.style.transform = '';
    const v = dx / Math.max(1, performance.now() - t0);
    if (dx > innerWidth * 0.35 || (v > 0.5 && dx > 40)) closeScreen();
  });
});
function setMode(m) {
  document.querySelectorAll('.mode').forEach(b => { if (b.dataset.mode === m) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $('btn-night').setAttribute('aria-pressed', String(m === 'night'));
}
// swipe across the viewfinder to move along the mode row: right → Darkroom, left → Night sky
(() => {
  const st = document.querySelector('.stage'); let p = null;
  st.addEventListener('pointerdown', e => { p = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  st.addEventListener('pointerup', e => {
    if (!p || screen || openSheet) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    showScreen(dx > 0 ? 'screen-darkroom' : 'screen-night');
  });
})();
document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => {
  const m = b.dataset.mode; if (m === 'film') closeScreen(); else showScreen(m === 'darkroom' ? 'screen-darkroom' : 'screen-night');
}));
$('btn-night').addEventListener('click', () => showScreen('screen-night'));

// ---------------------------------------------------------------- darkroom -----------------------------
const dr = { src: null, small: null, R: null, file: null };
$('dr-pick').addEventListener('click', () => $('file-pick').click());
$('dr-pick2').addEventListener('click', () => $('file-pick').click());
$('file-pick').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadDarkroom(f); });
async function loadDarkroom(blob) {
  try { dr.src = await createImageBitmap(blob); } catch { toast('That photo couldn’t be opened.'); return; }
  dr.small = await createImageBitmap(dr.src, { resizeWidth: 360, resizeQuality: 'medium' });
  $('dr-empty').hidden = true; $('dr-canvas').hidden = false; $('dr-tools').hidden = false; $('dr-pick').hidden = false;
  if (!dr.R) dr.R = new FilmRenderer($('dr-canvas'));
  drRender(); drStrip();
}
function drRender() {
  if (!dr.src) return;
  const p = rebuild(); dr.R.setSource(dr.src);
  const box = $('dr-photo'), dpr = Math.min(devicePixelRatio || 1, 2);
  dr.R.render(p, { outW: Math.round(Math.max(box.clientWidth, box.clientHeight) * dpr), seed: 5 });
  const c = $('dr-canvas'), fr = dr.R.frame(p, 100), sc = Math.min((box.clientWidth - 24) / fr.W, (box.clientHeight - 16) / fr.H);
  c.style.width = Math.round(fr.W * sc) + 'px'; c.style.height = Math.round(fr.H * sc) + 'px';
  // the original, cropped the same way, for hold-to-compare
  const o = $('dr-orig');
  o.width = Math.round(fr.W * sc * dpr); o.height = Math.round(fr.H * sc * dpr); o.style.width = c.style.width; o.style.height = c.style.height;
  o.getContext('2d').drawImage(dr.src, fr.crop[0] * dr.src.width, fr.crop[1] * dr.src.height, fr.crop[2] * dr.src.width, fr.crop[3] * dr.src.height, 0, 0, o.width, o.height);
}
async function drStrip() {
  const strip = $('dr-strip'); strip.innerHTML = '';
  for (const [, ids] of GROUPS) for (const id of ids) {
    const st = STOCKS.find(s => s.id === id), b = document.createElement('button');
    b.dataset.id = id; b.setAttribute('aria-pressed', String(id === state.stock));
    b.innerHTML = `<canvas width="168" height="120" aria-hidden="true"></canvas><span>${st.name}</span>`;
    b.addEventListener('click', () => { state.stock = id; if (!st.formats.includes(state.format)) state.format = null; state.age = null; save(); refreshLabels(); strip.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); drRender(); });
    strip.appendChild(b);
  }
  thumbR.setSource(dr.small);
  for (const b of strip.querySelectorAll('button')) {
    const st = STOCKS.find(s => s.id === b.dataset.id);
    drawThumb(b.querySelector('canvas'), params({ stock: st.id, format: st.formats.includes(formatId()) ? formatId() : st.defaultFormat, age: null }));
    await frameWait();
  }
}
const cmp = $('dr-compare');
cmp.addEventListener('pointerdown', () => $('dr-photo').classList.add('compare'));
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => cmp.addEventListener(ev, () => $('dr-photo').classList.remove('compare')));
$('dr-export').addEventListener('click', async () => {
  if (!dr.src) return;
  await develop(dr.src, rebuild());
});
(function darkroomEmpty() { // idle coat with a slow sweep of light across the fur
  const c = $('dr-coat'), coatE = makeCoat(150, 3, 2); let t0 = performance.now();
  const tick = now => {
    if ($('screen-darkroom').classList.contains('on') && !$('dr-empty').hidden) {
      const t = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.5 : ((now - t0) / 4200) % 1.4 - 0.2;   // still light when motion is reduced
      drawCoat(c, coatE, { ghost: 0.1, light: (g, w, h) => band(g, 0, 0, w, h, t, 0.14, 0.95) });
      // soft oval edge so the coat fades out instead of stopping at a box
      const g = c.getContext('2d'), w = c.clientWidth, h = c.clientHeight;
      g.save(); g.globalCompositeOperation = 'destination-in'; g.translate(w / 2, h / 2); g.scale(1, h / w);
      const rg = g.createRadialGradient(0, 0, w * 0.2, 0, 0, w * 0.5); rg.addColorStop(0, '#000'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(-w / 2, -w / 2, w, w); g.restore();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();

// ---------------------------------------------------------------- night sky (honest) ---------------------
$('night-body').innerHTML = `
  <h2>Moon and stars</h2>
  <p>${native ? 'The night sky needs exposures the normal camera won’t set. These two modes control the camera directly.' : 'The night sky needs exposures a web page can’t set. This mode comes with the Pardus app for iPhone, which controls the camera directly. Here is what it will do on your iPhone 15.'}</p>
  <div class="card"><h3>Moon</h3><p>The Moon is lit by full sunlight, so the phone’s automatic exposure blows it out to a white blob. Pardus locks a sunlit exposure, uses the 2× lens and saves RAW so the craters keep their detail.</p>
    <dl class="spec"><dt>Exposure</dt><dd>about 1/2400 s at ISO 50</dd><dt>Lens</dt><dd>2× (52 mm)</dd><dt>Saved</dt><dd>photo + RAW (DNG)</dd></dl>
    ${native ? '<button class="wide-btn primary sky-go" data-sky="moon">Shoot the Moon</button>' : ''}</div>
  <div class="card"><h3>Stars and the Milky Way</h3><p>Your iPhone can hold the shutter open for at most one second. Pardus takes many one-second frames on a tripod, lines them up on the stars and stacks them, after measuring the sensor’s own noise with the lens covered.</p>
    <dl class="spec"><dt>Each frame</dt><dd>1 s, ISO 800–3200</dd><dt>Stack</dt><dd>60–300 frames (1–5 min)</dd><dt>Focus</dt><dd>set near infinity</dd></dl>
    ${native ? '<button class="wide-btn primary sky-go" data-sky="stars">Stack the stars</button>' : ''}</div>`;
// in the app: the native sky screens borrow the camera; a result chosen for film comes back into the Darkroom
document.querySelectorAll('.sky-go').forEach(b => b.addEventListener('click', async () => {
  stopCamera();
  try {
    const r = await nativeCall({ cmd: b.dataset.sky });
    if (r?.url) { closeScreen(); showScreen('screen-darkroom'); await loadDarkroom(await (await fetch(r.url)).blob()); }
  } catch (e) { toast(String(e?.message || e)); }
}));

// ---------------------------------------------------------------- start --------------------------------
if (native) $('dev-save').lastChild.textContent = 'Save to Photos';      // the app saves directly, no share sheet
refreshLabels(); refreshRollThumb();
addEventListener('resize', () => { fitGate(); if (dial.classList.contains('open')) drawDial(); if (screen?.id === 'screen-darkroom') drRender(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); else if (!screen) startCamera(); });
const firstRun = !localStorage.getItem('pardus.seenIntro');
playIntro({ short: !firstRun, onOpen: () => { localStorage.setItem('pardus.seenIntro', '1'); startCamera(); } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
