// Pardus camera: modes, island-aware layout, the iPhone's own camera (native preview) or getUserMedia, zoom (chips,
// pinch, wheel), tap to focus and expose, level, grid, aspect ratios, flash, night mode, non-blocking capture,
// background developing, viewer, sheets.
import { FilmRenderer } from './engine/gl.js';
import { FORMATS, GROUPS, LIGHTS, BEST_FOR, FORMAT_NOTES, FILM_DEFAULT, stockOf, formatOf, filmOnly, filmLines, filmMeta,
  params, inputSpace, developSmall, frameRect, cover, toBlob, thumbBlob, sample } from './film.js';
import { photos, blobURL } from './store.js';
import { launch } from './brand/intro.js';
import { drawLatent } from './brand/latent.js';
import { renderRecord, needsRender } from './pipeline.js';
import { Darkroom } from './darkroom.js';
import { Studio } from './studio.js';
import { createCamera, ASPECTS, loadPublished } from './camera.js';
import { $, native, nativeCall, sleep, frame, haptic, detents, toast, actionSheet, saveToPhotos, share, fileName, when, sheetGestures, edgeSwipe, esc } from './ui.js';

// ---------------------------------------------------------------- state
const DEFAULTS = { ...FILM_DEFAULT, mode: 'photo', facing: 'environment', flash: 'off', night: false, aspect: '4:3', grid: false, level: true, autoSave: !!native, mirror: true, hq: false };
const state = { ...DEFAULTS, ...safeJSON(localStorage.getItem('pardus.v2')) };
if (!state.levelSeen) { state.level = true; state.levelSeen = true; }   // the level used to start off; turn it on once
state.night = false;                                  // night mode and zoom are per-session, like the Camera app
if (!ASPECTS[state.aspect]) state.aspect = '4:3';
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
const save = () => localStorage.setItem('pardus.v2', JSON.stringify(state));
const film = () => filmOnly(state);
const cam = $('cam'), vfbox = $('vfbox');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- engine
const vf = $('vf');
let vfR = null;
try { vfR = new FilmRenderer(vf); } catch (e) { gate('This iPhone can’t run the film engine', String(e.message || e), null); }
let P = null, pKey = '';
function previewParams() {
  const f = film(), key = JSON.stringify([f, state.night, inputSpace()]);
  if (key !== pKey) { P = params(f, { ev: f.ev + (state.night ? 1.5 : 0) }); pKey = key; }
  return P;
}

// ---------------------------------------------------------------- camera
let camera = null, caps = { zooms: [1], minZoom: 1, maxZoom: 1, flash: false, z: 1 }, Z = 1, startP = null;
const camReady = createCamera($('vid')).then(c => {
  camera = c;
  if (c.kind === 'native') document.documentElement.classList.add('native-cam');
  c.on('shutter', () => { if (performance.now() - lastBlink > 600) blink(); });
  c.on('zoom', d => { if (!wheel.active) { Z = d.z; renderZooms(); } });
  c.on('focusReset', () => { if (!focus.locked) hideFocus(); });
  c.on('state', d => { if (d.interrupted) cam.classList.add('cam-off'); else if (d.running) cam.classList.remove('cam-off'); });
  return c;
});
const isNative = () => camera?.kind === 'native';

function startCamera() { startP = start(); return startP; }
async function start() {
  await camReady;
  try {
    caps = await camera.start(state.facing);
    $('gate-msg').hidden = true; cam.classList.remove('cam-off');
    cam.classList.toggle('mirror', !isNative() && state.facing === 'user');
    Z = clamp(Z, caps.minZoom, caps.maxZoom); if (Z !== 1 || isNative()) camera.zoom(Z, false);
    syncCamera(); renderZooms(); refreshFlash(); placePreview();
  } catch (e) {
    cam.classList.add('cam-off');
    if (e?.name === 'NoCamera') { gate('No camera here', 'Open Pardus from its Home Screen icon, or in Safari over HTTPS.', null); return; }
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError' || /access|denied|allowed/i.test(String(e.message || e)));
    gate(denied ? 'Camera access is off' : 'The camera didn’t start', denied ? 'Allow camera access for Pardus in Settings, then try again.' : 'Another app may be using it. Close it and try again.', 'Try again');
  }
}
function stopCamera() { if (camera) { camera.stop(); placePreview(); } }
function gate(title, text, action) {
  $('gate-title').textContent = title; $('gate-text').textContent = text;
  $('btn-start').hidden = !action; if (action) $('btn-start').textContent = action;
  $('gate-msg').hidden = false;
}
$('btn-start').addEventListener('click', startCamera);

// what the camera should be doing for the current mode: frames for the film renderer, exposure bias for photos
function syncCamera() {
  if (!camera?.live) return;
  const wantFrames = state.mode === 'film' || filmLive;
  camera.frames(wantFrames, state.mode === 'film' ? 960 : 480);
  camera.ev(state.mode === 'photo' ? clamp(state.ev + (state.night ? 1 : 0), -3, 3) : 0);
}

// ---------------------------------------------------------------- layout: work with and around the Dynamic Island
const probe = Object.assign(document.createElement('div'), { ariaHidden: 'true' });
probe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;padding:var(--st) 0 var(--sb) 0';
document.body.appendChild(probe);
function insets() { const cs = getComputedStyle(probe); return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 }; }
const L = { left: 0, top: 0, w: 0, h: 0 };
function layout() {
  const W = innerWidth, H = innerHeight, { top, bottom } = insets(), root = document.documentElement.style;
  // Measured from the iOS 26 Camera app on an iPhone 15 (852 pt tall): top row centred 30 pt below the island
  // inset, picture from 118 pt, shutter centred 56 pt below a 4:3 picture, last row 24 pt above the home bar.
  const rowTop = Math.round(top >= 44 ? top + 12 : Math.max(top, 8) + 8);
  const stageTop = rowTop + 36 + 11;
  const dockC = Math.round(H - Math.max(bottom, 10) - 24);
  const shutterC = Math.round(Math.max(dockC - 96, Math.min(dockC - 82, stageTop + W * 4 / 3 + 56)));
  root.setProperty('--dock-c', dockC + 'px'); root.setProperty('--shutter-c', shutterC + 'px');
  // the picture fills down to just above the shutter; on film the stock's capsule needs a row of its own there
  const avail = shutterC - 39 - 17 - stageTop - (state.mode === 'film' ? 48 : 0);
  const panelH = H - (shutterC - 39 - 17);
  const fit = ar => { let w = W, h = W / ar; if (h > avail) { h = avail; w = h * ar; } return [Math.round(w), Math.round(h)]; };
  let w, h, y, tall = false;
  if (state.mode === 'film') {
    const p = FORMATS[formatOf(film())].proj; [w, h] = fit(Math.min(p[0], p[1]) / Math.max(p[0], p[1]));
    y = stageTop + Math.max(0, avail - h) * 0.5;
  } else {
    const [bw, bh] = fit(3 / 4), by = stageTop;
    if (state.aspect === '1:1') { w = bw; h = bw; y = by + (bh - bw) / 2; }
    else if (state.aspect === '16:9') { w = W; h = Math.min(H - stageTop, Math.round(W * 16 / 9)); y = stageTop; tall = y + h > H - panelH + 20; }
    else { w = bw; h = bh; y = by; }
  }
  y = Math.round(y);
  root.setProperty('--row-top', rowTop + 'px'); root.setProperty('--vf-top', y + 'px');
  root.setProperty('--vf-left', Math.round((W - w) / 2) + 'px'); root.setProperty('--vf-w', w + 'px'); root.setProperty('--vf-h', h + 'px');
  Object.assign(L, { left: Math.round((W - w) / 2), top: y, w, h });
  cam.classList.toggle('tall', tall); root.setProperty('--overlap', Math.max(0, y + h - (H - panelH)) + 'px'); root.setProperty('--panel-h', panelH + 'px');
  placeModes(); if (cam.classList.contains('ev-open')) drawDial();
  if (cam.classList.contains('lifted')) liftViewfinder(true); else placePreview(0.32);
  if (wheel.active) drawWheel();
}
addEventListener('resize', layout);
addEventListener('pardus-insets', layout);

