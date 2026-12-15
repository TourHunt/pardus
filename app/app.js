// Pardus camera: modes, island-aware layout, flash, night mode, lenses, non-blocking capture, viewer, sheets.
import { FilmRenderer } from './engine/gl.js';
import { FORMATS, GROUPS, LIGHTS, BEST_FOR, FORMAT_NOTES, FILM_DEFAULT, stockOf, formatOf, filmOnly, filmLines, filmMeta,
  params, inputSpace, developSmall, frameRect, cover, toBlob, thumbBlob, sample } from './film.js';
import { photos, blobURL } from './store.js';
import { stack } from './night.js';
import { launch } from './brand/intro.js';
import { drawLatent } from './brand/latent.js';
import { renderRecord, needsRender } from './pipeline.js';
import { Darkroom } from './darkroom.js';
import { $, native, nativeCall, sleep, frame, haptic, toast, actionSheet, saveToPhotos, share, fileName, when, sheetGestures, edgeSwipe, esc } from './ui.js';

// ---------------------------------------------------------------- state
const DEFAULTS = { ...FILM_DEFAULT, mode: 'photo', facing: 'environment', flash: 'off', night: false, zoom: 1, grid: false, autoSave: !!native, mirror: true, hq: false };
const state = { ...DEFAULTS, ...safeJSON(localStorage.getItem('pardus.v2')) };
state.night = false;                                  // night mode is per-session, like the Camera app
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
const save = () => localStorage.setItem('pardus.v2', JSON.stringify(state));
const film = () => filmOnly(state);
const cam = $('cam');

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

// ---------------------------------------------------------------- layout: work with and around the Dynamic Island
const probe = Object.assign(document.createElement('div'), { ariaHidden: 'true' });
probe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;padding:var(--st) 0 var(--sb) 0';
document.body.appendChild(probe);
function insets() { const cs = getComputedStyle(probe); return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 }; }
function vfAspect() {                                   // width / height of the viewfinder
  if (state.mode !== 'film') return 3 / 4;
  const p = FORMATS[formatOf(film())].proj; return Math.min(p[0], p[1]) / Math.max(p[0], p[1]);
}
const L = { top: 0, h: 0 };
function layout() {
  const W = innerWidth, H = innerHeight, { top, bottom } = insets(), root = document.documentElement.style;
  // the island sits in the top inset; controls flank it at its height, the picture starts below it
  const rowTop = top >= 44 ? Math.round(top / 2 - 18) : 8;
  const stageTop = Math.max(top, rowTop + 36) + 8;
  const panelH = 174 + bottom + 8;
  const avail = H - stageTop - panelH - 6, ar = vfAspect();
  let w = W, h = W / ar; if (h > avail) { h = avail; w = h * ar; }
  w = Math.round(w); h = Math.round(h);
  const vfTop = Math.round(stageTop + Math.max(0, avail - h) * 0.45);
  root.setProperty('--row-top', rowTop + 'px'); root.setProperty('--vf-top', vfTop + 'px');
  root.setProperty('--vf-left', Math.round((W - w) / 2) + 'px'); root.setProperty('--vf-w', w + 'px'); root.setProperty('--vf-h', h + 'px');
  L.top = vfTop; L.h = h;
  placeModes(); if (cam.classList.contains('ev-open')) drawDial();
  if (cam.classList.contains('lifted')) liftViewfinder(true);
}
addEventListener('resize', layout);
addEventListener('pardus-insets', layout);

// ---------------------------------------------------------------- camera
const video = $('vid');
let stream = null, track = null, live = false, paused = false, frameN = 1, lastFrame = 0, uwId = null, digital = 1, startP = null;

