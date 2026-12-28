import { openingTracks } from "../state/album";
// core/app.ts: the one app state. One engine (one AudioContext), two decks, mixer, FX, library, settings, commands. A layout is a view
// over it: switching layout, skin or language mounts a different view and never touches the engine, so the audio keeps playing.
// Views read cells and `onFrame`; every change goes through `commands`.
import { defaultAnalyzerId } from "@audiorective/analysis";
import { cell, type Cell } from "@audiorective/core";
import { BeatService } from "../engine/analysis";
import { camelot, matchShift, shiftText } from "../engine/key";
import { createDjEngine, type DjEngine } from "../engine/engine";
import { PlayHistory } from "../state/history";
import { DeckCtl } from "../state/deckctl";
import { MixPlayer } from "../state/mix";
import { decodeTrack, loadDemoTracks, type TrackEntry } from "../state/tracks";
import { Commands } from "./commands";
import type { IndicatorDef, LayoutDef, RouteDef, SettingsSection, SettingsTabId } from "./features";
import { t } from "../i18n";
import { applySkin } from "./skin";
import { settings, type Settings } from "./settings";

export type RouteId = string;
export interface KeyBinding {
  /** normalised key: "Q", "Shift+1", "ArrowLeft", "?" ... */
  key: string;
  command: string;
}
export interface Notice {
  /** already translated */
  text: string;
  at: number;
  /** "warn" is a refusal or a failure (danger colour), "info" a result */
  kind: "warn" | "info";
}

export class App {
  readonly engine: DjEngine = createDjEngine();
  readonly ctx = this.engine.core.context as AudioContext;
  readonly beats = new BeatService();
  readonly A = new DeckCtl("A", this.engine.deckA, this.engine.stripA, this.beats, this.engine.handA);
  readonly B = new DeckCtl("B", this.engine.deckB, this.engine.stripB, this.beats, this.engine.handB);
  readonly decks = [this.A, this.B] as const;
  /** tracks played in the set (features/history counts them; the library shows them) */
  readonly history = new PlayHistory();
  readonly settings: Settings = settings;
  readonly commands = new Commands();
  /** which deck the other follows with SYNC */
  readonly master = cell<"A" | "B" | null>(null);
  /** performs a mix that was planned in advance, move by move (an agent hands one over) */
  readonly mix = new MixPlayer(this);

  readonly library = cell<TrackEntry[]>([]);
  /** the row the browse keys and "load selected" act on */
  readonly selected = cell<string | null>(null);
  /** the order browse keys walk: a table view that is sorted or filtered replaces it while mounted */
  browseList: () => TrackEntry[] = () => this.library.value;
  /** "perform" (the layout named by settings.layout), "settings", or a registered route id */
  readonly route = cell<RouteId>("perform");
  /** the page the Settings route shows; null = the one this browser tab showed last */
  readonly settingsTab = cell<SettingsTabId | null>(null);
  /** the `?` overlay */
  readonly shortcutsOpen = cell(false);
  /** short message in the top bar (a refusal, a result); clears itself after 5 s */
  readonly notice = cell<Notice | null>(null);
  /** current key map; the input feature fills it and the `?` overlay reads it */
  readonly keyBindings = cell<KeyBinding[]>([]);
  /** analysis queue: how many tracks are waiting and what is running (the library feature fills these) */
  readonly queue = cell({ waiting: 0, running: "" });

  /** filled by main.ts from the features */
  readonly layouts: LayoutDef[] = [];
  readonly routes: RouteDef[] = [];
  readonly indicators: IndicatorDef[] = [];
  readonly settingsSections: SettingsSection[] = [];

  /** an element in the top bar where the mounted layout may put its own chips; the shell clears it when the layout changes */
  headerSlot: HTMLElement | null = null;
  /** heard time of the current frame (engine.time.heard) */
  now = 0;
  private frameFns = new Set<() => void>();
  private lastBpm = 0;
  private noticeTimer = 0;
  private readonly buffers = new Map<string, AudioBuffer>();

