// Darkroom: a library of photos and batches, and a Lightroom-style editor on top of the film engine.
// A project groups photos under one look (film + adjustments) that can be applied to all of them at once; every
// photo can still be edited on its own. Photos come from the camera, or straight from the iPhone's library.
import { Developer, HUES, ZONES, DEFAULT_ADJUST, cloneAdjust, isIdentity, curveLUT, geometry, analyze } from './engine/develop.js';
import { FORMATS, ORDER, LIGHTS, FILM_DEFAULT, stockOf, formatOf, filmLines, developFilm, developSmall, frameRect, cover, toBlob, renderer, mixFilm } from './film.js';
import { photos, projects, blobURL } from './store.js';
import { finalBlob, thumbFor, effectiveAdjust } from './pipeline.js';
import { LOOKS, lookById, applyLook, analyse as measure, suggest } from './looks.js';
import { loadPublished } from './camera.js';
import { $, native, nativeCall, nativeInfo, sleep, frame, haptic, detents, toast, actionSheet, askText, saveToPhotos, fileName, esc, edgeSwipe } from './ui.js';

const ic = (id, cls = 'i') => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const GEO = ['rot90', 'flipH', 'angle', 'crop'];
const lookOf = edit => ({ film: edit?.film ? { ...edit.film } : null, filter: edit?.filter ? { ...edit.filter } : null, adjust: Object.fromEntries(Object.entries(cloneAdjust(edit?.adjust || {})).filter(([k]) => !GEO.includes(k))) });
const withLook = (edit, look) => ({ film: look.film ? { ...look.film } : null, filter: look.filter ? { ...look.filter } : null, adjust: { ...cloneAdjust(look.adjust), ...Object.fromEntries(GEO.map(k => [k, cloneAdjust(edit?.adjust || {})[k]])) } });
const editLabel = edit => (edit?.film ? stockOf(edit.film.stock).name : edit?.filter && lookById(edit.filter.id) ? lookById(edit.filter.id).name : edit?.adjust && !isIdentity(edit.adjust) ? 'Edited' : 'Original');
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
let clipboard = (() => { try { return JSON.parse(localStorage.getItem('pardus.clip')); } catch { return null; } })();
const presets = {
  all() { try { return JSON.parse(localStorage.getItem('pardus.presets')) || []; } catch { return []; } },
  save(list) { localStorage.setItem('pardus.presets', JSON.stringify(list)); },
};

// ---------------------------------------------------------------- getting photos in
const fileInput = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: true, hidden: true });
document.body.appendChild(fileInput);
/**
 * Photos from the iPhone's library: the system photo picker in the app (multi-select, full resolution, no
 * permission prompt), a file input in Safari. Must be called straight from a tap so Safari allows the picker.
 * Resolves with [{ blob, name }].
 */
function pickFromDevice() {
  const viaFiles = () => new Promise(res => {
    fileInput.onchange = () => { const fs = [...fileInput.files].map(f => ({ blob: f, name: f.name.replace(/\.[^.]+$/, '') })); fileInput.value = ''; res(fs); };
    fileInput.click();
  });
  if (!native) return viaFiles();
  return nativeInfo().then(async info => {
    if ((info.camera || 0) < 2) return viaFiles();
    const r = await nativeCall({ cmd: 'pick', limit: 0 });
    const out = [];
    const items = r?.items || [];
    for (const it of items) { try { out.push({ blob: await loadPublished(it.url), name: it.name || 'Photo' }); } catch { /* counted below */ } }
    if (out.length < items.length) toast(out.length ? `${items.length - out.length} of ${items.length} photos couldn’t be added` : 'Those photos couldn’t be added. Try again.');
    return out;
  }).catch(e => { toast(String(e?.message || e)); return []; });
}
/** Adds picked images to the library (optionally into a project); returns the new ids. */
async function addToLibrary(items, projectId = null) {
  const ids = [];
  for (const it of items) {
    try {
      const bmp = await createImageBitmap(it.blob);
      const rec = { source: 'import', projectId, name: it.name || 'Photo', original: it.blob, edit: { film: null, adjust: null }, w: bmp.width, h: bmp.height };
      rec.thumb = await thumbFor(rec, bmp); bmp.close?.();
      ids.push(await photos.add(rec));
      if (items.length > 1) toast(`Adding ${ids.length} of ${items.length}`, 4000);
    } catch { /* a file the browser can't decode */ }
  }
  if (items.length && !ids.length) toast('Those photos couldn’t be opened');
  return ids;
}

/**
 * Choose photos: the Pardus library as a grid (newest first), plus the iPhone's library. Resolves with the chosen
 * ids in the order they were picked (photos added from the iPhone count as chosen), or null on Cancel.
 */
export function choosePhotos({ title = 'Add Photos', exclude = new Set(), action = 'Add', projectId = null } = {}) {
  const el = document.createElement('section');
  el.className = 'chooser'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', title);
  document.body.appendChild(el);
  const picked = [];
  return new Promise(async res => {
    const close = v => { el.classList.remove('on'); setTimeout(() => el.remove(), 380); res(v); };
    const render = async () => {
      const list = (await photos.all()).filter(p => !exclude.has(p.id)).sort((a, b) => b.ts - a.ts);
      el.innerHTML = `
        <div class="nav"><button class="text-btn" data-c="cancel" style="color:var(--ink)">Cancel</button><h1 class="nav-title show">${esc(title)}</h1><button class="text-btn strong" data-c="add" ${picked.length ? '' : 'disabled'}>${picked.length ? `${esc(action)} ${picked.length}` : esc(action)}</button></div>
        <div class="scroll">
          <button class="device-row" data-c="device"><span class="sw">${ic('i-photos')}</span><span class="grow"><b>From iPhone</b><span>Choose from your photo library</span></span>${ic('i-chev-right', 'i chev')}</button>
          ${list.length ? `<div class="group-title">In Pardus</div><div class="photo-grid choose" role="list">${list.map(p => `<button role="listitem" data-id="${p.id}" aria-selected="${picked.includes(p.id)}"><img alt="" data-t="${p.id}"><span class="sel">${picked.includes(p.id) ? picked.indexOf(p.id) + 1 : ''}</span></button>`).join('')}</div>`
            : '<p class="footnote" style="padding:18px 4px">Photos you take with Pardus appear here too.</p>'}
        </div>`;
      for (const p of list) { const im = el.querySelector(`[data-t="${p.id}"]`); if (im) im.src = blobURL('c' + p.id, p.thumb || p.render || p.original); }
      el.querySelector('[data-c="cancel"]').onclick = () => close(null);
      el.querySelector('[data-c="add"]').onclick = () => close(picked.slice());
      el.querySelector('[data-c="device"]').onclick = async () => {
        const items = await pickFromDevice(); if (!items.length) return;
        const ids = await addToLibrary(items, projectId);
        if (ids.length) { haptic('success'); close([...picked, ...ids]); }
      };
      el.querySelectorAll('[data-id]').forEach(b => b.onclick = () => {
        const id = +b.dataset.id, i = picked.indexOf(id);
        if (i >= 0) picked.splice(i, 1); else picked.push(id);
        haptic('select');
        el.querySelectorAll('[data-id]').forEach(x => { const j = picked.indexOf(+x.dataset.id); x.setAttribute('aria-selected', String(j >= 0)); x.querySelector('.sel').textContent = j >= 0 ? j + 1 : ''; });
        const add = el.querySelector('[data-c="add"]'); add.disabled = !picked.length; add.textContent = picked.length ? `${action} ${picked.length}` : action;
      });
    };
    await render();
    requestAnimationFrame(() => el.classList.add('on'));
  });
}

export class Darkroom {
  constructor({ el, onBack, onLibraryChange, onStudio }) {
    this.el = el; this.onBack = onBack; this.changed = onLibraryChange || (() => {}); this.onStudio = onStudio || (() => {});
    this.view = { name: 'library', tab: 'all' };   // it opens from your photos, so on Photos
    this.selecting = false; this.sel = new Set();
    edgeSwipe(el, () => this.back());
    this.editor = new Editor(this);
  }
  open() { this.selecting = false; this.sel.clear(); this.render(); }
  /** Edit one photo from anywhere (the camera's viewer, the night-sky hand-off). */
  openEditor(id, { onDone } = {}) {
    return this.editor.open(id, { onDone: edit => { onDone?.(edit); if (this.el.classList.contains('on')) this.render(); } });
  }
  back() { if (this.selecting) return this.setSelecting(false); if (this.view.name === 'project') { this.view = { name: 'library', tab: 'projects' }; return this.render(); } this.onBack(); }

