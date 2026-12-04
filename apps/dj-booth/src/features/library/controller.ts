// features/library/controller.ts: the library as the app lives with it. It owns what `App.library` is made of and keeps it in
// IndexedDB: imported files, beat analyses, crates, title / artist edits, per-track grid fixes and hot cues. It also runs the background
// analysis queue (honouring the `analyzeOnImport` setting), deletes with a plan the UI can name, and resets to the demo tracks.
//
// How it hooks into the shared code (no shared file knows about this one except through these three seams):
//   App.libraryLoader  at start the app asks us for the list (stored tracks + the demo tracks), instead of the bare demo seed
//   App.importer       dropped and picked files go through `importFiles` (stored, queued)
//   App.beats.cache    the analysis cache is ours (in memory, written through to IndexedDB, keyed by track id and model)
import { cell, type Cell } from "@audiorective/core";
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import { settings } from "../../core/settings";
import type { AnalysisCache, AnalysisState, CachedAnalysis } from "../../engine/analysis";
import type { TrackKey } from "../../engine/key";
import type { TrackChord } from "../../engine/chords";
import type { TrackTag } from "../../engine/tags";
import type { DeckCtl } from "../../state/deckctl";
import { decodeTrack, loadDemoTracks, type TrackEntry } from "../../state/tracks";
import { loadCredits } from "./credits";
import { LibraryDb } from "./db";

export interface Crate {
  id: string;
  name: string;
}
/** what is stored per track (everything but the audio, which is in `files` or served for a demo track) */
interface TrackRecord {
  id: string;
  title: string;
  artist: string;
  added: number;
  duration?: number;
  crates: string[];
  fix?: TrackEntry["fix"];
  hotcues?: (number | null)[];
  credit?: TrackEntry["credit"];
  truthBpm?: number | null;
  /** a demo track keeps only the user's changes here; its audio is served with the app */
  demo?: boolean;
}
interface AnalysisRecord {
  id: string;
  raw: unknown;
  key?: TrackKey;
  /** the best sound tags; absent for a result made without them */
  tags?: TrackTag[];
  /** the chords of the track (LV-Chordia stretches); absent for a result made without them */
  chords?: TrackChord[];
  ms: number;
  model: string;
  bytes: number;
}
interface MetaRecord {
  key: string;
  value: unknown;
}
export interface DeletePlan {
  entry: TrackEntry;
  /** the deck that holds it: deleting is refused while this is set */
  onDeck: "A" | "B" | null;
  demo: boolean;
  fileBytes: number;
  analysed: boolean;
  hotCues: number;
  gridFix: boolean;
  crates: number;
}
export interface StorageInfo {
  /** false when IndexedDB could not be opened: everything lasts this session only */
  persistent: boolean;
  tracks: number;
  /** files + analyses the library wrote */
  bytes: number;
  /** what the browser says this site uses and may use (estimate) */
  usage: number | null;
  quota: number | null;
}

const AUDIO_EXT = /\.(mp3|wav|wave|flac|m4a|aac|ogg|oga|opus|aif|aiff|webm|mp4|caf)$/i;
export const isAudioFile = (f: File) => f.type.startsWith("audio/") || AUDIO_EXT.test(f.name);

export class LibraryController {
  readonly crates = cell<Crate[]>([]);
  /** analysis state of tracks the queue is working on, by track id (a deck's own analysis is read from the deck) */
  readonly status = cell<Record<string, AnalysisState>>({});
  persistent = false;
  /** resolves when the database is read; the importer waits for it */
  readonly ready: Promise<void>;

  private db: LibraryDb | null = null;
  private analyses = new Map<string, AnalysisRecord>();
  /** results of other variants (another beat or key model) that a newer analysis replaced in `analyses`: kept this session so switching a model back is a hit, not stored */
  private replaced = new Map<string, Map<string, AnalysisRecord>>();
  private sigs = new Map<string, string>();
  private dirty = new Set<string>();
  private saveTimer = 0;
  private pending: TrackEntry[] = [];
  private running: { id: string; cancel: () => void } | null = null;
  private meta = { demoAdded: 0, deletedDemos: [] as string[] };

