/**
 * The thirteen module types, each declared once with `defineModule`: its knobs (range, default, scale, unit), its jacks and the paths
 * between them. The processors (`modules.ts`) subclass these, the panel and the patch read them through `modules/specs.ts`, and the
 * catalog loads their worklets. A worklet module's jacks are wired to the worklet's ports by the library.
 *
 * Polyphony is still the app's own: a jack that carries voices has a twin jack `<id>_poly` on its own worklet port (the library has no
 * voice jacks yet), and the engine aims a polyphonic cable at the twin (`RackModule.inputFor`).
 */
import { createCatalog, defineModule, jack, param, registerWorklet } from "@audiorective/core";
import { buildEcho, buildMidiCv, buildMixer, buildNoise, buildOut } from "./builds";
import { MAX_VOICES, WORKLET_PRELUDE } from "./signal";
import vcaSrc from "./worklets/vca.worklet.js?raw";
import sumSrc from "./worklets/sum.worklet.js?raw";
import vcoSrc from "./worklets/vco.worklet.js?raw";
import vcfSrc from "./worklets/vcf.worklet.js?raw";
import envSrc from "./worklets/env.worklet.js?raw";
import seqSrc from "./worklets/seq.worklet.js?raw";
import clockSrc from "./worklets/clock.worklet.js?raw";
import lfoSrc from "./worklets/lfo.worklet.js?raw";
import scopeSrc from "./worklets/scope.worklet.js?raw";

/** the suffix of the jack that takes the voices of a polyphonic cable (see the note above) */
export const POLY = "_poly";

/** K mono sums (one `rack-sum` worklet): output k is every channel of input k added together; used for level taps and for mono inputs that may get voices */
export const loadSum = (ctx: BaseAudioContext) => registerWorklet(ctx, "rack-sum", WORKLET_PRELUDE + sumSrc);
const sum = { load: loadSum };

const num = (label: string, min: number, max: number, def: number, unit?: string, extra: { scale?: "log"; step?: number } = {}) =>
  param.number({ label, min, max, default: def, unit, ...extra });
const step = (n: number, def: number) => num(`Step ${n} pitch`, 0, 14, def, undefined, { step: 1 });

/** worklet node options every rack worklet takes: discrete channels, and the prelude's per-process timing asked for at construction */
const common = { channelInterpretation: "discrete", processorOptions: { cpu: true } } as const;
/** a polyphonic worklet reads `n` polyphonic ports then its `n` mono ports, and writes `outs` outputs of MAX_VOICES channels */
const poly = (n: number, outs: number): AudioWorkletNodeOptions => ({
  ...common,
  numberOfInputs: 2 * n,
  outputChannelCount: Array(outs).fill(MAX_VOICES),
});
const source = (src: string) => WORKLET_PRELUDE + src;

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
  ...sum,
});

export const Vco = defineModule({
  type: "vco",
  title: "VCO",
  description: "analog oscillator",
  params: {
    frequency: num("Frequency", 27.5, 880, 110, "Hz", { scale: "log" }),
    fine: num("Fine", -100, 100, 0, "cent"),
    fm: num("FM", 0, 1, 0.15, "normalized"),
    pw: num("PW", 0.05, 0.95, 0.5, "normalized"),
  },
  jacks: {
    voct: jack.controlIn({ label: "V/Oct", port: 4 }),
    fm: jack.controlIn({ label: "FM", port: 5 }),
    pwm: jack.controlIn({ label: "PWM", port: 6 }),
    voct_poly: jack.controlIn({ label: "V/Oct (voices)", port: 0 }),
    fm_poly: jack.controlIn({ label: "FM (voices)", port: 1 }),
    pwm_poly: jack.controlIn({ label: "PWM (voices)", port: 2 }),
    sin: jack.audioOut({ label: "Sin" }),
    tri: jack.audioOut({ label: "Tri" }),
    saw: jack.audioOut({ label: "Saw" }),
    sqr: jack.audioOut({ label: "Sqr" }),
  },
  worklet: { name: "rack-vco", source: source(vcoSrc), options: poly(4, 4) },
  ...sum,
});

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
    in: jack.audioIn({ label: "In", port: 3 }),
    cutoff: jack.controlIn({ label: "Cutoff", port: 4 }),
    reso: jack.controlIn({ label: "Reso", port: 5 }),
    in_poly: jack.audioIn({ label: "In (voices)", port: 0 }),
    cutoff_poly: jack.controlIn({ label: "Cutoff (voices)", port: 1 }),
    reso_poly: jack.controlIn({ label: "Reso (voices)", port: 2 }),
    lp: jack.audioOut({ label: "LP" }),
    bp: jack.audioOut({ label: "BP" }),
    hp: jack.audioOut({ label: "HP" }),
  },
  worklet: { name: "rack-vcf", source: source(vcfSrc), options: poly(3, 3) },
  ...sum,
});

export const Env = defineModule({
  type: "env",
  title: "ENV",
  description: "adsr envelope",
  params: {
    attack: num("A", 0.002, 1, 0.03, "s", { scale: "log" }),
    decay: num("D", 0.02, 1.5, 0.45, "s", { scale: "log" }),
    sustain: num("S", 0, 1, 0.75, "normalized"),
    release: num("R", 0.02, 2, 0.35, "s", { scale: "log" }),
  },
  jacks: {
    gate: jack.controlIn({ label: "Gate", port: 2 }),
    retrig: jack.controlIn({ label: "Retrig", port: 3 }),
    gate_poly: jack.controlIn({ label: "Gate (voices)", port: 0 }),
    retrig_poly: jack.controlIn({ label: "Retrig (voices)", port: 1 }),
    env: jack.controlOut({ label: "Env" }),
    inv: jack.controlOut({ label: "Inv" }),
  },
  worklet: { name: "rack-env", source: source(envSrc), options: poly(2, 2) },
  ...sum,
});

