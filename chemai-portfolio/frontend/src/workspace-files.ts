const cache = new Map<string, Blob>();
const key = (owner: string, slot: string) => owner + ":" + slot;
function database(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("chemai-workspace-files", 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("files")) request.result.createObjectStore("files", { keyPath: "id" }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function saveWorkspaceFile(owner: string, slot: string, file: Blob) {
  const db = await database();
  if (db) await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("files", "readwrite"); tx.objectStore("files").put({ id: key(owner, slot), owner, file });
    tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); }; tx.onabort = tx.onerror;
  });
  cache.set(key(owner, slot), file);
}
export async function getWorkspaceFile(owner: string, slot: string): Promise<Blob | null> {
  const stored = cache.get(key(owner, slot)); if (stored) return stored;
  const db = await database(); if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("files", "readonly"), r = tx.objectStore("files").get(key(owner, slot));
    r.onsuccess = () => { if (r.result?.owner === owner && r.result.file instanceof Blob) { cache.set(key(owner, slot), r.result.file); resolve(r.result.file); } else resolve(null); };
    r.onerror = () => reject(r.error); tx.oncomplete = () => db.close(); tx.onabort = () => db.close();
  });
}
export async function clearWorkspaceFiles(owner: string) {
  for (const id of cache.keys()) if (id.startsWith(owner + ":")) cache.delete(id);
  const db = await database(); if (!db) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("files", "readwrite"), cursor = tx.objectStore("files").openCursor();
    cursor.onsuccess = () => { const c = cursor.result; if (c) { if (c.value.owner === owner) c.delete(); c.continue(); } };
    tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
export async function removeWorkspaceFile(owner: string, slot: string) {
  cache.delete(key(owner, slot)); const db = await database(); if (!db) return;
  await new Promise<void>((resolve, reject) => { const tx = db.transaction("files", "readwrite"); tx.objectStore("files").delete(key(owner, slot)); tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); }; });
}
