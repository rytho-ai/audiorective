import {
  catalogEntry,
  cell,
  createCatalog,
  createMeter,
  readonlyCell,
  type Jack,
  type Meter,
  type Module,
  type Param,
  type ReadonlyCell,
} from "@audiorective/core";
import type { Limiter } from "@audiorective/effects";
import { Clock, Echo, Env, Lfo, MidiCv, Mixer, Noise, Out, Scope, Seq, Vca, Vcf, Vco } from "./defs";
import { LIMIT_DB, takeHandoff, type Handoff } from "./builds";
import { GATE_HIGH, V } from "./signal";

export { LIMIT_DB };

/**
 * How long a worklet's `process()` takes, as the worklet itself can tell. AudioWorkletGlobalScope has no `performance` (checked in the
 * browser), only `Date.now()` with a millisecond step, which is far coarser than one call (tens to hundreds of microseconds). The prelude
 * therefore adds up `Date.now()` differences over 188 calls: a call that straddles a millisecond tick adds 1, and because the calls come in
 * bursts at no fixed phase, the sum divided by the calls is an unbiased mean (validated against offline timing in `measure/p6.ts`, `cpuCheck`).
 */
export class CpuStat {
  /** mean process() time in ms over the last report, smoothed over a few reports */
  meanMs = 0;
  reports = 0;
  private readonly listener: (e: MessageEvent) => void;
  constructor(private readonly node: AudioWorkletNode) {
    this.listener = (e) => {
      const c = e.data && e.data.cpu;
      if (!c || !c.n) return;
      const mean = c.ms / c.n;
      this.meanMs = this.reports++ === 0 ? mean : this.meanMs * 0.6 + mean * 0.4;
    };
    node.port.addEventListener("message", this.listener);
    node.port.start();
  }
  stop() {
    this.node.port.removeEventListener("message", this.listener);
    this.node.port.close();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ctor<T> = new (...args: any[]) => T;

/**
 * What every rack module has on top of its definition: a level meter on every output jack, the input range a knob's ring reads and
 * the worklet's timing. The jacks themselves, the knobs (`params`) and the ports come from `defineModule` (`defs.ts`); which jacks have a
 * cable, the held state and the offline `settled()` come from the library (`Jack.connected`, `module.state`, `Module.settled`).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withRack<TBase extends Ctor<Module<any, any>>>(Base: TBase) {
  return class RackModule extends Base {
    /** what the module's `build` left for this class (see `builds.ts`) */
    readonly handoff: Handoff;
    private readonly cpuStats: CpuStat[] = [];
    /** every worklet of the module: told to let go of its processor on dispose (the port and the node are released by the library) */
    private readonly workletNodes: AudioWorkletNode[] = [];
    private readonly outMeters: Record<string, Meter> = {};
    private readonly inTaps: Record<string, AnalyserNode> = {};
    private readonly inBuf = new Float32Array(1024);
    private released = false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(...args: any[]) {
      super(...args);
      this.handoff = takeHandoff();
      const jacks = this.jacks as Record<string, Jack>;
      for (const n of [...(this.worklet ? [this.worklet] : []), ...this.handoff.workletNodes]) this.track(n);
      // the level light of a cable reads a meter on every output jack; a voices jack reports one level per live voice
      for (const j of Object.values(jacks)) if (j.direction === "out") this.outMeters[j.name] = createMeter(this.context, j);
    }

    /** time this worklet's process() (the module's measurable share of the render thread; native nodes cannot be timed) */
    protected track(node: AudioWorkletNode): void {
      this.cpuStats.push(new CpuStat(node));
      this.workletNodes.push(node);
    }
    /**
     * Mean time of all this module's worklets per render quantum, in ms, and as a share of the quantum's duration
     * (128 samples: 2.67 ms at 48 kHz). The share is the module's load on the audio render thread, 1.0 meaning the whole budget.
     */
    cpu(): { ms: number; load: number } {
      const ms = this.cpuStats.reduce((a, s) => a + s.meanMs, 0);
      return { ms, load: ms / ((128 / this.context.sampleRate) * 1000) };
    }
    /** peak of the last interval (about 33 ms) at an output jack, in sample units (audio 1.0 = 5 V, gate 2.0 = 10 V); the voices of a polyphonic jack add up */
    level(jack: string): number {
      const meter = this.outMeters[jack];
      let peak = 0;
      if (meter) for (const l of meter.value) peak += l.peak;
      return peak;
    }
    /** a knob by its spec id (the typed `params` is for code that knows the module type) */
    knob(id: string): Param<number> {
      return (this.params as unknown as Record<string, Param<number>>)[id]!;
    }
    /**
     * lowest and highest sample the cables on an input jack carried over the last 1024 samples (about 21 ms), or null when nothing is
     * measured yet. The analyser is made the first time a knob's ring asks, so a jack nobody watches costs nothing.
     */
    inputRange(jack: string): { min: number; max: number } | null {
      const j = this.jack(jack);
      if (!j) return null;
      let tap = this.inTaps[jack];
      if (!tap) {
        tap = new AnalyserNode(this.context, { fftSize: 1024 });
        j.node.connect(tap); // a polyphonic cable shows as its first voice (an analyser reads channel 0)
        this.inTaps[jack] = tap;
        return null;
      }
      tap.getFloatTimeDomainData(this.inBuf);
      let min = Infinity,
        max = -Infinity;
      for (let i = 0; i < this.inBuf.length; i++) {
        const x = this.inBuf[i]!;
        if (x < min) min = x;
        if (x > max) max = x;
      }
      return { min, max };
    }
    /** peaks of the module's own level lights, by name (only modules with such lights override it) */
    meters(): Record<string, number> | null {
      return null;
    }
    override dispose(): void {
      if (this.released) return;
      this.released = true;
      for (const n of this.workletNodes) n.port.postMessage({ dispose: true });
      for (const c of this.cpuStats) c.stop();
      for (const m of Object.values(this.outMeters)) m.dispose();
      super.dispose();
    }
  };
}

