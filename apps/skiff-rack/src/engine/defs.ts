/**
 * The thirteen module types, each declared once with `defineModule` or by a factory of the library's `@audiorective/synth` (VCO, LFO, ENV, VCA and NOISE, made for this rack's
 * signal scale, with the panel's knob labels): its knobs (range, default, scale, unit), its jacks and the paths
 * between them. The processors (`modules.ts`) subclass these, the panel and the patch read them through `modules/specs.ts`, and the
 * catalog loads their worklets. A worklet module's jacks are wired to the worklet's ports by the library.
 *
 * Polyphony is the library's: a jack with `voices: true` carries one channel per voice (every module is built with `MAX_VOICES` of them, and the engine says
 * how many are live), a mono cable into it is copied to every voice, and VCF, ENV and VCA are `dsp` kernels (`kernels.ts`) written once as mono code. The
 * inputs that fold voices (ECHO, OUT, MIXER, SCOPE) are `voices: true, copy: false`: a mono cable ends on voice 1 only and a polyphonic cable is summed.
 */
import { defineModule, jack, param, type ModuleDescription } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { createEnv, createLfo, createNoise, createVca, createVco } from "@audiorective/synth";
import { buildEcho, buildMixer, buildOut } from "./builds";
import { vcfKernel } from "./kernels";
import { GATE_HIGH, V, WORKLET_PRELUDE } from "./signal";
import seqSrc from "./worklets/seq.worklet.js?raw";
import clockSrc from "./worklets/clock.worklet.js?raw";
import scopeSrc from "./worklets/scope.worklet.js?raw";

const num = (label: string, min: number, max: number, def: number, unit?: string, extra: { scale?: "log"; step?: number } = {}) =>
  param.number({ label, min, max, default: def, unit, ...extra });
const step = (n: number, def: number) => num(`Step ${n} pitch`, 0, 14, def, undefined, { step: 1 });

/** worklet node options every rack worklet takes: discrete channels, and the prelude's per-process timing asked for at construction */
const common = { channelInterpretation: "discrete", processorOptions: { cpu: true } } as const;
const source = (src: string) => WORKLET_PRELUDE + src;

/** the rack's signal convention for the synth modules (5 V is full scale: 1 V per octave is 0.2, a high gate is 10 V), and the timing wrapper every worklet takes */
const synth = { scale: { octave: V, high: GATE_HIGH }, prelude: WORKLET_PRELUDE, workletOptions: { processorOptions: { cpu: true } } } as const;

export const Seq = defineModule({
  type: "seq",
  title: "SEQ·8",
  description: "eight step sequencer",
  params: {
    s1: step(1, 3),
    s2: step(2, 5),
    s3: step(3, 7),
    s4: step(4, 5),
    s5: step(5, 9),
    s6: step(6, 7),
    s7: step(7, 11),
    s8: step(8, 6),
    tempo: num("Clock", 60, 180, 112, "bpm"),
    length: num("Length", 1, 8, 8, undefined, { step: 1 }),
    run: num("Run", 0, 1, 1, undefined, { step: 1 }),
  },
  jacks: {
    clock: jack.controlIn({ label: "Clock" }),
    reset: jack.controlIn({ label: "Reset" }),
    cv: jack.controlOut({ label: "CV" }),
    gate: jack.controlOut({ label: "Gate" }),
    trig: jack.controlOut({ label: "Trig" }),
    eoc: jack.controlOut({ label: "EOC" }),
  },
  worklet: { name: "rack-seq", source: source(seqSrc), options: common },
});

export const Vco = createVco({ ...synth, params: { frequency: { default: 110, min: 27.5, max: 880 } } });
export const Lfo = createLfo(synth);
export const Env = createEnv({
  ...synth,
  params: { attack: { label: "A" }, decay: { label: "D" }, sustain: { label: "S" }, release: { label: "R" } },
});
export const Vca = createVca(synth);
export const Noise = createNoise({ scale: synth.scale });

export const Vcf = defineModule({
  type: "vcf",
  title: "VCF",
  description: "state variable filter",
  params: {
    cutoff: num("Cutoff", 60, 12000, 1100, "Hz", { scale: "log" }),
    reso: num("Reso", 0.5, 22, 6),
    drive: num("Drive", 0, 2, 1, "normalized"),
    cvamt: num("CV Amt", 0, 1, 0.5, "normalized"),
  },
  jacks: {
    in: jack.audioIn({ label: "In", voices: true }),
    // read by the kernel: its depth follows the CV Amt knob
    cutoff: jack.controlIn({ label: "Cutoff", voices: true }),
    reso: jack.controlIn({ label: "Reso", moves: "reso", depth: 5, voices: true }),
    lp: jack.audioOut({ label: "LP", voices: true }),
    bp: jack.audioOut({ label: "BP", voices: true }),
    hp: jack.audioOut({ label: "HP", voices: true }),
  },
  dsp: vcfKernel,
});

