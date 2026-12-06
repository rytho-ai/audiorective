import {
  AudioProcessor,
  cell,
  readonlyCell,
  registerWorklet,
  type BuildHelpers,
  type BuildResult,
  type Param,
  type ReadonlyCell,
  type SchedulableParam,
} from "@audiorective/core";
import { Limiter } from "@audiorective/effects";
import { WORKLET_PRELUDE, V, GATE_HIGH, MAX_VOICES } from "./signal";
import { SPECS, type ModuleType, type ParamDef } from "../modules/specs";
import vcaSrc from "./worklets/vca.worklet.js?raw";
import sumSrc from "./worklets/sum.worklet.js?raw";
import vcoSrc from "./worklets/vco.worklet.js?raw";
import vcfSrc from "./worklets/vcf.worklet.js?raw";
import envSrc from "./worklets/env.worklet.js?raw";
import seqSrc from "./worklets/seq.worklet.js?raw";
import clockSrc from "./worklets/clock.worklet.js?raw";
import lfoSrc from "./worklets/lfo.worklet.js?raw";
import scopeSrc from "./worklets/scope.worklet.js?raw";

/** Load every worklet module of the rack into a context. Done once, before the first module is built, so a module's node exists synchronously. */
export async function registerRackWorklets(ctx: BaseAudioContext): Promise<void> {
  await Promise.all(
    (
      [
        ["rack-vco", vcoSrc],
        ["rack-vcf", vcfSrc],
        ["rack-vca", vcaSrc],
        ["rack-sum", sumSrc],
        ["rack-env", envSrc],
        ["rack-seq", seqSrc],
        ["rack-clock", clockSrc],
        ["rack-lfo", lfoSrc],
        ["rack-scope", scopeSrc],
      ] as const
    ).map(([name, src]) => registerWorklet(ctx, name, WORKLET_PRELUDE + src)),
  );
}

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

export type JackMap = Record<string, GainNode>;
type Params = Record<string, SchedulableParam | Param<number>>;
// AudioProcessor refuses a string-indexed registry ("params not declared"), so each module names its knobs
type Knobs<K extends string> = Record<K, SchedulableParam>;
type SeqKnobs = Knobs<"s1" | "s2" | "s3" | "s4" | "s5" | "s6" | "s7" | "s8" | "tempo" | "length" | "run">;
type VcoKnobs = Knobs<"frequency" | "fine" | "fm" | "pw">;
type VcfKnobs = Knobs<"cutoff" | "reso" | "drive" | "cvamt">;
type EnvKnobs = Knobs<"attack" | "decay" | "sustain" | "release">;
type VcaKnobs = Knobs<"level" | "cv">;
type EchoKnobs = Knobs<"time" | "feedback" | "mix">;
type OutKnobs = Knobs<"volume">;
type ClockKnobs = Knobs<"tempo" | "run">;
type LfoKnobs = Knobs<"rate" | "level" | "phase" | "sync">;
type ScopeKnobs = Knobs<"time" | "scalea" | "scaleb" | "trig">;
type NoiseKnobs = Knobs<"level" | "colour">;
type MixerKnobs = Knobs<"ch1" | "ch2" | "ch3" | "ch4" | "master">;
// MIDI·CV has no AudioParam to bind (its outputs are constant sources the voice logic writes), so its knobs are plain params
type MidiKnobs = Record<"voices" | "glide" | "bend" | "cca" | "ccb", Param<number>>;

/**
 * Every module is one AudioProcessor. A jack is a unity GainNode, so a cable is always `outJack -> inJack`
 * between two plain nodes: unique to connect and disconnect, summing when several cables meet, and the same
 * thing whether the jack ends in a worklet input port or an AudioParam.
 */
export abstract class RackModule<P extends Params = Params, C extends Record<string, any> = {}> extends AudioProcessor<P, C> {
  readonly inJacks: JackMap;
  readonly outJacks: JackMap;
  /**
   * The polyphonic input jacks have a second node. Cables from a source with one voice end on `inJacks` (the module's mono port: added to every voice),
   * cables from a source with several voices end on `inPoly` (channel v is voice v). Both feed the worklet, which adds them.
   */
  readonly inPoly: JackMap;
  private readonly voiceOuts: string[];
  private readonly cpuStats: CpuStat[] = [];
  private _voices = 1;
  private readonly _primary: AudioNode;
  protected readonly teardown: Array<() => void> = [];
  /** one analyser per output jack: the cable view reads the level of the signal that leaves the jack */
  private readonly taps: Record<string, AnalyserNode> = {};
  private readonly tapBuf = new Float32Array(256);

