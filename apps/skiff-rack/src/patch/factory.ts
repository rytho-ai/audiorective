import { CABLE_COLORS, emptyPatch, type MidiBinding, type PatchData } from "./patch";
import { defaultValues, ROW_CAPACITY, SPECS, type ModuleType } from "../modules/specs";

/**
 * The factory patches: plain `PatchData`, built with a small helper (modules in rack order, cables by jack name). They are data like
 * any saved patch; nothing here is special to the engine. Each one was judged by measurement (`measure/p5.ts`: level, silence, onsets,
 * pitch) because nobody here can listen.
 */
type Mod = [id: string, type: ModuleType, values?: Record<string, number>];
type Wire = [from: string, jack: string, to: string, jack: string];

function build(name: string, settings: Partial<PatchData["settings"]>, mods: Mod[], wires: Wire[], midiMap: MidiBinding[] = []): PatchData {
  const p = emptyPatch(name);
  Object.assign(p.settings, settings);
  // modules go into row 0 until it is full, then row 1
  let row = 0,
    used = 0,
    slot = 0;
  const ids = new Map<string, string>();
  p.modules = mods.map(([key, type, values], i) => {
    const w = SPECS[type].width;
    if (used + w > ROW_CAPACITY) (row++, (used = 0), (slot = 0));
    used += w;
    const id = `m${i + 1}`;
    ids.set(key, id);
    return { id, type, row, slot: slot++, values: { ...defaultValues(type), ...values } };
  });
  p.cables = wires.map(([a, ja, b, jb], i) => ({
    id: `c${i + 1}`,
    from: { module: ids.get(a)!, jack: ja },
    to: { module: ids.get(b)!, jack: jb },
    color: CABLE_COLORS[i % CABLE_COLORS.length]!,
  }));
  p.midiMap = midiMap.map((b) => ({ ...b, module: ids.get(b.module)! }));
  return p;
}

/** A minor bass line: a clock steps the sequencer, two oscillators through a resonant filter that an envelope opens on each note. */
const bassLine = () =>
  build(
    "Bass line",
    { tempo: 108 },
    [
      ["clock", "clock"],
      ["seq", "seq", { s1: 0, s2: 0, s3: 7, s4: 0, s5: 2, s6: 0, s7: 3, s8: 4, length: 8 }],
      ["vco1", "vco", { frequency: 55, fm: 0 }],
      ["vco2", "vco", { frequency: 55, fine: 9, pw: 0.5, fm: 0 }],
      ["mix", "mixer", { ch1: 0.8, ch2: 0.45, ch3: 0, ch4: 0, master: 0.8 }],
      ["vcf", "vcf", { cutoff: 240, reso: 9, drive: 1.2, cvamt: 0.75 }],
      ["env", "env", { attack: 0.004, decay: 0.24, sustain: 0.12, release: 0.12 }],
      ["vca", "vca", { level: 0, cv: 0.95 }],
      ["echo", "echo", { time: 0.278, feedback: 0.3, mix: 0.16 }],
      ["out", "out", { volume: 0.75 }],
    ],
    [
      ["clock", "x2", "seq", "clock"],
      ["seq", "cv", "vco1", "voct"],
      ["seq", "cv", "vco2", "voct"],
      ["seq", "gate", "env", "gate"],
      ["vco1", "saw", "mix", "in1"],
      ["vco2", "sqr", "mix", "in2"],
      ["mix", "mix", "vcf", "in"],
      ["env", "env", "vcf", "cutoff"],
      ["env", "env", "vca", "cv"],
      ["vcf", "lp", "vca", "in"],
      ["vca", "out", "echo", "in"],
      ["echo", "outl", "out", "l"],
      ["echo", "outr", "out", "r"],
    ],
  );