// The chrome around the picture: the live scene, tiny and blurred, darkened by CSS (in the app, native draws it).
(() => {
  const c = $('vf-backdrop'), g = c.getContext('2d', { alpha: false }); c.width = 36; c.height = 64;
  setInterval(() => {
    if (document.documentElement.classList.contains('native-cam') || document.hidden || screen || !camera?.live) { c.classList.remove('on'); return; }
    const src = state.mode === 'film' ? $('vf') : $('vid'), sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
    if (!sw || !sh) return;
    const k = Math.max(c.width / sw, c.height / sh), w = sw * k, h = sh * k;
    try { g.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h); c.classList.add('on'); } catch { /* not ready */ }
  }, 160);
})();

// the native preview sits behind the page at the viewfinder's rectangle
let lift = 1;
function placePreview(duration = 0) {
  if (!isNative()) return;
  const s = lift, w = L.w * s, h = L.h * s;
  const visible = !!camera.live && !screen && state.mode !== 'film';
  camera.layout({ x: L.left + (L.w - w) / 2, y: L.top, w, h, radius: s < 1 ? 14 : 0, visible, duration });
}

// ---------------------------------------------------------------- film preview loop (photo mode shows the camera as is)
let frameN = 1, lastFrame = 0, lastSrcN = -1, paused = false;
function previewSize() { const dpr = Math.min(devicePixelRatio || 1, 2); return Math.min(1600, Math.max(320, Math.round(Math.max(vf.clientWidth, vf.clientHeight) * dpr))); }
function loop(now) {
  requestAnimationFrame(loop);
  if (!vfR || !camera?.live || paused || state.mode !== 'film') return;
  if (now - lastFrame < 31) return;
  const src = camera.source(); if (!src) return;
  if (isNative()) { if (camera.frameN === lastSrcN) return; lastSrcN = camera.frameN; }
  lastFrame = now;
  vfR.setSource(src);
  vfR.render(previewParams(), { outW: previewSize(), seed: (frameN++ % 4093) + 1 });
}
requestAnimationFrame(loop);

// ---------------------------------------------------------------- labels
function refresh() {
  const f = film(), st = stockOf(f.stock), [a, b] = filmLines(f);
  $('pill-stock').textContent = st.name; $('pill-format').textContent = FORMATS[formatOf(f)].name;
  $('fi-a').textContent = a; $('fi-b').textContent = b;
  cam.dataset.mode = state.mode;
  cam.classList.toggle('night', state.night);
  $('btn-nightmode').setAttribute('aria-pressed', String(state.night));
  $('night-badge').hidden = !state.night;
  showEV();
  $('grid-lines').hidden = !state.grid;
  $('btn-aspect').textContent = state.aspect; $('btn-aspect').setAttribute('aria-label', 'Aspect ratio ' + state.aspect);
  $('shutter').setAttribute('aria-label', state.night ? 'Take night photo' : state.mode === 'film' ? 'Take photo on film' : 'Take photo');
  document.querySelectorAll('#film-list .film').forEach(el => el.setAttribute('aria-checked', String(el.dataset.id === state.stock)));
  refreshFlash(); setModeUI(state.mode); setLevel(state.level);
}
const evText = v => (Math.abs(v) < 0.05 ? '0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1));
let hintT = 0;
function hint(text, ms = 2600) { const h = $('hint'); h.textContent = text; h.classList.toggle('on', !!text); clearTimeout(hintT); if (text) hintT = setTimeout(() => h.classList.remove('on'), ms); }

// ---------------------------------------------------------------- flash + night mode
function flashModes() {
  if (state.facing === 'user') return ['off', 'on'];                    // the screen lights the face
  if (isNative()) return caps.flash ? ['off', 'auto', 'on'] : [];
  return camera?.torch ? ['off', 'on'] : [];
}
function refreshFlash() {
  const b = $('btn-flash'), modes = flashModes();
  if (!modes.includes(state.flash)) state.flash = 'off';
  b.hidden = modes.length < 2;
  b.querySelector('use').setAttribute('href', state.flash === 'off' ? '#i-flash-off' : '#i-flash');
  b.setAttribute('aria-pressed', String(state.flash === 'on')); b.classList.toggle('auto', state.flash === 'auto');
  b.setAttribute('aria-label', `Flash ${state.flash}`);
  return modes;
}
$('btn-flash').addEventListener('click', () => {
  const modes = refreshFlash(); state.flash = modes[(modes.indexOf(state.flash) + 1) % modes.length];
  if (state.flash !== 'off' && state.night) state.night = false;
  save(); refresh(); syncCamera(); haptic('select');
  hint(state.flash === 'auto' ? 'Flash auto' : state.flash === 'on' ? 'Flash on' : 'Flash off', 1200);
});
$('btn-nightmode').addEventListener('click', () => {
  state.night = !state.night; if (state.night) state.flash = 'off';
  refresh(); syncCamera(); haptic('select');
  hint(state.night ? 'Night mode: hold still while it gathers light' : 'Night mode off', 1800);
});

// ---------------------------------------------------------------- exposure: its own button and slider
// The button sits at the corner of the picture; it opens a glass slider where the lens chips were. Drag anywhere on
// it (relative, like the Camera app, so a finger never covers what it is changing): a notch every third of a stop,
// a firmer one at zero, a knock at either end. Double-tap resets. Focus stays focus only.
const dial = $('dial'), dialTrack = dial.querySelector('.ev-track'), dialCanvas = dial.querySelector('canvas');
const evFeel = detents({ min: -3, max: 3, notches: 18, marks: [0] });
function setEV(v) {
  v = Math.round(clamp(v, -3, 3) * 10) / 10;
  if (v === state.ev) return;
  evFeel(v); state.ev = v; syncCamera(); showEV();
}
function showEV() {
  const v = state.ev, on = Math.abs(v) >= 0.05, b = $('btn-ev');
  b.classList.toggle('has-ev', on); $('ev-val').textContent = on ? evText(v) : '';
  b.setAttribute('aria-label', on ? `Exposure ${evText(v)}` : 'Exposure');
  $('ev-badge').hidden = true;
  const p = (v + 3) / 6 * 100;
  dial.style.setProperty('--p', p.toFixed(2) + '%');
  dial.style.setProperty('--f0', Math.min(p, 50).toFixed(2) + '%'); dial.style.setProperty('--fw', Math.abs(p - 50).toFixed(2) + '%');
  $('ev-read').textContent = on ? evText(v) : '0.0';
  dial.setAttribute('aria-valuenow', String(v)); dial.setAttribute('aria-valuetext', evText(v));
}
function drawDial() {
  const w = dialTrack.clientWidth, h = dialTrack.clientHeight; if (!w) return;
  const dpr = Math.min(devicePixelRatio || 1, 3);
  dialCanvas.width = Math.round(w * dpr); dialCanvas.height = Math.round(h * dpr);
  const g = dialCanvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  for (let i = 0; i <= 18; i++) {
    const x = Math.round(i / 18 * (w - 1)) + 0.5, major = i % 3 === 0, zero = i === 9;
    const len = zero ? 12 : major ? 8 : 4;
    g.fillStyle = zero ? 'rgba(245,243,239,.8)' : major ? 'rgba(245,243,239,.45)' : 'rgba(245,243,239,.22)';
    g.fillRect(x - 0.5, (h - len) / 2, 1, len);
  }
}
function setEvOpen(open) {
  if (open === cam.classList.contains('ev-open')) return;
  cam.classList.toggle('ev-open', open);
  $('btn-ev').setAttribute('aria-expanded', String(open));
  if (open) requestAnimationFrame(drawDial);
  refresh();
}
$('btn-ev').addEventListener('click', () => { setEvOpen(!cam.classList.contains('ev-open')); haptic('select'); });
{
  let drag = null, lastDown = 0;
  dial.addEventListener('pointerdown', e => {
    const now = performance.now();
    if (now - lastDown < 300) { lastDown = 0; setEV(0); save(); return; }       // double-tap: back to zero
    lastDown = now; haptic('prepare');
    drag = { x: e.clientX, ev: state.ev, w: dialTrack.clientWidth || 200 }; dial.setPointerCapture(e.pointerId); dial.classList.add('dragging');
  });
  dial.addEventListener('pointermove', e => { if (drag) setEV(drag.ev + (e.clientX - drag.x) / drag.w * 6); });
  const end = () => { if (!drag) return; drag = null; dial.classList.remove('dragging'); save(); };
  dial.addEventListener('pointerup', end); dial.addEventListener('pointercancel', end);
  dial.addEventListener('keydown', e => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0; if (!d) return;
    e.preventDefault(); setEV(state.ev + d * (e.shiftKey ? 1 / 3 : 0.1)); save();
  });
}