  protected constructor(
    ctx: BaseAudioContext,
    inJacks: JackMap,
    outJacks: JackMap,
    primary: AudioNode,
    build: (helpers: BuildHelpers) => BuildResult<P, C>,
    inPoly: JackMap = {},
    voiceOuts: string[] = [],
  ) {
    super(ctx, build);
    this.inJacks = inJacks;
    this.outJacks = outJacks;
    this.inPoly = inPoly;
    this.voiceOuts = voiceOuts;
    this._primary = primary;
    // a cable of a polyphonic output carries as many channels as the module has voices: the jack keeps exactly that many (explicit, discrete)
    for (const id of voiceOuts) {
      const j = outJacks[id]!;
      j.channelCountMode = "explicit";
      j.channelInterpretation = "discrete";
      j.channelCount = 1;
    }
    // the level light of a cable reads one analyser per output jack; a polyphonic jack goes through a summing worklet first (an analyser reads channel 0 only)
    const sumJacks = Object.keys(outJacks).filter((id) => voiceOuts.includes(id));
    const tapSum = sumJacks.length ? sumNode(ctx, sumJacks.length) : null;
    for (const [id, jack] of Object.entries(outJacks)) {
      this.taps[id] = new AnalyserNode(ctx, { fftSize: 256 });
      const k = sumJacks.indexOf(id);
      if (tapSum && k >= 0) {
        jack.connect(tapSum, 0, k);
        tapSum.connect(this.taps[id]!, k, 0);
      } else jack.connect(this.taps[id]!);
    }
    if (tapSum) this.teardown.push(() => disposeWorklet(tapSum));
    if (tapSum) this.track(tapSum);
  }
  /** time this worklet's process() (the module's measurable share of the render thread; native nodes cannot be timed) */
  protected track(node: AudioWorkletNode): void {
    this.cpuStats.push(new CpuStat(node));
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
    for (const id of this.voiceOuts) this.outJacks[id]!.channelCount = n;
  }
  /** the input node a cable from a source with `srcVoices` voices ends on */
  inputFor(jack: string, srcVoices: number): GainNode | undefined {
    return srcVoices > 1 && this.inPoly[jack] ? this.inPoly[jack] : this.inJacks[jack];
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
  get output(): AudioNode {
    return this._primary;
  }
  /** a knob by its spec id (the typed `params` is for code that knows the module type) */
  knob(id: string): Param<number> {
    return (this.params as unknown as Record<string, Param<number>>)[id]!;
  }
  private readonly inTaps: Record<string, AnalyserNode> = {};
  private readonly inBuf = new Float32Array(1024);
  /**
   * lowest and highest sample the cables on an input jack carried over the last 1024 samples (about 21 ms), or null when nothing is
   * measured yet. The analyser is made the first time a knob's ring asks, so a jack nobody watches costs nothing.
   */
  inputRange(jack: string): { min: number; max: number } | null {
    const j = this.inJacks[jack];
    if (!j) return null;
    let tap = this.inTaps[jack];
    if (!tap) {
      tap = new AnalyserNode(this.context, { fftSize: 1024 });
      j.connect(tap);
      this.inPoly[jack]?.connect(tap); // a polyphonic cable shows as its first voice (an analyser reads channel 0)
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
  private patchNode?: AudioWorkletNode;
  private patchState?: { patched: Record<string, boolean>; patchedOut: Record<string, boolean> };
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
  private sent = 0;
  private ackedSeq = 0;
  private waiters: Array<() => void> = [];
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
  /** peak level 0..1 for the module's lights, 0 where it has none */
  override dispose(): void {
    this.patchNode?.port.close(); // a port with a listener keeps its node alive
    for (const t of this.teardown) t();
    for (const c of this.cpuStats) c.stop();
    for (const j of [...Object.values(this.inJacks), ...Object.values(this.inPoly), ...Object.values(this.outJacks)]) j.disconnect();
    super.dispose();
  }
}

// discrete: a mono cable meeting an eight-voice cable on one jack must not be spread by a speaker-layout up-mix (only 2, 4 and 6 channels have one)
const jackNodes = (ctx: BaseAudioContext, ids: string[]): JackMap =>
  Object.fromEntries(ids.map((id) => [id, new GainNode(ctx, { channelInterpretation: "discrete" })]));
/** the polyphonic twins of the input jacks that carry voices */
const polyInNodes = (ctx: BaseAudioContext, type: ModuleType): JackMap =>
  Object.fromEntries(
    SPECS[type].jacks.filter((j) => j.dir === "in" && j.voices).map((j) => [j.id, new GainNode(ctx, { channelInterpretation: "discrete" })]),
  );
const voiceOutIds = (type: ModuleType) => SPECS[type].jacks.filter((j) => j.dir === "out" && j.voices).map((j) => j.id);
/** K mono sums: output k is every channel of input k added together (see worklets/sum.worklet.js) */
function sumNode(ctx: BaseAudioContext, k: number): AudioWorkletNode {
  return new AudioWorkletNode(ctx, "rack-sum", {
    numberOfInputs: k,
    numberOfOutputs: k,
    outputChannelCount: Array(k).fill(1),
    channelInterpretation: "discrete",
    processorOptions: { cpu: true },
  });
}
function disposeWorklet(node: AudioWorkletNode) {
  node.port.postMessage({ dispose: true });
  node.disconnect();
}
const jackIds = (type: ModuleType, dir: "in" | "out") => SPECS[type].jacks.filter((j) => j.dir === dir).map((j) => j.id);

/**
 * One AudioWorkletNode for a module. With `poly` the module is polyphonic: its input ports are the polyphonic twins `poly[id]` (ports 0..n-1)
 * followed by the mono jacks (ports n..2n-1), and every output port has 8 channels (the worklet fills as many as it has voices).
 */
function workletNode(
  ctx: BaseAudioContext,
  name: string,
  inJ: JackMap,
  outJ: JackMap,
  ins: string[],
  outs: string[],
  poly?: JackMap,
): AudioWorkletNode {
  const n = ins.length;
  const node = new AudioWorkletNode(ctx, name, {
    numberOfInputs: poly ? 2 * n : n,
    numberOfOutputs: outs.length,
    outputChannelCount: outs.map(() => (poly ? MAX_VOICES : 1)),
    channelInterpretation: "discrete",
    processorOptions: { cpu: true }, // the prelude's wrapper times process() only when asked at construction (a message could arrive after the first quanta)
  });
  ins.forEach((id, k) => {
    // an input port without a jack (the VCO sync port) stays silent
    if (poly) poly[id]?.connect(node, 0, k);
    inJ[id]?.connect(node, 0, poly ? n + k : k);
  });
  outs.forEach((id, k) => node.connect(outJ[id]!, k, 0));
  return node;
}

type ParamHelper = (o: { default: number; min?: number; max?: number; step?: number; bind: AudioParam }) => SchedulableParam;
function bindWorkletParams(type: ModuleType, node: AudioWorkletNode, param: ParamHelper): Record<string, SchedulableParam> {
  const out: Record<string, SchedulableParam> = {};
  for (const d of SPECS[type].params)
    out[d.id] = param({
      default: d.default,
      min: d.min,
      max: d.max,
      step: d.step,
      bind: (node.parameters as unknown as ReadonlyMap<string, AudioParam>).get(d.id)!,
    });
  return out;
}
const bound = (d: ParamDef, bind: AudioParam, param: ParamHelper) => param({ default: d.default, min: d.min, max: d.max, step: d.step, bind });
const def = (type: ModuleType, id: string) => SPECS[type].params.find((d) => d.id === id)!;

/* ---------- worklet modules ---------- */

export class SeqModule extends RackModule<SeqKnobs, { step: ReadonlyCell<number> }> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("seq", "in")),
      outJ = jackNodes(ctx, jackIds("seq", "out"));
    const node = workletNode(ctx, "rack-seq", inJ, outJ, ["clock", "reset"], ["cv", "gate", "trig", "eoc"]);
    const step = cell(-1);
    super(ctx, inJ, outJ, outJ.cv!, ({ param }) => ({
      params: bindWorkletParams("seq", node, param as ParamHelper) as SeqKnobs,
      cells: { step: readonlyCell(step) },
    }));
    this.node = node;
    this.track(node);
    this.adopt(node);
    node.port.onmessage = (e: MessageEvent<{ step?: number }>) => {
      if (e.data.step !== undefined) step.value = e.data.step;
    };
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.port.onmessage = null; // a port with a listener keeps its node alive
    this.node.port.close();
    this.node.disconnect();
    super.dispose();
  }
}

