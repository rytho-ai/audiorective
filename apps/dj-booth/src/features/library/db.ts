// features/library/db.ts: the library's IndexedDB, a thin promise wrapper. Five object stores, one job each:
//   tracks    one metadata record per track (title, artist, crates, grid fix, hot cues ...), no audio
//   files     the imported File itself, keyed by track id (a File is structured-cloneable; the browser keeps it on disk)
//   analyses  the Beat This! result per track id and model, so a reload never analyses twice
//   crates    user crates
//   meta      small key/value records (demo seed time, demo tracks the user deleted)
// No package persists a library, so this is app code (see the friction log). If IndexedDB is unavailable (private mode) `open` rejects
// and the controller carries on in memory.
const NAME = "dj-booth-library";
const VERSION = 1;
export const STORES = ["tracks", "files", "analyses", "crates", "meta"] as const;
export type StoreName = (typeof STORES)[number];

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });

export class LibraryDb {
  private constructor(private readonly db: IDBDatabase) {}

  static open(): Promise<LibraryDb> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB is not available"));
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore("tracks", { keyPath: "id" });
        db.createObjectStore("files", { keyPath: "id" });
        db.createObjectStore("analyses", { keyPath: "id" });
        db.createObjectStore("crates", { keyPath: "id" });
        db.createObjectStore("meta", { keyPath: "key" });
      };
      req.onsuccess = () => resolve(new LibraryDb(req.result));
      req.onerror = () => reject(req.error ?? new Error("could not open the library database"));
      req.onblocked = () => reject(new Error("the library database is blocked by another tab"));
    });
  }

  async all<T>(store: StoreName): Promise<T[]> {
    return done(this.db.transaction(store).objectStore(store).getAll() as IDBRequest<T[]>);
  }
  async get<T>(store: StoreName, key: string): Promise<T | undefined> {
    return done(this.db.transaction(store).objectStore(store).get(key) as IDBRequest<T | undefined>);
  }
  /** write several records, possibly in several stores, in one transaction */
  async write(ops: { put?: Partial<Record<StoreName, unknown[]>>; del?: Partial<Record<StoreName, string[]>> }): Promise<void> {
    const names = [...new Set([...Object.keys(ops.put ?? {}), ...Object.keys(ops.del ?? {})])] as StoreName[];
    if (!names.length) return;
    const tx = this.db.transaction(names, "readwrite");
    for (const [name, rows] of Object.entries(ops.put ?? {})) for (const r of rows ?? []) tx.objectStore(name).put(r);
    for (const [name, keys] of Object.entries(ops.del ?? {})) for (const k of keys ?? []) tx.objectStore(name).delete(k);
    await finished(tx);
  }
  async clearAll(): Promise<void> {
    const tx = this.db.transaction([...STORES], "readwrite");
    for (const s of STORES) tx.objectStore(s).clear();
    await finished(tx);
  }
}