/* ---------- worklet modules ---------- */

export class SeqModule extends withRack(Seq) {
  /** the step the sequencer is on (-1 before it starts), for the step light: what its worklet reports as `state` */
  readonly step: ReadonlyCell<number> = readonlyCell(() => {
    const step = this.state.value.step;
    return typeof step === "number" ? step : -1;
  });
}

export class VcoModule extends withRack(Vco) {
  /** jacks something other than a cable reads (a probe): the wave stays computed */
  private readonly probed = new Set<string>();
  private readonly stopWaves: Array<() => void> = [];
  constructor(...args: ConstructorParameters<typeof Vco>) {
    super(...args);
    // the oscillator computes only the band-limited waves that have a cable (or a probe): each costs a 191-tap filter per voice and sample
    for (const wave of ["saw", "sqr", "tri"] as const)
      this.stopWaves.push(this.jacks[wave].connected.subscribe(() => this.followWaves(), { immediate: true }));
  }
  /** keep `jack` computed although no cable is on it (the offline measurements read it) */
  probe(jack: string): void {
    this.probed.add(jack);
    this.followWaves();
  }
  private followWaves(): void {
    const on = (wave: "saw" | "sqr" | "tri") => this.jacks[wave].connected.value || this.probed.has(wave);
    this.setWaves({ saw: on("saw"), sqr: on("sqr"), tri: on("tri") });
  }
  override dispose(): void {
    for (const stop of this.stopWaves.splice(0)) stop();
    super.dispose();
  }
}

export class VcfModule extends withRack(Vcf) {
  constructor(...args: ConstructorParameters<typeof Vcf>) {
    super(...args);
  }
}

export class EnvModule extends withRack(Env) {
  /** the envelope is running on some voice (the Active light): read from the level of the Env output, since a kernel has no port to say it */
  readonly active: ReadonlyCell<boolean> = readonlyCell(() => this.level("env") > 1e-3 * GATE_HIGH);
}

export class VcaModule extends withRack(Vca) {
  constructor(...args: ConstructorParameters<typeof Vca>) {
    super(...args);
  }
}

export class ClockModule extends withRack(Clock) {
  /** the beat the clock is on (-1 before it starts): what its worklet reports as `state` */
  readonly beat: ReadonlyCell<number> = readonlyCell(() => {
    const beat = this.state.value.beat;
    return typeof beat === "number" ? beat : -1;
  });
}

export class LfoModule extends withRack(Lfo) {
  private readonly _led = cell(false);
  /** the rate light */
  readonly led: ReadonlyCell<boolean> = readonlyCell(this._led);
  constructor(...args: ConstructorParameters<typeof Lfo>) {
    super(...args);
    this.worklet!.port.onmessage = (e: MessageEvent<{ led?: boolean }>) => {
      if (e.data.led !== undefined) this._led.value = e.data.led;
    };
  }
}

export interface ScopeFrame {
  a: Float32Array;
  b: Float32Array;
  triggered: boolean;
  sampleRate: number;
}
export class ScopeModule extends withRack(Scope) {
  private readonly _frame = cell<ScopeFrame | null>(null);
  /** the last picture the scope worklet sent */
  readonly frame: ReadonlyCell<ScopeFrame | null> = readonlyCell(this._frame);
  constructor(...args: ConstructorParameters<typeof Scope>) {
    super(...args);
    this.worklet!.port.onmessage = (e: MessageEvent<{ a: Float32Array; b: Float32Array; triggered: boolean; fs: number }>) => {
      if (!e.data.a) return;
      this._frame.value = { a: e.data.a, b: e.data.b, triggered: e.data.triggered, sampleRate: e.data.fs };
    };
  }
}

/* ---------- built-in-node modules (their nodes are wired in builds.ts) ---------- */

export class EchoModule extends withRack(Echo) {
  constructor(...args: ConstructorParameters<typeof Echo>) {
    super(...args);
  }
}

