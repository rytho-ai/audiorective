import { batch, cell, createEngine, effect, untracked, type AudioEngine, type Cell } from "@audiorective/core";
import { createRack, type Patch, type Rack } from "@audiorective/rack";
import { catalog, MidiCvModule, OutModule, type AnyModule } from "./modules";
import type { CableData, Command, CommandResult, PatchStore } from "../patch/patch";
import { applyRackEdit, toRackPatch } from "../patch/rack-patch";
import { libraryId, SPECS, type ParamDef } from "../modules/specs";
import { cableVoices, computeVoices } from "./voices";
import { MAX_VOICES } from "./signal";

/** seconds a cable takes to fade in when it is patched and to fade out when it is pulled, so patching while a sound plays does not click (an offline render has none: it starts at time zero) */
export const CABLE_FADE = 0.008;

/** the live modules by id (reads are tracked by whatever effect or graph runs them) */
class ModuleView {
  constructor(private readonly rack: () => Rack) {}
  get(id: string): AnyModule | undefined {
    return this.rack().module(id) as AnyModule | undefined;
  }
  values(): readonly AnyModule[] {
    return [...this.rack().modules.value.values()] as AnyModule[];
  }
  entries(): [string, AnyModule][] {
    return this.values().map((m) => [m.id!, m]);
  }
}

/**
 * Builds the audio graph from the patch and follows its commands. The store's patch is the only source of what exists; the rack package
 * (`createRack`, hosted: this app's store owns the patch) makes the graph match, and this class adds what is the app's: the context and its settings, the
 * voice counts, what each worklet is told about its cables, and the numbers the panel and the tools read.
 */
/** the sample rates the engine setting offers (Hz) */
export const SAMPLE_RATES = [44100, 48000, 96000] as const;
/** what the engine remembers between sessions (not part of a patch: a patch sounds the same at any rate) */
export interface EngineSettings {
  sampleRate: number | null;
  sinkId: string;
}
const SETTINGS_KEY = "rack:engine";
export function savedEngineSettings(): EngineSettings {
  try {
    const o = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return { sampleRate: SAMPLE_RATES.includes(o.sampleRate) ? o.sampleRate : null, sinkId: typeof o.sinkId === "string" ? o.sinkId : "" };
  } catch {
    return { sampleRate: null, sinkId: "" };
  }
}

function saveEngineSettings(s: EngineSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* storage can be blocked */
  }
}

export class RackEngine {
  /** the context the rack plays on; a new one after `reopen` */
  get ctx(): AudioContext {
    return this._ctx;
  }
  private _ctx: AudioContext;
  /** true when built on an OfflineAudioContext (the measurements): nothing here touches the speakers */
  readonly offline: boolean;
  /** the app's engine on the context: resume, suspend and the gesture that starts audio (the rack has its own, for the modules and cables) */
  get core(): AudioEngine {
    return this._core;
  }
  private _core: AudioEngine;
  /** the live modules, by patch id: kept equal to the patch by the rack */
  readonly modules = new ModuleView(() => this.rack);
  /** the rack that keeps the modules and cables equal to the store's patch (hosted: the store owns the patch) */
  rack!: Rack;
  /** the rack's view of the store's patch (`toRackPatch`), rewritten after every command */
  private readonly rackPatch: Cell<Patch>;
  private stopWatching: () => void = () => {};
  /** voices per module (see `voices.ts`): the `activeVoices` each module is given */
  private readonly voices: Cell<ReadonlyMap<string, number>>;
  private readonly voiceListeners = new Set<() => void>();
  private unsubscribe: () => void = () => {};
  /** what the user chose for the engine (sample rate, output device) */
  settings: EngineSettings = { sampleRate: null, sinkId: "" };
  private readonly reopenListeners = new Set<() => void>();