// ---------------------------------------------------------------- aspect ratio
// one tap steps through the three, like the Camera app's capsule; the picture reshapes in place
const ASPECT_ORDER = ['4:3', '16:9', '1:1'];
$('btn-aspect').addEventListener('click', () => {
  const b = $('btn-aspect');
  state.aspect = ASPECT_ORDER[(ASPECT_ORDER.indexOf(state.aspect) + 1) % ASPECT_ORDER.length];
  save(); haptic('select'); refresh(); layout();
  b.classList.remove('changed'); void b.offsetWidth; b.classList.add('changed');
});

// ---------------------------------------------------------------- zoom: lens chips, pinch, and the wheel
const zfmt = z => (z < 1 ? '.' + Math.round(z * 10) : String(Math.round(z * 10) / 10));
let zoomSend = null;
function setZoom(z, { animated = false } = {}) {
  z = clamp(Math.round(z * 100) / 100, caps.minZoom, caps.maxZoom);
  if (z === Z) return;
  zoomFeel(Z, z, animated);
  Z = z; renderZooms(); if (wheel.active) drawWheel();
  if (!camera?.live) return;
  if (animated) { camera.zoom(z, true); return; }
  if (!zoomSend) requestAnimationFrame(() => { const v = zoomSend; zoomSend = null; camera.zoom(v, false); });
  zoomSend = z;
}
// The wheel's ticks, felt: a fine notch for every tick on the dial, a firm detent at each lens, a knock at either end.
// A tap on a lens chip glides there, so it gets the one detent of arriving rather than a run of notches.
// Like the Camera app, the notches are exponential: evenly spaced on the dial, each one the same zoom *ratio*
// (about 16 to a doubling), with every lens landing exactly on a notch.
// Notches every 0.1×, as on the Camera app: on a logarithmic dial they crowd together as the zoom climbs to 10×.
const NOTCH = 0.1;
let zTicks = null;
function wheelTicks() {
  const lenses = caps.zooms || [], key = caps.minZoom + '|' + caps.maxZoom + '|' + lenses.join(',');
  if (zTicks?.key === key) return zTicks.list;
  const set = new Set([caps.minZoom, caps.maxZoom, ...lenses.filter(l => l > caps.minZoom && l < caps.maxZoom)].map(v => Math.round(v * 100) / 100));
  for (let k = Math.ceil(caps.minZoom / NOTCH); k * NOTCH < caps.maxZoom - 1e-6; k++) set.add(Math.round(k * NOTCH * 100) / 100);
  const list = [...set].sort((a, b) => a - b);
  zTicks = { key, list };
  return list;
}
function zoomTick(z) {
  const list = wheelTicks();
  let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m] <= z + 1e-6) lo = m + 1; else hi = m; }
  return lo;
}
function zoomFeel(from, to, animated) {
  if (animated) { haptic('detent'); return; }
  const end = to <= caps.minZoom || to >= caps.maxZoom;
  if (end && !(from <= caps.minZoom || from >= caps.maxZoom)) haptic('edge');
  else if (caps.zooms.some(l => (from - l) * (to - l) < 0 || (to === l && from !== l))) haptic('detent');
  else if (zoomTick(from) !== zoomTick(to)) haptic('tick');
}
function renderZooms() {
  const box = $('zooms'), lenses = caps.zooms;
  box.hidden = lenses.length < 2;
  const active = [...lenses].reverse().find(l => Z >= l - 0.001) ?? lenses[0];
  if (box.childElementCount !== lenses.length) {
    box.innerHTML = '';
    for (const l of lenses) {
      const b = document.createElement('button'); b.dataset.z = l; b.setAttribute('aria-label', `${l}× zoom`);
      b.addEventListener('click', () => { if (wheel.dragged) return; setZoom(l, { animated: true }); });
      box.appendChild(b);
    }
  }
  box.querySelectorAll('button').forEach(b => {
    const l = +b.dataset.z, on = l === active;
    b.textContent = on ? zfmt(Z) + '×' : zfmt(l); b.setAttribute('aria-pressed', String(on));
  });
}
// the wheel: zoom on a log scale along an arc, shown while pinching or dragging across the chips
const wheel = { active: false, t: 0, dragged: false };
function showWheel(on) {
  clearTimeout(wheel.t);
  if (on) { wheel.active = true; cam.classList.add('wheeling'); drawWheel(); }
  else wheel.t = setTimeout(() => { wheel.active = false; cam.classList.remove('wheeling'); }, 900);
}
// The Camera app's dial: a large translucent disc rising from the bottom of the picture, ticks on its rim,
// the lenses labelled with their focal length, a yellow pointer at the top and the current zoom in yellow under it.
const WHEEL_K = 0.85;                                             // radians of dial per e-fold of zoom
function drawWheel() {
  const el = $('zoom-wheel'), c = el.querySelector('canvas'), w = el.clientWidth, h = el.clientHeight; if (!w) return;
  const dpr = Math.min(devicePixelRatio || 1, 3);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const R = Math.round(w * 0.55), cx = w / 2, cy = 26 + R;          // rim 26 px below the top of the band
  const ang = z => (Math.log(z) - Math.log(Z)) * WHEEL_K;
  const at = (a, r) => [cx + Math.sin(a) * r, cy - Math.cos(a) * r];
  // the disc; over a 16:9 picture it melts into the controls band instead of ending in a hard line
  const disc = g.createLinearGradient(0, cy - R, 0, h), tall = cam.classList.contains('tall');
  disc.addColorStop(0, 'rgba(0,0,0,.42)'); disc.addColorStop(0.6, 'rgba(0,0,0,.42)'); disc.addColorStop(1, tall ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,.42)');
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fillStyle = disc; g.fill();
  // ticks: a fine scale with longer marks at the lenses
  const lenses = caps.zooms.length ? caps.zooms : [1];
  g.lineCap = 'round';
  for (const z of wheelTicks()) {
    const a = ang(z); if (Math.abs(a) > 1.35) continue;
    const major = lenses.some(l => Math.abs(l - z) < 1e-3), whole = Math.abs(z - Math.round(z)) < 1e-3, len = major ? 15 : whole ? 10 : 7;
    const fade = 1 - Math.max(0, Math.abs(a) - 0.9) / 0.45;
    g.strokeStyle = `rgba(255,255,255,${((major ? 0.95 : whole ? 0.6 : 0.38) * fade).toFixed(3)})`; g.lineWidth = major ? 1.8 : whole ? 1.2 : 0.9;
    const [x0, y0] = at(a, R - 4), [x1, y1] = at(a, R - 4 - len);
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  }
  // lens labels, set along the arc: the factor, and the focal length under it
  for (const l of lenses) {
    // a label gives way to the readout as the pointer reaches it, rather than printing over it
    const a = ang(l), clear = Math.min(1, Math.max(0, (Math.abs(a) - 0.1) / 0.16)); if (Math.abs(a) > 1.2 || clear <= 0) continue;
    g.save(); g.globalAlpha = clear; const [x, y] = at(a, R - 36); g.translate(x, y); g.rotate(a);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(255,255,255,.95)';
    g.font = '600 17px -apple-system, system-ui, sans-serif'; g.fillText(l < 1 ? String(l) : String(Math.round(l * 10) / 10), 0, 0);
    g.font = '500 11px -apple-system, system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.5)'; g.fillText(Math.round(26 * l) + 'MM', 0, 18);
    g.restore();
  }
  // pointer and current value
  g.fillStyle = '#f2a23a'; g.beginPath(); g.moveTo(cx - 5, cy - R - 1); g.lineTo(cx + 5, cy - R - 1); g.lineTo(cx, cy - R + 11); g.closePath(); g.fill();
  $('zoom-read').textContent = zfmt(Z) + '×';
}
(() => {   // drag across the chips (or hold them) to bring up the wheel
  const box = $('zooms'); let p = null, hold = 0;
  box.addEventListener('pointerdown', e => {
    p = { x: e.clientX, z: Z }; wheel.dragged = false; box.setPointerCapture(e.pointerId); haptic('prepare');
    hold = setTimeout(() => { if (p) { wheel.dragged = true; showWheel(true); haptic('light'); } }, 380);
  });
  box.addEventListener('pointermove', e => {
    if (!p) return; const dx = e.clientX - p.x;
    if (!wheel.dragged && Math.abs(dx) > 5) { wheel.dragged = true; clearTimeout(hold); showWheel(true); }
    if (wheel.dragged) setZoom(p.z * Math.exp(-dx / (WHEEL_K * Math.round($('zoom-wheel').clientWidth * 0.55 || 216))));
  });
  const end = () => { clearTimeout(hold); if (!p) return; p = null; if (wheel.dragged) { showWheel(false); setTimeout(() => { wheel.dragged = false; }, 0); } };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
})();

