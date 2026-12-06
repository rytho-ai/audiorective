import { cell, createEngine, untracked, type AudioEngine, type Cell, type GraphEdge, type GraphHandle, type Keyed } from "@audiorective/core";
import { createModule, MidiCvModule, OutModule, registerRackWorklets, type AnyModule } from "./modules";
import { loopMessage, type CableData, type Command, type CommandResult, type JackRef, type PatchData, type PatchStore } from "../patch/patch";
import { SPECS, type ModuleType, type ParamDef } from "../modules/specs";
import { cableVoices, computeVoices } from "./voices";

/** seconds a cable takes to fade in when it is patched and to fade out when it is pulled, so patching while a sound plays does not click (an offline render has none: it starts at time zero) */
export const CABLE_FADE = 0.008;

/** one module of the patch as the engine keeps it: the same id and type, and the same generation, keep the running module */
interface ModuleKey {
  key: string;
  id: string;
  type: ModuleType;
}

/** the live modules by id (reads are tracked by whatever effect or graph runs them) */
class ModuleView {
  constructor(private readonly live: () => Keyed<AnyModule>) {}
  get(id: string): AnyModule | undefined {
    return this.live()
      .values()
      .find((m) => m.id === id);
  }
  values(): readonly AnyModule[] {
    return this.live().values();
  }
  entries(): [string, AnyModule][] {
    return this.values().map((m) => [m.id!, m]);
  }
}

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
  /** the live modules, by patch id: kept equal to the patch's module list by `core.keyed` */
  readonly modules = new ModuleView(() => this.live);
  private live!: Keyed<AnyModule>;
  /** the modules of the patch (what `live` follows) */
  private readonly list: Cell<ModuleKey[]>;
  /** bumped by a load that must rebuild every module, so a new key makes `live` build them again */
  private generation = 0;
  private readonly cables: Cell<CableData[]>;
  /** voices per module (see `voices.ts`); a cable from a source with several voices ends on the polyphonic twin of its input jack */
  private readonly voices: Cell<ReadonlyMap<string, number>>;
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
    this.list = cell<ModuleKey[]>([]);
    this.voices = cell<ReadonlyMap<string, number>>(new Map());
    this.live = this.followList();
    this.graph = this.defineCables(ctx);
    this.build(store.patch);
    this.unsubscribe = store.subscribe((cmd, res) => this.onCommand(cmd, res));
    store.loopCheck = (from, to, ignore) => this.checkCable(from, to, ignore);
  }

  /** the modules follow the patch's module list: a new key builds a module, a key that goes has its module disposed once its cables have faded out */
  private followList(): Keyed<AnyModule> {
    return this.core.keyed(() => this.list.value, {
      key: (m) => m.key,
      create: (m) => {
        const mod = createModule(m.type, this.ctx, m.id);
        for (const [k, v] of Object.entries(this.store.module(m.id)?.values ?? {})) mod.knob(k).value = v;
        this.applyGlobals(mod, m.type);
        return mod;
      },
    });
  }

  private describe(m: { id: string; type: ModuleType }): ModuleKey {
    return { key: `${this.generation}:${m.id}:${m.type}`, id: m.id, type: m.type };
  }

  /** cables: the patch's cable list is the edge list; the library diffs it into connect/disconnect calls, fades a cable in and out, and leaves a loop with no delay out */
  private defineCables(ctx: AudioContext): GraphHandle {
    const fade = this.offline ? 0 : CABLE_FADE;
    return this.core.defineGraph(
      () => {
        const voices = this.voices.value;
        const edges: GraphEdge[] = [];
        for (const c of this.cables.value) {
          const from = this.modules.get(c.from.module)?.jack(c.from.jack);
          const to = this.modules.get(c.to.module)?.inputFor(c.to.jack, cableVoices(c, this.store.patch, voices));
          // a cable carries a control or audio signal at the same time it leaves: no compensating delay (no module has a latency)
          if (from && to) edges.push([from, to, { label: `${c.from.module}.${c.from.jack} -> ${c.to.module}.${c.to.jack}`, compensate: false }]);
        }
        // every OUT module's master gain reaches the speakers
        if (this.speakers) for (const m of this.modules.values()) if (m instanceof OutModule) edges.push([m, ctx.destination]);
        return edges;
      },
      { fade },
    );
  }

  /**
   * The feedback rule, asked of the graph: would a cable from `from` to `to` close a loop with no delay in it? Web Audio mutes such a loop
   * (the spec silences it, and Chrome gives it one 3 ms step so it rings or runs away), so it is refused with the modules named. A loop that
   * passes an ECHO is fine: its paths hold a delay. `ignore` is the cable being moved. Null when the cable is allowed.
   */
  checkCable(from: JackRef, to: JackRef, ignore?: string): string | null {
    const src = this.modules.get(from.module)?.jack(from.jack);
    const dst = this.modules.get(to.module)?.inputFor(to.jack, 1);
    if (!src || !dst) return null;
    const moved = this.store.patch.cables.find((c) => c.id === ignore);
    const edgeOf = (c: CableData): GraphEdge | null => {
      const f = this.modules.get(c.from.module)?.jack(c.from.jack);
      const t = this.modules.get(c.to.module)?.inputFor(c.to.jack, cableVoices(c, this.store.patch, this.voices.value));
      return f && t ? [f, t, { compensate: false }] : null;
    };
    const without = moved ? [edgeOf(moved)].filter((e): e is GraphEdge => !!e) : [];
    const verdict = this.graph.check([src, dst], { without });
    if (verdict.ok || verdict.reason !== "delay-free-loop") return null;
    // the loop as the person reads it: starting at the module the cable leaves
    const ring = [...verdict.loop];
    const first = ring.findIndex((m) => m.id === from.module);
    const rotated = first > 0 ? [...ring.slice(first), ...ring.slice(0, first)] : ring;
    return loopMessage(rotated.map((m) => m.title));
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
    this._core.dispose(); // disposes every module it kept, and the graph
    this.generation++;
    this.list.value = [];
    this.voices.value = new Map();
    await old.close();
    const ctx = RackEngine.makeContext(this.settings);
    await registerRackWorklets(ctx);
    this._ctx = ctx;
    this._core = createEngine(() => ({}), { context: ctx }).core;
    this.live = this.followList();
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
    this.list.value = patch.modules.map((m) => this.describe(m));
    this.syncCables();
  }

  /** the knobs of the global clock take their value from the patch settings */
  private applyGlobals(mod: AnyModule, type: ModuleType) {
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
    return this.modules.get(moduleId)!.jack(jack)!.node;
  }

  private syncCables() {
    const cables = structuredClone(this.store.patch.cables);
    this.refreshVoices();
    this.cables.value = cables;
    // tell every module which of its input jacks carry a cable (a worklet cannot see that itself)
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
  /** recompute the voices, tell the modules, and re-aim the cables when any count changed */
  private refreshVoices() {
    const next = computeVoices(this.store.patch);
    const prev = untracked(() => this.voices.value);
    let changed = next.size !== prev.size;
    for (const [id, n] of next) if (prev.get(id) !== n) changed = true;
    // the graph reads the voices, so a change re-aims the cables that end on a polyphonic twin
    if (changed) this.voices.value = next;
    for (const mod of this.modules.values()) mod.setVoices(next.get(mod.id!) ?? 1);
    if (changed) for (const l of this.voiceListeners) l();
    return changed;
  }

  private onCommand(cmd: Command, res: CommandResult) {
    switch (cmd.type) {
      case "addModule": {
        const m = this.store.module(res.id!)!;
        this.list.value = [...this.list.value, this.describe(m)];
        this.refreshVoices();
        break;
      }
      case "removeModule":
        // the store has taken the module's cables out: they fade, then the module is disposed
        this.syncCables();
        this.list.value = this.list.value.filter((m) => m.id !== cmd.id);
        break;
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
        for (const [id, mod] of this.modules.entries()) this.applyGlobals(mod, this.store.module(id)!.type);
        break;
      case "loadPatch":
        if (cmd.keep) {
          this.reconcile();
          break;
        }
        // a plain load starts every module over: a new generation is a new key for each
        this.generation++;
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
        this.refreshVoices();
      } else if (param === "bend") mod.applyBend();
    }
  }

  /**
   * Make the running graph match a patch that replaced the old one (undo, redo): modules that are in both keep running and only
   * the knobs that differ are written; modules that are gone are disposed once their cables have faded, new ones built; cables are re-solved by the library.
   * A module that stays keeps its inner state (sequencer position, LFO phase, echo buffer); one that comes back after a delete
   * starts from zero, because the patch holds knobs and cables, not the DSP state.
   */
  private reconcile() {
    const patch = this.store.patch;
    this.list.value = patch.modules.map((m) => this.describe(m));
    for (const m of patch.modules) {
      const mod = this.modules.get(m.id)!;
      for (const d of SPECS[m.type].params) if (!d.global && mod.knob(d.id).value !== (m.values[d.id] ?? d.default)) this.applyKnob(m.id, d.id);
      this.applyGlobals(mod, m.type);
    }
    this.syncCables();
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
    this.store.loopCheck = null;
    this.core.dispose(); // disposes the modules it kept and the graph
  }
}
