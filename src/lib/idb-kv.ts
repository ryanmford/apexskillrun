/**
 * Minimal zero-dependency IndexedDB key-value store replacing `localforage`.
 * Falls back gracefully to an in-memory Map in restricted iframes, Safari
 * private browsing, or Node/Vitest environments where `indexedDB` is absent.
 */

const DB_NAME = "asr_idb_cache_v1";
const STORE_NAME = "kv";
const DB_VERSION = 1;

const memoryFallback = new Map<string, unknown>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export const idbKv = {
  async getItem<T = unknown>(key: string): Promise<T | null> {
    const db = await openDb();
    if (!db) {
      return memoryFallback.has(key) ? (memoryFallback.get(key) as T) : null;
    }
    return new Promise<T | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () =>
          resolve(req.result === undefined ? null : (req.result as T));
        req.onerror = () =>
          resolve(
            memoryFallback.has(key) ? (memoryFallback.get(key) as T) : null,
          );
      } catch {
        resolve(
          memoryFallback.has(key) ? (memoryFallback.get(key) as T) : null,
        );
      }
    });
  },

  async setItem<T = unknown>(key: string, value: T): Promise<T> {
    memoryFallback.set(key, value);
    const db = await openDb();
    if (!db) return value;
    return new Promise<T>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => resolve(value);
        tx.onabort = () => resolve(value);
      } catch {
        resolve(value);
      }
    });
  },

  async removeItem(key: string): Promise<void> {
    memoryFallback.delete(key);
    const db = await openDb();
    if (!db) return;
    return new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  },
};