export class VcoModule extends RackModule<VcoKnobs> {
  private readonly node: AudioWorkletNode;
  /** the oversampled waves are only computed for outputs that have a cable (or a probe): `adopt` passes that on */
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("vco", "in")),
      outJ = jackNodes(ctx, jackIds("vco", "out"));
    const poly = polyInNodes(ctx, "vco");
    const node = workletNode(ctx, "rack-vco", inJ, outJ, ["voct", "fm", "pwm", "sync"], ["sin", "tri", "saw", "sqr"], poly);
    super(
      ctx,
      inJ,
      outJ,
      outJ.saw!,
      ({ param }) => ({ params: bindWorkletParams("vco", node, param as ParamHelper) as VcoKnobs }),
      poly,
      voiceOutIds("vco"),
    );
    this.node = node;
    this.track(node);
    this.adopt(node);
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.disconnect();
    super.dispose();
  }
}

export class VcfModule extends RackModule<VcfKnobs> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("vcf", "in")),
      outJ = jackNodes(ctx, jackIds("vcf", "out"));
    const poly = polyInNodes(ctx, "vcf");
    const node = workletNode(ctx, "rack-vcf", inJ, outJ, ["in", "cutoff", "reso"], ["lp", "bp", "hp"], poly);
    super(
      ctx,
      inJ,
      outJ,
      outJ.lp!,
      ({ param }) => ({ params: bindWorkletParams("vcf", node, param as ParamHelper) as VcfKnobs }),
      poly,
      voiceOutIds("vcf"),
    );
    this.node = node;
    this.track(node);
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.disconnect();
    super.dispose();
  }
}