  constructor(private readonly app: App) {
    this.ready = this.open();
    app.library.subscribe(() => this.scan());
    // grid fixes and hot cues are edited on a deck; the track keeps them so the next load (and the next visit) restores them
    for (const c of app.decks)
      for (const src of [c.gridScale, c.gridNudge, c.barOverride, c.hotcues] as Cell<unknown>[]) src.subscribe(() => this.captureDeck(c));
  }

  // ---------- the cache the analysis service uses
  readonly cache: AnalysisCache = {
    get: (key, variant) => {
      const r = this.analyses.get(key);
      const hit = r && r.model === variant ? r : this.replaced.get(key)?.get(variant);
      return hit as unknown as CachedAnalysis | undefined;
    },
    set: (key, value, variant) => {
      const raw = JSON.stringify(value.raw);
      const rec: AnalysisRecord = {
        id: key,
        raw: value.raw,
        key: value.key,
        tags: value.tags,
        chords: value.chords,
        ms: value.ms,
        model: variant,
        bytes: raw.length + (value.chords ? JSON.stringify(value.chords).length : 0),
      };
      const old = this.analyses.get(key);
      if (old && old.model !== variant) this.replaced.set(key, (this.replaced.get(key) ?? new Map()).set(old.model, old));
      this.replaced.get(key)?.delete(variant);
      this.analyses.set(key, rec);
      void this.write({ put: { analyses: [rec] } });
      this.touch();
    },
  };
  analysisCount() {
    return this.analyses.size;
  }

  // ---------- opening and building the list
  private async open() {
    try {
      this.db = await LibraryDb.open();
      this.persistent = true;
      for (const r of await this.db.all<AnalysisRecord>("analyses")) this.analyses.set(r.id, r);
      this.crates.value = (await this.db.all<Crate>("crates")).sort((a, b) => a.name.localeCompare(b.name));
      const meta = new Map((await this.db.all<MetaRecord>("meta")).map((m) => [m.key, m.value]));
      this.meta.demoAdded = (meta.get("demoAdded") as number) ?? 0;
      this.meta.deletedDemos = (meta.get("deletedDemos") as string[]) ?? [];
    } catch (err) {
      this.db = null;
      this.persistent = false;
      console.warn("[library] IndexedDB unavailable, the library lasts this session only:", err);
    }
  }

  /** what `App.start` shows: stored user tracks and the demo tracks the user has not deleted, newest first */
  async load(): Promise<TrackEntry[]> {
    await this.ready;
    const entries = await this.build();
    // a reload may have interrupted the queue: imported tracks still without an analysis go back in (when analyse-on-import is on)
    window.setTimeout(() => settings.analyzeOnImport.value && this.enqueue(this.app.library.value.filter((e) => e.file)), 800);
    return entries;
  }
  private async build(): Promise<TrackEntry[]> {
    const records = new Map((this.db ? await this.db.all<TrackRecord>("tracks") : []).map((r) => [r.id, r]));
    const files = new Map<string, File>();
    if (this.db) for (const f of await this.db.all<{ id: string; file: File }>("files")) files.set(f.id, f.file);
    if (!this.meta.demoAdded) {
      this.meta.demoAdded = Date.now();
      void this.write({ put: { meta: [{ key: "demoAdded", value: this.meta.demoAdded } satisfies MetaRecord] } });
    }
    const [demos, credits] = await Promise.all([loadDemoTracks(), loadCredits()]);
    const newest = Math.max(0, ...demos.map((d) => d.added));
    const entries: TrackEntry[] = [];
    for (const d of demos) {
      if (this.meta.deletedDemos.includes(d.id)) continue;
      const link = credits.get(d.id.replace(/^demo:/, ""));
      const base: TrackEntry = { ...d, added: this.meta.demoAdded + (d.added - newest) };
      if (link && base.credit) base.credit = { ...base.credit, source: link };
      entries.push(this.merge(base, records.get(d.id)));
    }
    for (const r of records.values()) {
      if (r.demo) continue;
      const file = files.get(r.id);
      if (!file) continue; // a record without its file cannot play: skip it
      entries.push(this.merge({ id: r.id, title: r.title, artist: r.artist, added: r.added, crates: [], file }, r));
    }
    entries.sort((a, b) => b.added - a.added);
    this.sigs.clear();
    for (const e of entries) this.sigs.set(e.id, this.sig(e));
    return entries;
  }
  private merge(e: TrackEntry, r: TrackRecord | undefined): TrackEntry {
    if (!r) return e;
    return {
      ...e,
      title: r.title,
      artist: r.artist,
      added: e.file ? r.added : e.added,
      duration: r.duration ?? e.duration,
      crates: r.crates,
      fix: r.fix,
      hotcues: r.hotcues,
      credit: r.credit ?? e.credit,
      truthBpm: r.truthBpm ?? e.truthBpm,
    };
  }