  async render() {
    const v = this.view, inProject = v.name === 'project';
    const project = inProject ? await projects.get(v.id) : null;
    if (inProject && !project) { this.view = { name: 'library', tab: 'projects' }; return this.render(); }
    const list = inProject ? (await photos.inProject(v.id)).sort((a, b) => b.ts - a.ts) : v.tab === 'all' ? (await photos.all()).sort((a, b) => b.ts - a.ts) : null;
    const title = inProject ? project.name : 'Darkroom';
    const showSelect = list && list.length;
    const keep = this.el.querySelector('[data-scroll]')?.scrollTop || 0, same = this.lastKey === JSON.stringify(v);
    this.lastKey = JSON.stringify(v);
    this.el.classList.toggle('selecting', this.selecting);
    this.el.innerHTML = `
      <div class="nav">
        ${this.selecting ? `<button class="text-btn" data-a="all">${this.sel.size === list.length ? 'Deselect All' : 'Select All'}</button>` : `<button class="back" data-a="back">${ic('i-chev-left')}${inProject ? 'Darkroom' : 'Camera'}</button>`}
        <h1 class="nav-title">${esc(this.selecting ? (this.sel.size ? `${this.sel.size} Selected` : 'Select Photos') : title)}</h1>
        <div class="nav-actions">
          ${showSelect ? `<button class="text-btn" data-a="select">${this.selecting ? 'Done' : 'Select'}</button>` : ''}
          ${this.selecting ? '' : `<button class="nav-btn" data-a="${inProject ? 'project-more' : 'add'}" aria-label="${inProject ? 'Batch options' : 'Add'}">${ic(inProject ? 'i-more' : 'i-plus')}</button>`}
        </div>
      </div>
      <div class="scroll" data-scroll>
        <h1 class="large-title">${esc(title)}</h1>
        ${inProject ? '' : `<div class="dr-segs"><div class="seg" role="group" aria-label="Show"><button data-tab="all" aria-pressed="${v.tab === 'all'}">Photos</button><button data-tab="projects" aria-pressed="${v.tab === 'projects'}">Batches</button></div></div>`}
        <div data-content></div>
      </div>
      ${this.selecting ? this.toolbar(inProject) : ''}`;
    const content = this.el.querySelector('[data-content]');
    if (inProject) content.innerHTML = this.projectBody(project, list);
    else if (v.tab === 'projects') content.innerHTML = await this.projectsBody();
    else content.innerHTML = this.libraryBody(list);
    this.wire(project, list);
    // the nav title appears once the large title scrolls away
    const sc = this.el.querySelector('[data-scroll]'), nt = this.el.querySelector('.nav-title');
    const navTitle = () => nt.classList.toggle('show', sc.scrollTop > 40 || this.selecting);
    sc.addEventListener('scroll', navTitle, { passive: true });
    if (same) sc.scrollTop = keep;
    navTitle();
    this.fillThumbs(list || []);
  }
  async projectsBody() {
    const all = await projects.all(), cards = [];
    for (const p of all) {
      const ph = (await photos.inProject(p.id)).sort((a, b) => b.ts - a.ts), n = ph.length, top = ph.slice(0, 3);
      const imgs = top.map(x => `<img alt="" src="${blobURL('cover' + x.id, x.thumb || x.original)}">`).join('');
      cards.push(`<button class="project" data-project="${p.id}"><div class="cover n${Math.min(3, n) || 0} ${n ? '' : 'empty'}">${n ? imgs : ic('i-photos')}</div><b>${esc(p.name)}</b><span>${count(n, 'photo')}${p.look?.film ? ' · ' + esc(stockOf(p.look.film.stock).name) : ''}</span></button>`);
    }
    return `<div class="projects"><button class="project new" data-a="new-project"><div class="cover empty">${ic('i-plus')}</div><b>New Batch</b><span>Photos that share one look</span></button>${cards.join('')}</div>
      ${all.length ? '' : '<p class="footnote" style="padding:22px 4px 0">A batch is a set of photos that share one look. Edit the look once and every photo follows; each photo can still be edited on its own.</p>'}`;
  }
  libraryBody(list) {
    if (list.length) return this.grid(list);
    return `<div class="empty">${ic('i-photos')}<h2>Bring in your photos</h2><p>Add photos you’ve already taken to develop them on film, edit them, or group them into batches.</p><button class="btn-primary" data-a="import">Add from iPhone</button></div>`;
  }
  projectBody(p, list) {
    const look = p.look;
    const lookText = look ? [look.film ? stockOf(look.film.stock).name : 'No film', look.adjust && !isIdentity(look.adjust) ? 'adjusted' : null].filter(Boolean).join(', ') : 'Not set';
    if (!list.length) return `<div class="empty">${ic('i-photos')}<h2>Add photos to ${esc(p.name)}</h2><p>Pick from Pardus or your iPhone. Then set one look for all of them.</p><button class="btn-primary" data-a="add-photos">Add Photos</button></div>`;
    return `<p class="lede" style="margin-top:-8px">${count(list.length, 'photo')}</p>
      <div class="proj-actions"><button class="pill-btn" data-a="add-photos">${ic('i-plus')}Add Photos</button><button class="pill-btn" data-a="post">${ic('i-layers')}Create Post</button></div>
      <button class="look-card" data-a="look"><span class="sw">${ic('i-film')}</span><span class="grow"><b>Batch look</b><span>${esc(lookText)} · applies to all ${list.length}</span></span>${ic('i-chev-right', 'i chev')}</button>
      ${this.grid(list)}`;
  }
  grid(list) {
    return `<div class="photo-grid" role="list">${list.map(p => `<button role="listitem" data-photo="${p.id}" aria-selected="${this.sel.has(p.id)}" aria-label="${esc(editLabel(p.edit))}, ${new Date(p.ts).toLocaleString()}"><img alt="" loading="lazy" data-thumb="${p.id}">${p.edit?.film ? `<span class="tag">${esc(stockOf(p.edit.film.stock).name)}</span>` : ''}<span class="sel">${ic('i-check')}</span></button>`).join('')}</div>`;
  }
  fillThumbs(list) { for (const p of list) { const im = this.el.querySelector(`[data-thumb="${p.id}"]`); if (im) im.src = blobURL('t' + p.id, p.thumb || p.render || p.original); } }
  toolbar(inProject) {
    const n = this.sel.size, d = n ? '' : 'disabled';
    const b = (a, icon, label) => `<button data-a="${a}" ${d}>${ic(icon)}<span>${label}</span></button>`;
    return `<div class="toolbar">${inProject ? b('apply-look', 'i-sync', 'Apply Look') : b('to-project', 'i-folder', 'Batch')}${b('paste', 'i-paste', 'Paste')}${b('post', 'i-layers', 'Project')}${b('export', 'i-share', 'Export')}${inProject ? b('remove', 'i-close', 'Remove') : b('delete', 'i-trash', 'Delete')}</div>`;
  }
  setSelecting(on) { this.selecting = on; this.sel.clear(); this.render(); }

