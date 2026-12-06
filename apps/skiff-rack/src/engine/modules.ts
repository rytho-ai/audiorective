import { cell, readonlyCell, type Jack, type Module, type Param, type ReadonlyCell } from "@audiorective/core";
import type { Limiter } from "@audiorective/effects";
import { catalog, Clock, Echo, Env, Lfo, MidiCv, Mixer, Noise, Out, POLY, Scope, Seq, Vca, Vcf, Vco } from "./defs";
import { LIMIT_DB, sumNode, takeHandoff, type Handoff } from "./builds";
import { GATE_HIGH, MAX_VOICES, V } from "./signal";
import { voiceOutIds, type ModuleType } from "../modules/specs";

export { LIMIT_DB };

/** Load every worklet module of the rack into a context. Done once, before the first module is built, so a module's node exists synchronously. */
export const registerRackWorklets = (ctx: BaseAudioContext): Promise<void> => catalog.load(ctx);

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

/** What the rack adds to each module type: the jacks that carry voices (polyphony is still the app's own) and whether the worklet follows the patched jacks. */
export interface RackConfig {
  /** output jacks that carry one channel per voice */
  voiceOuts?: readonly string[];
  /** the worklet is told which of its jacks have a cable (`setPatched`) and acknowledges it (`settled`) */
  adopt?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ctor<T> = new (...args: any[]) => T;

/**
 * What every rack module has on top of its definition: a level tap on every output jack, the input range a knob's ring reads, the
 * voices of the module and which twin of an input jack a cable ends on, the worklet's timing, and the patched-jack handshake.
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
    private _voices = 1;
    private readonly voiceOuts: readonly string[];
    private readonly taps: Record<string, AnalyserNode> = {};
    private readonly tapBuf = new Float32Array(256);
    private readonly inTaps: Record<string, AnalyserNode> = {};
    private readonly inBuf = new Float32Array(1024);
    private patchNode?: AudioWorkletNode;
    private patchState?: { patched: Record<string, boolean>; patchedOut: Record<string, boolean> };
    private sent = 0;
    private ackedSeq = 0;
    private waiters: Array<() => void> = [];
    private gone = false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(...args: any[]) {
      super(...args);
      this.handoff = takeHandoff();
      this.voiceOuts = cfg.voiceOuts ?? [];
      const jacks = this.jacks as Record<string, Jack>;
      // discrete: a mono cable meeting an eight-voice cable on one jack must not be spread by a speaker-layout up-mix (only 2, 4 and 6 channels have one)
      for (const j of Object.values(jacks)) j.node.channelInterpretation = "discrete";
      // a cable of a polyphonic output carries as many channels as the module has voices: the jack keeps exactly that many (explicit, discrete)
      for (const id of this.voiceOuts) {
        const j = jacks[id]!.node;
        j.channelCountMode = "explicit";
        j.channelCount = 1;
      }
      for (const n of [...(this.worklet ? [this.worklet] : []), ...this.handoff.workletNodes]) this.track(n);
      // the level light of a cable reads one analyser per output jack; a polyphonic jack goes through a summing worklet first (an analyser reads channel 0 only)
      const outs = Object.values(jacks).filter((j) => j.direction === "out");
      const sumJacks = outs.filter((j) => this.voiceOuts.includes(j.name));
      const tapSum = sumJacks.length ? sumNode((name, options) => this.createWorklet(name, options), sumJacks.length) : null;
      for (const j of outs) {
        this.taps[j.name] = new AnalyserNode(this.context, { fftSize: 256 });
        const k = sumJacks.indexOf(j);
        if (tapSum && k >= 0) {
          j.node.connect(tapSum, 0, k);
          tapSum.connect(this.taps[j.name]!, k, 0);
        } else j.node.connect(this.taps[j.name]!);
      }
      if (tapSum) this.track(tapSum);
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
    /** how many voices this module computes now (set by the engine from the patch, see `engine/voices.ts`); a mono module is 1 */
    get voices() {
      return this._voices;
    }
    setVoices(n: number) {
      n = Math.max(1, Math.min(MAX_VOICES, Math.round(n)));
      if (n === this._voices) return;
      this._voices = n;
      for (const id of this.voiceOuts) (this.jacks as Record<string, Jack>)[id]!.node.channelCount = n;
    }
    /** the input jack a cable from a source with `srcVoices` voices ends on: the polyphonic twin when the source has several, else the mono jack */
    inputFor(jack: string, srcVoices: number): Jack | undefined {
      return (srcVoices > 1 ? this.jack(jack + POLY) : undefined) ?? this.jack(jack);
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
        j.node.connect(tap);
        this.jack(jack + POLY)?.node.connect(tap); // a polyphonic cable shows as its first voice (an analyser reads channel 0)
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
      node.port.addEventListener("message", (e: MessageEvent) => {
        if (e.data && e.data.ready) this.resendPatched();
        if (e.data && e.data.ack) this.acked(e.data.ack);
      });
      node.port.start();
    }
    private resendPatched() {
      if (this.patchNode && this.patchState) this.patchNode.port.postMessage({ ...this.patchState, seq: ++this.sent });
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
      if (!this.patchNode || this.ackedSeq >= this.sent) return Promise.resolve();
      return new Promise((res) => {
        this.waiters.push(res);
        setTimeout(res, 2000);
      });
    }
    setPatched(inputs: Record<string, boolean>, outputs: Record<string, boolean>): void {
      this.patchState = { patched: inputs, patchedOut: outputs };
      this.resendPatched();
    }
    override dispose(): void {
      if (this.gone) return;
      this.gone = true;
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
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
    this.worklet!.port.onmessage = (e: MessageEvent<{ step?: number }>) => {
      if (e.data.step !== undefined) this._step.value = e.data.step;
    };
  }
}

