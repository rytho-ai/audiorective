import { patchKey, type PatchData, type PatchStore } from "./patch";
import { checkPatch, parsePatchText, type Loaded } from "./validate";
import { FACTORY, initTemplate } from "./factory";

/**
 * Patches in the browser, and the file menu's logic. The browser holds, in `localStorage` (a patch is a few KB of JSON; no package offers storage):
 * - `rack:library`: the saved patches, `{ version: 1, patches: { [id]: { name, savedAt, patch } } }`
 * - `rack:autosave`: the patch as it is now, with which saved patch it belongs to, written a moment after every change and when the page hides
 * - `rack:template`: the patch New starts from, when the user saved one
 * The "edited" tag is a comparison: the patch as it is against the patch as it was opened or last saved.
 */
const LIBRARY = "rack:library";
const AUTOSAVE = "rack:autosave";
const TEMPLATE = "rack:template";
const AUTOSAVE_MS = 250;

export interface SavedEntry {
  name: string;
  savedAt: number;
  patch: PatchData;
}
interface Library {
  version: 1;
  patches: Record<string, SavedEntry>;
}
/** which saved patch is open, and what "edited" is measured against */
interface FileCtx {
  id: string | null;
  baseKey: string;
}
interface AutosaveRecord {
  version: 1;
  savedAt: number;
  patch: PatchData;
  ctx: FileCtx;
}

const read = <T>(key: string): T | null => {
  try {
    const t = localStorage.getItem(key);
    return t ? (JSON.parse(t) as T) : null;
  } catch {
    return null;
  }
};

export class PatchFiles {
  private ctx: FileCtx;
  private timer = 0;
  private readonly listeners = new Set<() => void>();
  /** the last storage failure, in words (storage can be full or blocked) */
  storageError: string | null = null;
  /** when the patch was last written to the autosave slot (epoch ms), null before the first write */
  autosavedAt: number | null = null;

  constructor(
    private readonly store: PatchStore,
    private readonly say: (text: string, ms?: number) => void = () => {},
  ) {
    this.ctx = { id: null, baseKey: patchKey(store.patch) };
    store.history.meta = {
      capture: () => ({ ...this.ctx }),
      restore: (m) => ((this.ctx = { ...(m as FileCtx) }), this.reconcileCtx(), this.changed()),
    };
    store.subscribe(() => {
      this.changed();
      this.scheduleAutosave();
    });
    store.history.onChange(() => this.changed());
    const flush = () => this.autosaveNow();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    for (const l of this.listeners) l();
  }

  /* ---------- state of the open patch ---------- */
  get name() {
    return this.store.patch.name;
  }
  /** the saved patch that is open, or null for a patch that has no saved copy yet */
  get currentId() {
    return this.ctx.id;
  }
  /** the patch differs from how it was opened or last saved */
  get edited() {
    return patchKey(this.store.patch) !== this.ctx.baseKey;
  }
  /** a saved patch's baseline is whatever the library holds for it now */
  private reconcileCtx() {
    if (this.ctx.id === null) return;
    const e = this.library().patches[this.ctx.id];
    if (e) this.ctx.baseKey = patchKey(e.patch);
    else this.ctx = { id: null, baseKey: this.ctx.baseKey };
  }