  wire(project, list) {
    const el = this.el;
    el.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { this.view.tab = b.dataset.tab; this.selecting = false; this.sel.clear(); haptic('select'); this.render(); }));
    el.querySelectorAll('[data-project]').forEach(b => b.addEventListener('click', () => { this.view = { name: 'project', id: +b.dataset.project }; this.render(); }));
    // press and hold a photo to start selecting with it, as in Photos; moving the finger means a scroll, not a hold
    let hold = null, held = false;
    const endHold = () => { clearTimeout(hold?.t); hold = null; };
    el.querySelectorAll('[data-photo]').forEach(b => {
      b.addEventListener('pointerdown', e => {
        held = false; endHold();
        hold = { x: e.clientX, y: e.clientY, t: setTimeout(() => {
          hold = null; held = true; const id = +b.dataset.photo;
          if (!this.selecting) { this.selecting = true; this.sel = new Set([id]); haptic('medium'); this.render(); }
          else { this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id); haptic('select'); this.render(); }
        }, 450) };
      });
      b.addEventListener('pointermove', e => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) endHold(); });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => b.addEventListener(t, endHold));
      b.addEventListener('contextmenu', e => e.preventDefault());
    });
    el.querySelectorAll('[data-photo]').forEach(b => b.addEventListener('click', () => {
      if (held) { held = false; return; }   // the hold already did its work
      const id = +b.dataset.photo;
      if (this.selecting) {
        this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id); b.setAttribute('aria-selected', String(this.sel.has(id))); haptic('select');
        const tb = el.querySelector('.toolbar'); if (tb) tb.outerHTML = this.toolbar(this.view.name === 'project'); this.wireToolbar(project);
        el.querySelector('.nav-title').textContent = this.sel.size ? `${this.sel.size} Selected` : 'Select Photos';
        const all = el.querySelector('[data-a="all"]'); if (all) all.textContent = this.sel.size === list.length ? 'Deselect All' : 'Select All';
        return;
      }
      this.editor.open(id, { onDone: () => this.render() });
    }));
    const act = {
      back: () => this.back(),
      select: () => this.setSelecting(!this.selecting),
      all: () => { if (this.sel.size === list.length) this.sel.clear(); else list.forEach(p => this.sel.add(p.id)); haptic('select'); this.render(); },
      studio: () => this.onStudio([]),
      add: () => {
        // the picker must open straight from the tap (Safari), so "Add from iPhone" is its own button below
        actionSheet({ actions: [{ label: 'Add from iPhone', value: 'import' }, { label: 'New Batch', value: 'new' }, { label: 'New Project', value: 'post' }] }).then(a => {
          if (a === 'import') this.importFromDevice(); if (a === 'new') this.newProject(); if (a === 'post') this.onStudio([]);
        });
      },
      import: () => this.importFromDevice(),
      'new-project': () => this.newProject(),
      'add-photos': () => this.addToProject(project, list),
      post: () => this.onStudio(list.map(p => p.id).reverse()),
      'project-more': async () => {
        const a = await actionSheet({ title: project.name, actions: [{ label: 'Add Photos', value: 'add' }, { label: 'New Project from Batch', value: 'post' }, { label: 'Export All', value: 'export' }, { label: 'Rename', value: 'rename' }, { label: 'Delete Batch', value: 'delete', destructive: true }] });
        if (a === 'add') this.addToProject(project, list);
        if (a === 'post') this.onStudio(list.map(p => p.id).reverse());
        if (a === 'export') this.export(list);
        if (a === 'rename') { const n = await askText({ title: 'Rename Batch', value: project.name }); if (n) { await projects.put({ ...project, name: n }); this.render(); } }
        if (a === 'delete') {
          const ok = await actionSheet({ message: 'The batch is deleted. Its photos stay in your library.', actions: [{ label: 'Delete Batch', value: 'y', destructive: true }] });
          if (ok) { await projects.del(project.id); this.view = { name: 'library', tab: 'projects' }; this.render(); }
        }
      },
      look: () => this.editLook(project, list),
    };
    el.querySelectorAll('.nav [data-a], [data-content] [data-a]').forEach(b => b.addEventListener('click', () => act[b.dataset.a]?.()));
    this.wireToolbar(project);
  }
  wireToolbar(project) {
    const picked = async () => (await Promise.all([...this.sel].map(id => photos.get(id)))).filter(Boolean);
    const act = {
      'apply-look': async () => {
        if (!project.look) return toast('Set the batch look first');
        await this.applyEdits(await picked(), e => withLook(e, project.look)); toast('Look applied');
      },
      paste: async () => {
        if (!clipboard) return toast('Copy edits from a photo first: open it, then ⋯ › Copy Edits');
        await this.applyEdits(await picked(), e => withLook(e, clipboard)); toast('Edits pasted');
      },
      post: async () => { const ids = [...this.sel]; this.setSelecting(false); this.onStudio(ids); },
      export: async () => this.export(await picked()),
      remove: async () => { for (const p of await picked()) await photos.patch(p.id, { projectId: null }); this.setSelecting(false); },
      delete: async () => {
        const n = this.sel.size;
        const ok = await actionSheet({ message: `${n === 1 ? 'This photo' : `These ${n} photos`} will be deleted from Pardus. Copies in your iPhone’s library stay there.`, actions: [{ label: `Delete ${n === 1 ? 'Photo' : n + ' Photos'}`, value: 'y', destructive: true }] });
        if (!ok) return;
        for (const id of this.sel) await photos.del(id);
        haptic('rigid'); this.changed(); this.setSelecting(false);
      },
      'to-project': async () => {
        const all = await projects.all();
        const a = await actionSheet({ title: 'Add to Batch', actions: [...all.map(p => ({ label: p.name, value: p.id })), { label: 'New Batch…', value: 'new' }] });
        if (a == null) return;
        const id = a === 'new' ? await this.newProject({ open: false, fill: false }) : a; if (id == null) return;
        for (const p of await picked()) await photos.patch(p.id, { projectId: id });
        const p = await projects.get(id); await projects.put(p);
        toast(`Added to ${p.name}`); this.setSelecting(false);
      },
    };
    this.el.querySelectorAll('.toolbar [data-a]').forEach(b => b.addEventListener('click', () => act[b.dataset.a]?.()));
  }
  async importFromDevice() {
    const items = await pickFromDevice(); if (!items.length) return;
    const pid = this.view.name === 'project' ? this.view.id : null;
    const ids = await addToLibrary(items, pid);
    if (!ids.length) return;
    if (pid) { const p = await projects.get(pid); if (p) await projects.put(p); }
    toast(`${count(ids.length, 'photo')} added`); haptic('success');
    if (!pid && this.view.name === 'library') this.view.tab = 'all';
    this.render(); this.changed();
  }
  async newProject({ open = true, fill = true } = {}) {
    const n = await askText({ title: 'New Batch', message: 'Photos in a batch share one look and edit together.', placeholder: 'Name', value: `Batch ${new Date().toLocaleDateString([], { month: 'short', day: 'numeric' })}`, ok: 'Create' });
    if (!n) return null;
    const id = await projects.add(n); haptic('success');
    if (open) { this.view = { name: 'project', id }; await this.render(); }
    if (fill) { const p = await projects.get(id); await this.addToProject(p, []); }
    return id;
  }
  async addToProject(project, list) {
    const have = new Set(list.map(p => p.id));
    const ids = await choosePhotos({ title: `Add to ${project.name}`, exclude: have, projectId: project.id });
    if (!ids?.length) return;
    for (const id of ids) {
      const p = await photos.get(id); if (!p) continue;
      const patch = { projectId: project.id };
      if (project.look) { patch.edit = withLook(p.edit, project.look); patch.render = null; patch.thumb = await thumbFor({ ...p, edit: patch.edit }); }
      await photos.patch(id, patch);
    }
    await projects.put(await projects.get(project.id));
    toast(`${count(ids.length, 'photo')} added${project.look ? ' with the batch look' : ''}`); haptic('success');
    this.render(); this.changed();
  }
  // edit fn(edit) → new edit, then refresh thumbnails (full renders happen on export or when viewed)
  async applyEdits(list, fn) {
    let i = 0;
    for (const p of list) {
      const edit = fn(p.edit); const rec = { ...p, edit };
      await photos.patch(p.id, { edit, render: null, thumb: await thumbFor(rec) });
      toast(`Updating ${++i} of ${list.length}`, 4000);
    }
    haptic('success'); this.changed(); this.selecting = false; this.sel.clear(); this.render();
  }
  async editLook(project, list) {
    if (!list.length) return;
    const first = list[list.length - 1];
    this.editor.open(first.id, {
      look: project.look || lookOf(first.edit), title: 'Batch Look',
      onDone: async edit => {
        if (!edit) return this.render();
        const look = lookOf(edit);
        await projects.put({ ...project, look });
        const a = await actionSheet({ title: 'Apply this look?', message: `Every photo in ${project.name} gets the same film, filter and adjustments. Crops stay as they are.`, actions: [{ label: `Apply to ${count(list.length, 'Photo')}`, value: 'all' }, { label: 'Save Look Only', value: 'save' }] });
        if (a === 'all') await this.applyEdits(await Promise.all(list.map(p => photos.get(p.id))), e => withLook(e, look));
        else this.render();
      },
    });
  }
  async export(list) {
    if (!list.length) return;
    const files = [];
    for (let i = 0; i < list.length; i++) {
      toast(`Exporting ${i + 1} of ${list.length}`, 60000);
      const p = await photos.get(list[i].id);
      const blob = await finalBlob(p);
      if (native) await saveToPhotos(blob, fileName(p.name, p.ts), { quiet: true });
      else files.push(new File([blob], fileName(p.name, p.ts), { type: 'image/jpeg' }));
    }
    if (native) { toast(`${count(list.length, 'photo')} saved to Photos`); haptic('success'); }
    else if (navigator.canShare?.({ files })) { toast('Ready', 800); try { await navigator.share({ files }); } catch { /* cancelled */ } }
    else { for (const f of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); await sleep(250); } toast('Saved to Downloads'); }
    if (this.selecting) this.setSelecting(false);
  }
}

// ======================================================================================== editor
const TOOLS = [['film', 'Film', 'i-film'], ['filters', 'Filters', 'i-filters'], ['light', 'Light', 'i-light'], ['color', 'Color', 'i-color'], ['effects', 'Effects', 'i-effects'], ['detail', 'Detail', 'i-detail'], ['crop', 'Crop', 'i-crop']];
const pm = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v);
const SL = {
  exposure: ['Exposure', -5, 5, 0.05, v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2)],
  contrast: ['Contrast', -100, 100, 1, pm], highlights: ['Highlights', -100, 100, 1, pm], shadows: ['Shadows', -100, 100, 1, pm],
  whites: ['Whites', -100, 100, 1, pm], blacks: ['Blacks', -100, 100, 1, pm],
  temp: ['Temperature', -100, 100, 1, pm], tint: ['Tint', -100, 100, 1, pm], vibrance: ['Vibrance', -100, 100, 1, pm], saturation: ['Saturation', -100, 100, 1, pm],
  texture: ['Texture', -100, 100, 1, pm], clarity: ['Clarity', -100, 100, 1, pm], dehaze: ['Dehaze', -100, 100, 1, pm],
  vignette: ['Amount', -100, 100, 1, pm], vigMid: ['Midpoint', 0, 100, 1, String], vigFeather: ['Feather', 0, 100, 1, String], vigRound: ['Roundness', -100, 100, 1, pm],
  grain: ['Amount', 0, 100, 1, String], grainSize: ['Size', 0, 100, 1, String], grainRough: ['Roughness', 0, 100, 1, String],
  sharpen: ['Amount', 0, 150, 1, String], sharpenRadius: ['Radius', 0.5, 3, 0.1, v => v.toFixed(1)], sharpenMask: ['Masking', 0, 100, 1, String],
  noise: ['Luminance', 0, 100, 1, String], colorNoise: ['Color', 0, 100, 1, String],
  gradeBlend: ['Blending', 0, 100, 1, String], gradeBalance: ['Balance', -100, 100, 1, pm],
  angle: ['Straighten', -45, 45, 0.1, v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '°'],
};
const HUE_COLORS = { red: '#e5484d', orange: '#f08c2e', yellow: '#e9c53a', green: '#46a758', aqua: '#2fb8b0', blue: '#3e7bfa', purple: '#8e4ec6', magenta: '#d6409f' };
const ASPECTS = [['free', 'Free', null], ['orig', 'Original', 'orig'], ['1:1', 'Square', 1], ['4:5', '4:5', 4 / 5], ['3:2', '3:2', 3 / 2], ['16:9', '16:9', 16 / 9], ['frame', 'Film frame', 'frame']];