export class VcoModule extends withRack(Vco, { adopt: true, voiceOuts: voiceOutIds("vco") }) {
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
  }
}

export class VcfModule extends withRack(Vcf, { voiceOuts: voiceOutIds("vcf") }) {
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
  }
}

export class EnvModule extends withRack(Env, { voiceOuts: voiceOutIds("env") }) {
  private readonly _active = cell(false);
  /** the envelope is running (the Active light) */
  readonly active: ReadonlyCell<boolean> = readonlyCell(this._active);
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
    this.worklet!.port.onmessage = (e: MessageEvent<{ active: boolean }>) => {
      this._active.value = e.data.active;
    };
  }
}

export class VcaModule extends withRack(Vca, { voiceOuts: voiceOutIds("vca") }) {
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
  }
}

export class ClockModule extends withRack(Clock, { adopt: true }) {
  private readonly _beat = cell(-1);
  /** the beat the clock is on (-1 before it starts) */
  readonly beat: ReadonlyCell<number> = readonlyCell(this._beat);
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
    this.worklet!.port.onmessage = (e: MessageEvent<{ beat?: number }>) => {
      if (e.data.beat !== undefined) this._beat.value = e.data.beat;
    };
  }
}

export class LfoModule extends withRack(Lfo, { adopt: true }) {
  private readonly _led = cell(false);
  /** the rate light */
  readonly led: ReadonlyCell<boolean> = readonlyCell(this._led);
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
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
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
    this.worklet!.port.onmessage = (e: MessageEvent<{ a: Float32Array; b: Float32Array; triggered: boolean; fs: number }>) => {
      if (!e.data.a) return;
      this._frame.value = { a: e.data.a, b: e.data.b, triggered: e.data.triggered, sampleRate: e.data.fs };
    };
  }
}

/* ---------- built-in-node modules (their nodes are wired in builds.ts) ---------- */

export class EchoModule extends withRack(Echo) {
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
  }
}

export class OutModule extends withRack(Out) {
  /** the package brickwall limiter after the master gain: what the speakers, PHONES and the recorder hear */
  readonly limiter: Limiter;
  private readonly analyser: AnalyserNode;
  private readonly buf: Float32Array<ArrayBuffer>;
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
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
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
  }
}