/**
 * VCA as a worklet: a GainNode's gain is an AudioParam, and an AudioParam's input is mixed down to one channel, so a built-in VCA cannot
 * give each voice its own envelope. The worklet multiplies voice v of In by voice v of CV.
 */
export const Vca = defineModule({
  type: "vca",
  title: "VCA",
  description: "linear / exp",
  params: {
    level: num("Level", 0, 1, 0, "normalized"),
    cv: num("CV", 0, 1, 0.9, "normalized"),
  },
  jacks: {
    cv: jack.controlIn({ label: "CV", port: 3 }),
    in: jack.audioIn({ label: "In", port: 2 }),
    cv_poly: jack.controlIn({ label: "CV (voices)", port: 1 }),
    in_poly: jack.audioIn({ label: "In (voices)", port: 0 }),
    out: jack.audioOut({ label: "Out" }),
  },
  worklet: { name: "rack-vca", source: source(vcaSrc), options: poly(2, 1) },
  ...sum,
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
    in: jack.audioIn({ label: "In" }),
    time: jack.controlIn({ label: "Time" }),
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
  ...sum,
});

export const Out = defineModule({
  type: "out",
  title: "OUT",
  description: "stereo output",
  params: { volume: num("Volume", 0, 1, 0.6, "normalized") },
  jacks: {
    l: jack.audioIn({ label: "L" }),
    r: jack.audioIn({ label: "R" }),
    phones: jack.audioOut({ label: "Phones" }),
  },
  build: buildOut,
  ...sum,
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
  ...sum,
});

export const MidiCv = defineModule({
  type: "midicv",
  title: "MIDI·CV",
  description: "keyboard to voltage",
  params: {
    voices: num("Voices", 1, 8, 1, undefined, { step: 1 }),
    glide: num("Glide", 0, 1, 0, "s"),
    bend: num("Bend", 0, 12, 2, "st", { step: 1 }),
    // the two controller numbers behind the CC A and CC B jacks: not on a knob, chosen from the jack's menu
    cca: num("CC A number", 0, 127, 74, undefined, { step: 1 }),
    ccb: num("CC B number", 0, 127, 71, undefined, { step: 1 }),
  },
  jacks: {
    voct: jack.controlOut({ label: "V/Oct" }),
    gate: jack.controlOut({ label: "Gate" }),
    vel: jack.controlOut({ label: "Vel" }),
    trig: jack.controlOut({ label: "Trig" }),
    bend: jack.controlOut({ label: "Bend" }),
    mod: jack.controlOut({ label: "Mod" }),
    cca: jack.controlOut({ label: "CC A" }),
    ccb: jack.controlOut({ label: "CC B" }),
  },
  // the outputs are constant sources the class drives from the notes (see MidiCvModule)
  build: buildMidiCv,
  ...sum,
});

export const Lfo = defineModule({
  type: "lfo",
  title: "LFO",
  description: "low frequency osc",
  params: {
    rate: num("Rate", 0.05, 40, 2, "Hz", { scale: "log" }),
    level: num("Level", 0, 1, 0.8, "normalized"),
    phase: num("Phase", 0, 360, 0, "°"),
    sync: num("Free / Sync", 0, 1, 0, undefined, { step: 1 }),
  },
  jacks: {
    rate: jack.controlIn({ label: "Rate" }),
    reset: jack.controlIn({ label: "Reset" }),
    clock: jack.controlIn({ label: "Clock" }),
    sin: jack.controlOut({ label: "Sin" }),
    tri: jack.controlOut({ label: "Tri" }),
    saw: jack.controlOut({ label: "Saw" }),
    sqr: jack.controlOut({ label: "Sqr" }),
  },
  worklet: { name: "rack-lfo", source: source(lfoSrc), options: common },
  ...sum,
});

export const Noise = defineModule({
  type: "noise",
  title: "NOISE",
  description: "white / pink",
  params: {
    level: num("Level", 0, 1, 0.5, "normalized"),
    colour: num("Colour", 0, 1, 0.3, "normalized"),
  },
  jacks: {
    white: jack.audioOut({ label: "White" }),
    pink: jack.audioOut({ label: "Pink" }),
  },
  build: buildNoise,
  ...sum,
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
    in1: jack.audioIn({ label: "In 1" }),
    in2: jack.audioIn({ label: "In 2" }),
    in3: jack.audioIn({ label: "In 3" }),
    in4: jack.audioIn({ label: "In 4" }),
    mix: jack.audioOut({ label: "Mix" }),
    inv: jack.audioOut({ label: "Inv" }),
  },
  build: buildMixer,
  ...sum,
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
    ina: jack.audioIn({ label: "In A" }),
    inb: jack.audioIn({ label: "In B" }),
    trig: jack.controlIn({ label: "Trig" }),
    thrua: jack.audioOut({ label: "Thru A" }),
    thrub: jack.audioOut({ label: "Thru B" }),
  },
  worklet: { name: "rack-scope", source: source(scopeSrc), options: common },
  ...sum,
});

/** every module type of the rack: `catalog.load(context)` registers all worklets, `catalog.get(type)` is the class of a patch's module */
export const catalog = createCatalog([Seq, Vco, Vcf, Env, Vca, Echo, Out, Clock, MidiCv, Lfo, Noise, Mixer, Scope]);