class Editor {
  constructor(dr) {
    this.dr = dr;
    const el = this.el = document.createElement('section');
    el.className = 'editor'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Edit photo');
    el.innerHTML = `
      <header class="ed-bar">
        <button class="text-btn" data-e="cancel" style="color:var(--ink)">Cancel</button>
        <div class="ed-hist"><button class="nav-btn" data-e="undo" aria-label="Undo">${ic('i-undo')}</button><button class="nav-btn" data-e="redo" aria-label="Redo">${ic('i-redo')}</button></div>
        <div><button class="nav-btn" data-e="more" aria-label="More" style="color:var(--ink)">${ic('i-more')}</button><button class="ed-done" data-e="done">Done</button></div>
      </header>
      <div class="ed-stage"><canvas class="ed-canvas"></canvas><canvas class="ed-canvas ed-orig" hidden></canvas><div class="crop-layer"></div><div class="ed-before">Original</div><div class="ed-busy"></div></div>
      <div class="ed-panel"><div class="ed-body"></div><nav class="ed-tools" role="tablist">${TOOLS.map(([k, l, i]) => `<button role="tab" data-tool="${k}">${ic(i)}<span>${l}</span></button>`).join('')}</nav></div>`;
    document.body.appendChild(el);
    this.canvas = el.querySelector('.ed-canvas'); this.orig = el.querySelector('.ed-orig'); this.stage = el.querySelector('.ed-stage');
    this.body = el.querySelector('.ed-body'); this.busyEl = el.querySelector('.ed-busy'); this.cropLayer = el.querySelector('.crop-layer');
    this.dev = null;
    el.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => { this.tool = b.dataset.tool; if (this.tool === 'crop') this.resetZoom?.(); haptic('select'); this.panel(); this.draw(); }));
    el.querySelector('[data-e="cancel"]').addEventListener('click', () => this.cancel());
    el.querySelector('[data-e="done"]').addEventListener('click', () => this.done());
    el.querySelector('[data-e="undo"]').addEventListener('click', () => this.undo());
    el.querySelector('[data-e="redo"]').addEventListener('click', () => this.redo());
    el.querySelector('[data-e="more"]').addEventListener('click', () => this.more());
    // The picture, Photos-style: tap hides the tools to see it whole (tap again brings them back), pinch zooms
    // (up to 6x, around your fingers), double-tap zooms in where you tapped or back out, a drag pans when zoomed,
    // press and hold shows the original.
    let holdT = 0, tapT = 0, lastTap = 0, p = null;
    const Zm = { s: 1, x: 0, y: 0 };
    const zoomTo = (s, cx = 0, cy = 0) => {
      const cv = this.stage.querySelector('canvas.ed-canvas'); if (!cv) return;
      const r = cv.getBoundingClientRect();
      Zm.s = s; Zm.x = s > 1 ? (r.left + r.width / 2 - cx) * (s - 1) : 0; Zm.y = s > 1 ? (r.top + r.height / 2 - cy) * (s - 1) : 0;
      clampPan(); paintZoom(true);
    };
    const clampPan = () => {
      const cv = this.stage.querySelector('canvas.ed-canvas'); if (!cv) return;
      const mx = cv.clientWidth * (Zm.s - 1) / 2, my = cv.clientHeight * (Zm.s - 1) / 2;
      Zm.x = Math.max(-mx, Math.min(mx, Zm.x)); Zm.y = Math.max(-my, Math.min(my, Zm.y));
    };
    const paintZoom = animate => {
      const cv = this.stage.querySelector('canvas.ed-canvas'); if (!cv) return;
      cv.style.transition = animate ? 'transform .32s var(--ease)' : 'none';
      cv.style.transform = Zm.s > 1 ? `translate(${Zm.x}px, ${Zm.y}px) scale(${Zm.s})` : '';
      const z = Zm.s > 1.01; if (z !== this.zoomed) { this.zoomed = z; if (!pts.size) this.draw(); }  // zoomed: render at full size
    };
    const pts = new Map(); let pin = null;
    this.stage.addEventListener('gesturestart', e => e.preventDefault(), { passive: false }); // no Safari page zoom
    this.resetZoom = () => { Zm.s = 1; Zm.x = Zm.y = 0; paintZoom(true); };
    this.stage.addEventListener('pointerdown', e => {
      if (this.tool === 'crop' || e.target.closest('.crop-box, button')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { this.stage.setPointerCapture(e.pointerId); } catch { /* fine */ }
      if (pts.size === 2) {                // second finger: a pinch takes over from tap, hold and pan
        clearTimeout(holdT); clearTimeout(tapT); lastTap = 0; this.before(false); p = null;
        const cv = this.stage.querySelector('canvas.ed-canvas'); if (!cv) return;
        const r = cv.getBoundingClientRect(), [a, b] = [...pts.values()];
        pin = { d0: Math.hypot(b.x - a.x, b.y - a.y) || 1, s0: Zm.s, x0: Zm.x, y0: Zm.y, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
          cx: r.left + r.width / 2 - Zm.x, cy: r.top + r.height / 2 - Zm.y, edge: false };
        return;
      }
      if (pts.size > 2) return;
      p = { x: e.clientX, y: e.clientY, t: performance.now(), zx: Zm.x, zy: Zm.y, moved: false };
      holdT = setTimeout(() => { if (p && !p.moved) { p.held = true; this.before(true); } }, 220);
    });
    this.stage.addEventListener('pointermove', e => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pin && pts.size >= 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(b.x - a.x, b.y - a.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const raw = pin.s0 * d / pin.d0, sc = Math.max(1, Math.min(6, raw));
        if ((raw > 6 || raw < 1) !== pin.edge) { pin.edge = !pin.edge; if (pin.edge) haptic('edge'); }
        // keep the spot that was under your fingers under them as they spread and move
        const u = (pin.mx - pin.cx - pin.x0) / pin.s0, v = (pin.my - pin.cy - pin.y0) / pin.s0;
        Zm.s = sc; Zm.x = mx - pin.cx - u * sc; Zm.y = my - pin.cy - v * sc;
        if (sc <= 1) Zm.x = Zm.y = 0;
        clampPan(); paintZoom(false); return;
      }
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!p.moved && Math.hypot(dx, dy) > 8) { p.moved = true; clearTimeout(holdT); }
      if (p.moved && Zm.s > 1) { Zm.x = p.zx + dx; Zm.y = p.zy + dy; clampPan(); paintZoom(false); }
    });
    const up = e => {
      pts.delete(e.pointerId);
      if (pin) { if (pts.size < 2) { pin = null; p = null; if (Zm.s < 1.05) this.resetZoom(); else this.draw(); } return; }
      clearTimeout(holdT); this.before(false);
      if (!p) return; const q = p; p = null;
      if (e.type !== 'pointerup' || q.held || q.moved || performance.now() - q.t > 300) return;
      const now = performance.now();
      if (now - lastTap < 300) { clearTimeout(tapT); lastTap = 0; haptic('light'); zoomTo(Zm.s > 1 ? 1 : 2.5, e.clientX, e.clientY); return; }
      lastTap = now;
      tapT = setTimeout(() => this.peek(!this.el.classList.contains('peek')), 260);
    };
    ['pointerup', 'pointercancel'].forEach(t => this.stage.addEventListener(t, up));
    addEventListener('resize', () => { if (this.on) this.draw(); });
  }

  /** Tools away: the photo alone on black, as large as it goes. */
  peek(on) {
    this.el.classList.toggle('peek', on); haptic('select');
    setTimeout(() => this.on && this.draw(), 300);
  }

  async open(id, { onDone = null, look = null, title = '' } = {}) {
    const rec = await photos.get(id); if (!rec) return;
    this.rec = rec; this.onDone = onDone; this.lookMode = !!look; this.on = true;
    this.el.classList.remove('peek'); this.resetZoom?.();
    const start = look ? withLook(rec.edit, look) : rec.edit || {};
    this.state = { film: start.film ? { ...start.film } : null, filter: start.filter ? { ...start.filter } : null, adjust: cloneAdjust(start.adjust || {}) };
    this.hist = [JSON.stringify(this.state)]; this.hi = 0;
    this.tool = this.state.film || this.lookMode ? 'film' : 'light'; this.hue = 'red'; this.curveCh = 'rgb'; this.showCurve = false; this.aspect = 'free';
    this.el.querySelector('.ed-done').textContent = look ? 'Next' : 'Done';
    this.el.setAttribute('aria-label', title || 'Edit photo');
    this.el.classList.add('on');
    this.busy(true);
    const full = await createImageBitmap(rec.original);
    this.W = full.width; this.H = full.height;
    const s = Math.min(1, 2048 / Math.max(full.width, full.height));
    this.src = s < 1 ? await createImageBitmap(full, { resizeWidth: Math.round(full.width * s), resizeHeight: Math.round(full.height * s), resizeQuality: 'high' }) : full;
    const k = 420 / Math.min(this.src.width, this.src.height);     // short edge ≥ 420 so portrait strip tiles stay sharp
    this.small = await createImageBitmap(this.src, { resizeWidth: Math.round(this.src.width * k), resizeHeight: Math.round(this.src.height * k), resizeQuality: 'high' });
    if (!this.dev) this.dev = new Developer(this.canvas, { colorSpace: renderer().p3 ? 'display-p3' : 'srgb' });
    this.baseKey = null; this.devKey = null; this.filmDev = null; this.filmStrip = null; this.analysis = null; this.lookStrip = null; this.ranked = null; this.zone = 'shadows';
    await this.ensureBase();
    this.panel(); this.draw(); this.busy(false);
  }
  close() { this.on = false; this.el.classList.remove('on', 'peek'); this.resetZoom?.(); this.cropLayer.innerHTML = ''; }
  busy(on) { this.busyEl.classList.toggle('on', on); }

  // ---------------------------------------------------------------- history
  commit() {
    const s = JSON.stringify(this.state); if (s === this.hist[this.hi]) return;
    this.hist = this.hist.slice(0, this.hi + 1); this.hist.push(s); this.hi = this.hist.length - 1; this.histUI();
  }
  undo() { if (this.hi > 0) { this.hi--; this.restore(); } }
  redo() { if (this.hi < this.hist.length - 1) { this.hi++; this.restore(); } }
  async restore() { this.state = JSON.parse(this.hist[this.hi]); haptic('select'); await this.ensureBase(); this.panel(); this.draw(); }
  histUI() { this.el.querySelector('[data-e="undo"]').disabled = this.hi === 0; this.el.querySelector('[data-e="redo"]').disabled = this.hi >= this.hist.length - 1; }
  dirty() { return this.hi > 0 && this.hist[this.hi] !== this.hist[0]; }

  async cancel() {
    if (this.dirty() && !this.lookMode) {
      const a = await actionSheet({ actions: [{ label: 'Discard Changes', value: 'y', destructive: true }] }); if (!a) return;
    }
    this.close(); this.onDone?.(null);
  }
  async done() {
    const edit = { film: this.state.film, filter: this.state.filter, adjust: isIdentity(this.state.adjust) ? null : this.state.adjust };
    if (this.lookMode) { this.close(); return this.onDone?.(edit); }
    if (this.dirty()) {
      const thumb = await this.thumbFromPreview();
      await photos.patch(this.rec.id, { edit, render: null, thumb });
      this.dr.changed();
    }
    this.close(); this.onDone?.(edit);
  }
  async thumbFromPreview() {
    this.dev.render(effectiveAdjust(this.state), { longEdge: 360 });
    const c = document.createElement('canvas'); c.width = this.canvas.width; c.height = this.canvas.height;
    c.getContext('2d').drawImage(this.canvas, 0, 0);
    this.draw();
    return toBlob(c, 0.82);
  }
  async more() {
    const a = await actionSheet({ actions: [
      { label: 'Copy Edits', value: 'copy' }, { label: 'Paste Edits', value: 'paste' }, { label: 'Save as Preset', value: 'preset' },
      ...(this.lookMode ? [] : [{ label: 'Save to Photos', value: 'export' }]),
      { label: 'Reset All', value: 'reset', destructive: true }] });
    if (a === 'copy') { clipboard = lookOf(this.state); localStorage.setItem('pardus.clip', JSON.stringify(clipboard)); toast('Edits copied'); }
    if (a === 'paste') { if (!clipboard) return toast('Nothing copied yet'); this.state = withLook(this.state, clipboard); this.state.adjust = cloneAdjust(this.state.adjust); await this.ensureBase(); this.commit(); this.panel(); this.draw(); toast('Edits pasted'); }
    if (a === 'preset') {
      const name = await askText({ title: 'New Preset', message: 'Saves the film and adjustments, not the crop.', placeholder: 'Name', value: this.state.film ? stockOf(this.state.film.stock).name + ' look' : 'My look', ok: 'Save' });
      if (name) { const list = presets.all(); list.unshift({ name, look: lookOf(this.state) }); presets.save(list.slice(0, 24)); toast('Preset saved'); haptic('success'); if (this.tool === 'film') this.panel(); }
    }
    if (a === 'reset') { this.state = { film: null, adjust: cloneAdjust({}) }; await this.ensureBase(); this.commit(); this.panel(); this.draw(); }
    if (a === 'export') {
      this.busy(true); toast('Developing full size…', 20000);
      try {
        const rec = { ...this.rec, edit: { film: this.state.film, adjust: this.state.adjust }, render: null };
        await saveToPhotos(await finalBlob(rec, { store: false }), fileName(rec.name || 'Photo', rec.ts));
      } finally { this.busy(false); }
    }
  }

  // ---------------------------------------------------------------- rendering
  async ensureBase() {
    const f = this.state.film, devKey = f ? JSON.stringify({ ...f, amount: null }) : 'none', key = devKey + '|' + (f?.amount ?? 100);
    if (key === this.baseKey) return;
    this.baseKey = key;
    if (devKey !== this.devKey) {          // the film develop is the slow part; the Amount only re-mixes it
      this.busy(true);
      const d = f ? await developFilm(this.src, f, { maxLong: 2048, crop: false, seed: 7 }) : null;
      if (key !== this.baseKey) return;
      this.devKey = devKey; this.filmDev = d;
    }
    const base = f ? mixFilm(this.src, this.filmDev, f.amount) : this.src;
    this.lookStrip = null; this.ranked = null;
    this.base = base; this.dev.setInput(base); this.analysis = null; this.busy(false);
  }
  draw(fast = false) {
    if (!this.on || !this.base) return;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      const crop = this.tool === 'crop';
      const { W, H } = this.dev.render(effectiveAdjust(this.state), { longEdge: fast ? 1100 : this.zoomed ? 4096 : 1800, ignoreCrop: crop });
      this.fit(this.canvas, W, H);
      if (crop) this.cropUI(); else this.cropLayer.innerHTML = '';
      if (!fast && this.tool === 'light') this.histogram();
    });
  }
  fit(c, W, H) {
    const r = this.stage.getBoundingClientRect(), pad = this.tool === 'crop' ? 28 : 16;
    const s = Math.min((r.width - pad * 2) / W, (r.height - pad * 2) / H);
    c.style.width = Math.round(W * s) + 'px'; c.style.height = Math.round(H * s) + 'px';
  }
  before(on) {
    if (!this.on) return;
    this.stage.classList.toggle('before', on);
    if (on) {
      // the untouched photo, with the same crop so only the edits change
      const g = geometry(this.state.adjust, this.src.width, this.src.height), cr = g.crop;
      const o = this.orig, sw = cr.w * g.bbox.W, sh = cr.h * g.bbox.H, s = Math.min(1, 1400 / Math.max(sw, sh));
      o.width = Math.round(sw * s); o.height = Math.round(sh * s);
      const x = o.getContext('2d');
      x.save(); x.scale(s, s); x.translate(-cr.x * g.bbox.W, -cr.y * g.bbox.H);
      x.translate(g.bbox.W / 2, g.bbox.H / 2); x.rotate((this.state.adjust.angle || 0) * Math.PI / 180);
      if (this.state.adjust.flipH) x.scale(-1, 1);
      x.rotate(((this.state.adjust.rot90 || 0) % 4) * Math.PI / 2);
      x.drawImage(this.src, -this.src.width / 2, -this.src.height / 2); x.restore();
      o.style.width = this.canvas.style.width; o.style.height = this.canvas.style.height;
      o.style.position = 'absolute'; o.hidden = false; haptic('light');
    } else this.orig.hidden = true;
  }
  histogram() {
    const c = this.body.querySelector('.hist'); if (!c) return;
    const { hist } = analyze(this.canvas), w = c.width = c.clientWidth * 2, h = c.height = c.clientHeight * 2, g = c.getContext('2d');
    let max = 1; for (const ch of ['r', 'g', 'b']) for (let i = 2; i < 254; i++) max = Math.max(max, hist[ch][i]);
    g.clearRect(0, 0, w, h); g.globalCompositeOperation = 'lighter';
    for (const [ch, col] of [['r', 'rgba(229,72,77,.55)'], ['g', 'rgba(70,167,88,.55)'], ['b', 'rgba(62,123,250,.6)']]) {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      for (let i = 0; i < 256; i++) g.lineTo(i / 255 * w, h - Math.min(1, Math.sqrt(hist[ch][i] / max)) * (h - 4));
      g.lineTo(w, h); g.closePath(); g.fill();
    }
  }

  // ---------------------------------------------------------------- panels
  panel() {
    this.el.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tool === this.tool)));
    this.histUI();
    const b = this.body; b.classList.toggle('flush', this.tool === 'film' || this.tool === 'filters'); b.scrollTop = 0;
    const a = this.state.adjust, sl = keys => keys.map(k => this.sliderHTML(k)).join('');
    if (this.tool === 'film') b.innerHTML = this.filmPanel();
    if (this.tool === 'filters') b.innerHTML = this.filtersPanel();
    if (this.tool === 'light') b.innerHTML = `<div class="ed-sub"><button class="chip" data-x="auto">${ic('i-auto')}Auto</button><button class="chip" data-x="curve" aria-pressed="${this.showCurve}">${ic('i-curve')}Curve</button></div>
      ${this.showCurve ? this.curveHTML() : '<canvas class="hist" aria-hidden="true"></canvas>'}${sl(['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'])}`;
    if (this.tool === 'color') b.innerHTML = `<div class="lr-head">White balance</div>${sl(['temp', 'tint'])}<div class="lr-head">Presence</div>${sl(['vibrance', 'saturation'])}
      <div class="lr-head">Color mixer</div><div class="ed-sub">${HUES.map(h => `<button class="chip" data-hue="${h}" aria-pressed="${h === this.hue}" aria-label="${h}"><span class="dot" style="background:${HUE_COLORS[h]}"></span>${h[0].toUpperCase() + h.slice(1)}</button>`).join('')}</div>
      ${['h', 's', 'l'].map(c => this.sliderHTML(`hsl.${this.hue}.${c}`)).join('')}
      <div class="lr-head">Color grading</div><div class="ed-sub">${ZONES.map(z => `<button class="chip" data-zone="${z}" aria-pressed="${z === this.zone}">${z[0].toUpperCase() + z.slice(1)}</button>`).join('')}</div>
      <div class="grade"><canvas class="wheel" aria-label="${this.zone} hue and saturation"></canvas><div class="grade-read num"></div></div>
      ${this.sliderHTML(`grade.${this.zone}.l`)}${this.sliderHTML('gradeBlend')}${this.sliderHTML('gradeBalance')}`;
    if (this.tool === 'effects') b.innerHTML = `${sl(['texture', 'clarity', 'dehaze'])}<div class="lr-head">Vignette</div>${sl(['vignette', 'vigMid', 'vigFeather', 'vigRound'])}<div class="lr-head">Grain</div>${sl(['grain', 'grainSize', 'grainRough'])}`;
    if (this.tool === 'detail') b.innerHTML = `<div class="lr-head">Sharpening</div>${sl(['sharpen', 'sharpenRadius', 'sharpenMask'])}<div class="lr-head">Noise reduction</div>${sl(['noise', 'colorNoise'])}`;
    if (this.tool === 'crop') b.innerHTML = `<div class="ed-sub">${ASPECTS.filter(x => x[0] !== 'frame' || this.state.film).map(([k, l]) => `<button class="chip" data-aspect="${k}" aria-pressed="${k === this.aspect}">${l}</button>`).join('')}</div>
      ${this.sliderHTML('angle')}
      <div class="crop-actions"><button class="chip" data-x="rot">${ic('i-rotate')}Rotate</button><button class="chip" data-x="flip">${ic('i-mirror')}Flip</button><button class="chip" data-x="crop-reset">Reset</button></div>`;
    this.wirePanel();
    void a;
  }
  filmPanel() {
    const f = this.state.film;
    const strip = `<div class="strip" role="radiogroup" aria-label="Film">
      <button data-film="none" aria-pressed="${!f}"><span class="none">${ic('i-close')}</span><span>None</span></button>
      ${ORDER.map(id => `<button data-film="${id}" aria-pressed="${f?.stock === id}"><canvas width="148" height="196" data-strip="${id}"></canvas><span>${esc(stockOf(id).name)}</span></button>`).join('')}</div>`;
    const mine = presets.all(), pre = mine.length ? `<div class="lr-head" style="padding-left:18px">Your presets</div><div class="ed-sub" style="padding:0 18px 4px">${mine.map((p, i) => `<button class="chip" data-preset="${i}">${esc(p.name)}</button>`).join('')}</div>` : '';
    if (!f) return strip + pre + `<p class="footnote" style="padding:6px 18px">Choose a film to develop this photo on it. Your other edits apply on top.</p>`;
    const st = stockOf(f.stock), fmt = formatOf(f), [l1, l2] = filmLines(f);
    const seg = (name, opts, cur) => `<div class="seg" role="group" aria-label="${name}" style="margin:6px 0 4px">${opts.map(([v, l]) => `<button data-fset="${name}" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${esc(l)}</button>`).join('')}</div>`;
    return strip + pre + `<div class="ed-film-opts">
      <div class="film-line"><b>${esc(st.name)}</b><span>${esc(l1)} · ${esc(l2)}</span></div>
      ${this.sliderHTML('film.amount')}
      ${st.formats.length > 1 ? seg('format', st.formats.map(k => [k, FORMATS[k].name]), fmt) : ''}
      ${seg('light', LIGHTS.map(l => [l[0], l[1]]), f.light)}
      ${seg('push', [[-1, 'Pull'], [0, 'Normal'], [1, 'Push 1'], [2, 'Push 2']], f.push)}
      ${this.sliderHTML('film.ev')}${this.sliderHTML('film.grain')}${this.sliderHTML('film.halation')}${this.sliderHTML('film.lens')}${this.sliderHTML('film.age')}
      <div class="ed-sub" style="padding-top:8px"><button class="chip" data-x="frame">${ic('i-crop')}Crop to film frame</button></div></div>`;
  }
  // Filters: graded looks on top of the film and the edits. The ones that suit this photo come first, marked, with
  // the reason; the rest follow. The amount slider blends the chosen one in.
  filtersPanel() {
    this.ranked ??= suggest(measure(this.base));
    const top = this.ranked.slice(0, 3), cur = this.state.filter, rest = LOOKS.filter(l => !top.some(t => t.id === l.id));
    const tile = (id, name, tag = '') => `<button data-look="${id}" aria-pressed="${(cur?.id || 'none') === id}"><canvas width="148" height="196" data-lookstrip="${id}"></canvas><span>${esc(name)}</span>${tag}</button>`;
    const strip = `<div class="strip" role="radiogroup" aria-label="Filters">
      <button data-look="none" aria-pressed="${!cur}"><span class="none">${ic('i-close')}</span><span>None</span></button>
      ${top.map(t => tile(t.id, t.name, '<i class="pick" aria-label="Suggested">✦</i>')).join('')}<i class="strip-gap" aria-hidden="true"></i>
      ${rest.map(l => tile(l.id, l.name)).join('')}</div>`;
    const why = cur ? this.ranked.find(r => r.id === cur.id)?.why : '';
    const info = cur ? `<div class="ed-film-opts"><div class="film-line one"><b>${esc(lookById(cur.id).name)}</b>${why ? `<span>${esc(why)}</span>` : ''}</div>${this.sliderHTML('filter.amount')}</div>`
      : `<p class="footnote" style="padding:6px 18px">✦ Suggested for this photo: ${top.map(t => `<b>${esc(t.name)}</b>`).join(', ')}. ${esc(top[0].why)}.</p>`;
    return strip + info;
  }
  async paintLooks() {
    const job = this.lookJob = (this.lookJob || 0) + 1;
    this.lookStrip ??= new Map();
    if (!this.lookDev) this.lookDev = new Developer(document.createElement('canvas'), { colorSpace: renderer().p3 ? 'display-p3' : 'srgb' });
    let input = null;
    for (const c of this.body.querySelectorAll('[data-lookstrip]')) {
      if (job !== this.lookJob || !this.on) return;
      const id = c.dataset.lookstrip;
      let img = this.lookStrip.get(id);
      if (!img) {
        if (!input) { input = this.base; this.lookDev.setInput(input === this.src ? this.small : input); }
        this.lookDev.render(applyLook(this.state.adjust, { id, amount: 100 }), { longEdge: 300 });
        img = document.createElement('canvas'); img.width = this.lookDev.canvas.width; img.height = this.lookDev.canvas.height;
        img.getContext('2d').drawImage(this.lookDev.canvas, 0, 0); this.lookStrip.set(id, img); await frame();
      }
      cover(c, img);
    }
  }
  async paintStrip() {
    const job = this.stripJob = (this.stripJob || 0) + 1;
    this.filmStrip ??= new Map();
    for (const c of this.body.querySelectorAll('[data-strip]')) {
      if (job !== this.stripJob || !this.on) return;
      const id = c.dataset.strip;
      let img = this.filmStrip.get(id);
      if (!img) { const st = stockOf(id); img = developSmall(this.small, { ...FILM_DEFAULT, stock: id, format: st.defaultFormat }, Math.max(this.small.width, this.small.height), false); this.filmStrip.set(id, img); await frame(); }
      cover(c, img);
    }
  }

  // value access: 'exposure', 'hsl.red.h', 'film.grain'
  get(k) {
    const p = k.split('.');
    if (p[0] === 'filter') return this.state.filter?.amount ?? 100;
    if (p[0] === 'film') { const f = this.state.film; return p[1] === 'age' ? (f.age ?? stockOf(f.stock).defaultAge ?? 0) : p[1] === 'amount' ? (f.amount ?? 100) : f[p[1]]; }
    if (p[0] === 'grade') return this.state.adjust.grade[p[1]][p[2]];
    if (p[0] === 'hsl') return this.state.adjust.hsl[p[1]][p[2]];
    return this.state.adjust[k];
  }
  set(k, v) {
    const p = k.split('.');
    if (p[0] === 'filter') { if (this.state.filter) this.state.filter.amount = v; }
    else if (p[0] === 'film') this.state.film[p[1]] = v;
    else if (p[0] === 'hsl') this.state.adjust.hsl[p[1]][p[2]] = v;
    else if (p[0] === 'grade') this.state.adjust.grade[p[1]][p[2]] = v;
    else this.state.adjust[k] = v;
  }
  spec(k) {
    const p = k.split('.');
    if (p[0] === 'hsl') return [{ h: 'Hue', s: 'Saturation', l: 'Luminance' }[p[2]], -100, 100, 1, pm, 0];
    if (p[0] === 'grade') return ['Luminance', -100, 100, 1, pm, 0];
    if (p[0] === 'filter') return ['Amount', 0, 100, 1, v => String(Math.round(v)), 100];
    if (p[0] === 'film') return ({
      amount: ['Amount', 0, 100, 1, v => String(Math.round(v)), 100],
      ev: ['Film exposure', -3, 3, 1 / 3, v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1), 0], grain: ['Film grain', 0, 2, 0.1, v => v.toFixed(1) + '×', 1],
      halation: ['Glow', 0, 3, 0.1, v => v.toFixed(1) + '×', 1], lens: ['Lens character', 0, 2, 0.1, v => v.toFixed(1) + '×', 1],
      age: ['Age', 0, 6, 0.5, v => (v ? `${v} dec.` : 'New'), stockOf(this.state.film.stock).defaultAge ?? 0] })[p[1]];
    const s = SL[k]; return [...s, DEFAULT_ADJUST[k]];
  }
  sliderHTML(k) {
    const [label, min, max, , fmt, def] = this.spec(k), v = this.get(k);
    return `<div class="lr ${Math.abs(v - def) > 1e-6 ? 'changed' : ''}" data-slider="${k}"><label>${label}</label><output>${fmt(v)}</output><div class="track" role="slider" tabindex="0" aria-label="${label}" aria-valuemin="${min}" aria-valuemax="${max}" aria-valuenow="${v}"><span class="zero"></span><span class="fill"></span><span class="knob"></span></div></div>`;
  }
  wirePanel() {
    const b = this.body;
    b.querySelectorAll('[data-slider]').forEach(el => this.wireSlider(el));
    b.querySelectorAll('[data-film]').forEach(x => x.addEventListener('click', async () => {
      const id = x.dataset.film, prev = this.state.film;
      if (id === 'none') this.state.film = null;
      else this.state.film = { ...(prev || FILM_DEFAULT), stock: id, format: prev && stockOf(id).formats.includes(prev.format) ? prev.format : null, age: null };
      haptic('select');
      b.querySelectorAll('[data-film]').forEach(y => y.setAttribute('aria-pressed', String(y === x)));
      await this.ensureBase(); this.commit(); const sc = b.querySelector('.strip').scrollLeft; this.panel(); b.querySelector('.strip').scrollLeft = sc; this.draw();
    }));
    b.querySelectorAll('[data-fset]').forEach(x => x.addEventListener('click', async () => {
      const k = x.dataset.fset; this.state.film[k] = k === 'push' ? +x.dataset.v : x.dataset.v; haptic('select');
      await this.ensureBase(); this.commit(); const sc = b.querySelector('.strip').scrollLeft; this.panel(); b.querySelector('.strip').scrollLeft = sc; this.draw();
    }));
    b.querySelectorAll('[data-look]').forEach(x => x.addEventListener('click', () => {
      const id = x.dataset.look; this.state.filter = id === 'none' ? null : { id, amount: this.state.filter?.amount ?? 80 };
      haptic('select'); this.commit(); const sc = b.querySelector('.strip').scrollLeft; this.panel(); b.querySelector('.strip').scrollLeft = sc; this.draw();
    }));
    b.querySelectorAll('[data-hue]').forEach(x => x.addEventListener('click', () => { this.hue = x.dataset.hue; haptic('select'); this.panel(); }));
    b.querySelectorAll('[data-zone]').forEach(x => x.addEventListener('click', () => { this.zone = x.dataset.zone; haptic('select'); const sc = b.scrollTop; this.panel(); b.scrollTop = sc; }));
    b.querySelectorAll('[data-preset]').forEach(x => x.addEventListener('click', async () => {
      const p = presets.all()[+x.dataset.preset]; if (!p) return;
      this.state = withLook(this.state, p.look); this.state.adjust = cloneAdjust(this.state.adjust); haptic('select');
      await this.ensureBase(); this.commit(); this.panel(); this.draw(); toast(p.name, 1000);
    }));
    if (this.tool === 'color') this.wireWheel();
    b.querySelectorAll('[data-aspect]').forEach(x => x.addEventListener('click', () => { this.aspect = x.dataset.aspect; haptic('select'); this.applyAspect(); this.commit(); this.panel(); this.draw(); }));
    const act = {
      auto: () => {
        this.analysis ??= analyze(this.base);
        Object.assign(this.state.adjust, this.analysis.auto); haptic('success'); this.commit(); this.panel(); this.draw(); toast('Auto adjusted', 1200);
      },
      curve: () => { this.showCurve = !this.showCurve; this.panel(); this.draw(); },
      rot: () => { const a = this.state.adjust; a.rot90 = ((a.rot90 || 0) + 1) % 4; a.crop = null; a.angle = 0; this.commit(); this.panel(); this.draw(); haptic('light'); },
      flip: () => { const a = this.state.adjust; a.flipH = !a.flipH; a.crop = a.crop ? { ...a.crop, x: 1 - a.crop.x - a.crop.w } : null; this.commit(); this.draw(); haptic('light'); },
      'crop-reset': () => { Object.assign(this.state.adjust, { crop: null, angle: 0, rot90: 0, flipH: false }); this.aspect = 'free'; this.commit(); this.panel(); this.draw(); },
      frame: () => {
        const a = this.state.adjust; if (!this.state.film) return;
        const g = geometry({ ...a, crop: null, angle: 0 }, this.W, this.H);
        a.angle = 0; a.crop = frameRect(this.state.film, g.bbox.W, g.bbox.H); this.commit(); this.draw(); toast('Cropped to the film frame', 1400);
      },
    };
    b.querySelectorAll('[data-x]').forEach(x => x.addEventListener('click', () => act[x.dataset.x]?.()));
    if (this.tool === 'film') this.paintStrip();
    if (this.tool === 'filters') this.paintLooks();
    if (this.showCurve && this.tool === 'light') this.wireCurve();
  }
  // Lightroom-style slider: relative drag (fine control), fill from the default, double-tap resets
  wireSlider(el) {
    const k = el.dataset.slider, [, min, max, step, fmt, def] = this.spec(k);
    const track = el.querySelector('.track'), fill = el.querySelector('.fill'), knob = el.querySelector('.knob'), zero = el.querySelector('.zero'), out = el.querySelector('output');
    const pos = v => (v - min) / (max - min) * 100;
    const show = v => {
      const p = pos(v), o = pos(Math.min(max, Math.max(min, def)));
      knob.style.left = p + '%'; fill.style.left = Math.min(p, o) + '%'; fill.style.width = Math.abs(p - o) + '%';
      zero.style.left = o + '%'; zero.hidden = def <= min || def >= max;
      out.textContent = fmt(v); el.classList.toggle('changed', Math.abs(v - def) > 1e-6); track.setAttribute('aria-valuenow', String(v));
    };
    show(this.get(k));
    const isFilm = k.startsWith('film.');
    const feel = detents({ min, max, notches: Math.max(2, Math.min(24, Math.round((max - min) / step))), marks: def > min && def < max ? [def] : [] });
    feel(this.get(k));
    const apply = (v, fast) => {
      v = Math.round(v / step) * step; v = Math.min(max, Math.max(min, +v.toFixed(4)));
      if (v === this.get(k)) return;
      feel(v); this.set(k, v); show(v);
      if (!isFilm) this.draw(fast);
      else if (k === 'film.amount') this.ensureBase().then(() => this.draw(true));
      if (k === 'angle' && this.state.adjust.crop) this.state.adjust.crop = null;
    };
    let d = null, lastTap = 0;
    track.addEventListener('pointerdown', e => {
      // Like an iOS slider: only the knob (a finger-sized area round it) can be dragged. A touch anywhere else on
      // the row belongs to the panel's scroll, so starting a scroll with your finger on a slider never moves it.
      const kr = knob.getBoundingClientRect();
      if (Math.abs(e.clientX - (kr.left + kr.width / 2)) > 24) return;
      const now = performance.now();
      if (now - lastTap < 300) { apply(def, false); this.afterSlider(k); lastTap = 0; return; }
      lastTap = now;
      // even on the knob nothing moves until the finger has clearly gone sideways
      d = { x: e.clientX, y: e.clientY, v: this.get(k), w: track.clientWidth, go: false, id: e.pointerId }; haptic('prepare');
    });
    track.addEventListener('pointermove', e => {
      if (!d) return;
      if (!d.go) {
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (Math.abs(dy) > 6 && Math.abs(dy) * 1.2 > Math.abs(dx)) { d = null; return; }
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        d.go = true; d.x = e.clientX; el.classList.add('dragging'); try { track.setPointerCapture(d.id); } catch {}
      }
      apply(d.v + (e.clientX - d.x) / d.w * (max - min), true);
    });
    const end = () => { if (!d) return; const went = d.go; d = null; el.classList.remove('dragging'); if (went) this.afterSlider(k); };
    track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
    track.addEventListener('keydown', e => {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0; if (!dir) return;
      e.preventDefault(); apply(this.get(k) + dir * step * (e.shiftKey ? 10 : 1), false); this.afterSlider(k);
    });
  }
  async afterSlider(k) {
    if (k.startsWith('film.')) { await this.ensureBase(); }
    this.commit(); this.draw();
  }
  // ---------------------------------------------------------------- colour grading wheel (hue round the rim, saturation out from the middle)
  wireWheel() {
    const c = this.body.querySelector('.wheel'); if (!c) return;
    const read = this.body.querySelector('.grade-read'), z = () => this.state.adjust.grade[this.zone];
    const paint = () => {
      const size = c.clientWidth, dpr = Math.min(devicePixelRatio || 1, 3); c.width = c.height = size * dpr;
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const r = size / 2 - 3, cx = size / 2;
      if (g.createConicGradient) {
        const cg = g.createConicGradient(0, cx, cx);
        for (let i = 0; i <= 12; i++) cg.addColorStop(i / 12, `hsl(${(360 - i * 30) % 360} 80% 56%)`);
        g.fillStyle = cg;
      } else g.fillStyle = '#777';
      g.beginPath(); g.arc(cx, cx, r, 0, Math.PI * 2); g.fill();
      const rg = g.createRadialGradient(cx, cx, 0, cx, cx, r); rg.addColorStop(0, 'rgba(70,70,72,1)'); rg.addColorStop(1, 'rgba(70,70,72,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(cx, cx, r, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.15)'; g.lineWidth = 1; g.beginPath(); g.arc(cx, cx, r, 0, Math.PI * 2); g.stroke();
      const v = z(), a = v.h * Math.PI / 180, d = v.s / 100 * r, x = cx + Math.cos(a) * d, y = cx - Math.sin(a) * d;
      g.fillStyle = v.s ? `hsl(${v.h} 80% 56%)` : 'rgba(70,70,72,1)'; g.strokeStyle = '#fff'; g.lineWidth = 2.5;
      g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill(); g.stroke();
      read.textContent = v.s ? `Hue ${Math.round(v.h)}°  ·  Saturation ${Math.round(v.s)}` : 'Drag from the middle to tint';
    };
    paint();
    let drag = false, lastTap = 0;
    const set = e => {
      const b = c.getBoundingClientRect(), r = b.width / 2 - 3, dx = e.clientX - b.left - b.width / 2, dy = e.clientY - b.top - b.height / 2;
      const v = z(); v.h = Math.round(((Math.atan2(-dy, dx) * 180 / Math.PI) + 360) % 360); v.s = Math.round(Math.min(1, Math.hypot(dx, dy) / r) * 100);
      paint(); this.draw(true);
    };
    c.addEventListener('pointerdown', e => {
      const now = performance.now();
      if (now - lastTap < 300) { Object.assign(z(), { h: 0, s: 0 }); lastTap = 0; paint(); this.commit(); this.draw(); haptic('select'); return; }
      lastTap = now; drag = true; c.setPointerCapture(e.pointerId); set(e);
    });
    c.addEventListener('pointermove', e => { if (drag) set(e); });
    const end = () => { if (!drag) return; drag = false; this.commit(); this.draw(); };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  }

  // ---------------------------------------------------------------- tone curve
  curveHTML() {
    return `<div class="ed-sub">${[['rgb', 'RGB'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue']].map(([k, l]) => `<button class="chip" data-ch="${k}" aria-pressed="${k === this.curveCh}">${l}</button>`).join('')}</div>
      <div class="curve-box"><canvas></canvas></div>`;
  }
  wireCurve() {
    const box = this.body.querySelector('.curve-box'), c = box.querySelector('canvas');
    this.body.querySelectorAll('[data-ch]').forEach(x => x.addEventListener('click', () => { this.curveCh = x.dataset.ch; this.panel(); }));
    const col = { rgb: '#f5f3ef', r: '#e5484d', g: '#46a758', b: '#3e7bfa' };
    const pts = () => this.state.adjust.curve[this.curveCh];
    const paint = () => {
      const w = c.width = box.clientWidth * 2, h = c.height = box.clientHeight * 2, g = c.getContext('2d');
      g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 1;
      for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(i * w / 4, 0); g.lineTo(i * w / 4, h); g.moveTo(0, i * h / 4); g.lineTo(w, i * h / 4); g.stroke(); }
      g.strokeStyle = 'rgba(255,255,255,.15)'; g.beginPath(); g.moveTo(0, h); g.lineTo(w, 0); g.stroke();
      const lut = curveLUT(pts(), 256); g.strokeStyle = col[this.curveCh]; g.lineWidth = 3; g.beginPath();
      for (let i = 0; i < 256; i++) { const x = i / 255 * w, y = h - lut[i] * h; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
      for (const [x, y] of pts()) { g.fillStyle = '#0d0d0e'; g.strokeStyle = col[this.curveCh]; g.lineWidth = 3; g.beginPath(); g.arc(x * w, h - y * h, 9, 0, Math.PI * 2); g.fill(); g.stroke(); }
    };
    paint();
    let drag = -1, lastTap = 0;
    const at = e => { const r = box.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height)), r]; };
    box.addEventListener('pointerdown', e => {
      const [x, y, r] = at(e), p = pts();
      let best = -1, bd = 24;
      p.forEach(([px, py], i) => { const dd = Math.hypot((px - x) * r.width, (py - y) * r.height); if (dd < bd) { bd = dd; best = i; } });
      const now = performance.now();
      if (best > 0 && best < p.length - 1 && now - lastTap < 300) { p.splice(best, 1); lastTap = 0; paint(); this.draw(); this.commit(); return; }
      lastTap = now;
      if (best < 0) { const lut = curveLUT(p, 256); p.push([x, lut[Math.round(x * 255)]]); p.sort((a, b) => a[0] - b[0]); best = p.findIndex(q => q[0] === x); }
      drag = best; box.setPointerCapture(e.pointerId); paint(); this.draw(true);
    });
    box.addEventListener('pointermove', e => {
      if (drag < 0) return; const [x, y] = at(e), p = pts();
      const lo = drag === 0 ? 0 : p[drag - 1][0] + 0.02, hi = drag === p.length - 1 ? 1 : p[drag + 1][0] - 0.02;
      p[drag] = [drag === 0 ? 0 : drag === p.length - 1 ? 1 : Math.min(hi, Math.max(lo, x)), y];
      paint(); this.draw(true);
    });
    const end = () => { if (drag < 0) return; drag = -1; this.commit(); this.draw(); };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  }

  // ---------------------------------------------------------------- crop
  applyAspect() {
    const a = this.state.adjust, g = geometry({ ...a, crop: null }, this.W, this.H), bw = g.bbox.W, bh = g.bbox.H;
    const cur = a.crop || g.maxCrop || { x: 0, y: 0, w: 1, h: 1 };
    if (this.aspect === 'frame' && this.state.film) { a.crop = frameRect(this.state.film, bw, bh); a.angle = 0; return; }
    const ar = ASPECTS.find(x => x[0] === this.aspect)?.[2];
    if (ar == null) return;
    let r = ar === 'orig' ? (a.rot90 % 2 ? this.H / this.W : this.W / this.H) : ar;
    const curAR = cur.w * bw / (cur.h * bh);
    if ((curAR < 1) !== (r < 1) && ar !== 'orig' && r !== 1) r = 1 / r;      // keep the crop's orientation
    let w = cur.w, h = (cur.w * bw / r) / bh;
    if (h > cur.h) { h = cur.h; w = (cur.h * bh * r) / bw; }
    a.crop = { x: cur.x + (cur.w - w) / 2, y: cur.y + (cur.h - h) / 2, w, h };
  }
  cropUI() {
    const a = this.state.adjust, cr = a.crop || geometry(a, this.W, this.H).maxCrop || { x: 0, y: 0, w: 1, h: 1 };
    if (!a.crop && !a.angle) Object.assign(cr, { x: 0, y: 0, w: 1, h: 1 });
    const cv = this.canvas.getBoundingClientRect(), st = this.stage.getBoundingClientRect();
    const L0 = cv.left - st.left, T0 = cv.top - st.top, CW = cv.width, CH = cv.height;
    this.cropLayer.innerHTML = '<div class="crop-box"><i></i><i></i><i></i><i></i><b></b><b></b><b></b><b></b></div>';
    const box = this.cropLayer.firstChild;
    const place = r => { box.style.left = L0 + r.x * CW + 'px'; box.style.top = T0 + r.y * CH + 'px'; box.style.width = r.w * CW + 'px'; box.style.height = r.h * CH + 'px'; };
    let r = { ...cr }; place(r);
    const ar = ASPECTS.find(x => x[0] === this.aspect)?.[2];
    const lockedAR = ar != null ? r.w * CW / (r.h * CH) : null;
    let d = null;
    box.addEventListener('pointerdown', e => {
      const b = box.getBoundingClientRect(), ex = e.clientX - b.left, ey = e.clientY - b.top, edge = 34;
      const hx = ex < edge ? -1 : ex > b.width - edge ? 1 : 0, hy = ey < edge ? -1 : ey > b.height - edge ? 1 : 0;
      d = { x: e.clientX, y: e.clientY, r: { ...r }, hx, hy }; box.setPointerCapture(e.pointerId); e.stopPropagation();
    });
    box.addEventListener('pointermove', e => {
      if (!d) return;
      const dx = (e.clientX - d.x) / CW, dy = (e.clientY - d.y) / CH, o = d.r, min = 0.08;
      let n = { ...o };
      if (!d.hx && !d.hy) { n.x = Math.min(1 - o.w, Math.max(0, o.x + dx)); n.y = Math.min(1 - o.h, Math.max(0, o.y + dy)); }
      else {
        if (d.hx < 0) { n.x = Math.min(o.x + o.w - min, Math.max(0, o.x + dx)); n.w = o.x + o.w - n.x; }
        if (d.hx > 0) n.w = Math.min(1 - o.x, Math.max(min, o.w + dx));
        if (d.hy < 0) { n.y = Math.min(o.y + o.h - min, Math.max(0, o.y + dy)); n.h = o.y + o.h - n.y; }
        if (d.hy > 0) n.h = Math.min(1 - o.y, Math.max(min, o.h + dy));
        if (lockedAR) {           // keep the chosen aspect: height follows width
          const h = n.w * CW / lockedAR / CH;
          if (d.hy < 0) n.y = o.y + o.h - h;
          n.h = h;
          if (n.y < 0 || n.y + n.h > 1) { n = { ...r }; }
        }
      }
      r = n; place(r);
    });
    const end = () => { if (!d) return; d = null; a.crop = r; this.commit(); };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  }
}