  /* ---------- storage ---------- */
  private write(key: string, value: unknown): boolean {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      this.storageError = null;
      return true;
    } catch (e) {
      this.storageError = `The browser would not store the patch (${e instanceof Error ? e.message : String(e)}). Export it to a file to keep it.`;
      return false;
    }
  }
  private library(): Library {
    const l = read<Library>(LIBRARY);
    return l && l.version === 1 && l.patches ? l : { version: 1, patches: {} };
  }
  /** the saved patches, newest first */
  list(): { id: string; name: string; savedAt: number }[] {
    return Object.entries(this.library().patches)
      .map(([id, e]) => ({ id, name: e.name, savedAt: e.savedAt }))
      .sort((a, b) => b.savedAt - a.savedAt);
  }

  /* ---------- autosave ---------- */
  private scheduleAutosave() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.autosaveNow(), AUTOSAVE_MS);
  }
  autosaveNow() {
    clearTimeout(this.timer);
    const rec: AutosaveRecord = { version: 1, savedAt: Date.now(), patch: structuredClone(this.store.patch) as PatchData, ctx: { ...this.ctx } };
    if (this.write(AUTOSAVE, rec)) this.autosavedAt = rec.savedAt;
    this.changed();
  }
  /** at start: put back the patch of the last session. Returns what was restored, or null when there is nothing (or it is unreadable) */
  restoreAutosave(): { name: string; savedAt: number; edited: boolean } | null {
    const rec = read<AutosaveRecord>(AUTOSAVE);
    if (!rec || rec.version !== 1) return null;
    const ok = checkPatch(rec.patch);
    if (!ok.ok) {
      this.say(`The autosaved patch could not be read (${ok.why}).`, 9000);
      return null;
    }
    this.store.dispatch({ type: "loadPatch", patch: ok.patch });
    this.store.history.clear();
    this.ctx = { id: rec.ctx?.id ?? null, baseKey: rec.ctx?.baseKey ?? patchKey(ok.patch) };
    this.reconcileCtx();
    this.autosavedAt = rec.savedAt;
    this.changed();
    return { name: ok.patch.name, savedAt: rec.savedAt, edited: this.edited };
  }

  /* ---------- opening things ---------- */
  /** every load goes through the one command; Undo brings the previous patch back, with the file it came from */
  private load(patch: PatchData, ctx: FileCtx, what: string) {
    this.store.dispatch({ type: "loadPatch", patch });
    this.ctx = ctx;
    this.say(`${what} Ctrl Z brings the previous patch back.`, 6000);
    this.changed();
    this.autosaveNow();
  }
  /** the template: the user's own when saved, else the built-in one */
  template(): PatchData {
    const t = read<PatchData>(TEMPLATE);
    const ok = t && checkPatch(t);
    return ok && ok.ok ? ok.patch : initTemplate();
  }
  get hasUserTemplate() {
    return read<PatchData>(TEMPLATE) !== null;
  }
  newPatch() {
    const p = this.template();
    p.name = "Untitled";
    this.load(p, { id: null, baseKey: patchKey(p) }, "New patch from the template.");
  }
  saveAsTemplate() {
    if (this.write(TEMPLATE, this.store.patch)) this.say("This patch is now the template that New starts from.", 5000);
    else this.say(this.storageError!, 8000);
    this.changed();
  }
  resetTemplate() {
    try {
      localStorage.removeItem(TEMPLATE);
    } catch {
      /* storage can be blocked */
    }
    this.say("New starts from the built-in template again.", 4000);
    this.changed();
  }
  open(id: string): boolean {
    const e = this.library().patches[id];
    if (!e) return false;
    const ok = checkPatch(e.patch);
    if (!ok.ok) {
      this.say(`"${e.name}" could not be opened: ${ok.why}`, 9000);
      return false;
    }
    this.load(ok.patch, { id, baseKey: patchKey(ok.patch) }, `Opened "${ok.patch.name}".`);
    return true;
  }
  openFactory(id: string) {
    const f = FACTORY.find((x) => x.id === id);
    if (!f) return false;
    const p = f.make();
    this.load(p, { id: null, baseKey: patchKey(p) }, `Factory patch "${p.name}".`);
    return true;
  }
  /** file text from Import; refuses a broken or newer file and says why */
  importText(text: string, fileName = "file"): Loaded {
    const r = parsePatchText(text);
    if (!r.ok) {
      this.say(`Could not import ${fileName}: ${r.why}`, 12000);
      return r;
    }
    this.load(r.patch, { id: null, baseKey: patchKey(r.patch) }, `Imported "${r.patch.name}".`);
    return r;
  }

  /* ---------- saving ---------- */
  private put(id: string, name: string): boolean {
    const lib = this.library();
    lib.patches[id] = { name, savedAt: Date.now(), patch: structuredClone(this.store.patch) as PatchData };
    return this.write(LIBRARY, lib);
  }
  /** Save: writes over the open saved patch; a patch with no saved copy needs a name first (the caller then calls `saveAs`) */
  save(): "saved" | "needs-name" | "failed" {
    if (this.ctx.id === null || !this.library().patches[this.ctx.id]) return "needs-name";
    if (!this.put(this.ctx.id, this.store.patch.name)) {
      this.say(this.storageError!, 8000);
      return "failed";
    }
    this.ctx.baseKey = patchKey(this.store.patch);
    this.say(`Saved "${this.store.patch.name}" in this browser.`, 3500);
    this.autosaveNow();
    return "saved";
  }
  saveAs(name: string): boolean {
    const clean = name.trim() || "Untitled";
    const lib = this.library();
    // a name already in use gets its own copy: Save as never overwrites another patch
    const taken = new Set(Object.values(lib.patches).map((e) => e.name));
    let final = clean;
    for (let n = 2; taken.has(final); n++) final = `${clean} ${n}`;
    const id = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    this.store.dispatch({ type: "setName", name: final });
    if (!this.put(id, final)) {
      this.say(this.storageError!, 8000);
      return false;
    }
    this.ctx = { id, baseKey: patchKey(this.store.patch) };
    this.say(`Saved as "${final}" in this browser.`, 3500);
    this.autosaveNow();
    return true;
  }
  revert(): boolean {
    if (this.ctx.id === null) return false;
    return this.open(this.ctx.id);
  }
  remove(id: string) {
    const lib = this.library();
    delete lib.patches[id];
    this.write(LIBRARY, lib);
    if (this.ctx.id === id) this.ctx = { id: null, baseKey: this.ctx.baseKey };
    this.changed();
  }

  /* ---------- files ---------- */
  /** the patch as the text of a file */
  exportText(): string {
    return JSON.stringify(this.store.patch, null, 2) + "\n";
  }
  exportFile() {
    const blob = new Blob([this.exportText()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${this.store.patch.name.replace(/[^\w.-]+/g, "-").toLowerCase() || "patch"}.rack.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    this.say(`Exported ${a.download}.`, 4000);
  }
  /** the file picker for Import */
  pickFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.id = "patch-file-input";
    input.style.display = "none";
    input.addEventListener("change", async () => {
      const f = input.files?.[0];
      input.remove();
      if (f) this.importText(await f.text(), f.name);
    });
    document.body.append(input); // in the page, so a test harness can reach it
    input.click();
  }
}