function startCamera() { startP = start(); return startP; }
async function start() {
  if (!navigator.mediaDevices?.getUserMedia) { gate('No camera here', 'Open Pardus from its Home Screen icon, or in Safari over HTTPS.', null); return; }
  stopCamera();
  const v = { width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30 } };
  if (state.facing === 'environment' && state.zoom < 1 && uwId) v.deviceId = { exact: uwId }; else v.facingMode = state.facing;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: v });
    video.srcObject = stream; await video.play();
    track = stream.getVideoTracks()[0]; live = true; $('gate-msg').hidden = true;
    cam.classList.toggle('mirror', state.facing === 'user');
    if (!uwId) await findLenses();
    applyZoom(); buildZooms(); refreshFlash();
  } catch (e) {
    live = false;
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    gate(denied ? 'Camera access is off' : 'The camera didn’t start', denied ? 'Allow camera access for Pardus in Settings, then try again.' : 'Another app may be using it. Close it and try again.', 'Try again');
  }
}
function stopCamera() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; track = null; live = false; }
async function findLenses() {
  try { const ds = await navigator.mediaDevices.enumerateDevices(); uwId = ds.find(d => d.kind === 'videoinput' && /ultra ?wide/i.test(d.label))?.deviceId || null; } catch { uwId = null; }
}
function gate(title, text, action) {
  $('gate-title').textContent = title; $('gate-text').textContent = text;
  $('btn-start').hidden = !action; if (action) $('btn-start').textContent = action;
  $('gate-msg').hidden = false;
}
$('btn-start').addEventListener('click', startCamera);

// lenses: 0.5 only where the ultra wide is really there; 2× is the camera's zoom, or a centre crop of the full sensor
const zoomSteps = () => (state.facing === 'user' ? [] : [uwId ? 0.5 : null, 1, 2].filter(Boolean));
function applyZoom() {
  if (state.facing === 'user' && state.zoom !== 1) state.zoom = 1;
  digital = 1;
  const cap = track?.getCapabilities?.().zoom;
  if (state.zoom === 2) {
    if (cap && cap.max >= 2) track.applyConstraints({ advanced: [{ zoom: 2 }] }).catch(() => {});
    else digital = 2;
  } else if (cap && state.zoom === 1) track.applyConstraints({ advanced: [{ zoom: Math.max(cap.min, 1) }] }).catch(() => {});
  document.documentElement.style.setProperty('--dz', digital);
}
function buildZooms() {
  const box = $('zooms'), steps = zoomSteps();
  box.hidden = steps.length < 2; box.innerHTML = '';
  for (const z of steps) {
    const b = document.createElement('button'), on = z === state.zoom;
    b.textContent = (z < 1 ? '.5' : z) + (on ? '×' : ''); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', `${z}× lens`);
    b.addEventListener('click', async () => {
      if (z === state.zoom) return;
      const needRestart = (z < 1) !== (state.zoom < 1);
      state.zoom = z; save(); haptic('select');
      if (needRestart) await startCamera(); else { applyZoom(); buildZooms(); }
    });
    box.appendChild(b);
  }
}