// ---------------------------------------------------------------- the viewfinder: tap to focus, hold to lock, pinch, swipe modes
const focus = { el: $('focus'), t: 0, shown: 0, locked: false };
function showFocusAt(x, y, lock = false) {
  const el = focus.el; clearTimeout(focus.t);
  el.style.left = x + 'px'; el.style.top = y + 'px';
  el.classList.remove('on', 'dim'); void el.offsetWidth; el.classList.add('on'); el.classList.toggle('locked', lock);
  focus.shown = performance.now(); focus.locked = lock; $('lock-badge').hidden = !lock;
  focus.t = setTimeout(() => { el.classList.add('dim'); if (!lock) focus.t = setTimeout(hideFocus, 3500); }, 1300);
}
function hideFocus() { clearTimeout(focus.t); focus.el.classList.remove('on', 'dim', 'locked'); focus.locked = false; $('lock-badge').hidden = true; }
function focusAt(cx, cy, lock = false) {
  const r = vfbox.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
  showFocusAt(x, y, lock); haptic(lock ? 'medium' : 'light');
  camera?.focus?.(clamp(x / r.width, 0, 1), clamp(y / r.height, 0, 1), lock);
  if (lock) hint('', 0);
}
(() => {
  const ptrs = new Map(); let g = null, lp = 0;
  const dist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  vfbox.addEventListener('pointerdown', e => {
    if (e.target.closest('button, .zooms, .ev-slider, .gate-msg')) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); vfbox.setPointerCapture(e.pointerId);
    clearTimeout(lp);
    if (ptrs.size === 2) { g = { type: 'pinch', d0: dist(), z0: Z }; if (!gest) showWheel(true); return; }
    if (ptrs.size > 2) return;
    g = { type: 'pending', x0: e.clientX, y0: e.clientY };
    lp = setTimeout(() => { if (g?.type === 'pending') { g.type = 'locked'; focusAt(g.x0, g.y0, true); } }, 600);
  });
  vfbox.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId) || !g) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.type === 'pinch') { if (ptrs.size >= 2 && !gest) setZoom(g.z0 * dist() / Math.max(1, g.d0)); return; }
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (g.type === 'pending' && Math.hypot(dx, dy) > 10) {
      clearTimeout(lp);
      g.type = Math.abs(dx) > Math.abs(dy) ? 'swipe' : 'none';
    }
  });
  const end = e => {
    if (!ptrs.has(e.pointerId)) return;
    const pt = ptrs.get(e.pointerId); ptrs.delete(e.pointerId); clearTimeout(lp);
    if (!g) return;
    if (g.type === 'pinch') { if (ptrs.size < 2) { showWheel(false); g = ptrs.size ? { type: 'none' } : null; } return; }
    if (ptrs.size) return;
    const dx = pt.x - g.x0, dy = pt.y - g.y0;
    if (g.type === 'pending' && e.type === 'pointerup') focusAt(g.x0, g.y0, false);
    else if (g.type === 'swipe' && Math.abs(dx) > 50 && Math.abs(dy) < Math.abs(dx) * 0.7) {
      const i = MODES.indexOf(state.mode) + (dx < 0 ? 1 : -1);
      if (i >= 0 && i < MODES.length) goMode(MODES[i]);
    }
    g = null;
  };
  vfbox.addEventListener('pointerup', end); vfbox.addEventListener('pointercancel', end);
  // Pinch to zoom. On iPhone, WebKit's own gesture events carry the pinch scale reliably (a second finger can
  // cancel the first finger's pointer events there), so they drive zoom when they exist; pointers are the fallback.
  // Cancelling them also stops the page itself from zooming.
  let gest = null;
  vfbox.addEventListener('gesturestart', e => { e.preventDefault(); clearTimeout(lp); gest = { z0: Z }; g = { type: 'pinch', d0: 1, z0: Z }; showWheel(true); }, { passive: false });
  vfbox.addEventListener('gesturechange', e => { e.preventDefault(); if (gest) setZoom(gest.z0 * e.scale); }, { passive: false });
  vfbox.addEventListener('gestureend', e => { e.preventDefault(); gest = null; showWheel(false); if (!ptrs.size) g = null; }, { passive: false });
})();

// ---------------------------------------------------------------- level
// Like the iPhone camera: held upright, a broken line whose middle follows the horizon and snaps into one
// amber line when straight; pointed down, a crosshair that floats until it sits on the fixed one.
// In the app the gravity comes from CoreMotion (no permission needed); in Safari from devicemotion.
let levelOn = false, levelSrc = null, lv = null, lvLocked = false, lvMode = '';
async function setLevel(on) {
  on = !!on;
  $('level').hidden = !on;
  if (on === levelOn) return;
  levelOn = on; lv = null; lvLocked = false;
  if (!on) {
    if (levelSrc === 'native') nativeCall({ cmd: 'motion.stop' }).catch(() => {});
    removeEventListener('devicemotion', onWebMotion); levelSrc = null; return;
  }
  if (native) { levelSrc = 'native'; nativeCall({ cmd: 'motion.start' }).catch(() => { levelSrc = 'web'; webMotion(); }); }
  else { levelSrc = 'web'; webMotion(); }
}
async function webMotion() {
  try { if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) await DeviceMotionEvent.requestPermission(); } catch { /* Safari wants a tap first; retried on the next one */ }
  addEventListener('devicemotion', onWebMotion);
}
addEventListener('pointerup', () => { if (levelOn && levelSrc === 'web' && !lv) webMotion(); });
addEventListener('pardus-camera', e => { const d = e.detail; if (d?.type === 'motion' && levelOn) onGravity(d.x, d.y, d.z); });
function onWebMotion(e) {
  const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
  const g = Math.hypot(a.x, a.y, a.z) || 1;
  onGravity(-a.x / g, -a.y / g, -a.z / g);            // the spec reports the push against gravity; flip it to "down"
}
const DEG = 180 / Math.PI;
function onGravity(x, y, z) {
  // gravity in device axes (x right, y up, z out of the screen), smoothed
  lv = lv ? { x: lv.x * 0.7 + x * 0.3, y: lv.y * 0.7 + y * 0.3, z: lv.z * 0.7 + z * 0.3 } : { x, y, z };
  const el = $('level');
  let mode, dev = 0, base = 0, dx = 0, dy = 0;
  if (lv.z < -0.88) {                                       // camera pointing at the floor
    mode = 'down';
    dx = Math.asin(Math.max(-1, Math.min(1, lv.x))) * DEG; dy = Math.asin(Math.max(-1, Math.min(1, lv.y))) * DEG;
    dev = Math.hypot(dx, dy);
  } else if (Math.abs(lv.z) < 0.75) {                        // held up: how far the phone is turned from the nearest edge
    const roll = Math.atan2(-lv.x, -lv.y) * DEG;           // 0 upright, +90 turned clockwise onto its side
    base = Math.round(roll / 90) * 90; dev = roll - base;
    mode = Math.abs(dev) <= 12 ? 'horizon' : 'away';
  } else mode = 'away';
  // amber inside 1°, released past 1.6° so it doesn't flicker at the edge
  const locked = mode !== 'away' && Math.abs(dev) < (lvLocked ? 1.6 : 1);
  if (locked && !lvLocked) haptic('select');
  lvLocked = locked;
  if (mode !== lvMode) { el.dataset.mode = mode; lvMode = mode; }
  el.classList.toggle('flat', locked);
  el.style.setProperty('--base', -base + 'deg');
  el.style.setProperty('--roll', (locked ? 0 : -dev).toFixed(2) + 'deg');
  const k = 3.2;                                            // px per degree for the floating crosshair
  el.style.setProperty('--dx', (locked ? 0 : Math.max(-60, Math.min(60, dx * k))).toFixed(1) + 'px');
  el.style.setProperty('--dy', (locked ? 0 : Math.max(-60, Math.min(60, -dy * k))).toFixed(1) + 'px');
}

