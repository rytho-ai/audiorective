/**
 * The native nodes of the five modules that are not a worklet (ECHO, OUT, MIXER, NOISE, MIDI·CV): the `build` function of each, wiring
 * the jacks and the knob signals the library hands it. A class (`modules.ts`) needs some of these nodes after construction (OUT's limiter
 * and level meter, MIXER's meters, MIDI·CV's note sources), and `build` has no way to give them out, so a build puts them in `handoff`
 * and the class takes them right after `super()`. Construction is synchronous, so one slot is enough.
 */
import type { ModuleBuildEnv, ModuleBuilt, NumberParamSpec, JackSpec } from "@audiorective/core";
import { Limiter } from "@audiorective/effects";
import { MAX_VOICES } from "./signal";

type BuildEnv<P extends Record<string, NumberParamSpec>, J extends Record<string, JackSpec>> = ModuleBuildEnv<P, J>;

/** what a `build` function leaves for its class */
export interface Handoff {
  /** worklets the build made, so the class can time them */
  workletNodes: AudioWorkletNode[];
  limiter?: Limiter;
  analyser?: AnalyserNode;
  meters?: AnalyserNode[];
  sources?: { per: Record<"voct" | "gate" | "vel" | "trig", ConstantSourceNode[]>; mono: Record<"bend" | "mod" | "cca" | "ccb", ConstantSourceNode> };
}
let slot: Handoff = { workletNodes: [] };
const give = (h: Handoff) => void (slot = h);
/** the class takes what its build left (once); a worklet module has none */
export function takeHandoff(): Handoff {
  const h = slot;
  slot = { workletNodes: [] };
  return h;
}

/** the ceiling of OUT's limiter in dBFS (see the P6 section of the README for why it sits at -1 and what it measures) */
export const LIMIT_DB = -2;