// ---------------------------------------------------------------- preview loop (film mode renders; photo mode shows the camera as is)
function previewSize() { const dpr = Math.min(devicePixelRatio || 1, 2); return Math.min(1600, Math.max(320, Math.round(Math.max(vf.clientWidth, vf.clientHeight) * dpr))); }
function loop(now) {
  requestAnimationFrame(loop);
  if (!vfR || !live || paused || state.mode !== 'film' || video.readyState < 2) return;
  if (now - lastFrame < 31) return;
  lastFrame = now;
  vfR.setSource(video);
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
  const evOn = Math.abs(state.ev) > 0.01;
  $('ev-badge').hidden = !evOn || cam.classList.contains('ev-open'); $('ev-badge-v').textContent = evText(state.ev);
  $('grid-lines').hidden = !state.grid;
  $('shutter').setAttribute('aria-label', state.night ? 'Take night photo' : state.mode === 'film' ? 'Take photo on film' : 'Take photo');
  document.querySelectorAll('#film-list .film').forEach(el => el.setAttribute('aria-checked', String(el.dataset.id === state.stock)));
  refreshFlash(); setModeUI(state.mode);
}
const evText = v => (Math.abs(v) < 0.05 ? '0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1));
let hintT = 0;
function hint(text, ms = 2600) { const h = $('hint'); h.textContent = text; h.classList.toggle('on', !!text); clearTimeout(hintT); if (text) hintT = setTimeout(() => h.classList.remove('on'), ms); }

// ---------------------------------------------------------------- flash + night mode
const torchOK = () => !!track?.getCapabilities?.().torch;
const flashAvailable = () => (native && state.facing === 'environment') || state.facing === 'user' || torchOK();
function refreshFlash() {
  const b = $('btn-flash'), modes = native && state.facing === 'environment' ? ['off', 'auto', 'on'] : ['off', 'on'];
  if (!modes.includes(state.flash)) state.flash = 'off';
  b.hidden = !flashAvailable();
  b.querySelector('use').setAttribute('href', state.flash === 'off' ? '#i-flash-off' : '#i-flash');
  b.setAttribute('aria-pressed', String(state.flash === 'on')); b.classList.toggle('auto', state.flash === 'auto');
  b.setAttribute('aria-label', `Flash ${state.flash}`);
  return modes;
}
$('btn-flash').addEventListener('click', () => {
  const modes = refreshFlash(); state.flash = modes[(modes.indexOf(state.flash) + 1) % modes.length];
  if (state.flash !== 'off' && state.night) state.night = false;
  save(); refresh(); haptic('select');
  hint(state.flash === 'auto' ? 'Flash auto' : state.flash === 'on' ? 'Flash on' : 'Flash off', 1200);
});
$('btn-nightmode').addEventListener('click', () => {
  state.night = !state.night; if (state.night) state.flash = 'off';
  refresh(); haptic('select');
  hint(state.night ? 'Night mode: hold still while it gathers light' : 'Night mode off', 1800);
});

// ---------------------------------------------------------------- exposure dial
const dial = $('dial'), dialCanvas = dial.querySelector('canvas'), PX_PER_STOP = 56;
function drawDial() {
  const w = dial.clientWidth, h = dial.clientHeight; if (!w) return;
  const dpr = Math.min(devicePixelRatio || 1, 3);
  dialCanvas.width = w * dpr; dialCanvas.height = h * dpr;
  const g = dialCanvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  g.font = '600 11px -apple-system, system-ui, sans-serif'; g.textAlign = 'center';
  for (let s = -3; s <= 3 + 1e-6; s += 1 / 3) {
    const x = w / 2 + (s - state.ev) * PX_PER_STOP; if (x < -10 || x > w + 10) continue;
    const major = Math.abs(s - Math.round(s)) < 1e-6;
    g.fillStyle = major ? 'rgba(245,243,239,.9)' : 'rgba(245,243,239,.35)';
    g.fillRect(Math.round(x) - 0.5, h - (major ? 18 : 13), 1, major ? 12 : 7);
    if (major) { const r = Math.round(s); g.fillText(r === 0 ? '0' : (r > 0 ? '+' : '−') + Math.abs(r), x, h - 25); }
  }
}
function setEvOpen(open) {
  cam.classList.toggle('ev-open', open); dial.hidden = !open;
  $('btn-ev').setAttribute('aria-expanded', String(open));
  if (open) { drawDial(); hint(`Exposure ${evText(state.ev)}`, 1500); }
  refresh();
}
$('btn-ev').addEventListener('click', () => { setEvOpen(!cam.classList.contains('ev-open')); haptic('select'); });
let drag = null;
dial.addEventListener('pointerdown', e => { drag = { x: e.clientX, ev: state.ev }; dial.setPointerCapture(e.pointerId); });
dial.addEventListener('pointermove', e => {
  if (!drag) return;
  const v = Math.max(-3, Math.min(3, drag.ev - (e.clientX - drag.x) / PX_PER_STOP)), snapped = Math.round(v * 3) / 3;
  if (snapped !== state.ev) { state.ev = snapped; dial.setAttribute('aria-valuenow', String(snapped)); haptic('select'); hint(`Exposure ${evText(snapped)}`, 1500); }
  drawDial();
});
dial.addEventListener('pointerup', () => { drag = null; save(); });
dial.addEventListener('dblclick', () => { state.ev = 0; save(); drawDial(); hint('Exposure 0', 1200); });
dial.addEventListener('keydown', e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  state.ev = Math.max(-3, Math.min(3, state.ev + (e.key === 'ArrowRight' ? 1 / 3 : -1 / 3))); save(); drawDial();
});