  /** `context` is the live one by default; pass an OfflineAudioContext to render the patch to samples (see `src/measure/offline.ts`) */
  static async create(store: PatchStore, context?: BaseAudioContext, opts: { speakers?: boolean } = {}): Promise<RackEngine> {
    const settings = context ? { sampleRate: null, sinkId: "" } : savedEngineSettings();
    const ctx = (context ?? RackEngine.makeContext(settings)) as AudioContext;
    await catalog.load(ctx);
    const engine = new RackEngine(ctx, store, opts.speakers ?? true);
    engine.settings = settings;
    if (!context && settings.sinkId) void engine.applySink();
    await engine.limitersReady(); // OUT is silent until its limiter worklet is in the path
    return engine;
  }

  private static makeContext(s: EngineSettings): AudioContext {
    const base: AudioContextOptions = { latencyHint: "interactive" };
    if (s.sampleRate) {
      try {
        return new AudioContext({ ...base, sampleRate: s.sampleRate });
      } catch {
        /* a rate the browser refuses: use the device's own */
      }
    }
    return new AudioContext(base);
  }

  private constructor(
    ctx: AudioContext,
    private readonly store: PatchStore,
    private readonly speakers: boolean,
  ) {
    this._ctx = ctx;
    this.offline = typeof OfflineAudioContext !== "undefined" && (ctx as BaseAudioContext) instanceof OfflineAudioContext;
    this._core = createEngine(() => ({}), { context: ctx }).core;
    this.rackPatch = cell(toRackPatch(store.patch));
    this.voices = cell<ReadonlyMap<string, number>>(new Map());
    this.build(ctx);
    this.unsubscribe = store.subscribe((cmd, res) => this.onCommand(cmd, res));
  }

  /**
   * The rack over the store's patch. A cable fades in when it is patched and out when it is pulled, so patching while a sound plays does not click (an offline render has no fade: it
   * starts at time zero); every OUT module's first output reaches the speakers. An edit a tool makes goes to the store as the same command the mouse sends.
   */
  private build(ctx: AudioContext) {
    this.rack = createRack({
      catalog,
      voices: MAX_VOICES,
      fade: this.offline ? 0 : CABLE_FADE,
      host: { context: ctx, destination: ctx.destination },
      patch: this.rackPatch,
      output: this.speakers ? "out" : [],
      newId: () => this.store.nextModuleId(),
      apply: (edit) => applyRackEdit(this.store, edit),
    });
    // a module the rack just made gets the app's part: the Voices knob and its voice count, and the jack state its worklet follows
    this.stopWatching = effect(() => {
      void this.rack.modules.value;
      untracked(() => {
        this.applyVoicesKnobs();
        this.syncCables();
      });
    });
  }

  /** the engine is about to rebuild on a new context (listeners must let go of the old modules) and has done so */
  onReopen(fn: () => void): () => void {
    this.reopenListeners.add(fn);
    return () => this.reopenListeners.delete(fn);
  }

  /**
   * Build the same patch on a new AudioContext, for a new sample rate (an AudioContext's rate is fixed at construction).
   * The patch is data, so nothing is lost but the DSP state (SEQ step, LFO phase, ECHO buffer, notes held); the old context is closed.
   * Resolves once the new graph is built and, when the old one was playing, running.
   */
  async reopen(sampleRate: number | null): Promise<void> {
    if (this.offline) throw new Error("an offline render has one fixed rate");
    const wasRunning = this.running;
    this.settings = { ...this.settings, sampleRate };
    saveEngineSettings(this.settings);
    const old = this._ctx;
    this.stopWatching();
    this.rack.dispose();
    this._core.dispose();
    this.voices.value = new Map();
    await old.close();
    const ctx = RackEngine.makeContext(this.settings);
    await catalog.load(ctx);
    this._ctx = ctx;
    this._core = createEngine(() => ({}), { context: ctx }).core;
    this.rackPatch.value = toRackPatch(this.store.patch);
    this.build(ctx);
    await this.limitersReady();
    await this.applySink();
    if (wasRunning) await this.resume();
    for (const l of this.reopenListeners) l();
  }

