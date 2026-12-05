/**
 * Walkthrough videos stay on the device (IndexedDB): they are too big for
 * localStorage and the prototype doesn't need them on the server.
 */
const DB = 'homescore-media';
const STORE = 'videos';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result as T);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export const putVideo = (roomId: string, blob: Blob) => run<void>('readwrite', (s) => s.put(blob, roomId));
export const getVideo = (roomId: string) => run<Blob | undefined>('readonly', (s) => s.get(roomId));
export const deleteVideo = (roomId: string) => run<void>('readwrite', (s) => s.delete(roomId));