/** Fifths pad: four oscillators stacked in fifths follow a slow sequencer, an envelope swells each chord, an LFO moves the filter. */
const padChords = () =>
  build(
    "Pad chords",
    { tempo: 60 },
    [
      ["clock", "clock"],
      ["seq", "seq", { s1: 0, s2: 3, s3: 4, s4: 2, s5: 0, s6: 0, s7: 0, s8: 0, length: 4 }],
      ["vco1", "vco", { frequency: 110, fm: 0 }],
      ["vco2", "vco", { frequency: 164.8, fine: 7, fm: 0 }],
      ["vco3", "vco", { frequency: 247.2, fine: -6, fm: 0 }],
      ["vco4", "vco", { frequency: 55, fm: 0, fine: 3 }],
      ["mix", "mixer", { ch1: 0.5, ch2: 0.4, ch3: 0.3, ch4: 0.6, master: 0.8 }],
      ["lfo", "lfo", { rate: 0.13, level: 0.7 }],
      ["vcf", "vcf", { cutoff: 700, reso: 2.5, drive: 1, cvamt: 0.5 }],
      ["env", "env", { attack: 1.0, decay: 1.2, sustain: 0.8, release: 1.6 }],
      ["vca", "vca", { level: 0, cv: 1 }],
      ["echo", "echo", { time: 0.62, feedback: 0.5, mix: 0.38 }],
      ["out", "out", { volume: 0.55 }],
    ],
    [
      ["clock", "d4", "seq", "clock"],
      ["clock", "d4", "env", "gate"],
      ["seq", "cv", "vco1", "voct"],
      ["seq", "cv", "vco2", "voct"],
      ["seq", "cv", "vco3", "voct"],
      ["seq", "cv", "vco4", "voct"],
      ["vco1", "saw", "mix", "in1"],
      ["vco2", "saw", "mix", "in2"],
      ["vco3", "saw", "mix", "in3"],
      ["vco4", "tri", "mix", "in4"],
      ["mix", "mix", "vcf", "in"],
      ["lfo", "sin", "vcf", "cutoff"],
      ["env", "env", "vcf", "cutoff"],
      ["env", "env", "vca", "cv"],
      ["vcf", "lp", "vca", "in"],
      ["vca", "out", "echo", "in"],
      ["echo", "outl", "out", "l"],
      ["echo", "outr", "out", "r"],
    ],
  );

/** Drone: two oscillators a fifth apart feed an echo whose output goes through a filter and back into the mixer, so the loop runs through the delay. */
const drone = () =>
  build(
    "Drone loop",
    { tempo: 60 },
    [
      ["vco1", "vco", { frequency: 55, fm: 0 }],
      ["vco2", "vco", { frequency: 82.4, fine: 5, fm: 0 }],
      ["lfo1", "lfo", { rate: 0.07, level: 0.8 }],
      ["lfo2", "lfo", { rate: 0.11, level: 0.06, phase: 90 }],
      ["mix", "mixer", { ch1: 0.4, ch2: 0.45, ch3: 0.4, ch4: 0, master: 0.6 }],
      ["echo", "echo", { time: 0.41, feedback: 0.75, mix: 0.6 }],
      ["vcf", "vcf", { cutoff: 700, reso: 4, drive: 1, cvamt: 0.6 }],
      ["out", "out", { volume: 0.45 }],
    ],
    [
      ["vco1", "saw", "mix", "in1"],
      ["vco2", "tri", "mix", "in2"],
      ["lfo2", "sin", "echo", "time"],
      ["mix", "mix", "echo", "in"],
      ["echo", "outl", "vcf", "in"],
      ["lfo1", "sin", "vcf", "cutoff"],
      ["vcf", "lp", "mix", "in3"],
      ["echo", "outl", "out", "l"],
      ["echo", "outr", "out", "r"],
    ],
  );

/** Clocked bleeps: the clock steps a sequencer in a high octave, short envelopes pluck a band-passed pulse, a dotted echo repeats them. */
const bleeps = () =>
  build(
    "Clocked bleeps",
    { tempo: 128 },
    [
      ["clock", "clock"],
      ["seq", "seq", { s1: 7, s2: 9, s3: 4, s4: 11, s5: 7, s6: 12, s7: 4, s8: 9, length: 7 }],
      ["vco", "vco", { frequency: 440, fm: 0, pw: 0.5 }],
      ["vcf", "vcf", { cutoff: 1400, reso: 5, drive: 1, cvamt: 0.8 }],
      ["env", "env", { attack: 0.002, decay: 0.13, sustain: 0, release: 0.08 }],
      ["vca", "vca", { level: 0, cv: 1 }],
      ["echo", "echo", { time: 0.352, feedback: 0.45, mix: 0.35 }],
      ["out", "out", { volume: 0.7 }],
    ],
    [
      ["clock", "x2", "seq", "clock"],
      ["seq", "cv", "vco", "voct"],
      ["seq", "gate", "env", "gate"],
      ["vco", "sqr", "vcf", "in"],
      ["env", "env", "vcf", "cutoff"],
      ["env", "env", "vca", "cv"],
      ["vcf", "lp", "vca", "in"],
      ["vca", "out", "echo", "in"],
      ["echo", "outl", "out", "l"],
      ["echo", "outr", "out", "r"],
    ],
  );