  // ---------- saving: a change is noticed by comparing what a track would store with what was stored last
  private sig(e: TrackEntry) {
    return JSON.stringify([e.title, e.artist, e.duration ?? null, e.crates, e.fix ?? null, e.hotcues ?? null, e.added]);
  }
  private record(e: TrackEntry): TrackRecord {
    return {
      id: e.id,
      title: e.title,
      artist: e.artist,
      added: e.added,
      duration: e.duration,
      crates: e.crates,
      fix: e.fix,
      hotcues: e.hotcues,
      credit: e.credit,
      truthBpm: e.truthBpm,
      demo: !e.file,
    };
  }
  private scan() {
    for (const e of this.app.library.value) {
      const s = this.sig(e);
      if (this.sigs.get(e.id) !== s) {
        this.sigs.set(e.id, s);
        this.dirty.add(e.id);
      }
    }
    if (this.dirty.size) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = window.setTimeout(() => void this.flush(), 250);
    }
  }
  /** write every changed track now */
  async flush() {
    window.clearTimeout(this.saveTimer);
    const ids = [...this.dirty];
    this.dirty.clear();
    const rows = ids.map((id) => this.app.library.value.find((e) => e.id === id)).filter((e): e is TrackEntry => !!e);
    if (rows.length) await this.write({ put: { tracks: rows.map((e) => this.record(e)) } });
  }
  private async write(ops: Parameters<LibraryDb["write"]>[0]) {
    if (!this.db) return;
    try {
      await this.db.write(ops);
    } catch (err) {
      this.app.notifyText(t("lib.notice.storeFailed", { reason: (err as Error).message }));
    }
  }
  /** tell every view the library changed (rows re-render) */
  touch() {
    this.app.library.value = [...this.app.library.value];
  }
  private captureDeck(c: DeckCtl) {
    const e = c.track.value;
    if (c.restoring || !e) return;
    const scale = c.gridScale.value;
    const nudge = c.gridNudge.value;
    const bar = c.barOverride.value;
    e.fix = scale === 1 && nudge === 0 && bar === null ? undefined : { scale, nudge, barOffset: bar };
    e.hotcues = c.hotcues.value.some((x) => x !== null) ? [...c.hotcues.value] : undefined;
    this.touch();
  }

  // ---------- import
  /**
   * Files from the picker or a drop become tracks: stored in IndexedDB, added at the top of the list, queued for analysis when
   * `analyzeOnImport` is on. Returns a row per audio file (an existing row when the file was already imported), so the caller can load it.
   * `crateName` puts them in a crate of that name (a folder import names it after the folder).
   */
  async importFiles(files: File[], opts: { crateName?: string } = {}): Promise<TrackEntry[]> {
    await this.ready;
    const audio = files.filter(isAudioFile);
    const skipped = files.length - audio.length;
    if (skipped) this.app.notify("lib.notice.skipped", { n: skipped });
    if (!audio.length) return [];
    const crate = opts.crateName ? await this.crateNamed(opts.crateName) : null;
    const rows: TrackEntry[] = [];
    const fresh: TrackEntry[] = [];
    const base = Date.now();
    audio.forEach((file, i) => {
      const id = `file:${file.name}:${file.size}:${file.lastModified}`;
      const have = this.app.library.value.find((e) => e.id === id) ?? fresh.find((e) => e.id === id);
      if (have) {
        if (crate && !have.crates.includes(crate.id)) have.crates = [...have.crates, crate.id];
        rows.push(have);
        return;
      }
      const stem = file.name.replace(/\.[^.]+$/, "");
      const cut = stem.indexOf(" - ");
      const split = cut > 0 && cut < stem.length - 3;
      const e: TrackEntry = {
        id,
        title: split ? stem.slice(cut + 3).trim() : stem,
        artist: split ? stem.slice(0, cut).trim() : "",
        added: base + audio.length - i,
        file,
        crates: crate ? [crate.id] : [],
      };
      fresh.push(e);
      rows.push(e);
    });
    if (fresh.length) {
      this.app.library.value = [...fresh, ...this.app.library.value];
      if (this.db) {
        try {
          await this.db.write({
            put: { files: fresh.map((e) => ({ id: e.id, file: e.file })), tracks: fresh.map((e) => this.record(e)) },
          });
          for (const e of fresh) this.dirty.delete(e.id);
          void navigator.storage?.persist?.();
        } catch (err) {
          this.app.notifyText(t("lib.notice.storeFailed", { reason: (err as Error).message }));
        }
      }
      if (settings.analyzeOnImport.value) this.enqueue(fresh);
    } else if (crate) this.touch();
    const dupes = rows.length - fresh.length;
    this.app.notify(dupes ? "lib.notice.importedDupes" : "lib.notice.imported", { n: fresh.length, dupes }, "info");
    return rows;
  }

  // ---------- crates
  private async crateNamed(name: string): Promise<Crate> {
    const have = this.crates.value.find((c) => c.name.toLowerCase() === name.toLowerCase());
    return have ?? this.addCrate(name)!;
  }
  addCrate(name: string): Crate | null {
    const n = name.trim();
    if (!n) return null;
    const c: Crate = { id: `crate:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: n };
    this.crates.value = [...this.crates.value, c].sort((a, b) => a.name.localeCompare(b.name));
    void this.write({ put: { crates: [c] } });
    return c;
  }
  renameCrate(id: string, name: string) {
    const n = name.trim();
    const c = this.crates.value.find((x) => x.id === id);
    if (!c || !n) return;
    const next = { ...c, name: n };
    this.crates.value = this.crates.value.map((x) => (x.id === id ? next : x)).sort((a, b) => a.name.localeCompare(b.name));
    void this.write({ put: { crates: [next] } });
  }
  /** how many tracks a crate holds (what deleting it lets go of; the tracks stay) */
  crateSize(id: string) {
    return this.app.library.value.filter((e) => e.crates.includes(id)).length;
  }
  deleteCrate(id: string) {
    for (const e of this.app.library.value) if (e.crates.includes(id)) e.crates = e.crates.filter((c) => c !== id);
    this.crates.value = this.crates.value.filter((c) => c.id !== id);
    void this.write({ del: { crates: [id] } });
    this.touch();
  }
  setCrate(e: TrackEntry, crateId: string, member: boolean) {
    const has = e.crates.includes(crateId);
    if (member === has) return;
    e.crates = member ? [...e.crates, crateId] : e.crates.filter((c) => c !== crateId);
    this.touch();
  }

  // ---------- edits
  edit(e: TrackEntry, patch: { title?: string; artist?: string }) {
    const title = patch.title?.trim();
    if (title !== undefined && title) e.title = title;
    if (patch.artist !== undefined) e.artist = patch.artist.trim();
    this.touch();
  }
  /** drop the saved grid fix and hot cues of a track that is not on a deck */
  resetFixes(e: TrackEntry) {
    e.fix = undefined;
    e.hotcues = undefined;
    this.touch();
  }

  // ---------- analysis queue
  statusOf(e: TrackEntry): AnalysisState {
    const s = this.status.value[e.id];
    if (s && (s.kind === "queued" || s.kind === "running")) return s;
    for (const c of this.app.decks) {
      const a = c.analysis.value;
      if (c.track.value?.id === e.id && (a.kind === "queued" || a.kind === "running")) return a;
    }
    if (this.cache.get(e.id, this.app.beats.variant)) return { kind: "idle" };
    return s ?? { kind: "idle" };
  }
  /** a track the analyser has seen with the current model */
  analysed(e: TrackEntry) {
    return !!this.cache.get(e.id, this.app.beats.variant);
  }
  /** queue tracks that have no analysis yet */
  enqueue(entries: TrackEntry[]) {
    for (const e of entries) {
      if (this.analysed(e) || this.pending.some((p) => p.id === e.id) || this.running?.id === e.id) continue;
      this.pending.push(e);
      this.setStatus(e.id, { kind: "queued" });
    }
    this.publishQueue("");
    void this.pump();
  }
  /** queue everything that is not analysed yet; returns how many */
  analyseAll(): number {
    const todo = this.app.library.value.filter((e) => !this.analysed(e));
    this.enqueue(todo);
    return todo.length;
  }
  private setStatus(id: string, s: AnalysisState) {
    this.status.value = { ...this.status.value, [id]: s };
  }
  private publishQueue(running: string) {
    this.app.queue.value = { waiting: this.pending.length, running };
  }
  private pumping = false;
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      for (let e = this.pending.shift(); e; e = this.pending.shift()) {
        if (!this.app.library.value.includes(e) || this.analysed(e)) {
          this.dropStatus(e.id);
          continue;
        }
        this.publishQueue(e.title);
        try {
          // a deck that holds this track is analysing it already (and fills the cache): wait for it instead of doing the work twice
          while (this.deckAnalysing(e)) await new Promise((r) => setTimeout(r, 300));
          if (this.analysed(e)) {
            this.dropStatus(e.id);
            continue;
          }
          const buffer = await decodeTrack(this.app.ctx, e);
          if (e.duration !== buffer.duration) {
            e.duration = buffer.duration;
            this.touch();
          }
          const local = cell<AnalysisState>({ kind: "idle" });
          local.subscribe((v) => this.setStatus(e.id, v));
          const { promise, cancel } = this.app.beats.analyze(e.id, buffer, local);
          this.running = { id: e.id, cancel };
          await promise;
          this.dropStatus(e.id);
        } catch (err) {
          const cancelled = (err as Error).name === "AbortError";
          if (cancelled) this.dropStatus(e.id);
          else this.setStatus(e.id, { kind: "failed", message: (err as Error).message });
        } finally {
          this.running = null;
        }
      }
    } finally {
      this.pumping = false;
      this.publishQueue("");
    }
  }
  private deckAnalysing(e: TrackEntry) {
    return this.app.decks.some((c) => {
      const k = c.analysis.value.kind;
      return c.track.value?.id === e.id && (k === "queued" || k === "running");
    });
  }
  private dropStatus(id: string) {
    const { [id]: _gone, ...rest } = this.status.value;
    this.status.value = rest;
  }
  private forget(id: string) {
    this.pending = this.pending.filter((p) => p.id !== id);
    if (this.running?.id === id) this.running.cancel();
    this.dropStatus(id);
    this.publishQueue(this.running?.id === id ? "" : this.app.queue.value.running);
  }

  // ---------- delete
  deckOf(e: TrackEntry): "A" | "B" | null {
    return this.app.decks.find((c) => c.track.value?.id === e.id)?.id ?? null;
  }
  plan(e: TrackEntry): DeletePlan {
    return {
      entry: e,
      onDeck: this.deckOf(e),
      demo: !e.file,
      fileBytes: e.file?.size ?? 0,
      analysed: this.analyses.has(e.id),
      hotCues: (e.hotcues ?? []).filter((x) => x !== null).length,
      gridFix: !!e.fix,
      crates: e.crates.filter((c) => this.crates.value.some((x) => x.id === c)).length,
    };
  }
  /** delete a track and everything stored for it; refuses (with the reason shown) while it is on a deck */
  async deleteTrack(e: TrackEntry): Promise<boolean> {
    const on = this.deckOf(e);
    if (on) {
      this.app.notify("lib.delete.onDeck", { title: e.title, deck: on });
      return false;
    }
    this.forget(e.id);
    this.app.library.value = this.app.library.value.filter((x) => x !== e);
    this.sigs.delete(e.id);
    this.dirty.delete(e.id);
    this.analyses.delete(e.id);
    this.replaced.delete(e.id);
    if (this.app.selected.value === e.id) this.app.selected.value = null;
    const ops: Parameters<LibraryDb["write"]>[0] = { del: { tracks: [e.id], files: [e.id], analyses: [e.id] } };
    if (!e.file) {
      this.meta.deletedDemos = [...new Set([...this.meta.deletedDemos, e.id])];
      ops.put = { meta: [{ key: "deletedDemos", value: this.meta.deletedDemos } satisfies MetaRecord] };
    }
    await this.write(ops);
    return true;
  }
  /** bring back demo tracks that were deleted (the changes made to the rest are kept); returns how many came back */
  async restoreDemos(): Promise<number> {
    await this.ready;
    await this.flush();
    const gone = this.meta.deletedDemos.length;
    if (!gone) return 0;
    this.meta.deletedDemos = [];
    await this.write({ put: { meta: [{ key: "deletedDemos", value: [] } satisfies MetaRecord] } });
    const have = new Set(this.app.library.value.map((e) => e.id));
    const all = await this.build();
    this.app.library.value = [...this.app.library.value, ...all.filter((e) => !have.has(e.id) && !e.file)].sort((a, b) => b.added - a.added);
    return gone;
  }
  /**
   * Clear the library and put the demo tracks back as on a first visit: stored files, analyses, crates, edits, fixes and cues go.
   * Refuses while a deck is playing; decks that only hold a track are emptied (their track may no longer exist).
   */
  async resetToDemo(): Promise<boolean> {
    const playing = this.app.decks.find((c) => c.deck.cells.playing.value);
    if (playing) {
      this.app.notify("lib.reset.playing", { deck: playing.id });
      return false;
    }
    await this.ready;
    this.pending = [];
    this.running?.cancel();
    this.status.value = {};
    this.publishQueue("");
    for (const c of this.app.decks) if (c.track.value) c.unload();
    window.clearTimeout(this.saveTimer);
    this.dirty.clear();
    this.analyses.clear();
    this.replaced.clear();
    this.meta = { demoAdded: 0, deletedDemos: [] };
    this.crates.value = [];
    this.app.selected.value = null;
    try {
      await this.db?.clearAll();
    } catch (err) {
      this.app.notifyText(t("lib.notice.storeFailed", { reason: (err as Error).message }));
    }
    this.app.library.value = await this.build();
    return true;
  }

  // ---------- storage
  async storage(): Promise<StorageInfo> {
    let bytes = 0;
    let tracks = 0;
    for (const e of this.app.library.value) if (e.file) ((bytes += e.file.size), tracks++);
    for (const a of this.analyses.values()) bytes += a.bytes;
    let usage: number | null = null;
    let quota: number | null = null;
    try {
      const est = await navigator.storage?.estimate?.();
      usage = est?.usage ?? null;
      quota = est?.quota ?? null;
    } catch {
      /* no estimate in this browser */
    }
    return { persistent: this.persistent, tracks, bytes, usage, quota };
  }
}