export class OutModule extends withRack(Out) {
  /** the package brickwall limiter after the master gain: what the speakers, PHONES and the recorder hear */
  readonly limiter: Limiter;
  private readonly meter: Meter;
  constructor(...args: ConstructorParameters<typeof Out>) {
    super(...args);
    this.limiter = this.handoff.limiter!;
    this.meter = createMeter(this.context, this.limiter.output);
  }
  /** peak of the last interval at the output (about 33 ms), 0..1 (the OUT module's level lights): after the limiter, what is heard */
  peak(): number {
    let p = 0;
    for (const l of this.meter.value) p = Math.max(p, l.peak);
    return p;
  }
  /** gain reduction of the limiter in dB (0 or negative) */
  reduction(): number {
    return this.limiter.cells.reduction.value;
  }
  /** the limiter's worklet has loaded and is in the path (until then OUT is silent) */
  ready(): Promise<unknown> {
    return this.limiter.ready;
  }
  override dispose(): void {
    this.meter.dispose();
    super.dispose();
  }
}

export class NoiseModule extends withRack(Noise) {
  constructor(...args: ConstructorParameters<typeof Noise>) {
    super(...args);
  }
}

export class MixerModule extends withRack(Mixer) {
  private readonly channelMeters: Meter[];
  constructor(...args: ConstructorParameters<typeof Mixer>) {
    super(...args);
    this.channelMeters = this.handoff.channels!.map((g) => createMeter(this.context, g));
  }
  override meters() {
    const out: Record<string, number> = {};
    this.channelMeters.forEach((m, k) => {
      let p = 0;
      for (const l of m.value) p = Math.max(p, l.peak);
      out[`ch${k + 1}`] = p;
    });
    return out;
  }
  override dispose(): void {
    for (const m of this.channelMeters) m.dispose();
    super.dispose();
  }
}

/** the ids the patch, the panel and the saved files use for MIDI·CV's jacks and knobs, and the names the library's `MidiToCv` gives them */
const MIDICV_JACKS: Readonly<Record<string, string>> = { voct: "pitch", vel: "velocity", cca: "ccA", ccb: "ccB" };
const MIDICV_KNOBS: Readonly<Record<string, string>> = { cca: "ccA", ccb: "ccB" };

/** this rack's signal scale for the library's `MidiToCv`: 1 V per octave is 0.2, a gate or a trigger is 10 V (given to the catalog, see `catalog` below) */
const MIDICV_SCALE = { pitch: V, bend: V, gate: GATE_HIGH, velocity: GATE_HIGH, trig: GATE_HIGH, mod: GATE_HIGH, cc: GATE_HIGH };

/**
 * MIDI·CV: the library's `MidiToCv` (voice allocation, the four per-voice outputs, bend, mod, the two controllers and the Voices param) at this rack's
 * signal scale (the catalog entry), under the ids the patch files already use. What the rack adds: the held-voices mask the LEDs and the keyboard strip
 * read, and the id mapping above.
 */
export class MidiCvModule extends withRack(MidiCv) {
  private readonly _held = cell(0);
  /** bit v is set while voice v has its gate high; the voice LEDs and the keyboard strip read it */
  readonly held: ReadonlyCell<number> = readonlyCell(this._held);
  private readonly stopHeld: () => void;
  constructor(ctx: BaseAudioContext, options?: ConstructorParameters<typeof MidiCv>[1]) {
    super(ctx, options);
    this.stopHeld = this.voiceNotes.subscribe((notes) => (this._held.value = notes.reduce((m, n, v) => (n >= 0 ? m | (1 << v) : m), 0)), {
      immediate: true,
    });
  }
  override jack(name: string): Jack | undefined {
    return name === "timbre" ? undefined : super.jack(MIDICV_JACKS[name] ?? name); // see `MidiCv`
  }
  override knob(id: string): Param<number> {
    return super.knob(MIDICV_KNOBS[id] ?? id);
  }
  override level(jack: string): number {
    return super.level(MIDICV_JACKS[jack] ?? jack);
  }
  /** voices in use: the Voices knob */
  get voiceCount() {
    return this.activeVoices;
  }
  /** bit v is set while voice v has its gate high */
  get gatedMask() {
    return this._held.value;
  }
  override dispose(): void {
    this.stopHeld();
    super.dispose();
  }
}

export type AnyModule =
  | SeqModule
  | VcoModule
  | VcfModule
  | EnvModule
  | VcaModule
  | EchoModule
  | OutModule
  | ClockModule
  | LfoModule
  | ScopeModule
  | NoiseModule
  | MixerModule
  | MidiCvModule;

/** every module type of the rack as the rack builds it: `catalog.load(context)` registers every worklet before the first module is built, so a module's node exists synchronously */
export const catalog = createCatalog([
  SeqModule,
  VcoModule,
  VcfModule,
  EnvModule,
  VcaModule,
  EchoModule,
  OutModule,
  ClockModule,
  catalogEntry(MidiCvModule, { scale: MIDICV_SCALE }),
  LfoModule,
  NoiseModule,
  MixerModule,
  ScopeModule,
] as never);
