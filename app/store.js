// Local library (IndexedDB). Everything stays on the phone.
//   photos:   { id, ts, source: 'camera'|'import', projectId|null, name, original: Blob, render: Blob|null,
//               thumb: Blob|null, edit: { film: {...}|null, adjust: {...} }, w, h }
//   projects: { id, name, created, updated, look: edit|null }
//   posts:    { id, created, updated, doc: {...studio document}, cover: Blob|null }   (version 3, Studio)
// Version 1 had a single 'roll' store of developed JPEGs; it is migrated into photos on upgrade.

const DB = 'pardus', VERSION = 3;
let dbp = null;
function open() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = e => {
      const db = r.result, tx = r.transaction;
      if (!db.objectStoreNames.contains('photos')) {
        const s = db.createObjectStore('photos', { keyPath: 'id', autoIncrement: true });
        s.createIndex('project', 'projectId'); s.createIndex('ts', 'ts');
      }
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id', autoIncrement: true });
      if (e.oldVersion >= 1 && db.objectStoreNames.contains('roll')) {
        const photos = tx.objectStore('photos');
        tx.objectStore('roll').openCursor().onsuccess = ev => {
          const c = ev.target.result; if (!c) { db.deleteObjectStore('roll'); return; }
          const v = c.value;
          photos.add({ ts: v.ts, source: 'camera', projectId: null, name: v.stock || 'Photo', original: v.blob, render: v.blob, thumb: null, edit: { film: null, adjust: null, legacy: { stock: v.stock, format: v.format } } });
          c.continue();
        };
      }
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode), s = t.objectStore(store); let out;
    const r = fn(s); if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}

export const photos = {
  add: p => tx('photos', 'readwrite', s => s.add({ ts: Date.now(), projectId: null, render: null, thumb: null, ...p })),
  get: id => tx('photos', 'readonly', s => s.get(id)),
  put: p => tx('photos', 'readwrite', s => s.put(p)),
  patch: async (id, fields) => { const p = await photos.get(id); if (!p) return null; Object.assign(p, fields); await photos.put(p); return p; },
  del: id => tx('photos', 'readwrite', s => s.delete(id)),
  all: () => tx('photos', 'readonly', s => s.getAll()),
  inProject: id => tx('photos', 'readonly', s => s.index('project').getAll(id)),
  // newest first
  async camera() { return (await photos.all()).filter(p => p.source === 'camera').sort((a, b) => b.ts - a.ts); },
  async latest() { const c = await photos.camera(); return c[0] || null; },
};

export const projects = {
  add: name => tx('projects', 'readwrite', s => s.add({ name, created: Date.now(), updated: Date.now(), look: null })),
  get: id => tx('projects', 'readonly', s => s.get(id)),
  put: p => tx('projects', 'readwrite', s => s.put({ ...p, updated: Date.now() })),
  all: async () => (await tx('projects', 'readonly', s => s.getAll())).sort((a, b) => b.updated - a.updated),
  async del(id) { for (const p of await photos.inProject(id)) await photos.patch(p.id, { projectId: null }); return tx('projects', 'readwrite', s => s.delete(id)); },
};

// Studio posts: a layout document plus a small cover image. Newest edit first.
export const posts = {
  add: p => tx('posts', 'readwrite', s => s.add({ created: Date.now(), updated: Date.now(), cover: null, ...p })),
  get: id => tx('posts', 'readonly', s => s.get(id)),
  put: p => tx('posts', 'readwrite', s => s.put({ ...p, updated: Date.now() })),
  del: id => tx('posts', 'readwrite', s => s.delete(id)),
  all: async () => (await tx('posts', 'readonly', s => s.getAll())).sort((a, b) => b.updated - a.updated),
};

// Object URLs for blobs shown on screen, revoked when replaced so long sessions don't leak memory.
const urls = new Map();
export function blobURL(key, blob) {
  const old = urls.get(key); if (old && old.blob === blob) return old.url;
  if (old) URL.revokeObjectURL(old.url);
  const url = URL.createObjectURL(blob); urls.set(key, { blob, url }); return url;
}
