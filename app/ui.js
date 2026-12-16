// Small shared UI pieces: native bridge, toast, action sheet, saving and sharing.
export const $ = id => document.getElementById(id);
export const native = window.webkit?.messageHandlers?.pardus || null;
export const nativeCall = msg => native.postMessage(msg);          // resolves with the app's reply, rejects with its error
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const frame = () => new Promise(r => requestAnimationFrame(() => r()));
export const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Haptics. Feels, lightest first: tick (a fine notch) · select · detent (a landmark: zero, a lens) · edge (end of
// travel) · light · soft · medium · rigid · heavy · success · warning · error. 'prepare' warms the engine at the
// start of a gesture so the first notch is not late. Ticks are capped to one per 28 ms: faster than that they
// blur into a buzz instead of reading as separate notches.
let lastTick = 0;
export function haptic(style = 'light') {
  if (!native) return;
  if (style === 'tick') { const t = performance.now(); if (t - lastTick < 45) return; lastTick = t; }
  nativeCall({ cmd: 'haptic', style }).catch(() => {});
}
/** Haptic notches for any continuous control. Returns a function to call with every new value: a tick per notch
 *  crossed, a firmer detent on passing a mark (the default, zero, a lens), and one knock on reaching either end. */
export function detents({ min, max, notches = 24, marks = [] }) {
  const span = (max - min) / notches; let lv = null, ln = 0;
  return v => {
    const n = Math.round((v - min) / span);
    if (lv === null || v === lv) { lv = v; ln = n; return; }
    const atEnd = (v <= min || v >= max) && !(lv <= min || lv >= max);
    const mark = marks.some(m => (lv < m && v >= m) || (lv > m && v <= m));
    if (atEnd) haptic('edge'); else if (mark) haptic('detent'); else if (n !== ln) haptic('tick');
    lv = v; ln = n;
  };
}
// every native range input gets notches for free: warm on touch, tick as it moves
{
  const feel = new WeakMap();
  document.addEventListener('pointerdown', e => { if (e.target.matches?.('input[type=range]')) haptic('prepare'); }, true);
  document.addEventListener('input', e => {
    const r = e.target; if (!r.matches?.('input[type=range]')) return;
    let f = feel.get(r);
    if (!f) {
      const min = +r.min || 0, max = r.max === '' ? 100 : +r.max, steps = r.step && r.step !== 'any' ? (max - min) / +r.step : 24;
      const def = r.dataset.default != null ? +r.dataset.default : (min < 0 && max > 0 ? 0 : null);
      f = detents({ min, max, notches: Math.max(2, Math.min(24, Math.round(steps))), marks: def == null ? [] : [def] });
      f(+(r.getAttribute('value') ?? r.value)); feel.set(r, f);
    }
    f(+r.value);
  }, true);
}

let toastT = 0;
export function toast(text, ms = 2200) {
  const t = $('toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}

/** iOS-style action sheet. Resolves with the chosen action's value, or null on Cancel. Sheets can chain (a
 *  confirm opened from a choice): each close only tears down its own sheet, never one opened after it. */
let sheetSeq = 0;
export function actionSheet({ title = '', message = '', actions = [] }) {
  const el = $('action-sheet'), seq = ++sheetSeq;
  el.innerHTML = `<div class="as-box"><div class="as-group">${title || message ? `<div class="as-head">${title ? `<b>${esc(title)}</b>` : ''}${esc(message)}</div>` : ''}${actions.map((a, i) => `<button data-i="${i}" class="${a.destructive ? 'destructive' : ''}">${esc(a.label)}</button>`).join('')}</div><div class="as-group cancel"><button data-i="-1">Cancel</button></div></div>`;
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on'));
  return new Promise(res => {
    const done = v => { el.onclick = null; haptic(v == null ? 'light' : 'select'); el.classList.remove('on'); setTimeout(() => { if (seq === sheetSeq) { el.hidden = true; el.innerHTML = ''; } }, 260); res(v); };
    el.onclick = e => {
      const b = e.target.closest('button');
      if (!b) { if (e.target === el) done(null); return; }
      const i = +b.dataset.i; done(i < 0 ? null : actions[i].value ?? actions[i].label);
    };
  });
}

/** iOS-style alert with one text field. Resolves with the trimmed text, or null on Cancel. */
export function askText({ title, message = '', value = '', placeholder = '', ok = 'Save' }) {
  const el = document.createElement('div'); el.className = 'alert-wrap';
  el.innerHTML = `<form class="alert" role="dialog" aria-modal="true" aria-label="${esc(title)}"><b>${esc(title)}</b>${message ? `<p>${esc(message)}</p>` : ''}
    <input type="text" enterkeyhint="done" autocomplete="off" autocapitalize="words" value="${esc(value)}" placeholder="${esc(placeholder)}">
    <div class="alert-btns"><button type="button" data-v="cancel">Cancel</button><button type="submit" class="strong">${esc(ok)}</button></div></form>`;
  document.body.appendChild(el);
  const input = el.querySelector('input'), form = el.querySelector('form'), btn = form.querySelector('.strong');
  const sync = () => { btn.disabled = !input.value.trim(); }; sync(); input.addEventListener('input', sync);
  requestAnimationFrame(() => { el.classList.add('on'); input.focus(); input.select(); });
  return new Promise(res => {
    const done = v => { el.classList.remove('on'); input.blur(); setTimeout(() => el.remove(), 220); res(v); };
    form.addEventListener('submit', e => { e.preventDefault(); if (input.value.trim()) done(input.value.trim()); });
    form.querySelector('[data-v="cancel"]').addEventListener('click', () => done(null));
  });
}

let infoP = null;
/** What the app around the page can do ({} in Safari). */
export const nativeInfo = () => (infoP ??= native ? nativeCall({ cmd: 'info' }).catch(() => ({})) : Promise.resolve({}));

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer()); let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}
/** In the app: straight into Photos. In Safari: the share sheet (Save Image), or a download. */
export async function saveToPhotos(blob, name, { quiet = false } = {}) {
  if (native) {
    try { await nativeCall({ cmd: 'save', data: await blobToBase64(blob) }); if (!quiet) { toast('Saved to Photos'); haptic('success'); } return true; }
    catch (e) { toast(String(e?.message || e)); return false; }
  }
  return share(blob, name);
}
export async function saveVideoToPhotos(blob, name) {
  if (native) {
    try { await nativeCall({ cmd: 'saveVideo', data: await blobToBase64(blob), ext: /quicktime/.test(blob.type) ? 'mov' : 'mp4' }); return true; }
    catch (e) { toast(String(e?.message || e)); return false; }
  }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
export async function share(blob, name) {
  const file = new File([blob], name, { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Saved to Downloads');
  return true;
}
export const fileName = (label, ts = Date.now()) => `Pardus ${label} ${new Date(ts).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg`;
export function when(ts) {
  const d = new Date(ts), now = new Date(), day = 864e5;
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Today, ${time}`;
  if (new Date(now - day).toDateString() === d.toDateString()) return `Yesterday, ${time}`;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }) + `, ${time}`;
}

/** Drag-down to dismiss for a sheet, drag-up to expand a detent sheet. */
export function sheetGestures(sh, close) {
  let y0 = null, dy = 0;
  const head = sh.querySelector('header'), grab = sh.querySelector('.grab'), body = sh.querySelector('.body');
  const start = e => { if (body.scrollTop > 0 && e.currentTarget !== grab) return; y0 = e.touches[0].clientY; dy = 0; };
  head.addEventListener('touchstart', start, { passive: true }); grab.addEventListener('touchstart', start, { passive: true });
  sh.addEventListener('touchmove', e => { if (y0 == null) return; dy = e.touches[0].clientY - y0; sh.style.transition = 'none'; sh.style.transform = `translateY(${Math.max(0, dy)}px)`; }, { passive: true });
  sh.addEventListener('touchend', () => {
    if (y0 == null) return; y0 = null; sh.style.transition = ''; sh.style.transform = '';
    if (sh.classList.contains('detent')) {
      if (dy < -40) return sh.classList.add('full');
      if (dy > 80 && sh.classList.contains('full')) return sh.classList.remove('full');
    }
    if (dy > 110) close();
  });
  if (sh.classList.contains('detent')) grab.addEventListener('click', () => sh.classList.toggle('full'));
}

/** iOS edge-swipe back on a pushed screen. */
export function edgeSwipe(el, back, ok = () => true) {
  let x0 = null, t0 = 0, dx = 0;
  el.addEventListener('touchstart', e => { const t = e.touches[0]; if (t.clientX > 24 || !ok()) return; x0 = t.clientX; t0 = performance.now(); dx = 0; el.style.transition = 'none'; }, { passive: true });
  el.addEventListener('touchmove', e => { if (x0 == null) return; dx = Math.max(0, e.touches[0].clientX - x0); el.style.transform = `translateX(${dx}px)`; }, { passive: true });
  el.addEventListener('touchend', () => {
    if (x0 == null) return; x0 = null; el.style.transition = ''; el.style.transform = '';
    const v = dx / Math.max(1, performance.now() - t0);
    if (dx > innerWidth * 0.35 || (v > 0.5 && dx > 40)) back();
  });
}
