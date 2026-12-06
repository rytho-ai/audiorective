import { cell, createCatalog, Param, readonlyCell, type Jack, type Module, type ReadonlyCell } from "@audiorective/core";
import type { Limiter } from "@audiorective/effects";
import { MidiToCv } from "@audiorective/midi/web";
import { Clock, Echo, Env, Lfo, Mixer, Noise, Out, Scope, Seq, Vca, Vcf, Vco } from "./defs";
import { LIMIT_DB, takeHandoff, type Handoff } from "./builds";
import { GATE_HIGH, MAX_VOICES, V } from "./signal";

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

/** What the rack adds to each module type: whether the worklet follows the patched jacks. */
export interface RackConfig {
  /** the worklet is told which of its jacks have a cable (`setPatched`) and acknowledges it (`settled`) */
  adopt?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ctor<T> = new (...args: any[]) => T;

/**
 * What every rack module has on top of its definition: a level tap on every output jack, the input range a knob's ring reads,
 * the worklet's timing, and the patched-jack handshake.
 * The jacks themselves, the knobs (`params`) and the ports come from `defineModule` (`defs.ts`).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withRack<TBase extends Ctor<Module<any, any>>>(Base: TBase, cfg: RackConfig = {}) {
  return class RackModule extends Base {
    /** what the module's `build` left for this class (see `builds.ts`) */
    readonly handoff: Handoff;
    private readonly cpuStats: CpuStat[] = [];
    /** every worklet of the module: told to let go of its processor on dispose (the port and the node are released by the library) */
    private readonly workletNodes: AudioWorkletNode[] = [];
    private readonly taps: Record<string, AnalyserNode> = {};
    private readonly tapBuf = new Float32Array(256);
    private readonly inTaps: Record<string, AnalyserNode> = {};
    private readonly inBuf = new Float32Array(1024);
    private patchNode?: AudioWorkletNode;
    private patchState?: { patched: Record<string, boolean>; patchedOut: Record<string, boolean> };
    private activeSent = MAX_VOICES;
    private sent = 0;
    private ackedSeq = 0;
    private waiters: Array<() => void> = [];
    private released = false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(...args: any[]) {
      super(...args);
      this.handoff = takeHandoff();
      const jacks = this.jacks as Record<string, Jack>;
      for (const n of [...(this.worklet ? [this.worklet] : []), ...this.handoff.workletNodes]) this.track(n);
      // the level light of a cable reads one analyser per output jack (an analyser reads channel 0 only, so a voices jack goes through the library's sum)
      for (const j of Object.values(jacks)) {
        if (j.direction !== "out") continue;
        this.taps[j.name] = new AnalyserNode(this.context, { fftSize: 256 });
        (j.voices ? this.sumVoices(j) : j.node).connect(this.taps[j.name]!);
      }
      if (cfg.adopt && this.worklet) this.adopt(this.worklet);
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
    /** how many voices are live (the engine sets it from the patch, see `engine/voices.ts`); a worklet that follows the patched jacks is told too */
    override get activeVoices(): number {
      return super.activeVoices;
    }
    override set activeVoices(n: number) {
      super.activeVoices = n;
      this.activeSent = n;
      if (this.patchNode) this.resendPatched();
    }
    /** peak of the last 256 samples at an output jack, in sample units (audio 1.0 = 5 V, gate 2.0 = 10 V) */
    level(jack: string): number {
      const tap = this.taps[jack];
      if (!tap) return 0;
      tap.getFloatTimeDomainData(this.tapBuf);
      let peak = 0;
      for (let i = 0; i < this.tapBuf.length; i++) peak = Math.max(peak, Math.abs(this.tapBuf[i]!));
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
    /**
     * A worklet cannot see which of its jacks have a cable (every jack is a gain node that always feeds its port), so the engine tells it.
     * The state is sent whenever it changes and again when the processor says it is ready: a message posted right after
     * `new AudioWorkletNode` can reach a processor that does not exist yet (see the friction log).
     */
    protected adopt(node: AudioWorkletNode): void {
      this.patchNode = node;
      this.patchState ??= { patched: {}, patchedOut: {} };
      node.port.addEventListener("message", (e: MessageEvent) => {
        if (e.data && e.data.ready) this.resendPatched();
        if (e.data && e.data.ack) this.acked(e.data.ack);
      });
      node.port.start();
    }
    private resendPatched() {
      if (this.patchNode && this.patchState) this.patchNode.port.postMessage({ ...this.patchState, active: this.activeSent, seq: ++this.sent });
    }
    private acked(seq: number) {
      this.ackedSeq = Math.max(this.ackedSeq, seq);
      if (this.ackedSeq >= this.sent) for (const w of this.waiters.splice(0)) w();
    }
    /**
     * Resolves when the processor has taken the latest jack state. A port message reaches a worklet at an unspecified time, so a render that
     * starts before it could run a quantum or more with the old state (a SEQ on its own tempo before it follows the clock); two renders of
     * one patch then differ. The offline renderer waits for this.
     */
    settled(): Promise<void> {
      // the module's own state (the library's VCO tells its processor which waves are wanted) and this class's jack handshake
      const own = (Base.prototype as { settled?: () => Promise<void> }).settled?.call(this) ?? Promise.resolve();
      if (!this.patchNode || this.ackedSeq >= this.sent) return own;
      return Promise.all([
        own,
        new Promise<void>((res) => {
          this.waiters.push(res);
          setTimeout(res, 2000);
        }),
      ]).then(() => {});
    }
    setPatched(inputs: Record<string, boolean>, outputs: Record<string, boolean>): void {
      this.patchState = { patched: inputs, patchedOut: outputs };
      this.resendPatched();
    }
    override dispose(): void {
      if (this.released) return;
      this.released = true;
      for (const n of this.workletNodes) n.port.postMessage({ dispose: true });
      for (const c of this.cpuStats) c.stop();
      super.dispose();
    }
  };
}

/* ---------- worklet modules ---------- */

export class SeqModule extends withRack(Seq, { adopt: true }) {
  private readonly _step = cell(-1);
  /** the step the sequencer is on (-1 before it starts), for the step light */
  readonly step: ReadonlyCell<number> = readonlyCell(this._step);
  constructor(...args: ConstructorParameters<typeof Seq>) {
    super(...args);
    this.worklet!.port.onmessage = (e: MessageEvent<{ step?: number }>) => {
      if (e.data.step !== undefined) this._step.value = e.data.step;
    };
  }
}

export class VcoModule extends withRack(Vco) {
  constructor(...args: ConstructorParameters<typeof Vco>) {
    super(...args);
  }
  /** the oscillator computes only the band-limited waves that have a cable (or a probe): each costs a 191-tap filter per voice and sample */
  override setPatched(inputs: Record<string, boolean>, outputs: Record<string, boolean>): void {
    super.setPatched(inputs, outputs);
    this.setWaves({ saw: !!outputs.saw, sqr: !!outputs.sqr, tri: !!outputs.tri });
  }
}

export class VcfModule extends withRack(Vcf) {
  constructor(...args: ConstructorParameters<typeof Vcf>) {
    super(...args);
  }
}

export class EnvModule extends withRack(Env) {
  private readonly _running = cell(false);
  /** the envelope is running on some voice (the Active light): read from the level of the Env output, since a kernel has no port to say it */
  readonly active: ReadonlyCell<boolean> = readonlyCell(this._running);
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(...args: ConstructorParameters<typeof Env>) {
    super(...args);
    this.timer = setInterval(() => (this._running.value = this.level("env") > 1e-3 * GATE_HIGH), 60);
  }
  override dispose(): void {
    clearInterval(this.timer);
    super.dispose();
  }
}

export class VcaModule extends withRack(Vca) {
  constructor(...args: ConstructorParameters<typeof Vca>) {
    super(...args);
  }
}

export class ClockModule extends withRack(Clock, { adopt: true }) {
  private readonly _beat = cell(-1);
  /** the beat the clock is on (-1 before it starts) */
  readonly beat: ReadonlyCell<number> = readonlyCell(this._beat);
  constructor(...args: ConstructorParameters<typeof Clock>) {
    super(...args);
    this.worklet!.port.onmessage = (e: MessageEvent<{ beat?: number }>) => {
      if (e.data.beat !== undefined) this._beat.value = e.data.beat;
    };
  }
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
export class ScopeModule extends withRack(Scope, { adopt: true }) {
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
  private readonly analyser: AnalyserNode;
  private readonly buf: Float32Array<ArrayBuffer>;
  constructor(...args: ConstructorParameters<typeof Out>) {
    super(...args);
    this.limiter = this.handoff.limiter!;
    this.analyser = this.handoff.analyser!;
    this.buf = new Float32Array(this.analyser.fftSize);
  }
  /** peak of the last 256 output samples, 0..1 (the OUT module's level lights): after the limiter, what is heard */
  peak(): number {
    this.analyser.getFloatTimeDomainData(this.buf);
    let p = 0;
    for (let i = 0; i < this.buf.length; i++) p = Math.max(p, Math.abs(this.buf[i]!));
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
}

export class NoiseModule extends withRack(Noise) {
  constructor(...args: ConstructorParameters<typeof Noise>) {
    super(...args);
  }
}

export class MixerModule extends withRack(Mixer) {
  private readonly meterNodes: AnalyserNode[];
  private readonly buf = new Float32Array(256);
  constructor(...args: ConstructorParameters<typeof Mixer>) {
    super(...args);
    this.meterNodes = this.handoff.meters!;
  }
  override meters() {
    const out: Record<string, number> = {};
    this.meterNodes.forEach((m, k) => {
      m.getFloatTimeDomainData(this.buf);
      let p = 0;
      for (let i = 0; i < this.buf.length; i++) p = Math.max(p, Math.abs(this.buf[i]!));
      out[`ch${k + 1}`] = p;
    });
    return out;
  }
}

/** the ids the patch, the panel and the saved files use for MIDI·CV's jacks and knobs, and the names the library's `MidiToCv` gives them */
const MIDICV_JACKS: Readonly<Record<string, string>> = { voct: "pitch", vel: "velocity", cca: "ccA", ccb: "ccB" };
const MIDICV_KNOBS: Readonly<Record<string, string>> = { cca: "ccA", ccb: "ccB" };

/**
 * MIDI·CV: the library's `MidiToCv` (voice allocation, the four per-voice outputs, bend, mod and the two controllers) at this rack's signal scale
 * (1 V per octave is 0.2, a gate or a trigger is 10 V), under the ids the patch files already use. What the rack adds: the Voices knob (the
 * module's `activeVoices`, set by the engine), the held-voices mask the LEDs and the keyboard strip read, and the id mapping above.
 */
export class MidiCvModule extends withRack(MidiToCv) {
  private readonly voicesKnob = new Param<number>({ default: 1, min: 1, max: MAX_VOICES, step: 1, label: "Voices" });
  private readonly _held = cell(0);
  /** bit v is set while voice v has its gate high; the voice LEDs and the keyboard strip read it */
  readonly held: ReadonlyCell<number> = readonlyCell(this._held);
  private readonly stopHeld: () => void;
  constructor(ctx: BaseAudioContext, options?: ConstructorParameters<typeof MidiToCv>[1]) {
    super(ctx, {
      ...options,
      scale: { pitch: V, bend: V, gate: GATE_HIGH, velocity: GATE_HIGH, trig: GATE_HIGH, mod: GATE_HIGH, cc: GATE_HIGH },
    });
    this.stopHeld = this.voiceNotes.subscribe((notes) => (this._held.value = notes.reduce((m, n, v) => (n >= 0 ? m | (1 << v) : m), 0)), {
      immediate: true,
    });
  }
  override jack(name: string): Jack | undefined {
    return super.jack(MIDICV_JACKS[name] ?? name);
  }
  override knob(id: string): Param<number> {
    return id === "voices" ? this.voicesKnob : super.knob(MIDICV_KNOBS[id] ?? id);
  }
  override level(jack: string): number {
    return super.level(MIDICV_JACKS[jack] ?? jack);
  }
  /** voices in use: the Voices knob */
  get voiceCount() {
    return Math.max(1, Math.min(MAX_VOICES, Math.round(this.voicesKnob.value)));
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
  MidiCvModule,
  LfoModule,
  NoiseModule,
  MixerModule,
  ScopeModule,
] as never);