export class MixerModule extends withRack(Mixer) {
  private readonly meterNodes: AnalyserNode[];
  private readonly buf = new Float32Array(256);
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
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

/** the gap a stolen or re-struck voice's gate is held low, so ENV sees a falling and a rising edge (more than one 128-sample render quantum at 44.1 kHz) */
const GATE_DIP = 0.004;
type VoiceState = { note: number; gated: boolean; age: number };

/**
 * MIDI·CV: a note source with voice allocation. Four polyphonic outputs (V/Oct, Gate, Vel, Trig) carry one channel per voice, built from one
 * ConstantSourceNode per voice and output merged into eight channels; the jack keeps the first `voices` of them. Bend, Mod, CC A and CC B are mono.
 *
 * Allocation: a note goes to the lowest voice whose gate is low (a voice in its release tail counts as free); when every voice is gated the oldest
 * note-on is stolen, its gate dropping for 4 ms so ENV sees a new edge. A note that is already sounding is struck again on its own voice. With one
 * voice the notes stack, last note priority: releasing the top note returns to the one below it (legato, with Glide).
 * All times are `when` seconds on the audio clock (default: now), so notes land sample-accurately and the offline measurements can place them.
 */
export class MidiCvModule extends withRack(MidiCv, { voiceOuts: voiceOutIds("midicv") }) {
  private readonly per: NonNullable<Handoff["sources"]>["per"];
  private readonly mono: NonNullable<Handoff["sources"]>["mono"];
  private readonly alloc: VoiceState[] = Array.from({ length: MAX_VOICES }, () => ({ note: -1, gated: false, age: 0 }));
  private readonly stack: number[] = [];
  private tick = 0;
  private bendNorm = 0;
  private readonly _held = cell(0);
  /** bit v is set while voice v has its gate high; the voice LEDs and the keyboard strip read it */
  readonly held: ReadonlyCell<number> = readonlyCell(this._held);
  constructor(ctx: BaseAudioContext, id?: string) {
    super(ctx, { id });
    this.per = this.handoff.sources!.per;
    this.mono = this.handoff.sources!.mono;
  }
  /** voices in use: the Voices knob */
  get voiceCount() {
    return Math.max(1, Math.min(MAX_VOICES, Math.round(this.knob("voices").value)));
  }
  /** bit v is set while voice v has its gate high; the voice LEDs and the keyboard strip read it */
  get gatedMask() {
    return this._held.value;
  }
  /** the note each voice plays (-1: none yet), and whether its gate is high */
  voiceStates(): ReadonlyArray<Readonly<VoiceState>> {
    return this.alloc;
  }
  private publish() {
    let mask = 0;
    this.alloc.forEach((x, v) => x.gated && (mask |= 1 << v));
    this._held.value = mask;
  }
  private setPitch(v: number, note: number, t: number, glide: boolean) {
    const pitch = ((note - 60) / 12) * V;
    const g = this.knob("glide").value;
    if (g > 0 && glide) this.per.voct[v]!.offset.setTargetAtTime(pitch, t, g / 3);
    else this.per.voct[v]!.offset.setValueAtTime(pitch, t);
  }
  /** MIDI note number (60 = C4 = 0 V), velocity 0..1; returns the voice it went to */
  noteOn(note: number, velocity = 1, when?: number): number {
    const t0 = when ?? this.context.currentTime;
    const n = this.voiceCount;
    this.applyVoices();
    let v = this.alloc.findIndex((x, k) => k < n && x.gated && x.note === note);
    if (v < 0) v = this.alloc.findIndex((x, k) => k < n && !x.gated);
    if (v < 0) {
      v = 0;
      for (let k = 1; k < n; k++) if (this.alloc[k]!.age < this.alloc[v]!.age) v = k;
    }
    const st = this.alloc[v]!;
    const struck = st.gated; // a stolen or re-struck voice: its gate goes low first
    const t = struck ? t0 + GATE_DIP : t0;
    if (n === 1) {
      const i = this.stack.indexOf(note);
      if (i >= 0) this.stack.splice(i, 1);
      this.stack.push(note);
    }
    this.setPitch(v, note, t, struck);
    this.per.vel[v]!.offset.setValueAtTime(Math.min(1, Math.max(0, velocity)) * GATE_HIGH, t);
    const gate = this.per.gate[v]!.offset;
    if (struck) gate.setValueAtTime(0, t0);
    gate.setValueAtTime(GATE_HIGH, t);
    // a trigger on every new note, also when played legato: 5 ms high
    this.per.trig[v]!.offset.setValueAtTime(GATE_HIGH, t);
    this.per.trig[v]!.offset.setValueAtTime(0, t + 0.005);
    st.note = note;
    st.gated = true;
    st.age = ++this.tick;
    this.publish();
    return v;
  }
  noteOff(note: number, when?: number) {
    const t = when ?? this.context.currentTime;
    if (this.voiceCount === 1) {
      const i = this.stack.indexOf(note);
      if (i < 0) return;
      this.stack.splice(i, 1);
      const st = this.alloc[0]!;
      if (this.stack.length) {
        st.note = this.stack[this.stack.length - 1]!;
        this.setPitch(0, st.note, t, true);
        return;
      }
      this.per.gate[0]!.offset.setValueAtTime(0, t); // pitch and velocity stay where they were, as on hardware
      st.gated = false;
      this.publish();
      return;
    }
    this.alloc.forEach((st, v) => {
      if (st.gated && st.note === note) {
        this.per.gate[v]!.offset.setValueAtTime(0, t);
        st.gated = false;
      }
    });
    this.publish();
  }
  /** release every voice at once (panic, the computer keyboard losing focus) */
  allOff(when?: number) {
    const t = when ?? this.context.currentTime;
    this.stack.length = 0;
    this.alloc.forEach((st, v) => {
      if (st.gated) this.per.gate[v]!.offset.setValueAtTime(0, t);
      st.gated = false;
    });
    this.publish();
  }
  /** voices above the Voices knob let go (the knob was turned down while they sounded) */
  applyVoices() {
    const n = this.voiceCount;
    const t = this.context.currentTime;
    let changed = false;
    this.alloc.forEach((st, v) => {
      if (v >= n && st.gated) {
        this.per.gate[v]!.offset.setValueAtTime(0, t);
        st.gated = false;
        changed = true;
      }
    });
    if (n > 1 && this.stack.length) this.stack.length = 0;
    if (changed) this.publish();
  }
  /** pitch wheel, -1..1: the Bend jack carries it as pitch CV, the Bend knob being the range in semitones */
  setBend(norm: number, when?: number) {
    this.bendNorm = Math.max(-1, Math.min(1, norm));
    this.applyBend(when);
  }
  applyBend(when?: number) {
    const t = when ?? this.context.currentTime;
    this.mono.bend.offset.setValueAtTime(((this.bendNorm * this.knob("bend").value) / 12) * V, t);
  }
  /** mod wheel (CC 1), 0..1: 0 to 10 V */
  setMod(x: number, when?: number) {
    this.mono.mod.offset.setValueAtTime(Math.max(0, Math.min(1, x)) * GATE_HIGH, when ?? this.context.currentTime);
  }
  /** a controller message: the CC A and CC B jacks follow the controller numbers chosen on them (0..1 to 0..10 V) */
  controller(cc: number, x: number, when?: number) {
    const t = when ?? this.context.currentTime;
    const val = Math.max(0, Math.min(1, x)) * GATE_HIGH;
    if (cc === Math.round(this.knob("cca").value)) this.mono.cca.offset.setValueAtTime(val, t);
    if (cc === Math.round(this.knob("ccb").value)) this.mono.ccb.offset.setValueAtTime(val, t);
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

const CLASSES: Record<ModuleType, new (ctx: BaseAudioContext, id?: string) => AnyModule> = {
  seq: SeqModule,
  vco: VcoModule,
  vcf: VcfModule,
  env: EnvModule,
  vca: VcaModule,
  echo: EchoModule,
  out: OutModule,
  clock: ClockModule,
  lfo: LfoModule,
  scope: ScopeModule,
  noise: NoiseModule,
  mixer: MixerModule,
  midicv: MidiCvModule,
};
export function createModule(type: ModuleType, ctx: BaseAudioContext, id = ""): AnyModule {
  return new CLASSES[type](ctx, id);
}
