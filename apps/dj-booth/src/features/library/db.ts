// features/library/db.ts: the library's IndexedDB, a thin promise wrapper. Five object stores, one job each:
//   tracks    one metadata record per track (title, artist, crates, grid fix, hot cues ...), no audio
//   files     the imported File itself, keyed by track id (a File is structured-cloneable; the browser keeps it on disk)
//   variants  the analysis results, one record per track and variant (beat model, clean-up, key model, tags, chords), so a reload never
//             analyses twice, not even after switching a model and back; see `variants.ts` for the bound per track
//   crates    user crates
//   meta      small key/value records (demo seed time, demo tracks the user deleted)
// No package persists a library, so this is app code (see the friction log). If IndexedDB is unavailable (private mode) `open` rejects
// and the controller carries on in memory.
export const NAME = "dj-booth-library";
// 1: tracks, files, analyses (one latest analysis per track id, keyed by the track id)
// 2: `analyses` becomes `variants` (keyed by track id + variant); the stored analyses are copied across as their own variant
const VERSION = 2;
export const STORES = ["tracks", "files", "variants", "crates", "meta"] as const;
export type StoreName = (typeof STORES)[number];

import { variantKey } from "./variants";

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

  /**
   * Upgrade a database to the current schema; `tx` is the versionchange transaction. A version 1 database held one analysis per track in
   * `analyses` (keyed by the track id, `model` the variant, no `savedAt`): each becomes a `variants` record, then the old store is dropped,
   * so no stored analysis is lost. Tracks, files, crates and meta are untouched.
   */
  static upgrade(db: IDBDatabase, tx: IDBTransaction, oldVersion: number) {
    for (const s of ["tracks", "files", "crates"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: "id" });
    if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    if (!db.objectStoreNames.contains("variants")) db.createObjectStore("variants", { keyPath: "vid" });
    if (oldVersion >= 1 && oldVersion < 2 && db.objectStoreNames.contains("analyses")) {
      const variants = tx.objectStore("variants");
      const old = tx.objectStore("analyses");
      const at = Date.now();
      old.openCursor().onsuccess = (ev) => {
        const cur = (ev.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!cur) {
          db.deleteObjectStore("analyses");
          return;
        }
        const r = cur.value as { id: string; model: string };
        variants.put({ ...r, vid: variantKey(r.id, r.model), savedAt: at });
        cur.continue();
      };
    }
  }

  static open(name = NAME): Promise<LibraryDb> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB is not available"));
      const req = indexedDB.open(name, VERSION);
      req.onupgradeneeded = (ev) => LibraryDb.upgrade(req.result, req.transaction!, ev.oldVersion);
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
