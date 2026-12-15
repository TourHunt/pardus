// One camera for the rest of the app, whichever way the picture arrives.
//
// In the Pardus app (native bridge with `camera: 2`) the iPhone's own camera session runs natively: its preview
// layer sits behind this page, the viewfinder area is left transparent, and photos come from that same running
// session, so nothing stops or freezes on the shutter. Film mode needs pixels for the WebGL film renderer, so the
// app also serves small live frames at /native/frame.jpg while asked to.
//
// In Safari (or an older app build) it falls back to getUserMedia into a <video>, as before.

import { native, nativeCall, sleep } from './ui.js';

export const ASPECTS = { '4:3': 3 / 4, '1:1': 1, '16:9': 9 / 16 };       // label (Camera app style) → width / height in portrait
const NATIVE_ASPECT = { '4:3': '3:4', '1:1': '1:1', '16:9': '9:16' };

export async function createCamera(video) {
  if (native) {
    try { const info = await nativeCall({ cmd: 'info' }); if ((info?.camera || 0) >= 2) return new NativeCamera(); } catch { /* old build */ }
  }
  return new WebCamera(video);
}

// Centre crop of a drawable to a portrait aspect, optionally mirrored. Returns the source itself when nothing changes.
export function cropTo(src, aspect = '4:3', mirror = false, digital = 1) {
  const sw0 = src.videoWidth || src.width, sh0 = src.videoHeight || src.height, ar = ASPECTS[aspect] || 3 / 4;
  let sw = sw0 / digital, sh = sh0 / digital;
  if (sw / sh > ar) sw = sh * ar; else sh = sw / ar;
  if (Math.abs(sw - sw0) < 1 && Math.abs(sh - sh0) < 1 && !mirror) return src;
  const c = document.createElement('canvas'); c.width = Math.round(sw); c.height = Math.round(sh);
  const g = c.getContext('2d'); if (mirror) { g.translate(c.width, 0); g.scale(-1, 1); }
  g.drawImage(src, (sw0 - sw) / 2, (sh0 - sh) / 2, sw, sh, 0, 0, c.width, c.height);
  return c;
}

