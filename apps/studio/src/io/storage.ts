/**
 * IndexedDB store of the studio's projects (a song is ~12 MB, far beyond localStorage).
 * `projects` holds one small metadata row per project (what the start screen lists), `blobs` holds the saved
 * .dawproject bytes under the same id, and `kv` holds the "last open project" pointer. The database name is kept
 * from the single-autosave days: version 1 only had `kv/current`, which `migrateLegacyAutosave` moves into the list.
 */
import { t } from "../i18n";

/** What the start screen draws as a project's cover: a mini arrangement map. Times are project seconds. */
export interface CoverSummary {
  /** Total length drawn (end of the last clip). */
  len: number;
  /** Length of one bar at the start, for the grid lines. */
  bar: number;
  tracks: Array<{ c: string; clips: Array<[start: number, length: number]> }>;
  /** Section markers: [start, name]. */
  sections?: Array<[start: number, name: string]>;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  modifiedAt: number;
  /** Size of the saved bytes. */
  size: number;
  /** Null until the project has been opened and saved once (a migrated autosave has no summary yet). */
  tracks: number | null;
  seconds: number | null;
  bpm: number | null;
  /** Written with every save; entries saved before covers existed have none (the start screen says so). */
  cover?: CoverSummary | null;
}

interface LegacyAutosave {
  bytes: Uint8Array;
  savedAt: number;
  title: string;
}

const DB = "studio-autosave";
const KV = "kv";
const PROJECTS = "projects";
const BLOBS = "blobs";
const LAST = "lastProjectId";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
      if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** One transaction over `stores`; resolves with `run`'s value once the transaction completed. */
async function tx<T>(stores: string[], mode: IDBTransactionMode, run: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const req = run(t);
      t.oncomplete = () => resolve((req ? req.result : undefined) as T);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export const newProjectId = () => `p-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;

/** Every project, most recently modified first. */
export async function listProjects(): Promise<ProjectMeta[]> {
  try {
    const rows = await tx<ProjectMeta[]>([PROJECTS], "readonly", (t) => t.objectStore(PROJECTS).getAll());
    return rows.sort((a, b) => b.modifiedAt - a.modifiedAt);
  } catch (err) {
    console.warn("project list read failed", err);
    return [];
  }
}

export async function loadProjectBytes(id: string): Promise<Uint8Array | null> {
  return ((await tx<Uint8Array | undefined>([BLOBS], "readonly", (t) => t.objectStore(BLOBS).get(id))) as Uint8Array | undefined) ?? null;
}

/** Writes metadata and bytes together (one transaction, so a list row never lacks its bytes). */
export const putProject = (meta: ProjectMeta, bytes: Uint8Array) =>
  tx([PROJECTS, BLOBS], "readwrite", (t) => {
    t.objectStore(PROJECTS).put(meta);
    t.objectStore(BLOBS).put(bytes, meta.id);
  }) as Promise<void>;

/** Metadata only (rename). */
export const putMeta = (meta: ProjectMeta) => tx([PROJECTS], "readwrite", (t) => t.objectStore(PROJECTS).put(meta)) as Promise<unknown>;

export const deleteProject = (id: string) =>
  tx([PROJECTS, BLOBS], "readwrite", (t) => {
    t.objectStore(PROJECTS).delete(id);
    t.objectStore(BLOBS).delete(id);
  }) as Promise<void>;

export const deleteAllProjects = () =>
  tx([PROJECTS, BLOBS], "readwrite", (t) => {
    t.objectStore(PROJECTS).clear();
    t.objectStore(BLOBS).clear();
  }) as Promise<void>;

export async function getLastProjectId(): Promise<string | null> {
  try {
    return ((await tx<string | undefined>([KV], "readonly", (t) => t.objectStore(KV).get(LAST))) as string | undefined) ?? null;
  } catch {
    return null;
  }
}

export const setLastProjectId = (id: string | null) =>
  tx([KV], "readwrite", (t) => {
    if (id) t.objectStore(KV).put(id, LAST);
    else t.objectStore(KV).delete(LAST);
  }) as Promise<unknown>;

/** Moves the old single autosave (`kv/current`) into the project list as its first project, once. Returns its id, if any. */
export async function migrateLegacyAutosave(): Promise<string | null> {
  try {
    const legacy = (await tx<LegacyAutosave | undefined>([KV], "readonly", (t) => t.objectStore(KV).get("current"))) as LegacyAutosave | undefined;
    if (!legacy?.bytes) return null;
    const id = newProjectId();
    const meta: ProjectMeta = {
      id,
      name: legacy.title || t("app.untitled"),
      createdAt: legacy.savedAt,
      modifiedAt: legacy.savedAt,
      size: legacy.bytes.byteLength,
      tracks: null,
      seconds: null,
      bpm: null,
    };
    await tx([KV, PROJECTS, BLOBS], "readwrite", (t) => {
      t.objectStore(PROJECTS).put(meta);
      t.objectStore(BLOBS).put(legacy.bytes, id);
      t.objectStore(KV).delete("current");
      t.objectStore(KV).put(id, LAST); // the session that wrote the autosave had this song open
    });
    return id;
  } catch (err) {
    console.warn("autosave migration failed", err);
    return null;
  }
}