// ---------------------------------------------------------------- modes
const MODES = ['darkroom', 'photo', 'film', 'sky'];
let shownMode = state.mode;
function setModeUI(m) {
  shownMode = m;
  document.querySelectorAll('.mode').forEach(b => (b.dataset.mode === m ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  placeModes();
}
function placeModes() {
  const b = document.querySelector(`.mode[data-mode="${shownMode}"]`), box = $('modes'); if (!b) return;
  $('modes-track').style.transform = `translateX(${Math.round(box.clientWidth / 2 - (b.offsetLeft + b.offsetWidth / 2))}px)`;
}
function goMode(m) {
  if (m === shownMode && (m === 'photo' || m === 'film')) return;
  haptic('select');
  if (m === 'darkroom') { setModeUI('darkroom'); openScreen('darkroom'); return; }
  if (m === 'sky') { setModeUI('sky'); openScreen('sky'); return; }
  closeScreens();
  state.mode = m; save(); setEvOpen(false); refresh(); layout();
  hint(m === 'film' ? `${stockOf(state.stock).name}` : '', 1200);
}
document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => goMode(b.dataset.mode)));
// swipe across the viewfinder to step through the modes, as in the Camera app
(() => {
  let p = null; const el = $('vfbox');
  el.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; p = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', e => {
    if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p = null;
    if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
    const i = MODES.indexOf(state.mode) + (dx < 0 ? 1 : -1);
    if (i >= 0 && i < MODES.length) goMode(MODES[i]);
  });
})();

// ---------------------------------------------------------------- screens (darkroom, night sky)
let screen = null;
const darkroom = new Darkroom({ el: $('screen-darkroom'), onBack: () => closeScreens(), onLibraryChange: () => refreshThumb() });
function openScreen(name) {
  closeSheet();
  const el = $(name === 'darkroom' ? 'screen-darkroom' : 'screen-sky');
  if (screen && screen !== el) screen.classList.remove('on');
  screen = el; requestAnimationFrame(() => el.classList.add('on'));
  paused = true; setTimeout(() => { if (screen) stopCamera(); }, 450);
  if (name === 'darkroom') darkroom.open();
}
function closeScreens() {
  if (!screen) return;
  screen.classList.remove('on'); screen = null; paused = false; setModeUI(state.mode);
  if (!live && !document.hidden) startCamera();
}
document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', closeScreens));
edgeSwipe($('screen-sky'), closeScreens);

// ---------------------------------------------------------------- capture
const shutter = $('shutter');
let shooting = false;
shutter.addEventListener('click', shoot);
async function shoot() {
  if (shooting) return;
  const f = state.mode === 'film' ? film() : null;
  if (!native && state.hq && !state.night && state.facing === 'environment') { $('file-snap').click(); return; }
  if (!live) return;
  shooting = true; haptic('medium');
  shutter.classList.remove('press'); void shutter.offsetWidth; shutter.classList.add('press');
  try {
    let shot;
    if (state.night) shot = { src: await captureNight() };
    else if (native && state.facing === 'environment') shot = await captureNative(f);
    else shot = { src: await captureWeb() };
    blink();
    addShot(shot, f);
  } catch (e) { toast(String(e?.message || e || 'The photo couldn’t be taken.')); }
  finally { shooting = false; }
}
function blink() { const fl = $('flash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on'); }