  /** why the chosen output device is not in use, as text (null when it is) */
  sinkNote: string | null = null;
  /** route the output to the chosen device; resolves with text when it cannot (no setSinkId, or the device refused) */
  async applySink(): Promise<string | null> {
    const id = this.settings.sinkId;
    const ctx = this._ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof ctx.setSinkId !== "function") {
      return (this.sinkNote = "this browser's AudioContext has no setSinkId, so the output stays on the system default device");
    }
    try {
      await ctx.setSinkId(id);
      this.sinkNote = null;
    } catch (e) {
      this.sinkNote = `the output device could not be selected: ${e instanceof Error ? e.message : String(e)}`;
    }
    return this.sinkNote;
  }
  /** choose the output device (empty text: the system default); it is remembered only when the browser accepted it */
  async setSink(id: string): Promise<string | null> {
    const prev = this.settings.sinkId;
    this.settings = { ...this.settings, sinkId: id };
    const note = await this.applySink();
    if (note) this.settings = { ...this.settings, sinkId: prev };
    else saveEngineSettings(this.settings);
    return note;
  }

  /**
   * How far the cables on this knob's CV jack move it right now: the lowest and highest value it took over the last
   * ~21 ms, using the same arithmetic as the DSP (`ParamDef.cv.apply`), including the knob value. Null when no cable is on that jack.
   */
  cvSpan(moduleId: string, def: ParamDef): { base: number; lo: number; hi: number } | null {
    if (!def.cv) return null;
    const mod = this.modules.get(moduleId);
    const data = this.store.module(moduleId);
    if (!mod || !data || !this.store.patch.cables.some((c) => c.to.module === moduleId && c.to.jack === def.cv!.jack)) return null;
    const r = mod.inputRange(def.cv.jack);
    if (!r) return null;
    const base = this.store.value(moduleId, def.id);
    const clamp = (x: number) => Math.min(def.max, Math.max(def.min, x));
    const a = clamp(def.cv.apply(base, r.min, data.values)),
      b = clamp(def.cv.apply(base, r.max, data.values));
    return { base, lo: Math.min(base, a, b), hi: Math.max(base, a, b) };
  }

  private readonly watched = new Set<string>();
  /** an output jack that something other than a cable reads (a probe): modules that skip unpatched outputs keep computing it */
  watch(moduleId: string, jack: string): GainNode {
    this.watched.add(`${moduleId}/${jack}`);
    this.syncCables();
    return this.modules.get(moduleId)!.jack(jack)!.node;
  }

  /** tell every module which of its jacks carry a cable (a worklet cannot see that itself), and how many voices each one computes */
  private syncCables() {
    this.refreshVoices();
    const cables = this.store.patch.cables;
    for (const [id, mod] of this.modules.entries()) {
      const patched: Record<string, boolean> = {},
        outs: Record<string, boolean> = {};
      for (const c of cables) {
        if (c.to.module === id) patched[c.to.jack] = true;
        if (c.from.module === id) outs[c.from.jack] = true;
      }
      for (const w of this.watched) {
        const [m, j] = w.split("/");
        if (m === id) outs[j!] = true;
      }
      mod.setPatched(patched, outs);
    }
  }

  /** voices of a module and of a cable, as the patch makes them now */
  voicesOf(moduleId: string): number {
    return this.voices.value.get(moduleId) ?? 1;
  }
  cableVoices(c: CableData): number {
    return cableVoices(c, this.store.patch, this.voices.value);
  }
  /** called when the voice count of any module changes (the view draws polyphonic cables thicker) */
  onVoices(fn: () => void): () => void {
    this.voiceListeners.add(fn);
    return () => this.voiceListeners.delete(fn);
  }
  /** recompute the voices, tell the modules, and say so when any count changed */
  private refreshVoices() {
    const next = computeVoices(this.store.patch);
    const prev = untracked(() => this.voices.value);
    let changed = next.size !== prev.size;
    for (const [id, n] of next) if (prev.get(id) !== n) changed = true;
    if (changed) this.voices.value = next;
    for (const mod of this.modules.values()) mod.activeVoices = Math.max(1, Math.min(mod.voices, next.get(mod.id!) ?? 1));
    if (changed) for (const l of this.voiceListeners) l();
    return changed;
  }

  /** the Voices knob is the app's own (the library's MIDI·CV has the voices it was built with): each MIDI·CV module takes its value from the store */
  private applyVoicesKnobs() {
    for (const mod of this.modules.values()) {
      if (!(mod instanceof MidiCvModule)) continue;
      const v = this.store.value(mod.id!, "voices");
      if (mod.knob("voices").value !== v) mod.knob("voices").value = v;
    }
  }

  private onCommand(cmd: Command, _res: CommandResult) {
    if (cmd.type === "setName" || cmd.type === "setMidiBinding" || cmd.type === "setCableColor") return;
    if (cmd.type === "setValue") {
      this.setValue(cmd.module, cmd.param);
      return;
    }
    // a plain load starts every module over (a new generation is a new key for each); undo and redo (`keep`) keep the modules whose id and type stay, with their audio state
    batch(() => {
      if (cmd.type === "loadPatch" && !cmd.keep) this.rack.rebuild();
      this.rackPatch.value = toRackPatch(this.store.patch);
    });
    this.applyVoicesKnobs();
    this.syncCables();
  }

  /** one knob: the rack's patch changes in that param only (the cables keep their identity, so the graph is not solved again), and the app's own Voices knob is written */
  private setValue(moduleId: string, param: string) {
    const m = this.store.module(moduleId);
    if (!m) return;
    if (param === "voices") {
      this.applyVoicesKnobs();
      this.refreshVoices();
      return;
    }
    const d = SPECS[m.type].params.find((x) => x.id === param);
    // the knobs of the global clock are settings: every module that has one follows
    if (d?.global) {
      this.rackPatch.value = toRackPatch(this.store.patch);
      return;
    }
    const key = libraryId(m.type, param);
    const value = this.store.value(moduleId, param);
    const old = this.rackPatch.value;
    this.rackPatch.value = { ...old, modules: old.modules.map((x) => (x.id === moduleId ? { ...x, params: { ...x.params, [key]: value } } : x)) };
  }

  /** every module has taken its latest jack state (see `RackModule.settled`) */
  async settled(): Promise<void> {
    await this.limitersReady();
    await Promise.all(this.modules.values().map((m) => m.settled()));
  }

  /**
   * The load of the rack on the audio render thread: each module's measured worklet time per render quantum as a share of the quantum.
   * What it leaves out: native nodes (ECHO delay, jacks, analysers), the Limiter's own worklet and the browser's mixing, none of which
   * can be timed from JavaScript. The browser's underrun counters (`playbackStats`) are the check on the whole graph.
   */
  cpuReport() {
    const modules = this.modules.entries().map(([id, m]) => {
      const c = m.cpu();
      return { id, type: this.store.module(id)!.type, ms: c.ms, load: c.load, voices: m.voices };
    });
    const load = modules.reduce((a, m) => a + m.load, 0);
    return { load, modules, stats: this.playbackStats() };
  }
  /** the browser's own account of the output device: underruns since the context was made (Chrome's `AudioContext.playbackStats`), or null */
  playbackStats(): { underrunEvents: number; underrunSeconds: number; seconds: number; averageLatency: number; maxLatency: number } | null {
    const ps = (this.ctx as AudioContext & { playbackStats?: Record<string, number> }).playbackStats;
    if (!ps) return null;
    return {
      underrunEvents: ps.underrunEvents!,
      underrunSeconds: ps.underrunDuration!,
      seconds: ps.totalDuration!,
      averageLatency: ps.averageLatency!,
      maxLatency: ps.maximumLatency!,
    };
  }
  /** every OUT module's limiter worklet has loaded */
  async limitersReady(): Promise<void> {
    await Promise.all(
      this.modules
        .values()
        .filter((m): m is OutModule => m instanceof OutModule)
        .map((m) => m.ready()),
    );
  }

  get running() {
    return this.ctx.state === "running";
  }
  async resume() {
    await this.core.resume();
  }
  async suspend() {
    await this.core.suspend();
  }
  /** peak level 0..1 of the first OUT module */
  outPeak(): number {
    for (const m of this.modules.values()) if (m instanceof OutModule) return m.peak();
    return 0;
  }
  dispose() {
    this.unsubscribe();
    this.stopWatching();
    this.rack.dispose(); // disposes the modules it kept and the cables
    this.core.dispose();
  }
}