// ------------------------------------------------------------------------------------------------ native
class NativeCamera {
  constructor() {
    this.kind = 'native'; this.live = false; this.facing = 'environment';
    this.caps = { zooms: [1], minZoom: 1, maxZoom: 1, flash: false, z: 1 };
    this.framesOn = false; this.latest = null; this.frameN = 0; this.pumping = false;
    this.handlers = { night: [d => this.onNight?.(d.p)] };
    addEventListener('pardus-camera', e => { const d = e.detail || {}; (this.handlers[d.type] || []).forEach(f => f(d)); });
  }
  on(type, fn) { (this.handlers[type] ||= []).push(fn); }
  async start(facing = this.facing) {
    this.facing = facing;
    const r = await nativeCall({ cmd: 'cam.start', facing: facing === 'user' ? 'front' : 'back' });
    this.caps = { zooms: r.zooms || [1], minZoom: r.minZoom ?? 1, maxZoom: r.maxZoom ?? 1, flash: !!r.flash, z: r.z ?? 1 };
    this.live = true; if (this.framesOn) this.pump();
    return this.caps;
  }
  stop() { this.live = false; nativeCall({ cmd: 'cam.stop' }).catch(() => {}); }
  layout(r) { nativeCall({ cmd: 'cam.layout', ...r }).catch(() => {}); }
  zoom(z, animated = false) { return nativeCall({ cmd: 'cam.zoom', z, animated }).then(r => r?.z ?? z).catch(() => z); }
  focus(x, y, lock = false) { return nativeCall({ cmd: 'cam.focus', x, y, lock }).catch(() => {}); }
  ev(v) { nativeCall({ cmd: 'cam.ev', ev: v }).catch(() => {}); }
  get digital() { return 1; }
  get torch() { return false; }
  get ready() { return this.live && !!this.latest; }
  frames(on, long = 720) {
    if (on === this.framesOn) return;
    this.framesOn = on;
    nativeCall({ cmd: 'cam.frames', on, long }).catch(() => {});
    if (on) this.pump(); else { this.latest?.close?.(); this.latest = null; }
  }
  // the newest live frame, decoded, for the film renderer; one request in flight at a time
  async pump() {
    if (this.pumping) return; this.pumping = true;
    let n = 0;
    try {
      while (this.framesOn && this.live) {
        try {
          const r = await fetch(`/native/frame.jpg?${n++}`, { cache: 'no-store' });
          if (r.status !== 200) { await sleep(40); continue; }
          const seq = r.headers.get('X-Frame-Seq');
          if (seq && seq === this.seq) { await sleep(16); continue; }
          this.seq = seq;
          const bmp = await createImageBitmap(await r.blob());
          const old = this.latest; this.latest = bmp; this.frameN++; old?.close?.();
          await sleep(12);
        } catch { await sleep(120); }
      }
    } finally { this.pumping = false; }
  }
  source() { return this.latest; }
  async snapshot(w = 320) { return this.latest ? createImageBitmap(this.latest, { resizeWidth: w, resizeQuality: 'medium' }) : null; }
  async capture({ flash = 'off', aspect = '4:3', mirror = true, save = false, onThumb } = {}) {
    const r = await nativeCall({ cmd: 'capture', flash, save, aspect: NATIVE_ASPECT[aspect] || '3:4', mirror });
    if (r.thumb) onThumb?.('data:image/jpeg;base64,' + r.thumb);
    return { blob: await loadPublished(r.url), saved: !!r.saved };
  }
  async night({ aspect = '4:3', onProgress } = {}) {
    this.onNight = onProgress;
    const r = await nativeCall({ cmd: 'night', frames: 10, aspect: NATIVE_ASPECT[aspect] || '3:4' });
    return { blob: await loadPublished(r.url) };
  }
}

// A file the app published on its loopback server. If that server was torn down while the app was in the
// background, fetch fails ("Load failed"); retry once, then read the bytes through the bridge instead.
// Photos come across the bridge itself (one at a time, as base64): no dependence on the loopback server, which
// iOS may have torn down. Only if the bridge can't (an older app build) is the file fetched over HTTP.
export async function loadPublished(url) {
  try {
    const { data } = await nativeCall({ cmd: 'read', url });
    // the browser decodes base64 natively (and off the main thread) when it is a data: URL; a JS loop over
    // millions of characters froze the camera for a moment after every shot
    return await (await fetch('data:image/jpeg;base64,' + data)).blob();
  } catch (e) {
    for (let i = 0; i < 2; i++) {
      try { const r = await fetch(url, { cache: 'no-store' }); if (r.ok) return await r.blob(); } catch {}
      await sleep(250);
    }
    throw new Error('The photo couldn’t be read from the camera. Try again.');
  }
}