export class EnvModule extends RackModule<EnvKnobs, { active: ReadonlyCell<boolean> }> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("env", "in")),
      outJ = jackNodes(ctx, jackIds("env", "out"));
    const poly = polyInNodes(ctx, "env");
    const node = workletNode(ctx, "rack-env", inJ, outJ, ["gate", "retrig"], ["env", "inv"], poly);
    const active = cell(false);
    super(
      ctx,
      inJ,
      outJ,
      outJ.env!,
      ({ param }) => ({
        params: bindWorkletParams("env", node, param as ParamHelper) as EnvKnobs,
        cells: { active: readonlyCell(active) },
      }),
      poly,
      voiceOutIds("env"),
    );
    this.node = node;
    this.track(node);
    node.port.onmessage = (e: MessageEvent<{ active: boolean }>) => {
      active.value = e.data.active;
    };
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.port.onmessage = null; // a port with a listener keeps its node alive
    this.node.port.close();
    this.node.disconnect();
    super.dispose();
  }
}

/* ---------- built-in-node modules ---------- */

/**
 * VCA as a worklet: a GainNode's gain is an AudioParam, and an AudioParam's input is mixed down to one channel, so a built-in VCA cannot
 * give each voice its own envelope. The worklet multiplies voice v of In by voice v of CV.
 */
export class VcaModule extends RackModule<VcaKnobs> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("vca", "in")),
      outJ = jackNodes(ctx, jackIds("vca", "out"));
    const poly = polyInNodes(ctx, "vca");
    const node = workletNode(ctx, "rack-vca", inJ, outJ, ["in", "cv"], ["out"], poly);
    super(
      ctx,
      inJ,
      outJ,
      outJ.out!,
      ({ param }) => ({ params: bindWorkletParams("vca", node, param as ParamHelper) as VcaKnobs }),
      poly,
      voiceOutIds("vca"),
    );
    this.node = node;
    this.track(node);
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.disconnect();
    super.dispose();
  }
}