/** Keys: MIDI·CV with eight voices. Press keys (the computer keys A S D F, or a MIDI keyboard) and it sounds at once; the mod wheel opens the filter. */
const keys = () =>
  build(
    "Keys",
    { tempo: 100 },
    [
      ["kb", "midicv", { voices: 8, glide: 0 }],
      ["vco1", "vco", { frequency: 261.63, fm: 0 }],
      ["vco2", "vco", { frequency: 261.63, fine: 11, fm: 0 }],
      ["mix", "mixer", { ch1: 0.6, ch2: 0.45, ch3: 0, ch4: 0, master: 0.1 }],
      ["vcf", "vcf", { cutoff: 1300, reso: 3, drive: 1, cvamt: 0.55 }],
      ["env", "env", { attack: 0.01, decay: 0.5, sustain: 0.6, release: 0.5 }],
      ["vca", "vca", { level: 0, cv: 1 }],
      ["echo", "echo", { time: 0.33, feedback: 0.3, mix: 0.2 }],
      ["out", "out", { volume: 0.5 }],
    ],
    [
      ["kb", "voct", "vco1", "voct"],
      ["kb", "voct", "vco2", "voct"],
      ["kb", "gate", "env", "gate"],
      ["vco1", "saw", "mix", "in1"],
      ["vco2", "saw", "mix", "in2"],
      ["mix", "mix", "vcf", "in"],
      ["env", "env", "vcf", "cutoff"],
      ["kb", "mod", "vcf", "cutoff"],
      ["env", "env", "vca", "cv"],
      ["vcf", "lp", "vca", "in"],
      ["vca", "out", "echo", "in"],
      ["echo", "outl", "out", "l"],
      ["echo", "outr", "out", "r"],
    ],
    // a controller number is a part of the patch: CC 21 sets the echo mix, CC 22 the filter resonance
    [
      { module: "echo", param: "mix", cc: 21, channel: -1 },
      { module: "vcf", param: "reso", cc: 22, channel: -1 },
    ],
  );

export interface FactoryPatch {
  id: string;
  name: string;
  blurb: string;
  make: () => PatchData;
}
export const FACTORY: FactoryPatch[] = [
  { id: "bass", name: "Bass line", blurb: "clocked sequencer, two oscillators, resonant filter", make: bassLine },
  { id: "pad", name: "Pad chords", blurb: "stacked fifths that swell and move with the clock", make: padChords },
  { id: "drone", name: "Drone loop", blurb: "feedback through ECHO and a filter, slowly moving", make: drone },
  { id: "bleeps", name: "Clocked bleeps", blurb: "short plucks in a high octave with a dotted echo", make: bleeps },
  { id: "keys", name: "Keys", blurb: "MIDI·CV, 8 voices: press keys A S D F, it sounds at once", make: keys },
];

/** the template New starts from, until the user saves the current patch as the template: one keyboard voice, ready to play */
export const initTemplate = (): PatchData =>
  build(
    "Untitled",
    { tempo: 120 },
    [
      ["kb", "midicv", { voices: 4 }],
      ["vco", "vco", { frequency: 261.63, fm: 0 }],
      ["vcf", "vcf", { cutoff: 2400, reso: 2, cvamt: 0.4 }],
      ["env", "env", { attack: 0.01, decay: 0.4, sustain: 0.7, release: 0.4 }],
      ["vca", "vca", { level: 0, cv: 1 }],
      ["out", "out", { volume: 0.5 }],
    ],
    [
      ["kb", "voct", "vco", "voct"],
      ["kb", "gate", "env", "gate"],
      ["vco", "saw", "vcf", "in"],
      ["env", "env", "vcf", "cutoff"],
      ["env", "env", "vca", "cv"],
      ["vcf", "lp", "vca", "in"],
      ["vca", "out", "out", "l"],
      ["vca", "out", "out", "r"],
    ],
  );
