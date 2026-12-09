/**
 * File logic: the project list (new / open / save as / duplicate / rename / delete / close), file import and export, the dirty
 * flag and autosave. Exactly one project is current (`currentId`; null on the start screen) and autosave writes only to it.
 */
import { cell, effect, untracked, type Cell } from "@audiorective/core";
import { saveWorkspace, saveWorkspaceTo } from "@audiorective/daw";
import { Project } from "@audiorective/daw/project";
import type { App } from "../app";
import { t, type MsgId } from "../i18n";
import { buildDemoSong } from "../demo/song";
import { buildRecipe, type RecipeId } from "../start/recipes";
import { coverOf } from "../start/cover";
import { migrateLegacyTrackData } from "../legacy-track-data";
import {
  deleteAllProjects,
  deleteProject,
  getLastProjectId,
  listProjects,
  loadProjectBytes,
  newProjectId,
  putMeta,
  putProject,
  setLastProjectId,
  type ProjectMeta,
} from "./storage";
import { h } from "../dom";
import { settings } from "../settings";
import { confirmDialog, toast } from "./toast";

type PickerWindow = Window & {
  showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle>;
};

/** What a new project starts from: nothing, or one of the start screen's recipes ("basic" is the old 4-track template). */
export type ProjectTemplate = "empty" | RecipeId;

export interface FileIo {
  /** True when the song changed since the last .dawproject export / open (a fresh project is clean). */
  dirty: Cell<boolean>;
  /** Epoch ms of the last successful autosave (null before the first). */
  autosavedAt: Cell<number | null>;
  /** Last exported / opened file name, or null. */
  fileName: Cell<string | null>;
  /** Id of the open project in the list; null on the start screen (or after the store was cleared). */
  currentId: Cell<string | null>;
  /** Bumped whenever the stored project list changed (the start screen redraws on it). */
  listRevision: Cell<number>;
  /** New project with a name; false when cancelled or it failed. */
  newProject(name: string, template: ProjectTemplate): Promise<boolean>;
  /** Opens a stored project (saves the current one first). */
  openProject(id: string): Promise<boolean>;
  /** 另存新專案: the open project continues as a new, separately stored copy named `name`. */
  saveAsProject(name: string): Promise<void>;
  /** Close the project (saved first) and leave an empty placeholder behind the start screen. */
  closeProject(): Promise<boolean>;
  renameProject(id: string, name: string): Promise<void>;
  duplicateProject(id: string): Promise<void>;
  removeProject(id: string): Promise<void>;
  /** The "continue where you left off" project: the last open one, if it still exists. */
  lastProject(): Promise<ProjectMeta | null>;
  /** Pick a .dawproject file and import it as a new project. */
  openFile(): Promise<void>;
  openBlob(file: Blob, name?: string): Promise<void>;
  /** 匯出 .dawproject */
  save(): Promise<void>;
  saveAs(): Promise<void>;
  loadDemo(): Promise<boolean>;
  setTitle(title: string): void;
  /** 設定 > 檔案 > 清除自動儲存: delete every stored project (the open song stays as it is, but is no longer autosaved). */
  clearAutosaveStore(): Promise<void>;
  /** Write pending changes of the open project now (no-op without any). */
  flush(): Promise<void>;
  dispose(): void;
}

const safeName = (title: string) => (title.trim() || t("app.untitled")).replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);