export class EchoModule extends RackModule<EchoKnobs> {
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("echo", "in")),
      outJ = jackNodes(ctx, jackIds("echo", "out"));
    const delay = new DelayNode(ctx, { maxDelayTime: 1.5 });
    const fb = new GainNode(ctx),
      wet = new GainNode(ctx),
      dry = new GainNode(ctx),
      sum = new GainNode(ctx);
    const timeCv = new GainNode(ctx, { gain: 0.25 }); // +-1 in samples (+-5 V) moves the delay by 0.25 s
    super(ctx, inJ, outJ, outJ.outl!, ({ param }) => ({
      params: {
        time: bound(def("echo", "time"), delay.delayTime, param as ParamHelper),
        feedback: bound(def("echo", "feedback"), fb.gain, param as ParamHelper),
        mix: bound(def("echo", "mix"), wet.gain, param as ParamHelper),
      },
    }));
    // the dry path goes through one render quantum of delay as well, so every path In -> Out holds a DelayNode:
    // that is what makes an ECHO a legal place for a feedback loop (the rack's feedback rule, patch.ts `loopThrough`)
    const dryDelay = new DelayNode(ctx, { delayTime: 128 / ctx.sampleRate, maxDelayTime: 0.1 });
    // ECHO is mono: a polyphonic cable on In or Time is summed first (a built-in node's mono down-mix only sums 2, 4 and 6 channels)
    const mono = sumNode(ctx, 2);
    this.teardown.push(() => disposeWorklet(mono));
    this.track(mono);
    inJ.in!.connect(mono, 0, 0);
    inJ.time!.connect(mono, 0, 1);
    const inMono = new GainNode(ctx),
      timeMono = new GainNode(ctx);
    mono.connect(inMono, 0, 0);
    mono.connect(timeMono, 1, 0);
    inMono.connect(dry).connect(dryDelay).connect(sum);
    inMono.connect(delay);
    delay.connect(wet).connect(sum);
    delay.connect(fb).connect(delay);
    timeMono.connect(timeCv).connect(delay.delayTime);
    sum.connect(outJ.outl!);
    sum.connect(outJ.outr!);
  }
}

/** the ceiling of OUT's limiter in dBFS (see the P6 section of the README for why it sits at -1 and what it measures) */
export const LIMIT_DB = -2;

export class OutModule extends RackModule<OutKnobs> {
  private readonly analyser: AnalyserNode;
  private readonly buf: Float32Array<ArrayBuffer>;
  /** the package brickwall limiter after the master gain: what the speakers, PHONES and the recorder hear */
  readonly limiter: Limiter;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("out", "in")),
      outJ = jackNodes(ctx, jackIds("out", "out"));
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    const master = new GainNode(ctx, { gain: 0.6, channelCount: 2, channelCountMode: "explicit", channelInterpretation: "discrete" });
    const analyser = new AnalyserNode(ctx, { fftSize: 256 });
    const limiter = new Limiter(ctx, { threshold: LIMIT_DB });
    super(ctx, inJ, outJ, limiter.output, ({ param }) => ({ params: { volume: bound(def("out", "volume"), master.gain, param as ParamHelper) } }));
    this.limiter = limiter;
    this.teardown.push(() => limiter.dispose());
    // L and R each sum their voices before the merger (the mono down-mix of a GainNode only sums 2, 4 and 6 channels)
    inJ.l!.gain.value = 0.5;
    inJ.r!.gain.value = 0.5;
    const sums = sumNode(ctx, 2);
    this.teardown.push(() => disposeWorklet(sums));
    this.track(sums);
    inJ.l!.connect(sums, 0, 0);
    inJ.r!.connect(sums, 0, 1);
    sums.connect(merger, 0, 0);
    sums.connect(merger, 1, 1);
    merger.connect(master);
    master.connect(limiter.input);
    limiter.output.connect(analyser);
    limiter.output.connect(outJ.phones!);
    this.analyser = analyser;
    this.buf = new Float32Array(analyser.fftSize);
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