  /**
   * How files from a drop or the picker become library rows. The default keeps them in memory for this session; the library feature
   * replaces it with one that stores them in the browser and queues their analysis.
   */
  importer: (files: File[]) => Promise<TrackEntry[]> = async (files) => {
    const entries = files.map<TrackEntry>((file, i) => ({
      id: `file:${file.name}:${file.size}:${file.lastModified}`,
      title: file.name.replace(/\.[^.]+$/, ""),
      artist: "",
      added: Date.now() + i,
      file,
      crates: [],
    }));
    const fresh = entries.filter((e) => !this.library.value.some((x) => x.id === e.id));
    this.library.value = [...fresh, ...this.library.value];
    return entries;
  };

  /** what the library starts with; the library feature replaces it with stored tracks plus the demo tracks */
  libraryLoader: () => Promise<TrackEntry[]> = loadDemoTracks;

  constructor() {
    this.engine.core.autoStart(document);
    // SYNC asked for a tempo the fader range cannot reach: say how far it is and what to do, once each time "SYNC on and held at the
    // fader's edge" begins (either cell may change first: SYNC sets the tempo before it turns itself on)
    for (const c of this.decks) {
      let held = false;
      const check = () => {
        const now = c.sync.value && c.tempoClamped.value;
        const m = this.masterDeck();
        const r = m && m !== c ? this.syncRatio(c, m) : null;
        if (now && !held && r !== null && c.bpm) {
          const need = Math.abs(r - 1) * 100;
          const range = settings.tempoRange.value * 100;
          const params = { deck: c.id, need: need.toFixed(1), range: Math.round(range), master: (c.bpm * r).toFixed(1) };
          this.notify(range < 16 && need <= 16 ? "notice.sync.clampedWider" : "notice.sync.clampedFar", params);
        }
        held = now;
      };
      c.tempoClamped.subscribe(check, { immediate: false });
      c.sync.subscribe(check, { immediate: false });
    }
    applySkin(settings.skin.value);
    settings.skin.subscribe((s) => applySkin(s, true), { immediate: false });
    document.documentElement.lang = settings.lang.value;
    settings.lang.subscribe((l) => (document.documentElement.lang = l));
    settings.xfCurve.subscribe(
      (c) => {
        this.engine.xf.curve = c;
        this.engine.applyCrossfade();
      },
      { immediate: true },
    );
    settings.tempoRange.subscribe(() => this.decks.forEach((d) => d.rescaleFader()));
    settings.analysisModel.subscribe((m) => (this.beats.beatModel = m), { immediate: true });
    settings.keyModel.subscribe((m) => (this.beats.keyModel = m), { immediate: true });
    settings.tagAnalysis.subscribe((on) => (this.beats.tagModel = on ? defaultAnalyzerId("tags") : null), { immediate: true });
    settings.chordAnalysis.subscribe((on) => (this.beats.chordModel = on ? defaultAnalyzerId("chords") : null), { immediate: true });
    settings.beatCleanup.subscribe((p) => (this.beats.postprocessing = p), { immediate: true });
    // a deck synced while stopped only had its tempo matched: line its bars up with the master when it starts playing
    for (const ctl of this.decks)
      ctl.deck.cells.playing.subscribe((playing) => {
        if (playing) this.alignOnStart(ctl);
      });
    settings.phonesMode.subscribe((m) => void this.engine.phones.setMode(m, settings.phonesDeviceId.value), { immediate: true });
    settings.phonesDeviceId.subscribe((id) => settings.phonesMode.value === "device" && void this.engine.phones.setMode("device", id));
    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("drop", (e) => {
      // a drop outside a deck zone: the files join the library and load on a free deck
      e.preventDefault();
      void this.addFiles(Array.from(e.dataTransfer?.files ?? []), null);
    });
  }

