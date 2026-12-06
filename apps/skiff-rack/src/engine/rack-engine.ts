import { cell, createEngine, type AudioEngine, type Cell, type GraphHandle } from "@audiorective/core";
import { createModule, MidiCvModule, OutModule, registerRackWorklets, type AnyModule } from "./modules";
import type { CableData, Command, CommandResult, PatchData, PatchStore } from "../patch/patch";
import { SPECS, type ParamDef } from "../modules/specs";
import { cableVoices, computeVoices } from "./voices";

/**
 * Builds the audio graph from the patch and follows its commands. The patch is the only source of what exists;
 * this class never decides anything, it makes the graph match.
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
  get core(): AudioEngine {
    return this._core;
  }
  private _core: AudioEngine;
  readonly modules = new Map<string, AnyModule>();
  private readonly types = new Map<string, keyof typeof SPECS>();
  private readonly cables: Cell<CableData[]>;
  private readonly epoch: Cell<number>;
  /** voices per module (see `voices.ts`); a cable from a source with several voices ends on the polyphonic twin of its input jack */
  private voiceMap = new Map<string, number>();
  private readonly voiceListeners = new Set<() => void>();
  private unsubscribe: () => void = () => {};
  /** the root graph of all cables; its snapshot says how the library solved them */
  graph: GraphHandle;
  /** what the user chose for the engine (sample rate, output device) */
  settings: EngineSettings = { sampleRate: null, sinkId: "" };
  private readonly reopenListeners = new Set<() => void>();

  /** `context` is the live one by default; pass an OfflineAudioContext to render the patch to samples (see `src/measure/offline.ts`) */
  static async create(store: PatchStore, context?: BaseAudioContext, opts: { speakers?: boolean } = {}): Promise<RackEngine> {
    const settings = context ? { sampleRate: null, sinkId: "" } : savedEngineSettings();
    const ctx = (context ?? RackEngine.makeContext(settings)) as AudioContext;
    await registerRackWorklets(ctx);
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
    const engine = createEngine(() => ({}), { context: ctx });
    this._core = engine.core;
    this.cables = cell<CableData[]>([]);
    this.epoch = cell(0);
    this.graph = this.defineCables(ctx);
    this.build(store.patch);
    this.unsubscribe = store.subscribe((cmd, res) => this.onCommand(cmd, res));
  }

  /** cables: the patch's cable list is the edge list; the library diffs it into connect/disconnect calls */
  private defineCables(ctx: AudioContext): GraphHandle {
    return this.core.defineGraph(() => {
      this.epoch.value;
      const edges: Array<[GainNode, GainNode, { label: string }] | false> = this.cables.value.map((c) => {
        const from = this.modules.get(c.from.module)?.outJacks[c.from.jack];
        const to = this.modules.get(c.to.module)?.inputFor(c.to.jack, cableVoices(c, this.store.patch, this.voiceMap));
        return from && to ? [from, to, { label: `${c.from.module}.${c.from.jack} -> ${c.to.module}.${c.to.jack}` }] : false;
      });
      // every OUT module's master gain reaches the speakers
      const sinks: Array<[AnyModule, AudioDestinationNode]> = [...this.modules.values()]
        .filter((m): m is OutModule => this.speakers && m instanceof OutModule)
        .map((m) => [m, ctx.destination]);
      return [...edges, ...sinks];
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
    for (const m of this.modules.values()) m.dispose();
    this.modules.clear();
    this.voiceMap = new Map();
    this._core.dispose();
    await old.close();
    const ctx = RackEngine.makeContext(this.settings);
    await registerRackWorklets(ctx);
    this._ctx = ctx;
    this._core = createEngine(() => ({}), { context: ctx }).core;
    this.graph = this.defineCables(ctx);
    this.build(this.store.patch);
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

  private build(patch: Readonly<PatchData>) {
    for (const m of patch.modules) this.addModule(m.id, m.type, m.values);
    this.syncCables();
  }

  private addModule(id: string, type: keyof typeof SPECS, values: Record<string, number>) {
    const mod = createModule(type, this.ctx, id);
    for (const [k, v] of Object.entries(values)) mod.knob(k).value = v;
    this.applyGlobals(mod, type);
    // Not `core.register(mod)`: the engine keeps every registered processor until it is disposed itself, so a module
    // removed live would stay in memory with all its nodes (measured: +177 nodes per 20 add/remove cycles).
    // The rack owns its modules instead and disposes them in `dispose()`.
    this.modules.set(id, mod);
    this.types.set(id, type);
  }

  /** the knobs of the global clock take their value from the patch settings */
  private applyGlobals(mod: AnyModule, type: keyof typeof SPECS) {
    for (const d of SPECS[type].params) if (d.global) mod.knob(d.id).value = this.store.patch.settings[d.global] ?? d.default;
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
    return this.modules.get(moduleId)!.outJacks[jack]!;
  }

  private syncCables() {
    const cables = structuredClone(this.store.patch.cables);
    this.refreshVoices();
    this.cables.value = cables;
    this.epoch.value++;
    // tell every module which of its input jacks carry a cable (a worklet cannot see that itself)
    for (const [id, mod] of this.modules) {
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
    return this.voiceMap.get(moduleId) ?? 1;
  }
  cableVoices(c: CableData): number {
    return cableVoices(c, this.store.patch, this.voiceMap);
  }
  /** called when the voice count of any module changes (the view draws polyphonic cables thicker) */
  onVoices(fn: () => void): () => void {
    this.voiceListeners.add(fn);
    return () => this.voiceListeners.delete(fn);
  }
  /** recompute the voices, tell the modules, and re-aim the cables when any count changed */
  private refreshVoices() {
    const next = computeVoices(this.store.patch);
    let changed = next.size !== this.voiceMap.size;
    for (const [id, n] of next) if (this.voiceMap.get(id) !== n) changed = true;
    this.voiceMap = next;
    for (const [id, mod] of this.modules) mod.setVoices(next.get(id) ?? 1);
    if (changed) for (const l of this.voiceListeners) l();
    return changed;
  }

  private onCommand(cmd: Command, res: CommandResult) {
    switch (cmd.type) {
      case "addModule": {
        const m = this.store.module(res.id!)!;
        this.addModule(m.id, m.type, m.values);
        this.refreshVoices();
        this.epoch.value++;
        break;
      }
      case "removeModule": {
        const mod = this.modules.get(cmd.id);
        this.syncCables();
        this.modules.delete(cmd.id);
        this.epoch.value++;
        mod?.dispose();
        break;
      }
      case "connect":
      case "disconnect":
      case "moveCable":
      case "clearCables":
        this.syncCables();
        break;
      case "setValue":
        this.applyKnob(cmd.module, cmd.param);
        break;
      case "setSetting":
        for (const [id, mod] of this.modules) this.applyGlobals(mod, this.store.module(id)!.type);
        break;
      case "loadPatch":
        if (cmd.keep) {
          this.reconcile();
          break;
        }
        for (const m of this.modules.values()) m.dispose();
        this.modules.clear();
        this.epoch.value++;
        this.build(this.store.patch);
        break;
      default:
        break;
    }
  }

  /** write one knob of the patch into its module (and the extra work a MIDI·CV knob needs) */
  private applyKnob(moduleId: string, param: string) {
    const mod = this.modules.get(moduleId)!;
    mod.knob(param).value = this.store.value(moduleId, param);
    if (mod instanceof MidiCvModule) {
      if (param === "voices") {
        mod.applyVoices();
        if (this.refreshVoices()) this.epoch.value++;
      } else if (param === "bend") mod.applyBend();
    }
  }

  /**
   * Make the running graph match a patch that replaced the old one (undo, redo): modules that are in both keep running and only
   * the knobs that differ are written; modules that are gone are disposed, new ones built; cables are re-solved by the library.
   * A module that stays keeps its inner state (sequencer position, LFO phase, echo buffer); one that comes back after a delete
   * starts from zero, because the patch holds knobs and cables, not the DSP state.
   */
  private reconcile() {
    const patch = this.store.patch;
    const want = new Map(patch.modules.map((m) => [m.id, m]));
    const gone: AnyModule[] = [];
    for (const [id, mod] of [...this.modules]) {
      const w = want.get(id);
      if (!w || this.types.get(id) !== w.type) {
        gone.push(mod);
        this.modules.delete(id);
      }
    }
    for (const m of patch.modules) {
      if (!this.modules.has(m.id)) this.addModule(m.id, m.type, m.values);
      else {
        for (const d of SPECS[m.type].params)
          if (!d.global && this.modules.get(m.id)!.knob(d.id).value !== (m.values[d.id] ?? d.default)) this.applyKnob(m.id, d.id);
        this.applyGlobals(this.modules.get(m.id)!, m.type);
      }
    }
    this.syncCables();
    for (const m of gone) m.dispose();
  }

  /** every module has taken its latest jack state (see `RackModule.settled`) */
  async settled(): Promise<void> {
    await this.limitersReady();
    await Promise.all([...this.modules.values()].map((m) => m.settled()));
  }

  /**
   * The load of the rack on the audio render thread: each module's measured worklet time per render quantum as a share of the quantum.
   * What it leaves out: native nodes (ECHO delay, jacks, analysers), the Limiter's own worklet and the browser's mixing, none of which
   * can be timed from JavaScript. The browser's underrun counters (`playbackStats`) are the check on the whole graph.
   */
  cpuReport() {
    const modules = [...this.modules].map(([id, m]) => {
      const c = m.cpu();
      return { id, type: this.types.get(id)!, ms: c.ms, load: c.load, voices: m.voices };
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
    await Promise.all([...this.modules.values()].filter((m): m is OutModule => m instanceof OutModule).map((m) => m.ready()));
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
    for (const m of this.modules.values()) m.dispose();
    this.modules.clear();
    this.core.dispose();
  }
}
