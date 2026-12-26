// Everything is kept on the device, in IndexedDB.
let dbp;
const open = () => dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('foley', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('sounds', { keyPath: 'id' }); r.result.createObjectStore('clips', { keyPath: 'id' }); };
  r.onsuccess = () => { r.result.onclose = () => dbp = null; ok(r.result); }; r.onerror = () => { dbp = null; no(r.error); };
});
async function tx(store, mode, fn) {
  const go = async () => { const db = await open(); return new Promise((ok, no) => { const t = db.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error || new Error('Storage failed')); }); };
  try { return await go(); } catch (e) { if (e?.name !== 'InvalidStateError' && e?.name !== 'UnknownError') throw e; dbp = null; return go(); } // iOS drops the connection now and then
}
export const sounds = () => tx('sounds', 'readonly', s => s.getAll());
export const putSound = s => tx('sounds', 'readwrite', o => o.put(s));
export const delSound = id => tx('sounds', 'readwrite', o => o.delete(id));
export const getClip = id => tx('clips', 'readonly', o => o.get(id));
export const putClip = c => tx('clips', 'readwrite', o => o.put(c)); // {id, sr, ch: [Float32Array]}
export const clipIds = () => tx('clips', 'readonly', o => o.getAllKeys());
export const delClip = id => tx('clips', 'readwrite', o => o.delete(id));
export async function sweep(list, copied = []) { // recordings that no sound and no copied layer uses any more
  const used = new Set(list.flatMap(s => s.variants.flatMap(v => v.layers.map(l => l.clip)))); for (const l of copied) used.add(l.clip);
  for (const id of await clipIds()) if (!used.has(id)) await delClip(id);
}
export const persist = () => navigator.storage?.persist?.().catch(() => false);