// ---------------------------------------------------------------- modes
const MODES = ['photo', 'film', 'sky'];
let shownMode = state.mode;
function setModeUI(m) {
  shownMode = m;
  document.querySelectorAll('.mode').forEach(b => (b.dataset.mode === m ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  placeModes();
}
function placeModes() {
  const b = document.querySelector(`.mode[data-mode="${shownMode}"]`); if (!b) return;
  const t = $('modes-track'); t.style.setProperty('--sel-x', b.offsetLeft + 'px'); t.style.setProperty('--sel-w', b.offsetWidth + 'px');
}
function goMode(m) {
  if (m === shownMode && (m === 'photo' || m === 'film')) return;
  haptic('select');
  if (m === 'sky') { setModeUI('sky'); openScreen('sky'); return; }
  closeScreens();
  state.mode = m; save(); setEvOpen(false); hideFocus(); refresh(); layout(); syncCamera(); placePreview();
  hint(m === 'film' ? `${stockOf(state.stock).name}` : '', 1200);
}
document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => goMode(b.dataset.mode)));

// ---------------------------------------------------------------- screens (darkroom, studio, night sky)
let screen = null;
const darkroom = new Darkroom({ el: $('screen-darkroom'), onBack: () => closeScreens(), onLibraryChange: () => refreshThumb(), onStudio: ids => openStudio(ids) });
let studio = null;
// Library | Studio: two tabs of the Darkroom. The tab bar swaps them in place; Back from either goes to the camera.
const tabbar = $('tabbar');
function setTab(t) { tabbar.querySelectorAll('[data-tab-to]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tabTo === t))); }
function showTabs(on) { tabbar.classList.toggle('on', on); document.body.classList.toggle('tabs', on); }
function swapIn(el, on) {
  el.classList.add('tab-swap'); el.classList.toggle('on', on);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('tab-swap')));
}
tabbar.querySelectorAll('[data-tab-to]').forEach(b => b.addEventListener('click', () => {
  if (b.getAttribute('aria-selected') === 'true') return;
  haptic('select');
  if (b.dataset.tabTo === 'studio') openStudio(null);
  else { swapIn($('screen-studio'), false); setTab('library'); darkroom.open(); }
}));
async function openStudio(ids) {
  if (!studio) {
    studio = new Studio({ el: $('screen-studio'), backLabel: 'Camera', onBack: () => closeScreens() });
  }
  if (screen !== $('screen-darkroom')) openScreen('darkroom');
  swapIn($('screen-studio'), true); setTab('studio'); showTabs(true);
  if (ids?.length) studio.newPost(ids); else studio.open();
}
function openScreen(name) {
  closeSheet();
  const el = $(name === 'darkroom' ? 'screen-darkroom' : 'screen-sky');
  if (screen && screen !== el) screen.classList.remove('on');
  screen = el; setLevel(false); requestAnimationFrame(() => el.classList.add('on'));
  paused = true; placePreview();
  setTimeout(() => { if (screen) stopCamera(); }, 450);
  if (name === 'darkroom') { darkroom.open(); setTab('library'); }
  showTabs(name === 'darkroom');
}
function closeScreens() {
  if (!screen) return;
  screen.classList.remove('on'); $('screen-studio').classList.remove('on'); showTabs(false); screen = null; paused = false; setModeUI(state.mode); setLevel(state.level);
  if (!camera?.live && !document.hidden) startCamera(); else placePreview();
}
document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', closeScreens));
edgeSwipe($('screen-sky'), closeScreens);

// ---------------------------------------------------------------- capture
// The shutter never waits for a photo: it is free again as soon as the camera has taken the picture, and each
// photo is stored (and, on film, developed) in the background while you keep shooting.
const shutter = $('shutter');
let shutterBusy = false, waiting = 0;
shutter.addEventListener('click', shoot);
async function shoot() {
  if (shutterBusy) return;
  const f = state.mode === 'film' ? film() : null, aspect = f ? '4:3' : state.aspect;
  if (!isNative() && state.hq && !state.night && state.facing === 'environment') { $('file-snap').click(); return; }
  if (!camera?.live) return;
  haptic('medium');
  shutter.classList.remove('press'); void shutter.offsetWidth; shutter.classList.add('press');
  if (state.night) return shootNight(f, aspect);
  shutterBusy = true; waiting++; refreshThumb();
  const free = setTimeout(() => { shutterBusy = false; }, isNative() ? 450 : 0);
  let screenFlash = null;
  if (isNative() && state.facing === 'user' && state.flash === 'on') screenFlash = await screenFlashOn();
  if (!screenFlash && state.flash !== 'on') blink();
  camera.capture({ flash: state.flash, aspect, mirror: state.mirror, save: !f && state.autoSave && isNative(), onThumb: t => quickThumb(t) })
    .then(shot => idle().then(() => addShot(shot, f)))
    .catch(e => toast(String(e?.message || e || 'The photo couldn’t be taken.')))
    .finally(() => { screenFlash?.(); clearTimeout(free); shutterBusy = false; waiting--; refreshThumb(); });
}
// The heavy part of a shot (decode, thumbnail, database, developing) waits until the shutter animation and the
// thumbnail pop have had their frames, so nothing on screen stutters.
const idle = () => new Promise(r => (window.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 250 }) : setTimeout(r, 120)));
// the camera's small preview goes straight into the thumbnail, before the full photo is even read
function quickThumb(dataUrl) {
  if (!dataUrl) return;
  const im = new Image(); im.alt = ''; im.src = dataUrl;
  im.decode().then(() => { roll.querySelector('img')?.remove(); im.className = 'in'; roll.prepend(im); roll.classList.add('has'); thumbKey = 'quick'; }).catch(() => {});
}
async function screenFlashOn() {
  const sf = document.createElement('div'); sf.className = 'screen-flash'; document.body.appendChild(sf);
  await frame(); sf.classList.add('on'); await sleep(320);
  return () => { sf.classList.remove('on'); setTimeout(() => sf.remove(), 300); };
}
async function shootNight(f, aspect) {
  const prog = $('cap-progress');
  shutterBusy = true; prog.hidden = false; shutter.classList.add('stacking');
  const set = p => { prog.style.setProperty('--p', p); shutter.style.setProperty('--p', p); };
  set(0); $('cap-text').textContent = 'Hold still';
  try { const shot = await camera.night({ aspect, onProgress: set, mirror: state.mirror }); blink(); await addShot(shot, f); }
  catch (e) { toast(String(e?.message || e || 'The night photo couldn’t be taken.')); }
  finally { prog.hidden = true; shutter.classList.remove('stacking'); set(0); shutterBusy = false; }
}
let lastBlink = 0;
function blink() { lastBlink = performance.now(); const fl = $('flash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on'); }
$('file-snap').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  addShot({ blob: file }, state.mode === 'film' ? film() : null);
});