function grabFrame() {
  const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0); return c;
}
// what the preview shows: the digital 2× crop, and the front camera mirrored like a mirror
function finish(src) {
  const mirror = state.facing === 'user' && state.mirror, z = digital;
  if (z === 1 && !mirror) return src;
  const sw = src.width / z, sh = src.height / z, c = document.createElement('canvas');
  c.width = Math.round(sw); c.height = Math.round(sh);
  const g = c.getContext('2d'); if (mirror) { g.translate(c.width, 0); g.scale(-1, 1); }
  g.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, c.width, c.height);
  return c;
}
async function captureWeb() {
  const front = state.facing === 'user';
  if (state.flash === 'on' && front) {           // screen flash: a white screen lights the face
    const sf = document.createElement('div'); sf.className = 'screen-flash'; document.body.appendChild(sf);
    await frame(); sf.classList.add('on'); await sleep(380);
    const c = grabFrame(); sf.classList.remove('on'); setTimeout(() => sf.remove(), 300); return finish(c);
  }
  if (state.flash === 'on' && torchOK()) {
    await track.applyConstraints({ advanced: [{ torch: true }] }).catch(() => {}); await sleep(450);
    const c = grabFrame(); track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {}); return finish(c);
  }
  return finish(grabFrame());
}
async function captureNight() {
  const prog = $('cap-progress');
  prog.hidden = false; shutter.classList.add('stacking');
  const set = p => { prog.style.setProperty('--p', p); shutter.style.setProperty('--p', p); };
  set(0); $('cap-text').textContent = 'Hold still';
  try { return finish(await stack(video, { frames: 14, onProgress: set })); }
  finally { prog.hidden = true; shutter.classList.remove('stacking'); set(0); }
}
// in the app, the shutter hands the camera to native code for one full-quality still (the preview freezes meanwhile)
async function captureNative(f) {
  holdFrame(true); stopCamera();
  try {
    const r = await nativeCall({ cmd: 'capture', flash: state.flash, zoom: state.zoom, ev: f ? 0 : state.ev, save: !f && state.autoSave });
    return { blob: await (await fetch(r.url)).blob(), saved: !!r.saved };
  } finally { startCamera().then(() => setTimeout(() => holdFrame(false), 120)); }
}
function holdFrame(on) {
  const h = $('vf-hold');
  if (!on) { h.hidden = true; return; }
  const src = state.mode === 'film' ? vf : video, w = h.clientWidth || vf.clientWidth, hh = h.clientHeight || vf.clientHeight;
  h.width = Math.max(2, w); h.height = Math.max(2, hh); h.hidden = false;
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height; if (!sw) return;
  const s = Math.max(h.width / sw, h.height / sh), g = h.getContext('2d');
  g.drawImage(src, (h.width - sw * s) / 2, (h.height - sh * s) / 2, sw * s, sh * s);
}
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
  const webEv = !f && !(native && state.facing === 'environment' && !state.night) && Math.abs(state.ev) > 0.01 ? state.ev : 0;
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
// full render in the background; the thumbnail ring and the viewer follow its progress
async function develop(rec, bmp) {
  const id = rec.id, job = { p: 0, preview: previewOf(bmp, rec.edit) };
  jobs.set(id, job); refreshThumb(job);
  try {
    const c = await renderRecord(rec, { src: bmp, onProgress: p => { job.p = p; refreshThumb(job); viewerProgress(id, p); } });
    const render = await toBlob(c, 0.93), thumb = await thumbBlob(c);
    await photos.patch(id, { render, thumb });
    return render;
  } catch (e) { toast('The photo couldn’t be developed.'); console.error(e); return null; }
  finally { jobs.delete(id); refreshThumb(); viewerDeveloped(id); }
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
async function refreshThumb(job) {
  const b = $('btn-roll');
  if (job) { b.classList.add('busy'); b.style.setProperty('--p', job.p.toFixed(3)); if (!b.querySelector('img')) setThumbImg(b, null, job.preview); return; }
  if (jobs.size) return;
  b.classList.remove('busy');
  const last = await photos.latest().catch(() => null);
  setThumbImg(b, last ? last.thumb || last.render || last.original : null);
}
function setThumbImg(b, blob, canvas) {
  const ring = b.querySelector('.ring');
  if (!blob && !canvas) { b.innerHTML = '<svg class="i"><use href="#i-photos"/></svg>'; b.appendChild(ring); return; }
  const src = blob ? blobURL('roll-thumb', blob) : canvas.toDataURL('image/jpeg', 0.7);
  const old = b.querySelector('img'); if (old && old.src === src) return;
  const im = new Image(); im.alt = ''; im.src = src; b.innerHTML = ''; b.appendChild(im); b.appendChild(ring);
}
$('btn-roll').addEventListener('click', async () => { const list = await photos.camera(); if (list.length) openViewer(list, 0); else toast('Photos you take appear here'); });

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
  liftViewfinder(false); filmThumbJob++;
}
// with the film list at half height, the picture scales into the space above it and stays live
function liftViewfinder(on) {
  const el = $('vfbox');
  cam.classList.toggle('lifted', on);
  if (!on) { el.style.transform = ''; return; }
  const sheetTop = innerHeight * 0.48, s = Math.min(1, (sheetTop - L.top - 10) / L.h);
  el.style.transform = `scale(${s.toFixed(3)})`;
}
$('scrim').addEventListener('click', closeSheet);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeSheet));
document.querySelectorAll('.sheet').forEach(sh => sheetGestures(sh, closeSheet));
$('btn-film').addEventListener('click', () => { showSheet('sheet-film'); filmThumbs(); });
$('btn-settings').addEventListener('click', () => { renderSettings(); showSheet('sheet-settings'); });