export const Echo = defineModule({
  type: "echo",
  title: "ECHO",
  description: "tape delay",
  params: {
    time: num("Time", 0.02, 1, 0.27, "s", { scale: "log" }),
    feedback: num("Feedback", 0, 0.92, 0.38, "normalized"),
    mix: num("Mix", 0, 1, 0.32, "normalized"),
  },
  jacks: {
    in: jack.audioIn({ label: "In", voices: true, copy: false }),
    time: jack.controlIn({ label: "Time", voices: true, copy: false }),
    outl: jack.audioOut({ label: "Out L" }),
    outr: jack.audioOut({ label: "Out R" }),
  },
  // every path In -> Out holds a DelayNode (the dry path goes through one render quantum as well): that is what makes an ECHO the legal place for a feedback loop
  paths: [
    { from: "in", to: "outl", delays: true },
    { from: "in", to: "outr", delays: true },
    { from: "time", to: "outl", delays: true },
    { from: "time", to: "outr", delays: true },
  ],
  build: buildEcho,
});

export const Out = defineModule({
  type: "out",
  title: "OUT",
  description: "stereo output",
  params: { volume: num("Volume", 0, 1, 0.6, "normalized") },
  jacks: {
    l: jack.audioIn({ label: "L", voices: true, copy: false }),
    r: jack.audioIn({ label: "R", voices: true, copy: false }),
    phones: jack.audioOut({ label: "Phones" }),
  },
  build: buildOut,
});

export const Clock = defineModule({
  type: "clock",
  title: "CLOCK",
  description: "master clock",
  params: {
    tempo: num("Tempo", 40, 240, 120, "bpm", { step: 1 }),
    run: num("Run", 0, 1, 1, undefined, { step: 1 }),
  },
  jacks: {
    run: jack.controlIn({ label: "Run" }),
    reset: jack.controlIn({ label: "Reset" }),
    x1: jack.controlOut({ label: "×1" }),
    x2: jack.controlOut({ label: "×2" }),
    d2: jack.controlOut({ label: "÷2" }),
    d4: jack.controlOut({ label: "÷4" }),
  },
  worklet: { name: "rack-clock", source: source(clockSrc), options: common },
});

export const Mixer = defineModule({
  type: "mixer",
  title: "MIXER",
  description: "four channel",
  params: {
    ch1: num("Level 1", 0, 1, 0.7, "normalized"),
    ch2: num("Level 2", 0, 1, 0.7, "normalized"),
    ch3: num("Level 3", 0, 1, 0.7, "normalized"),
    ch4: num("Level 4", 0, 1, 0.7, "normalized"),
    master: num("Master", 0, 1, 0.8, "normalized"),
  },
  jacks: {
    in1: jack.audioIn({ label: "In 1", voices: true, copy: false }),
    in2: jack.audioIn({ label: "In 2", voices: true, copy: false }),
    in3: jack.audioIn({ label: "In 3", voices: true, copy: false }),
    in4: jack.audioIn({ label: "In 4", voices: true, copy: false }),
    mix: jack.audioOut({ label: "Mix" }),
    inv: jack.audioOut({ label: "Inv" }),
  },
  build: buildMixer,
});

export const Scope = defineModule({
  type: "scope",
  title: "SCOPE",
  description: "dual trace",
  params: {
    time: num("Time", 1, 200, 20, "ms", { scale: "log" }),
    scalea: num("Scale A", 0.2, 5, 1, undefined, { scale: "log" }),
    scaleb: num("Scale B", 0.2, 5, 1, undefined, { scale: "log" }),
    trig: num("Trig", -1, 1, 0),
  },
  jacks: {
    ina: jack.audioIn({ label: "In A", voices: true, copy: false }),
    inb: jack.audioIn({ label: "In B", voices: true, copy: false }),
    trig: jack.controlIn({ label: "Trig", voices: true, copy: false }),
    thrua: jack.audioOut({ label: "Thru A" }),
    thrub: jack.audioOut({ label: "Thru B" }),
  },
  worklet: { name: "rack-scope", source: source(scopeSrc), options: common },
});

/**
 * MIDI·CV as this rack offers it: the library's `MidiToCv` without its `timbre` output. Nothing in the app gives a note a timbre curve, so the jack would stay
 * at 0: the panel does not draw it, and a patch or an agent cannot name it.
 */
export class MidiCv extends MidiToCv {
  static override describe(): ModuleDescription {
    const { jacks, ...rest } = super.describe();
    return { ...rest, jacks: Object.fromEntries(Object.entries(jacks).filter(([id]) => id !== "timbre")) };
  }
}