// The shot goes straight into the library; a film shot then develops in the background while you keep shooting.
const jobs = new Map();          // id -> { p, preview }
async function addShot({ src, blob, saved = false }, f) {
  let bmp;
  try { bmp = src || await createImageBitmap(blob); } catch { toast('That photo couldn’t be opened.'); return; }
  const original = blob || await toBlob(src, 0.95);
  const w = bmp.width, h = bmp.height;
  const webEv = !f && !isNative() && !state.night && Math.abs(state.ev) > 0.01 ? state.ev : 0;
  const edit = { film: f, adjust: f ? { crop: frameRect(f, w, h) } : webEv ? { exposure: webEv } : null };
  const rec = { source: 'camera', name: f ? stockOf(f.stock).name : state.night ? 'Night' : 'Photo', original, edit, w, h };
  const id = await photos.add(rec); rec.id = id;
  if (!edit.adjust) {
    await photos.patch(id, { thumb: await thumbBlob(bmp) });
    refreshThumb();
    if (state.autoSave && native && !saved) saveToPhotos(original, fileName('Photo'), { quiet: true });
    return;
  }
  const render = await develop(rec, bmp);
  if (render && state.autoSave && native) saveToPhotos(render, fileName(rec.name), { quiet: true });
}
// full render in the background; the thumbnail ring, the developing pill and the viewer follow its progress
async function develop(rec, bmp) {
  const id = rec.id, job = { p: 0, preview: previewOf(bmp, rec.edit) };
  jobs.set(id, job); refreshThumb(); devPill();
  try {
    const c = await renderRecord(rec, { src: bmp, onProgress: p => { job.p = p; ringProgress(); viewerProgress(id, p); } });
    const render = await toBlob(c, 0.93), thumb = await thumbBlob(c);
    await photos.patch(id, { render, thumb });
    return render;
  } catch (e) { toast('The photo couldn’t be developed.'); console.error(e); return null; }
  finally { jobs.delete(id); refreshThumb(); devPill(); viewerDeveloped(id); }
}
function devPill() {
  const n = jobs.size, el = $('dev-pill');
  el.hidden = !n; $('dev-text').textContent = n > 1 ? `Developing ${n}` : 'Developing';
}
// a small cropped copy of the shot for the latent image while it develops
function previewOf(bmp, edit) {
  const r = edit?.adjust?.crop && !edit.adjust.rot90 && !edit.adjust.angle ? edit.adjust.crop : { x: 0, y: 0, w: 1, h: 1 };
  const sw = r.w * bmp.width, sh = r.h * bmp.height, s = 320 / Math.max(sw, sh), c = document.createElement('canvas');
  c.width = Math.round(sw * s); c.height = Math.round(sh * s);
  c.getContext('2d').drawImage(bmp, r.x * bmp.width, r.y * bmp.height, sw, sh, 0, 0, c.width, c.height);
  return c;
}

// ---------------------------------------------------------------- roll thumbnail
// One request at a time decides what the thumbnail shows; a newer request always wins, and an image is only
// swapped in once it has decoded, so the button never flashes empty or shows a broken picture.
const roll = $('btn-roll');
roll.innerHTML = '<svg class="i no-photo" aria-hidden="true"><use href="#i-photos"/></svg><svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24.5"/></svg>';
let thumbReq = 0, thumbKey = null, thumbURL = null;
function ringProgress() {
  const job = [...jobs.values()].pop();
  roll.classList.toggle('busy', !!job); roll.classList.toggle('wait', !job && waiting > 0);
  if (job) roll.style.setProperty('--p', job.p.toFixed(3));
}
async function refreshThumb() {
  const req = ++thumbReq; ringProgress();
  const job = [...jobs.entries()].pop();
  if (job) return showThumb(req, 'job' + job[0], () => job[1].preview.toDataURL('image/jpeg', 0.7));
  const last = await photos.latest().catch(() => null);
  if (req !== thumbReq) return;
  if (!last) return showThumb(req, null);
  let blob = last.thumb;
  if (!blob) {                                 // older records: make the small copy once and keep it
    try { blob = await thumbBlob(await createImageBitmap(last.render || last.original)); photos.patch(last.id, { thumb: blob }); } catch { blob = null; }
    if (req !== thumbReq) return;
  }
  showThumb(req, blob ? 'p' + last.id + ':' + blob.size : null, () => URL.createObjectURL(blob), true);
}
async function showThumb(req, key, make, revoke = false) {
  if (key === thumbKey) return;
  if (!key) { thumbKey = null; roll.classList.remove('has'); roll.querySelector('img')?.remove(); return; }
  const url = make(), im = new Image(); im.alt = '';
  im.src = url;
  try { await im.decode(); } catch { if (revoke) URL.revokeObjectURL(url); return; }
  if (req !== thumbReq) { if (revoke) URL.revokeObjectURL(url); return; }
  const old = roll.querySelector('img'), oldURL = thumbURL;
  thumbKey = key; thumbURL = revoke ? url : null;
  im.className = key.startsWith('job') || !old ? 'in' : '';
  roll.insertBefore(im, roll.querySelector('.ring')); roll.classList.add('has');
  if (old) setTimeout(() => { old.remove(); if (oldURL) URL.revokeObjectURL(oldURL); }, 320);
}
// Your photos: the last shot full screen, with the Darkroom (every photo, projects, Studio) one tap behind it.
// With nothing shot yet, straight to the Darkroom, where photos already on the iPhone can be added.
roll.addEventListener('click', () => openScreen('darkroom'));        // the last photo opens the Darkroom, your whole library
$('vw-library').addEventListener('click', () => { openScreen('darkroom'); setTimeout(closeViewer, 60); });

// ---------------------------------------------------------------- viewer
const V = { list: [], i: 0, on: false };
async function openViewer(list, i) {
  V.list = list; V.i = i; V.on = true; paused = true;
  $('viewer').classList.add('on'); showPhoto();
  $('vw-share').hidden = native && !navigator.canShare;
}
function closeViewer() { V.on = false; $('viewer').classList.remove('on'); paused = !!screen; latentStop(); refreshThumb(); }
let latentRun = 0;
function latentStop() { latentRun++; }
async function showPhoto() {
  const rec = V.list[V.i]; if (!rec) return closeViewer();
  const st = rec.edit?.film ? stockOf(rec.edit.film.stock) : null;
  $('vw-title').textContent = st ? st.name : rec.name || 'Photo';
  $('vw-sub').textContent = when(rec.ts);
  const img = $('vw-img'), lat = $('vw-latent'), job = jobs.get(rec.id);
  latentStop();
  if (job) {
    img.hidden = true; lat.hidden = false; $('vw-dev').hidden = false; viewerProgress(rec.id, job.p);
    const run = latentRun, t0 = performance.now(), box = $('vw-stage');
    const pv = job.preview, s = Math.min(box.clientWidth / pv.width, box.clientHeight / pv.height);
    const w = Math.round(pv.width * s), h = Math.round(pv.height * s);
    lat.style.width = w + 'px'; lat.style.height = h + 'px';
    while (run === latentRun && jobs.has(rec.id)) { drawLatent(lat, pv, { k: 1 - Math.exp(-(performance.now() - t0) / 1600), w, h }); await sleep(70); }
    return;
  }
  lat.hidden = true; $('vw-dev').hidden = true; img.hidden = false;
  const fresh = await photos.get(rec.id); if (fresh) V.list[V.i] = fresh;
  const r = fresh || rec;
  if (needsRender(r)) { const b = await createImageBitmap(r.original); if (!jobs.has(r.id)) develop(r, b); return showPhoto(); }
  img.src = blobURL('viewer', r.render || r.original);
}
function viewerProgress(id, p) { if (V.on && V.list[V.i]?.id === id) $('vw-dev-bar').style.width = (p * 100).toFixed(1) + '%'; }
async function viewerDeveloped(id) {
  if (!V.on || V.list[V.i]?.id !== id) return;
  await showPhoto();
  const img = $('vw-img');
  img.animate([{ opacity: 0, filter: 'brightness(.2)' }, { opacity: 1, filter: 'brightness(1)' }], { duration: 900, easing: 'cubic-bezier(.23,1,.32,1)' });
}
$('vw-close').addEventListener('click', closeViewer);
$('vw-save').addEventListener('click', async () => { const r = V.list[V.i]; if (r && !jobs.has(r.id)) saveToPhotos(r.render || r.original, fileName(r.name, r.ts)); });
$('vw-share').addEventListener('click', async () => { const r = V.list[V.i]; if (r && !jobs.has(r.id)) share(r.render || r.original, fileName(r.name, r.ts)); });
$('vw-del').addEventListener('click', async () => {
  const r = V.list[V.i]; if (!r) return;
  const ok = await actionSheet({ message: 'This photo will be deleted from Pardus. Copies already in Photos stay there.', actions: [{ label: 'Delete Photo', destructive: true, value: 'del' }] });
  if (ok !== 'del') return;
  await photos.del(r.id); haptic('rigid');
  V.list.splice(V.i, 1); if (V.i >= V.list.length) V.i = V.list.length - 1;
  if (V.i < 0) closeViewer(); else showPhoto();
  refreshThumb();
});
$('vw-edit').addEventListener('click', () => {
  const r = V.list[V.i]; if (!r || jobs.has(r.id)) return;
  darkroom.openEditor(r.id, { onDone: async () => { const f = await photos.get(r.id); if (f) { V.list[V.i] = f; showPhoto(); } refreshThumb(); } });
});
// swipe left/right through photos, down to close
(() => {
  const st = $('vw-stage'); let p = null;
  st.addEventListener('pointerdown', e => { p = { x: e.clientX, y: e.clientY, t: performance.now() }; st.setPointerCapture(e.pointerId); });
  st.addEventListener('pointermove', e => {
    if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y, img = $('vw-img');
    img.style.transition = 'none';
    img.style.transform = Math.abs(dy) > Math.abs(dx) && dy > 0 ? `translateY(${dy}px) scale(${Math.max(0.8, 1 - dy / 1600)})` : `translateX(${dx}px)`;
    $('viewer').style.backgroundColor = Math.abs(dy) > Math.abs(dx) && dy > 0 ? `rgba(0,0,0,${Math.max(0.3, 1 - dy / 400)})` : '';
  });
  const end = e => {
    if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y, v = Math.abs(dx) / Math.max(1, performance.now() - p.t); p = null;
    const img = $('vw-img'); img.style.transition = ''; img.style.transform = ''; $('viewer').style.backgroundColor = '';
    if (dy > 110 && dy > Math.abs(dx)) return closeViewer();
    if (Math.abs(dx) > 70 || (v > 0.5 && Math.abs(dx) > 30)) {
      const n = V.i + (dx < 0 ? 1 : -1);
      if (n >= 0 && n < V.list.length) { V.i = n; showPhoto(); haptic('select'); }
    }
  };
  st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
})();