export function createFileIo(app: App): FileIo {
  const dirty = cell(false);
  const autosavedAt = cell<number | null>(null);
  const fileName = cell<string | null>(null);
  const currentId = cell<string | null>(null);
  const listRevision = cell(0);
  let handle: FileSystemFileHandle | null = null;
  let tracked: Project | null = null;
  let createdAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let saving = false;
  let needsAutosave = false;

  // ---- change tracking: any saved change to the current song marks it dirty and schedules an autosave
  const stopTrack = effect(() => {
    const p = app.project;
    p.cells.content.value;
    p.cells.revision.value;
    p.cells.version.value;
    untracked(() => {
      if (p !== tracked) {
        tracked = p;
        return;
      }
      dirty.value = true;
      scheduleAutosave();
    });
  });

  /** `delay` defaults to 設定 > 檔案 > 自動儲存間隔; with autosave off nothing is scheduled (the change stays pending). */
  function scheduleAutosave(delay = settings.autosaveSeconds.value * 1000) {
    needsAutosave = true;
    if (timer) clearTimeout(timer);
    timer = null;
    if (!settings.autosaveOn.value) return;
    timer = setTimeout(() => void runAutosave(), delay);
  }
  // switching autosave back on saves what changed while it was off
  const stopSetting = effect(() => {
    const on = settings.autosaveOn.value;
    untracked(() => {
      if (on && needsAutosave) scheduleAutosave(500);
      else if (!on && timer) {
        clearTimeout(timer);
        timer = null;
      }
    });
  });

  const cancelTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  async function runAutosave(force = false) {
    timer = null;
    if (saving || !needsAutosave) return;
    const id = currentId.value;
    if (!id) {
      needsAutosave = false; // nothing is open (or the store was cleared): there is no project to write to
      return;
    }
    // do not compete with realtime audio: wait for playback to stop (unless the page is being hidden)
    if (!force && app.ws.transport.state.value === "playing") return scheduleAutosave(2000);
    saving = true;
    needsAutosave = false;
    try {
      const version = app.project.cells.version.value;
      const bytes = await saveWorkspace(app.ws);
      if (currentId.value !== id) return; // the project was swapped while saving: do not write into the other one
      const now = Date.now();
      await putProject(
        {
          id,
          name: app.project.title.trim() || t("app.untitled"),
          createdAt,
          modifiedAt: now,
          size: bytes.byteLength,
          tracks: app.project.tracks.length,
          seconds: app.ws.duration,
          bpm: app.project.tempoMap.bpmAtBeat(0),
          cover: coverOf(app.project),
        },
        bytes,
      );
      listRevision.value++;
      autosavedAt.value = now;
      if (app.project.cells.version.value !== version) needsAutosave = true;
    } catch (err) {
      console.error("autosave failed", err);
      toast(t("files.autosaveFailed", { message: err instanceof Error ? err.message : String(err) }), "error");
    } finally {
      saving = false;
      if (needsAutosave && currentId.value) scheduleAutosave(2000);
    }
  }

  async function flush() {
    cancelTimer();
    while (saving) await new Promise((r) => setTimeout(r, 40));
    if (needsAutosave) await runAutosave(true);
  }

  // the last edits must not be lost when the tab is hidden or closed: save right away
  const flushNow = () => {
    if (!needsAutosave || !settings.autosaveOn.value) return;
    if (timer) clearTimeout(timer);
    void runAutosave(true);
  };
  const onHide = () => {
    if (document.visibilityState === "hidden") flushNow();
  };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", flushNow);

  function resetUi() {
    app.ui.selectedTrackId.value = null;
    app.ui.automationOpen.value = {};
  }

  /** A full-screen progress card for long loads (opening a project, building the demo). Returns its remover. */
  function busy(title: string, sub = ""): () => void {
    const el = h(
      "div",
      { class: "boot-overlay", "data-role": "busy" },
      h("div", { class: "box" }, h("b", {}, title), sub, h("div", { class: "progress indet" }, h("i"))),
    );
    document.body.append(el);
    return () => el.remove();
  }

  /**
   * Make `source` the open project under `id`. A failed open leaves everything as it was (ws.open rejects first).
   * `fresh` projects are written to the list at once so they show up there; opened ones are not rewritten.
   */
  async function activate(
    source: Project | Blob | Uint8Array,
    id: string,
    opts: { owns?: boolean; fresh: boolean; createdAt?: number; name?: string },
  ) {
    await app.ws.open(source as never, opts.owns ? { ownsProject: true } : undefined);
    migrateLegacyTrackData(app.project); // colours and order an older version kept in song extensions
    resetUi();
    handle = null;
    fileName.value = null;
    currentId.value = id;
    createdAt = opts.createdAt ?? Date.now();
    cancelTimer();
    needsAutosave = false;
    dirty.value = false;
    autosavedAt.value = null;
    void setLastProjectId(id).catch(() => {});
    // a rename made in the list while this project was closed: the stored name wins
    if (opts.name && app.project.title !== opts.name)
      app.project.edit(t("files.setTitle"), () => app.project.setTitle(opts.name!), { author: app.author });
    if (opts.fresh) {
      needsAutosave = true;
      await runAutosave(true);
    }
    dirty.value = false; // the rename above, if any, is saved by the autosave but is not a change the person made to the song
  }

  /**
   * Called before the open project is replaced or closed. Pending changes are written to its list entry first, so
   * nothing is lost; only when that cannot happen (autosave off, or the write failed) does the person get asked.
   */
  async function leaveCurrent(what: MsgId): Promise<boolean> {
    if (!currentId.value) return true;
    cancelTimer();
    while (saving) await new Promise((r) => setTimeout(r, 40));
    if (needsAutosave && settings.autosaveOn.value) await runAutosave(true);
    if (!needsAutosave) return true;
    const ok = await confirmDialog({
      title: t("files.what.ask", { what: t(what) }),
      body: t("files.leave.body", { name: app.project.title || t("app.untitled") }),
      okLabel: t("files.leave.ok"),
      danger: true,
    });
    if (ok) needsAutosave = false;
    return ok;
  }

  const failMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

  function buildProject(name: string, template: ProjectTemplate): Project {
    if (template === "empty") return new Project({ title: name, bpm: 120, signature: [4, 4] });
    return buildRecipe(template, name, app.ctx.sampleRate);
  }

  // one persistent hidden picker; choosing a file opens it (the unsaved-changes guard ran before the click)
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".dawproject";
  picker.hidden = true;
  picker.dataset.role = "file-input";
  picker.addEventListener("change", () => {
    const f = picker.files?.[0];
    picker.value = ""; // so choosing the same file again fires another change
    if (f) void io.openBlob(f, f.name);
  });
  document.body.append(picker);

  const io: FileIo = {
    dirty,
    autosavedAt,
    fileName,
    currentId,
    listRevision,
    async newProject(name, template) {
      if (!(await leaveCurrent("files.what.new"))) return false;
      const stop = busy(t("files.busy.create"));
      try {
        await activate(buildProject(name.trim() || t("app.untitled"), template), newProjectId(), { owns: true, fresh: true });
        toast(t("files.created", { name: app.project.title }), "ok");
        return true;
      } catch (err) {
        toast(t("files.createFailed", { message: failMessage(err) }), "error", 6000);
        return false;
      } finally {
        stop();
      }
    },
    async openProject(id) {
      if (id === currentId.value) return true;
      if (!(await leaveCurrent("files.what.open"))) return false;
      const meta = (await listProjects()).find((m) => m.id === id);
      const stop = busy(t("files.busy.open"), meta?.name ?? "");
      try {
        const bytes = await loadProjectBytes(id);
        if (!meta || !bytes) throw new Error(t("files.notFound"));
        await activate(bytes, id, { fresh: false, createdAt: meta.createdAt, name: meta.name });
        autosavedAt.value = meta.modifiedAt;
        // an entry saved before covers existed gets its cover now (list data only: the project is not rewritten)
        if (!meta.cover) {
          void putMeta({
            ...meta,
            tracks: meta.tracks ?? app.project.tracks.length,
            seconds: meta.seconds ?? app.ws.duration,
            bpm: meta.bpm ?? app.project.tempoMap.bpmAtBeat(0),
            cover: coverOf(app.project),
          })
            .then(() => void listRevision.value++)
            .catch(() => {});
        }
        return true;
      } catch (err) {
        console.error("open project failed", err);
        toast(t("files.openFailed", { name: meta?.name ?? id, message: failMessage(err) }), "error", 6000);
        return false;
      } finally {
        stop();
      }
    },
    async saveAsProject(name) {
      await flush();
      const title = name.trim() || t("app.untitled");
      const id = newProjectId();
      currentId.value = id;
      createdAt = Date.now();
      if (title !== app.project.title) app.project.edit(t("files.setTitle"), () => app.project.setTitle(title), { author: app.author });
      needsAutosave = true;
      await runAutosave(true);
      void setLastProjectId(id).catch(() => {});
      toast(t("files.savedAs", { name: title }), "ok");
    },
    async closeProject() {
      if (!(await leaveCurrent("files.what.close"))) return false;
      app.ws.stop();
      await app.ws.open(new Project({ title: t("app.untitled"), bpm: 120, signature: [4, 4] }), { ownsProject: true });
      resetUi();
      handle = null;
      fileName.value = null;
      currentId.value = null;
      cancelTimer();
      needsAutosave = false;
      dirty.value = false;
      autosavedAt.value = null;
      void setLastProjectId(null).catch(() => {});
      return true;
    },
    async renameProject(id, name) {
      const title = name.trim();
      if (!title) return;
      if (id === currentId.value) return io.setTitle(title);
      const meta = (await listProjects()).find((m) => m.id === id);
      if (!meta || meta.name === title) return;
      await putMeta({ ...meta, name: title });
      listRevision.value++;
    },
    async duplicateProject(id) {
      if (id === currentId.value) await flush();
      const meta = (await listProjects()).find((m) => m.id === id);
      const bytes = await loadProjectBytes(id);
      if (!meta || !bytes) throw new Error(t("files.notFound"));
      const now = Date.now();
      await putProject({ ...meta, id: newProjectId(), name: t("files.copySuffix", { name: meta.name }), createdAt: now, modifiedAt: now }, bytes);
      listRevision.value++;
    },
    async removeProject(id) {
      if (id === currentId.value) return; // the open project is closed first
      await deleteProject(id);
      if ((await lastId()) === id) await setLastProjectId(null);
      listRevision.value++;
    },
    async lastProject() {
      const id = await lastId();
      return id ? ((await listProjects()).find((m) => m.id === id) ?? null) : null;
    },
    async openFile() {
      if (!(await leaveCurrent("files.what.file"))) return;
      picker.value = "";
      picker.click();
    },
    async openBlob(file, name) {
      if (!(await leaveCurrent("files.what.file"))) return;
      const stop = busy(t("files.busy.openFile", { name: name ?? t("files.fileDefault") }));
      try {
        const base = (name ?? "").replace(/\.dawproject$/i, "");
        await activate(file, newProjectId(), { fresh: true, name: undefined });
        if (!app.project.title.trim() && base) {
          app.project.edit(t("files.setTitle"), () => app.project.setTitle(base), { author: app.author });
          await flush();
        }
        fileName.value = name ?? null;
        toast(t("files.opened", { name: name ?? t("files.fileDefault"), n: app.project.tracks.length }), "ok");
      } catch (err) {
        toast(t("files.openFileFailed", { message: failMessage(err) }), "error", 6000);
      } finally {
        stop();
      }
    },
    save: async () => writeFile(false),
    saveAs: async () => writeFile(true),
    async loadDemo() {
      if (!(await leaveCurrent("files.what.demo"))) return false;
      const stop = busy(t("files.busy.demo"));
      try {
        await activate(buildDemoSong(app.ctx.sampleRate), newProjectId(), { owns: true, fresh: true });
        return true;
      } catch (err) {
        toast(t("files.demoFailed", { message: failMessage(err) }), "error", 6000);
        return false;
      } finally {
        stop();
      }
    },
    async clearAutosaveStore() {
      cancelTimer();
      needsAutosave = false;
      await deleteAllProjects();
      await setLastProjectId(null);
      currentId.value = null;
      autosavedAt.value = null;
      listRevision.value++;
    },
    flush,
    setTitle(title) {
      const name = title.trim();
      if (!name || name === app.project.title) return;
      app.project.edit(t("files.setTitle"), () => app.project.setTitle(name), { author: app.author });
    },
    dispose() {
      stopTrack();
      stopSetting();
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushNow);
      picker.remove();
      cancelTimer();
    },
  };

  async function lastId(): Promise<string | null> {
    return getLastProjectId();
  }

  async function writeFile(forcePicker: boolean) {
    const name = `${safeName(app.project.title)}.dawproject`;
    const pw = window as PickerWindow;
    try {
      if (pw.showSaveFilePicker) {
        if (forcePicker || !handle) {
          handle = await pw.showSaveFilePicker({
            suggestedName: name,
            types: [{ description: "DAWproject", accept: { "application/octet-stream": [".dawproject"] } }],
          });
        }
        const stream = await handle.createWritable();
        await saveWorkspaceTo(app.ws, stream);
        fileName.value = handle.name;
      } else {
        // fallback: materialize the zip in memory and download it
        const bytes = await saveWorkspace(app.ws);
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
        const a = Object.assign(document.createElement("a"), { href: url, download: name });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        fileName.value = name;
      }
      dirty.value = false;
      toast(t("files.saved", { name: fileName.value ?? "" }), "ok");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // picker cancelled
      console.error(err);
      toast(t("files.saveFailed", { message: err instanceof Error ? err.message : String(err) }), "error", 6000);
    }
  }

  return io;
}