/** K mono sums: output k is every channel of input k added together (see worklets/sum.worklet.js) */
export function sumNode(make: (name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode, k: number): AudioWorkletNode {
  return make("rack-sum", {
    numberOfInputs: k,
    numberOfOutputs: k,
    outputChannelCount: Array(k).fill(1),
    channelInterpretation: "discrete",
    processorOptions: { cpu: true },
  });
}

export function buildEcho({
  context: ctx,
  jacks,
  signals,
  worklet,
}: BuildEnv<Record<"time" | "feedback" | "mix", NumberParamSpec>, Record<"in" | "time" | "outl" | "outr", JackSpec>>): ModuleBuilt {
  // every knob is a signal added to a native param whose own value is 0
  const delay = new DelayNode(ctx, { maxDelayTime: 1.5 });
  const fb = new GainNode(ctx, { gain: 0 }),
    wet = new GainNode(ctx, { gain: 0 }),
    dry = new GainNode(ctx),
    sum = new GainNode(ctx);
  signals.time.connect(delay.delayTime);
  signals.feedback.connect(fb.gain);
  signals.mix.connect(wet.gain);
  const timeCv = new GainNode(ctx, { gain: 0.25 }); // +-1 in samples (+-5 V) moves the delay by 0.25 s
  // the dry path goes through one render quantum of delay as well, so every path In -> Out holds a DelayNode:
  // that is what makes an ECHO a legal place for a feedback loop (its `paths` say so)
  const dryDelay = new DelayNode(ctx, { delayTime: 128 / ctx.sampleRate, maxDelayTime: 0.1 });
  // ECHO is mono: a polyphonic cable on In or Time is summed first (a built-in node's mono down-mix only sums 2, 4 and 6 channels)
  const mono = sumNode(worklet, 2);
  jacks.in.connect(mono, 0, 0);
  jacks.time.connect(mono, 0, 1);
  const inMono = new GainNode(ctx),
    timeMono = new GainNode(ctx);
  mono.connect(inMono, 0, 0);
  mono.connect(timeMono, 1, 0);
  inMono.connect(dry).connect(dryDelay).connect(sum);
  inMono.connect(delay);
  delay.connect(wet).connect(sum);
  delay.connect(fb).connect(delay);
  timeMono.connect(timeCv).connect(delay.delayTime);
  sum.connect(jacks.outl);
  sum.connect(jacks.outr);
  give({ workletNodes: [mono] });
  return {};
}

export function buildOut({
  context: ctx,
  jacks,
  signals,
  worklet,
}: BuildEnv<Record<"volume", NumberParamSpec>, Record<"l" | "r" | "phones", JackSpec>>): ModuleBuilt {
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  const master = new GainNode(ctx, { gain: 0, channelCount: 2, channelCountMode: "explicit", channelInterpretation: "discrete" });
  signals.volume.connect(master.gain);
  const analyser = new AnalyserNode(ctx, { fftSize: 256 });
  /** the package brickwall limiter after the master gain: what the speakers, PHONES and the recorder hear */
  const limiter = new Limiter(ctx, { threshold: LIMIT_DB });
  const sums = sumNode(worklet, 2);
  // L and R each sum their voices before the merger (the mono down-mix of a GainNode only sums 2, 4 and 6 channels)
  jacks.l.gain.value = 0.5;
  jacks.r.gain.value = 0.5;
  jacks.l.connect(sums, 0, 0);
  jacks.r.connect(sums, 0, 1);
  sums.connect(merger, 0, 0);
  sums.connect(merger, 1, 1);
  merger.connect(master);
  master.connect(limiter.input);
  limiter.output.connect(analyser);
  limiter.output.connect(jacks.phones);
  give({ workletNodes: [sums], limiter, analyser });
  return { dispose: () => limiter.dispose() };
}

export function buildMixer({
  context: ctx,
  jacks,
  signals,
  worklet,
}: BuildEnv<
  Record<"ch1" | "ch2" | "ch3" | "ch4" | "master", NumberParamSpec>,
  Record<"in1" | "in2" | "in3" | "in4" | "mix" | "inv", JackSpec>
>): ModuleBuilt {
  // each input is summed over all its channels (voices) by a worklet, then scaled by its channel gain; `master` is the last stage
  const ch = [1, 2, 3, 4].map(() => new GainNode(ctx, { gain: 0 }));
  const master = new GainNode(ctx, { gain: 0 });
  const inv = new GainNode(ctx, { gain: -1 });
  const sums = sumNode(worklet, 4);
  const meters: AnalyserNode[] = [];
  const levels = [signals.ch1, signals.ch2, signals.ch3, signals.ch4];
  const ins = [jacks.in1, jacks.in2, jacks.in3, jacks.in4];
  ch.forEach((g, k) => {
    levels[k]!.connect(g.gain);
    ins[k]!.connect(sums, 0, k);
    sums.connect(g, k, 0);
    g.connect(master);
    const m = new AnalyserNode(ctx, { fftSize: 256 });
    g.connect(m);
    meters.push(m);
  });
  signals.master.connect(master.gain);
  master.connect(jacks.mix);
  master.connect(inv).connect(jacks.inv);
  give({ workletNodes: [sums], meters });
  return {};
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

export function buildNoise({
  context: ctx,
  id,
  jacks,
  signals,
}: BuildEnv<Record<"level" | "colour", NumberParamSpec>, Record<"white" | "pink", JackSpec>>): ModuleBuilt {
  // two seconds of white noise, looped
  const buf = new AudioBuffer({ length: Math.round(ctx.sampleRate * 2), sampleRate: ctx.sampleRate });
  const d = buf.getChannelData(0);
  // the noise is seeded by the module id: the same patch makes the same noise every time (a saved patch renders identically), and two NOISE modules differ
  const rand = seeded(id ?? "");
  for (let k = 0; k < d.length; k++) d[k] = rand() * 2 - 1;
  const src = new AudioBufferSourceNode(ctx, { buffer: buf, loop: true });
  const level = new GainNode(ctx, { gain: 0 });
  signals.level.connect(level.gain);
  const pink = new IIRFilterNode(ctx, { feedforward: PINK.b, feedback: PINK.a });
  const brown = new IIRFilterNode(ctx, { feedforward: BROWN.b, feedback: BROWN.a });
  const pinkCal = new GainNode(ctx, { gain: PINK.gain }),
    brownCal = new GainNode(ctx, { gain: BROWN.gain });
  // Colour crossfades the Pink jack from pink (0) to brown (1): `colour` drives the brown gain and, inverted plus one, the pink gain
  const one = new ConstantSourceNode(ctx, { offset: 1 });
  const colourInv = new GainNode(ctx, { gain: -1 });
  const pinkG = new GainNode(ctx, { gain: 0 }),
    brownG = new GainNode(ctx, { gain: 0 });
  src.connect(level);
  level.connect(jacks.white);
  level.connect(pink).connect(pinkCal).connect(pinkG).connect(jacks.pink);
  level.connect(brown).connect(brownCal).connect(brownG).connect(jacks.pink);
  signals.colour.connect(brownG.gain);
  signals.colour.connect(colourInv).connect(pinkG.gain);
  one.connect(pinkG.gain);
  const nodes: AudioScheduledSourceNode[] = [src, one];
  for (const n of nodes) n.start();
  give({ workletNodes: [] });
  return {
    dispose: () => {
      for (const n of nodes) {
        n.stop();
        n.disconnect();
      }
    },
  };
}

export function buildMidiCv({
  context: ctx,
  jacks,
}: BuildEnv<
  Record<"voices" | "glide" | "bend" | "cca" | "ccb", NumberParamSpec>,
  Record<"voct" | "gate" | "vel" | "trig" | "bend" | "mod" | "cca" | "ccb", JackSpec>
>): ModuleBuilt {
  // four polyphonic outputs, built from one ConstantSourceNode per voice and merged into eight channels; the jack keeps the first `voices` of them
  const mk = () => Array.from({ length: MAX_VOICES }, () => new ConstantSourceNode(ctx, { offset: 0 }));
  const per = { voct: mk(), gate: mk(), vel: mk(), trig: mk() };
  const mono = Object.fromEntries(["bend", "mod", "cca", "ccb"].map((id) => [id, new ConstantSourceNode(ctx, { offset: 0 })])) as Record<
    "bend" | "mod" | "cca" | "ccb",
    ConstantSourceNode
  >;
  const mergers: ChannelMergerNode[] = [];
  for (const id of ["voct", "gate", "vel", "trig"] as const) {
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: MAX_VOICES });
    per[id].forEach((c, v) => {
      c.connect(merger, 0, v);
      c.start();
    });
    merger.connect(jacks[id]);
    mergers.push(merger);
  }
  for (const [id, c] of Object.entries(mono)) {
    c.connect(jacks[id as keyof typeof mono]);
    c.start();
  }
  give({ workletNodes: [], sources: { per, mono } });
  return {
    dispose: () => {
      for (const m of mergers) m.disconnect();
      for (const c of [...Object.values(per).flat(), ...Object.values(mono)]) {
        c.stop();
        c.disconnect();
      }
    },
  };
}