// ---------------------------------------------------------------- sheets
let openSheetEl = null;
function showSheet(id) {
  closeSheet(); openSheetEl = $(id); openSheetEl.classList.remove('full'); openSheetEl.classList.add('on');
  const detent = openSheetEl.classList.contains('detent');
  $('scrim').classList.toggle('clear', detent); $('scrim').classList.add('on');
  if (detent) liftViewfinder(true);
}
function closeSheet() {
  if (!openSheetEl) return; openSheetEl.classList.remove('on'); $('scrim').classList.remove('on'); openSheetEl = null;
  liftViewfinder(false); filmThumbJob++; filmLive = false; syncCamera();
}
// with the film list at half height, the picture scales into the space above it and stays live
function liftViewfinder(on) {
  cam.classList.toggle('lifted', on);
  if (!on) { vfbox.style.transform = ''; lift = 1; placePreview(0.45); return; }
  const sheetTop = innerHeight * 0.48;
  lift = Math.min(1, (sheetTop - L.top - 10) / L.h);
  vfbox.style.transform = `scale(${lift.toFixed(3)})`;
  placePreview(0.45);
}
$('scrim').addEventListener('click', closeSheet);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeSheet));
document.querySelectorAll('.sheet').forEach(sh => sheetGestures(sh, closeSheet));
$('btn-film').addEventListener('click', () => { showSheet('sheet-film'); filmThumbs(); });
$('btn-settings').addEventListener('click', () => { renderSettings(); showSheet('sheet-settings'); });