export class ClockModule extends RackModule<ClockKnobs, { beat: ReadonlyCell<number> }> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("clock", "in")),
      outJ = jackNodes(ctx, jackIds("clock", "out"));
    const node = workletNode(ctx, "rack-clock", inJ, outJ, ["run", "reset"], ["x1", "x2", "d2", "d4"]);
    const beat = cell(-1);
    super(ctx, inJ, outJ, outJ.x1!, ({ param }) => ({
      params: bindWorkletParams("clock", node, param as ParamHelper) as ClockKnobs,
      cells: { beat: readonlyCell(beat) },
    }));
    this.node = node;
    this.track(node);
    this.adopt(node);
    node.port.onmessage = (e: MessageEvent<{ beat?: number }>) => {
      if (e.data.beat !== undefined) beat.value = e.data.beat;
    };
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.port.onmessage = null;
    this.node.port.close();
    this.node.disconnect();
    super.dispose();
  }
}

export class LfoModule extends RackModule<LfoKnobs, { led: ReadonlyCell<boolean> }> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("lfo", "in")),
      outJ = jackNodes(ctx, jackIds("lfo", "out"));
    const node = workletNode(ctx, "rack-lfo", inJ, outJ, ["rate", "reset", "clock"], ["sin", "tri", "saw", "sqr"]);
    const led = cell(false);
    super(ctx, inJ, outJ, outJ.sin!, ({ param }) => ({
      params: bindWorkletParams("lfo", node, param as ParamHelper) as LfoKnobs,
      cells: { led: readonlyCell(led) },
    }));
    this.node = node;
    this.track(node);
    this.adopt(node);
    node.port.onmessage = (e: MessageEvent<{ led?: boolean }>) => {
      if (e.data.led !== undefined) led.value = e.data.led;
    };
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.port.onmessage = null;
    this.node.port.close();
    this.node.disconnect();
    super.dispose();
  }
}

export interface ScopeFrame {
  a: Float32Array;
  b: Float32Array;
  triggered: boolean;
  sampleRate: number;
}
export class ScopeModule extends RackModule<ScopeKnobs, { frame: ReadonlyCell<ScopeFrame | null> }> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("scope", "in")),
      outJ = jackNodes(ctx, jackIds("scope", "out"));
    const node = workletNode(ctx, "rack-scope", inJ, outJ, ["ina", "inb", "trig"], ["thrua", "thrub"]);
    const frame = cell<ScopeFrame | null>(null);
    super(ctx, inJ, outJ, outJ.thrua!, ({ param }) => ({
      params: bindWorkletParams("scope", node, param as ParamHelper) as ScopeKnobs,
      cells: { frame: readonlyCell(frame) },
    }));
    this.node = node;
    this.track(node);
    this.adopt(node);
    node.port.onmessage = (e: MessageEvent<{ a: Float32Array; b: Float32Array; triggered: boolean; fs: number }>) => {
      if (!e.data.a) return;
      frame.value = { a: e.data.a, b: e.data.b, triggered: e.data.triggered, sampleRate: e.data.fs };
    };
  }
  override dispose() {
    this.node.port.postMessage({ dispose: true });
    this.node.port.onmessage = null;
    this.node.port.close();
    this.node.disconnect();
    super.dispose();
  }
}