  // ---------- frame loop
  /** call `fn` every animation frame; the returned function stops it (views draw and refresh readouts here, through a Scope) */
  onFrame(fn: () => void): () => void {
    this.frameFns.add(fn);
    return () => this.frameFns.delete(fn);
  }
  async start() {
    this.library.value = await this.libraryLoader();
    if (!new URLSearchParams(location.search).has("empty")) {
      for (const [index, deck] of this.decks.entries()) {
        const track = this.library.value.find((e) => e.id === openingTracks[index]);
        if (track && !deck.track.value && !deck.loading.value) void this.loadInto(deck, track);
      }
    }
    this.refreshFx();
    const loop = () => {
      this.tick();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  private tick() {
    this.now = this.engine.core.time.heard;
    const m = this.masterDeck();
    for (const c of this.decks) if (c.sync.value && m && c !== m) this.followMaster(c, m);
    const mb = this.masterBpm();
    if (Math.abs(mb - this.lastBpm) > 0.005) {
      this.lastBpm = mb;
      this.refreshFx();
    }
    for (const fn of this.frameFns) fn();
  }
  /** a deck's playhead as it is heard now, under a scratching hand too: what waveforms, platters and counters show */
  position(c: DeckCtl): number {
    return c.recordAt(this.now);
  }

  // ---------- master and sync
  masterDeck(): DeckCtl | null {
    return this.master.value === "A" ? this.A : this.master.value === "B" ? this.B : null;
  }
  masterBpm(): number {
    return this.masterDeck()?.effectiveBpm ?? this.A.effectiveBpm ?? this.B.effectiveBpm ?? 120;
  }
  other(c: DeckCtl): DeckCtl {
    return c === this.A ? this.B : this.A;
  }
  /** SYNC pressed on `ctl`: follow the master's tempo (and, in "tempo + phase" mode, jump onto its bar phase); pressed again it lets go */
  syncPress(ctl: DeckCtl) {
    const other = this.other(ctl);
    if (ctl.sync.value) {
      ctl.sync.value = false;
      return;
    }
    if (!ctl.bpm) return this.notify("notice.sync.noGrid", { deck: ctl.id });
    if (!this.master.value || this.master.value === ctl.id) this.master.value = other.bpm ? other.id : ctl.id;
    if (this.master.value === ctl.id) return this.notify("notice.sync.otherNoGrid", { deck: ctl.id, other: other.id });
    const m = this.masterDeck()!;
    ctl.sync.value = true;
    this.followMaster(ctl, m);
    // both decks are read at the same context time: alignTo moves this deck by its own context-time position
    const mp = m.phase(m.deck.positionAt());
    if (mp !== null && settings.syncMode.value === "phase") ctl.alignTo(mp);
  }
  /** MATCH KEY on `ctl`: shift it (-6..+6, smallest first) so its key mixes with the other deck's effective key; says why when it cannot */
  matchKey(ctl: DeckCtl) {
    const other = this.other(ctl);
    const own = ctl.key.value;
    const target = other.effectiveKey.value;
    if (!own) return this.notify("notice.key.noOwn", { deck: ctl.id });
    if (!target) return this.notify("notice.key.noOther", { deck: ctl.id, other: other.id });
    const s = matchShift(own, target);
    if (s === null) return this.notify("notice.key.noFit", { deck: ctl.id, other: other.id, key: camelot(target) });
    ctl.setKeyShift(s);
    this.notify(
      s === 0 ? "notice.key.already" : "notice.key.matched",
      { deck: ctl.id, other: other.id, shift: shiftText(s), key: camelot(target) },
      "info",
    );
  }
  /** SYNC on a stopped deck matches tempo only; when that deck starts while the master plays, align its bar phase (tempo + phase mode) */
  alignOnStart(ctl: DeckCtl) {
    if (!ctl.sync.value || settings.syncMode.value !== "phase") return;
    const m = this.masterDeck();
    if (!m || m === ctl || !m.deck.cells.playing.value) return;
    const mp = m.phase(m.deck.positionAt());
    if (mp !== null) ctl.alignTo(mp);
  }
  /** keep `ctl` at the master's effective tempo, using the x2 or ÷2 reading if that is closer */
  followMaster(ctl: DeckCtl, m: DeckCtl) {
    const r = this.syncRatio(ctl, m);
    if (r === null) return;
    if (Math.abs(ctl.tempo - r) > 1e-5 || ctl.tempoClamped.value) ctl.setTempoRatio(r);
  }
  /** the tempo ratio SYNC asks of `ctl` to match `m`: double or half time counts as a match, whichever is the smaller change */
  syncRatio(ctl: DeckCtl, m: DeckCtl): number | null {
    if (!ctl.bpm || !m.effectiveBpm) return null;
    let r = m.effectiveBpm / ctl.bpm;
    for (const c of [r * 2, r / 2]) if (Math.abs(c - 1) < Math.abs(r - 1)) r = c;
    return r;
  }
  /** push the FX state and the master tempo it follows to the graph */
  refreshFx() {
    this.engine.fx.apply(this.masterBpm());
  }

  // ---------- loading
  private async bufferFor(e: TrackEntry): Promise<AudioBuffer> {
    let b = this.buffers.get(e.id);
    if (!b) {
      b = await decodeTrack(this.ctx, e);
      e.duration = b.duration;
      this.buffers.set(e.id, b);
      // keep what the decks need plus a few: drop the oldest beyond 3 buffers
      if (this.buffers.size > 3) this.buffers.delete(this.buffers.keys().next().value!);
      this.library.value = [...this.library.value];
    }
    return b;
  }
  /** why a deck cannot be loaded right now (translated), or null */
  loadRefusal(ctl: DeckCtl): string | null {
    return ctl.deck.cells.playing.value ? t("notice.load.onAir", { deck: ctl.id, other: this.other(ctl).id }) : null;
  }
  /** load a track on a deck; a playing deck refuses with the reason in the notice. Returns whether it loaded. */
  async loadInto(ctl: DeckCtl, e: TrackEntry): Promise<boolean> {
    const why = this.loadRefusal(ctl);
    if (why) {
      this.notifyText(why);
      return false;
    }
    const busy = ctl.beginLoading(e.title, "decode");
    try {
      const b = await this.bufferFor(e);
      busy.stage("prepare");
      const syncWas = ctl.sync.value;
      await ctl.load(e, b);
      // the new track has no grid yet: the old SYNC ends here, and comes back below only when "keep sync on load" is on
      if (syncWas) ctl.sync.value = false;
      if (syncWas && settings.keepSyncOnLoad.value && this.master.value && this.master.value !== ctl.id) {
        // a synced deck stays synced across loads: SYNC engages again once the new grid exists (it may already, from the analysis cache)
        if (ctl.baseGrid.value) this.syncPress(ctl);
        else {
          const stop = ctl.baseGrid.subscribe(
            (g) => {
              if (!g) return;
              stop();
              this.syncPress(ctl);
            },
            { immediate: false },
          );
        }
      }
      this.library.value = [...this.library.value];
      return true;
    } catch (err) {
      ctl.error.value = (err as Error).message;
      this.notifyText(t("notice.load.failed", { title: e.title, reason: (err as Error).message }));
      return false;
    } finally {
      busy.end();
    }
  }
  /** add dropped or picked files to the library; the first loads on `target`, or on a free deck when null */
  async addFiles(files: File[], target: DeckCtl | null) {
    if (!files.length) return;
    const free = (c: DeckCtl) => !c.deck.cells.playing.value;
    const dest = target ?? [this.A, this.B].find((c) => !c.track.value && free(c)) ?? [this.A, this.B].find(free);
    // the destination does not depend on the import, so the deck says "importing" before the first await
    const busy = dest?.beginLoading(files[0]!.name.replace(/\.[^.]+$/, ""), "import");
    let entries: TrackEntry[];
    try {
      entries = await this.importer(files);
    } catch (err) {
      busy?.end();
      throw err;
    }
    if (!entries.length || !dest) busy?.end();
    if (!entries.length) return;
    if (!dest) return this.notify("notice.files.bothOnAir", { n: entries.length });
    // loadInto starts its own loading state in the same tick, so the row does not blink
    busy?.end();
    await this.loadInto(dest, entries[0]!);
  }

  // ---------- messages
  /** show a translated message in the top bar */
  notify(key: string, params?: Record<string, string | number>, kind: Notice["kind"] = "warn") {
    this.notifyText(t(key, params), kind);
  }
  notifyText(text: string, kind: Notice["kind"] = "warn") {
    this.notice.value = { text, at: Date.now(), kind };
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => (this.notice.value = null), 5000);
  }
}

export type { Cell };
