/** Tiny IndexedDB key-value store for banner images, so banners keep showing offline. */
const DB = 'bastywin'
const STORE = 'blobs'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function idbGet(key: string): Promise<Blob | undefined> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key)
    r.onsuccess = () => resolve(r.result as Blob | undefined)
    r.onerror = () => reject(r.error)
  })
}

export async function idbSet(key: string, value: Blob): Promise<void> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function idbKeep(keys: string[]): Promise<void> {
  const db = await open()
  const store = db.transaction(STORE, 'readwrite').objectStore(STORE)
  const all = await new Promise<IDBValidKey[]>((resolve) => {
    const r = store.getAllKeys()
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => resolve([])
  })
  for (const k of all) if (!keys.includes(String(k))) store.delete(k)
}