// film list
let filmSrc = 'example', filmThumbJob = 0;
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
    if (!live || video.readyState < 2) { await sleep(300); continue; }
    const src = await createImageBitmap(video, { resizeWidth: 320, resizeQuality: 'medium' });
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
      ${tog('grid', 'Grid', state.grid)}
      ${native ? tog('autoSave', 'Save to Photos', state.autoSave, 'Every photo also goes to your library as you shoot.') : tog('hq', 'Full resolution', state.hq, 'The shutter opens the iPhone camera for a full-size photo, then Pardus develops it.')}
      ${tog('mirror', 'Mirror front camera', state.mirror)}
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
  body.querySelectorAll('[data-toggle]').forEach(t => t.addEventListener('change', () => { state[t.dataset.toggle] = t.checked; save(); refresh(); haptic('select'); }));
  $('btn-reset').addEventListener('click', () => { Object.assign(state, { format: null, ev: 0, light: 'auto', grain: 1, halation: 1, lens: 1, age: null, push: 0 }); save(); refresh(); layout(); renderSettings(); });
  if (native) nativeCall({ cmd: 'info' }).then(r => { const v = $('v-version'); if (v) v.textContent = 'Version ' + r.version; }).catch(() => {});
}

// ---------------------------------------------------------------- flip
$('btn-flip').addEventListener('click', async () => {
  state.facing = state.facing === 'user' ? 'environment' : 'user'; save(); haptic('light');
  const b = $('btn-flip'); b.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(180deg)' }], { duration: 380, easing: 'cubic-bezier(.23,1,.32,1)' });
  const el = $('vfbox'); el.animate([{ filter: 'blur(0)' }, { filter: 'blur(14px)', opacity: 0.6 }, { filter: 'blur(0)' }], { duration: 650, easing: 'ease-in-out' });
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
    if (r?.url) { const blob = await (await fetch(r.url)).blob(); const id = await photos.add({ source: 'import', name: b.dataset.sky === 'moon' ? 'Moon' : 'Stars', original: blob, edit: { film: null, adjust: null }, thumb: await thumbBlob(await createImageBitmap(blob)) }); closeScreens(); openScreen('darkroom'); darkroom.openEditor(id); }
  } catch (e) { toast(String(e?.message || e)); }
}));

// ---------------------------------------------------------------- start
refresh(); layout(); refreshThumb();
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); else if (!screen && !V.on) startCamera(); });
const firstRun = !localStorage.getItem('pardus.seen');
if (!firstRun || native) startCamera();
launch({ firstRun, ready: firstRun ? Promise.resolve() : (startP || Promise.resolve()) }).then(() => {
  localStorage.setItem('pardus.seen', '1');
  if (!live && !stream) startCamera();
  layout();
});
sample().catch(() => {});                           // warm the example photo for the film list
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