// ------------------------------------------------------------------------------------------------ web
class WebCamera {
  constructor(video) {
    this.kind = 'web'; this.video = video; this.live = false; this.facing = 'environment';
    this.stream = null; this.track = null; this.uwId = null; this.z = 1; this._digital = 1; this.handlers = {};
    this.caps = { zooms: [1], minZoom: 1, maxZoom: 1, flash: false, z: 1 };
  }
  on(type, fn) { (this.handlers[type] ||= []).push(fn); }
  emit(type, d = {}) { (this.handlers[type] || []).forEach(f => f({ type, ...d })); }
  async start(facing = this.facing) {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('No camera here'), { name: 'NoCamera' });
    this.facing = facing; this.stopTracks();
    const v = { width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30 } };
    const wantUW = facing === 'environment' && this.z < 1 && this.uwId;
    if (wantUW) v.deviceId = { exact: this.uwId }; else v.facingMode = facing;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: v });
    this.video.srcObject = this.stream; await this.video.play();
    this.track = this.stream.getVideoTracks()[0]; this.live = true;
    if (!this.uwId) {
      try { const ds = await navigator.mediaDevices.enumerateDevices(); this.uwId = ds.find(d => d.kind === 'videoinput' && /ultra ?wide/i.test(d.label))?.deviceId || null; } catch { this.uwId = null; }
    }
    const back = facing === 'environment';
    this.caps = { zooms: back ? [this.uwId ? 0.5 : null, 1, 2].filter(Boolean) : [1], minZoom: back && this.uwId ? 0.5 : 1, maxZoom: back ? 5 : 1, flash: facing === 'user' || this.torch, z: this.z };
    this.applyZoom();
    return this.caps;
  }
  stopTracks() { if (this.stream) this.stream.getTracks().forEach(t => t.stop()); this.stream = null; this.track = null; }
  stop() { this.stopTracks(); this.live = false; }
  layout() {}
  get torch() { return !!this.track?.getCapabilities?.().torch; }
  get digital() { return this._digital; }
  // below 1× the ultra wide stream, cropped digitally up to 1×; above, the track's own zoom or a centre crop
  async zoom(z) {
    z = Math.max(this.caps.minZoom, Math.min(this.caps.maxZoom, z));
    const was = this.z; this.z = z;
    if ((was < 1) !== (z < 1) && this.uwId && this.facing === 'environment') { await this.start(this.facing); return z; }
    this.applyZoom(); return z;
  }
  applyZoom() {
    const z = this.z, cap = this.track?.getCapabilities?.().zoom;
    let rel = z < 1 ? z / 0.5 : z;                       // factor relative to the stream we have
    if (cap && rel >= 1) {
      const hw = Math.min(cap.max, Math.max(cap.min, rel));
      this.track.applyConstraints({ advanced: [{ zoom: hw }] }).catch(() => {});
      rel /= hw;
    }
    this._digital = Math.max(1, rel);
    document.documentElement.style.setProperty('--dz', this._digital.toFixed(3));
  }
  focus(x, y) {
    const c = this.track?.getCapabilities?.();
    if (c?.focusMode?.includes?.('single-shot')) this.track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x, y }], focusMode: 'single-shot' }] }).catch(() => {});
  }
  ev() {}
  frames() {}
  get ready() { return this.live && this.video.readyState >= 2; }
  source() { return this.ready ? this.video : null; }
  async snapshot(w = 320) { return this.ready ? createImageBitmap(this.video, { resizeWidth: w, resizeQuality: 'medium' }) : null; }
  grab() { const v = this.video, c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); return c; }
  async capture({ flash = 'off', aspect = '4:3', mirror = true } = {}) {
    const front = this.facing === 'user', mir = front && mirror;
    if (flash === 'on' && front) {                          // screen flash: a white screen lights the face
      const sf = document.createElement('div'); sf.className = 'screen-flash'; document.body.appendChild(sf);
      await new Promise(r => requestAnimationFrame(r)); sf.classList.add('on'); await sleep(380);
      const c = this.grab(); sf.classList.remove('on'); setTimeout(() => sf.remove(), 300);
      this.emit('shutter'); return { src: cropTo(c, aspect, mir, this._digital) };
    }
    if (flash === 'on' && this.torch) {
      await this.track.applyConstraints({ advanced: [{ torch: true }] }).catch(() => {}); await sleep(450);
      const c = this.grab(); this.track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      this.emit('shutter'); return { src: cropTo(c, aspect, mir, this._digital) };
    }
    const c = this.grab(); this.emit('shutter');
    return { src: cropTo(c, aspect, mir, this._digital) };
  }
  async night({ aspect = '4:3', onProgress, mirror = true } = {}) {
    const { stack } = await import('./night.js');
    const c = await stack(this.video, { frames: 14, onProgress });
    return { src: cropTo(c, aspect, this.facing === 'user' && mirror, this._digital) };
  }
}
