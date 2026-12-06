/**
 * The native nodes of the three modules that are not a worklet (ECHO, OUT, MIXER): the `build` function of each, wiring
 * the jacks and the knob signals the library hands it. A class (`modules.ts`) needs some of these nodes after construction (OUT's limiter
 * and level meter, MIXER's meters), and `build` has no way to give them out, so a build puts them in `handoff`
 * and the class takes them right after `super()`. Construction is synchronous, so one slot is enough.
 */
import type { ModuleBuildEnv, ModuleBuilt, NumberParamSpec, JackSpec } from "@audiorective/core";
import { Limiter } from "@audiorective/effects";

type BuildEnv<P extends Record<string, NumberParamSpec>, J extends Record<string, JackSpec>> = ModuleBuildEnv<P, J>;

/** what a `build` function leaves for its class */
export interface Handoff {
  /** worklets the build made, so the class can time them */
  workletNodes: AudioWorkletNode[];
  limiter?: Limiter;
  analyser?: AnalyserNode;
  meters?: AnalyserNode[];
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

export function buildEcho({
  context: ctx,
  jacks,
  signals,
  sum,
}: BuildEnv<Record<"time" | "feedback" | "mix", NumberParamSpec>, Record<"in" | "time" | "outl" | "outr", JackSpec>>): ModuleBuilt {
  // every knob is a signal added to a native param whose own value is 0
  const delay = new DelayNode(ctx, { maxDelayTime: 1.5 });
  const fb = new GainNode(ctx, { gain: 0 }),
    wet = new GainNode(ctx, { gain: 0 }),
    dry = new GainNode(ctx),
    total = new GainNode(ctx);
  signals.time.connect(delay.delayTime);
  signals.feedback.connect(fb.gain);
  signals.mix.connect(wet.gain);
  const timeCv = new GainNode(ctx, { gain: 0.25 }); // +-1 in samples (+-5 V) moves the delay by 0.25 s
  // the dry path goes through one render quantum of delay as well, so every path In -> Out holds a DelayNode:
  // that is what makes an ECHO a legal place for a feedback loop (its `paths` say so)
  const dryDelay = new DelayNode(ctx, { delayTime: 128 / ctx.sampleRate, maxDelayTime: 0.1 });
  // ECHO is mono: a polyphonic cable on In or Time is summed first, exactly for any voice count
  const inMono = sum(jacks.in),
    timeMono = sum(jacks.time);
  inMono.connect(dry).connect(dryDelay).connect(total);
  inMono.connect(delay);
  delay.connect(wet).connect(total);
  delay.connect(fb).connect(delay);
  timeMono.connect(timeCv).connect(delay.delayTime);
  total.connect(jacks.outl);
  total.connect(jacks.outr);
  give({ workletNodes: [] });
  return {};
}

export function buildOut({
  context: ctx,
  jacks,
  signals,
  sum,
}: BuildEnv<Record<"volume", NumberParamSpec>, Record<"l" | "r" | "phones", JackSpec>>): ModuleBuilt {
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  const master = new GainNode(ctx, { gain: 0, channelCount: 2, channelCountMode: "explicit", channelInterpretation: "discrete" });
  signals.volume.connect(master.gain);
  const analyser = new AnalyserNode(ctx, { fftSize: 256 });
  /** the package brickwall limiter after the master gain: what the speakers, PHONES and the recorder hear */
  const limiter = new Limiter(ctx, { threshold: LIMIT_DB });
  // L and R each sum their voices before the merger
  jacks.l.gain.value = 0.5;
  jacks.r.gain.value = 0.5;
  sum(jacks.l).connect(merger, 0, 0);
  sum(jacks.r).connect(merger, 0, 1);
  merger.connect(master);
  master.connect(limiter.input);
  limiter.output.connect(analyser);
  limiter.output.connect(jacks.phones);
  give({ workletNodes: [], limiter, analyser });
  return { dispose: () => limiter.dispose() };
}

export function buildMixer({
  context: ctx,
  jacks,
  signals,
  sum,
}: BuildEnv<
  Record<"ch1" | "ch2" | "ch3" | "ch4" | "master", NumberParamSpec>,
  Record<"in1" | "in2" | "in3" | "in4" | "mix" | "inv", JackSpec>
>): ModuleBuilt {
  // each input is summed over all its channels (voices), then scaled by its channel gain; `master` is the last stage
  const ch = [1, 2, 3, 4].map(() => new GainNode(ctx, { gain: 0 }));
  const master = new GainNode(ctx, { gain: 0 });
  const inv = new GainNode(ctx, { gain: -1 });
  const meters: AnalyserNode[] = [];
  const levels = [signals.ch1, signals.ch2, signals.ch3, signals.ch4];
  const ins = [jacks.in1, jacks.in2, jacks.in3, jacks.in4];
  ch.forEach((g, k) => {
    levels[k]!.connect(g.gain);
    sum(ins[k]!).connect(g);
    g.connect(master);
    const m = new AnalyserNode(ctx, { fftSize: 256 });
    g.connect(m);
    meters.push(m);
  });
  signals.master.connect(master.gain);
  master.connect(jacks.mix);
  master.connect(inv).connect(jacks.inv);
  give({ workletNodes: [], meters });
  return {};
}