/* noise: filters that turn white noise into pink and brown. Gains are measured so all three have the RMS of the white noise. */
const PINK = { b: [0.049922035, -0.095993537, 0.050612699, -0.004408786], a: [1, -2.494956002, 2.017265875, -0.5221894], gain: 11.3 };
const BROWN = { b: [0.02], a: [1, -0.98], gain: 9.78 };
/** mulberry32 over a hash of the seed text */
function seeded(seed: string) {
  let h = 2166136261;
  for (let k = 0; k < seed.length; k++) h = Math.imul(h ^ seed.charCodeAt(k), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export class NoiseModule extends RackModule<NoiseKnobs> {
  private readonly nodes: AudioScheduledSourceNode[];
  constructor(ctx: BaseAudioContext, seed = "") {
    const inJ = jackNodes(ctx, jackIds("noise", "in")),
      outJ = jackNodes(ctx, jackIds("noise", "out"));
    // two seconds of white noise, looped
    const buf = new AudioBuffer({ length: Math.round(ctx.sampleRate * 2), sampleRate: ctx.sampleRate });
    const d = buf.getChannelData(0);
    // the noise is seeded by the module id: the same patch makes the same noise every time (a saved patch renders identically), and two NOISE modules differ
    const rand = seeded(seed);
    for (let k = 0; k < d.length; k++) d[k] = rand() * 2 - 1;
    const src = new AudioBufferSourceNode(ctx, { buffer: buf, loop: true });
    const level = new GainNode(ctx, { gain: 0.5 });
    const pink = new IIRFilterNode(ctx, { feedforward: PINK.b, feedback: PINK.a });
    const brown = new IIRFilterNode(ctx, { feedforward: BROWN.b, feedback: BROWN.a });
    const pinkCal = new GainNode(ctx, { gain: PINK.gain }),
      brownCal = new GainNode(ctx, { gain: BROWN.gain });
    // Colour crossfades the Pink jack from pink (0) to brown (1): `colour` drives the brown gain and, inverted plus one, the pink gain
    const colour = new ConstantSourceNode(ctx, { offset: 0.3 }),
      one = new ConstantSourceNode(ctx, { offset: 1 });
    const colourInv = new GainNode(ctx, { gain: -1 });
    const pinkG = new GainNode(ctx, { gain: 0 }),
      brownG = new GainNode(ctx, { gain: 0 });
    super(ctx, inJ, outJ, outJ.white!, ({ param }) => ({
      params: {
        level: bound(def("noise", "level"), level.gain, param as ParamHelper),
        colour: bound(def("noise", "colour"), colour.offset, param as ParamHelper),
      },
    }));
    src.connect(level);
    level.connect(outJ.white!);
    level.connect(pink).connect(pinkCal).connect(pinkG).connect(outJ.pink!);
    level.connect(brown).connect(brownCal).connect(brownG).connect(outJ.pink!);
    colour.connect(brownG.gain);
    colour.connect(colourInv).connect(pinkG.gain);
    one.connect(pinkG.gain);
    this.nodes = [src, colour, one];
    for (const n of this.nodes) n.start();
  }
  override dispose() {
    for (const n of this.nodes) {
      n.stop();
      n.disconnect();
    }
    super.dispose();
  }
}

export class MixerModule extends RackModule<MixerKnobs> {
  private readonly meterNodes: AnalyserNode[] = [];
  private readonly buf = new Float32Array(256);
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("mixer", "in")),
      outJ = jackNodes(ctx, jackIds("mixer", "out"));
    // each input is summed over all its channels (voices) by a worklet, then scaled by its channel gain; `master` is the last stage
    const ch = [1, 2, 3, 4].map(() => new GainNode(ctx, { gain: 0.7 }));
    const master = new GainNode(ctx, { gain: 0.8 });
    const sums = sumNode(ctx, 4);
    const inv = new GainNode(ctx, { gain: -1 });
    super(ctx, inJ, outJ, outJ.mix!, ({ param }) => ({
      params: {
        ch1: bound(def("mixer", "ch1"), ch[0]!.gain, param as ParamHelper),
        ch2: bound(def("mixer", "ch2"), ch[1]!.gain, param as ParamHelper),
        ch3: bound(def("mixer", "ch3"), ch[2]!.gain, param as ParamHelper),
        ch4: bound(def("mixer", "ch4"), ch[3]!.gain, param as ParamHelper),
        master: bound(def("mixer", "master"), master.gain, param as ParamHelper),
      },
    }));
    this.teardown.push(() => disposeWorklet(sums));
    this.track(sums);
    ch.forEach((g, k) => {
      inJ[`in${k + 1}`]!.connect(sums, 0, k);
      sums.connect(g, k, 0);
      g.connect(master);
      const m = new AnalyserNode(ctx, { fftSize: 256 });
      g.connect(m);
      this.meterNodes.push(m);
    });
    master.connect(outJ.mix!);
    master.connect(inv).connect(outJ.inv!);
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
export class MidiCvModule extends RackModule<MidiKnobs, { held: ReadonlyCell<number> }> {
  private readonly per: Record<"voct" | "gate" | "vel" | "trig", ConstantSourceNode[]>;
  private readonly mono: Record<"bend" | "mod" | "cca" | "ccb", ConstantSourceNode>;
  private readonly alloc: VoiceState[] = Array.from({ length: MAX_VOICES }, () => ({ note: -1, gated: false, age: 0 }));
  private readonly stack: number[] = [];
  private tick = 0;
  private bendNorm = 0;
  private readonly heldCell: ReturnType<typeof cell<number>>;
  constructor(ctx: BaseAudioContext) {
    const inJ = jackNodes(ctx, jackIds("midicv", "in")),
      outJ = jackNodes(ctx, jackIds("midicv", "out"));
    const mk = () => Array.from({ length: MAX_VOICES }, () => new ConstantSourceNode(ctx, { offset: 0 }));
    const per = { voct: mk(), gate: mk(), vel: mk(), trig: mk() };
    const mono = Object.fromEntries(["bend", "mod", "cca", "ccb"].map((id) => [id, new ConstantSourceNode(ctx, { offset: 0 })])) as Record<
      "bend" | "mod" | "cca" | "ccb",
      ConstantSourceNode
    >;
    const held = cell(0);
    super(
      ctx,
      inJ,
      outJ,
      outJ.voct!,
      ({ param }) => ({
        params: {
          voices: param({ default: 1, min: 1, max: 8, step: 1 }),
          glide: param({ default: 0, min: 0, max: 1 }),
          bend: param({ default: 2, min: 0, max: 12, step: 1 }),
          cca: param({ default: 74, min: 0, max: 127, step: 1 }),
          ccb: param({ default: 71, min: 0, max: 127, step: 1 }),
        } as MidiKnobs,
        cells: { held: readonlyCell(held) },
      }),
      {},
      voiceOutIds("midicv"),
    );
    this.heldCell = held;
    this.per = per;
    this.mono = mono;
    for (const id of ["voct", "gate", "vel", "trig"] as const) {
      const merger = new ChannelMergerNode(ctx, { numberOfInputs: MAX_VOICES });
      per[id].forEach((c, v) => {
        c.connect(merger, 0, v);
        c.start();
      });
      merger.connect(outJ[id]!);
      this.teardown.push(() => merger.disconnect());
    }
    for (const [id, c] of Object.entries(mono)) {
      c.connect(outJ[id]!);
      c.start();
    }
  }
  /** voices in use: the Voices knob */
  get voiceCount() {
    return Math.max(1, Math.min(MAX_VOICES, Math.round(this.knob("voices").value)));
  }
  /** bit v is set while voice v has its gate high; the voice LEDs and the keyboard strip read it */
  get gatedMask() {
    return this.heldCell.value;
  }
  /** the note each voice plays (-1: none yet), and whether its gate is high */
  voiceStates(): ReadonlyArray<Readonly<VoiceState>> {
    return this.alloc;
  }
  private publish() {
    let mask = 0;
    this.alloc.forEach((x, v) => x.gated && (mask |= 1 << v));
    this.heldCell.value = mask;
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
  override dispose() {
    for (const c of [...Object.values(this.per).flat(), ...Object.values(this.mono)]) {
      c.stop();
      c.disconnect();
    }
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
export function createModule(type: ModuleType, ctx: BaseAudioContext, id = ""): AnyModule {
  switch (type) {
    case "seq":
      return new SeqModule(ctx);
    case "vco":
      return new VcoModule(ctx);
    case "vcf":
      return new VcfModule(ctx);
    case "env":
      return new EnvModule(ctx);
    case "vca":
      return new VcaModule(ctx);
    case "echo":
      return new EchoModule(ctx);
    case "out":
      return new OutModule(ctx);
    case "clock":
      return new ClockModule(ctx);
    case "lfo":
      return new LfoModule(ctx);
    case "scope":
      return new ScopeModule(ctx);
    case "noise":
      return new NoiseModule(ctx, id);
    case "mixer":
      return new MixerModule(ctx);
    case "midicv":
      return new MidiCvModule(ctx);
  }
}