// film list
let filmSrc = 'example', filmThumbJob = 0, filmLive = false;
(function buildFilmList() {
  const list = $('film-list');
  for (const [title, ids] of GROUPS) {
    const h = document.createElement('div'); h.className = 'film-group'; h.textContent = title; list.appendChild(h);
    const box = document.createElement('div'); box.className = 'films'; box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', title);
    for (const id of ids) {
      const st = stockOf(id), b = document.createElement('button');
      b.className = 'film'; b.dataset.id = id; b.setAttribute('role', 'radio');
      b.innerHTML = `<canvas width="124" height="164" aria-hidden="true"></canvas><div><div class="name">${esc(st.name)}</div><div class="for">${esc(BEST_FOR[id] || '')}</div><div class="meta">${esc(filmMeta(st))}</div></div><svg class="i check" aria-hidden="true"><use href="#i-check"/></svg>`;
      b.addEventListener('click', () => {
        if (state.stock === id) return;
        state.stock = id; if (!st.formats.includes(state.format)) state.format = null; state.age = null;
        save(); refresh(); layout(); haptic('select');
      });
      box.appendChild(b);
    }
    list.appendChild(box);
  }
})();
document.querySelectorAll('#film-src button').forEach(b => b.addEventListener('click', () => {
  filmSrc = b.dataset.src; document.querySelectorAll('#film-src button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  filmThumbs();
}));
const exampleCache = new Map();
async function filmThumbs() {
  const job = ++filmThumbJob, sheet = $('sheet-film');
  filmLive = filmSrc === 'live'; syncCamera();
  if (filmSrc === 'example') {
    const src = await sample().catch(() => null); if (!src) return;
    for (const b of document.querySelectorAll('#film-list .film')) {
      if (job !== filmThumbJob) return;
      const st = stockOf(b.dataset.id), fmt = st.formats.includes(state.format) ? state.format : st.defaultFormat, key = st.id + fmt;
      let c = exampleCache.get(key);
      if (!c) { c = developSmall(src, { ...FILM_DEFAULT, stock: st.id, format: fmt }, 200); exampleCache.set(key, c); await frame(); }
      const cv = b.querySelector('canvas'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); cover(cv, c);
    }
    return;
  }
  // your view: the live scene developed on every film, refreshed about once a second while the list is open
  while (job === filmThumbJob && sheet.classList.contains('on')) {
    const src = await camera?.snapshot?.(320).catch(() => null);
    if (!src) { await sleep(300); continue; }
    const body = $('film-list').getBoundingClientRect();
    for (const b of document.querySelectorAll('#film-list .film')) {
      if (job !== filmThumbJob) return;
      const r = b.getBoundingClientRect(); if (r.bottom < body.top || r.top > body.bottom) continue;
      const st = stockOf(b.dataset.id), fmt = st.formats.includes(state.format) ? state.format : st.defaultFormat;
      cover(b.querySelector('canvas'), developSmall(src, { ...FILM_DEFAULT, stock: st.id, format: fmt }, 200));
      await frame();
    }
    await sleep(900);
  }
}

// settings
function renderSettings() {
  const st = stockOf(state.stock), f = film(), fmt = formatOf(f), age = state.age ?? st.defaultAge ?? 0;
  const seg = (name, options, cur) => `<div class="seg" role="group" aria-label="${name}">${options.map(([v, l]) => `<button data-set="${name}" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${esc(l)}</button>`).join('')}</div>`;
  const range = (name, min, max, step, val) => `<input type="range" data-range="${name}" min="${min}" max="${max}" step="${step}" value="${val}" style="--p:${((val - min) / (max - min) * 100).toFixed(1)}%" aria-label="${name}">`;
  const tog = (name, label, on, note = '') => `<label class="cell"><span class="grow">${esc(label)}${note ? `<div class="note">${esc(note)}</div>` : ''}</span><input class="switch" type="checkbox" role="switch" data-toggle="${name}" ${on ? 'checked' : ''}></label>`;
  const x = v => v.toFixed(1) + '×';
  $('settings-body').innerHTML = `
    <div class="group-title">Composition</div>
    <div class="cells">
      <div class="cell stack"><div class="row"><span>Aspect ratio</span><span class="val">${state.aspect === '1:1' ? 'Square' : state.aspect}</span></div>${seg('aspect', [['1:1', 'Square'], ['4:3', '4:3'], ['16:9', '16:9']], state.aspect)}<div class="note">For photos. On film, the frame size sets the shape.</div></div>
      ${tog('grid', 'Grid', state.grid, 'Rule-of-thirds lines to line up the horizon and your subject.')}
      ${tog('level', 'Level', state.level, 'Turns amber when the camera is straight, held up or pointed down.')}
    </div>
    <div class="group-title">Film · ${esc(st.name)}</div>
    <div class="cells">
      <div class="cell stack"><div class="row"><span>Frame size</span><span class="val">${esc(FORMATS[fmt].name)}</span></div>${seg('format', st.formats.map(k => [k, FORMATS[k].name]), fmt)}<div class="note">${esc(FORMAT_NOTES[fmt] || '')}</div></div>
      <div class="cell stack"><div class="row"><span>Light</span></div>${seg('light', LIGHTS.map(l => [l[0], l[1]]), state.light)}<div class="note">${esc(LIGHTS.find(l => l[0] === state.light)[2])}</div></div>
      <div class="cell stack"><div class="row"><span>Development</span></div>${seg('push', [[-1, 'Pull'], [0, 'Normal'], [1, 'Push 1'], [2, 'Push 2']], state.push)}<div class="note">Pushing develops longer so the film acts faster: brighter in the dark, more contrast and grain.</div></div>
      <div class="cell stack"><div class="row"><span>Grain</span><span class="val" id="v-grain">${x(state.grain)}</span></div>${range('grain', 0, 2, 0.1, state.grain)}</div>
      <div class="cell stack"><div class="row"><span>Glow</span><span class="val" id="v-halation">${x(state.halation)}</span></div>${range('halation', 0, 3, 0.1, state.halation)}<div class="note">Red glow around bright lights, from light bouncing off the film base.</div></div>
      <div class="cell stack"><div class="row"><span>Lens character</span><span class="val" id="v-lens">${x(state.lens)}</span></div>${range('lens', 0, 2, 0.1, state.lens)}</div>
      <div class="cell stack"><div class="row"><span>Age</span><span class="val" id="v-age">${age ? `${age} decade${age === 1 ? '' : 's'}` : 'New'}</span></div>${range('age', 0, 6, 0.5, age)}</div>
      <button class="cell link" id="btn-reset">Reset film settings</button>
    </div>
    <div class="footnote">1× is the film’s real, measured character at this frame size.</div>
    <div class="group-title">Camera</div>
    <div class="cells">
      ${native ? tog('autoSave', 'Save to camera roll', state.autoSave, state.autoSave ? 'Every photo also goes to your iPhone camera roll as you shoot.' : 'Photos stay in Pardus. Export them from the Darkroom when you want them.') : tog('hq', 'Full resolution', state.hq, 'The shutter opens the iPhone camera for a full-size photo, then Pardus develops it.')}
      ${tog('mirror', 'Mirror front camera', state.mirror, 'Selfies come out as you saw them on screen.')}
    </div>
    <div class="group-title">About</div>
    <div class="cells">
      <div class="cell"><span class="grow">Pardus</span><span class="val" id="v-version">${native ? '' : 'Web'}</span></div>
      <div class="cell stack"><div class="note">Film data from Kodak, Fujifilm and Ilford datasheets. Example photo by Christian Gertenbach and panther silhouette by Margot Michaud, both public domain (CC0).</div></div>
    </div>`;
  const body = $('settings-body');
  body.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.set, v = b.dataset.v; state[k] = k === 'push' ? +v : v; save(); refresh(); layout(); renderSettings(); haptic('select');
  }));
  body.querySelectorAll('[data-range]').forEach(r => r.addEventListener('input', () => {
    const k = r.dataset.range, v = +r.value; state[k] = v; save();
    r.style.setProperty('--p', ((v - r.min) / (r.max - r.min) * 100).toFixed(1) + '%');
    $('v-' + k).textContent = k === 'age' ? (v ? `${v} decade${v === 1 ? '' : 's'}` : 'New') : x(v);
  }));
  body.querySelectorAll('[data-toggle]').forEach(t => t.addEventListener('change', () => { state[t.dataset.toggle] = t.checked; save(); refresh(); haptic('select'); if (t.dataset.toggle === 'autoSave') renderSettings(); }));
  $('btn-reset').addEventListener('click', () => { Object.assign(state, { format: null, ev: 0, light: 'auto', grain: 1, halation: 1, lens: 1, age: null, push: 0 }); save(); refresh(); layout(); syncCamera(); renderSettings(); });
  if (native) nativeCall({ cmd: 'info' }).then(r => { const v = $('v-version'); if (v) v.textContent = r.build ? `Build ${r.build}` : 'Version ' + r.version; }).catch(() => {});
}

// ---------------------------------------------------------------- flip
$('btn-flip').addEventListener('click', async () => {
  state.facing = state.facing === 'user' ? 'environment' : 'user'; save(); haptic('light'); Z = 1; hideFocus();
  const b = $('btn-flip'); b.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(180deg)' }], { duration: 380, easing: 'cubic-bezier(.23,1,.32,1)' });
  vfbox.animate([{ filter: 'blur(0)' }, { filter: 'blur(14px)', opacity: 0.6 }, { filter: 'blur(0)' }], { duration: 650, easing: 'ease-in-out' });
  await startCamera();
});

// ---------------------------------------------------------------- night sky
const skyCard = (icon, title, text, spec, cmd, label) => `<div class="sky-card"><h3><svg class="i" aria-hidden="true"><use href="#${icon}"/></svg>${title}</h3><p>${text}</p>
  <dl class="spec">${spec.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${native ? `<button class="btn-primary sky-go" data-sky="${cmd}">${label}</button>` : ''}</div>`;
$('sky-body').innerHTML = `
  <h1 class="large-title">Night sky</h1>
  <p class="lede">${native ? 'The sky needs exposures the normal camera won’t set. These modes take control of the camera directly.' : 'The sky needs exposures a web page can’t set. These modes come with the Pardus app for iPhone.'}</p>
  ${skyCard('i-moon', 'Moon', 'The Moon is in full sunlight, so automatic exposure blows it out to a white disc. Pardus locks a sunlit exposure on the 2× lens and keeps the RAW file, so the craters hold their detail.', [['Exposure', '≈ 1/2400 s, ISO 50'], ['Lens', '2× (52 mm)'], ['Saved', 'Photo and RAW']], 'moon', 'Shoot the Moon')}
  ${skyCard('i-sky', 'Stars and the Milky Way', 'On a tripod, Pardus takes one-second frames, lines them up on the stars and stacks them, after measuring the sensor’s own noise with the lens covered.', [['Each frame', '1 s, ISO 800–3200'], ['Stack', '60–300 frames'], ['Focus', 'Near infinity']], 'stars', 'Stack the stars')}`;
document.querySelectorAll('.sky-go').forEach(b => b.addEventListener('click', async () => {
  stopCamera();
  try {
    const r = await nativeCall({ cmd: b.dataset.sky });
    if (r?.url) { const blob = await loadPublished(r.url); const id = await photos.add({ source: 'import', name: b.dataset.sky === 'moon' ? 'Moon' : 'Stars', original: blob, edit: { film: null, adjust: null }, thumb: await thumbBlob(await createImageBitmap(blob)) }); closeScreens(); openScreen('darkroom'); darkroom.openEditor(id); }
  } catch (e) { toast(String(e?.message || e)); }
}));

// ---------------------------------------------------------------- start
refresh(); layout(); refreshThumb();
document.addEventListener('visibilitychange', () => { setLevel(!document.hidden && !screen && state.level); if (document.hidden) stopCamera(); else if (!screen && !V.on) startCamera(); });
const firstRun = !localStorage.getItem('pardus.seen');
if (!firstRun || native) startCamera();
launch({ firstRun, ready: firstRun ? Promise.resolve() : (startP || Promise.resolve()) }).then(() => {
  localStorage.setItem('pardus.seen', '1');
  if (!camera?.live) startCamera();
  layout();
});
sample().catch(() => {});                           // warm the example photo for the film list
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// test hooks for the screenshot harness (no effect in normal use)
window.__pardus = { state, setZoom, focusAt, layout, openStudio, get camera() { return camera; } };
