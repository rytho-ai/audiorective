// The module types the studio's patches can name beyond the base ones (audio-in, audio-out, midi-to-cv), and the two starting patches.
import { defineModule, jack, param, type ModuleType } from "@audiorective/core";
import type { Patch } from "@audiorective/rack";
import { Env, Lfo, Noise, Vca, Vco } from "@audiorective/synth";

const biquad = (context: BaseAudioContext, mode: () => string) =>
  new BiquadFilterNode(context, { type: mode() as BiquadFilterType, frequency: 0, Q: 0 });

const filterParams = () => ({
  cutoff: param.number({ label: "Cutoff", default: 1200, min: 40, max: 16000, unit: "Hz", scale: "log" }),
  reso: param.number({ label: "Reso", default: 4, min: 0, max: 24, unit: "dB" }),
  mode: param.choice({ label: "Mode", default: "lowpass", choices: ["lowpass", "highpass"] }),
});

/** A stereo low-pass or high-pass filter for a rack insert: the audio of the track in, the filtered audio out; a signal on `cutoff` moves it up to 2 octaves a unit. */
export const Filter = defineModule({
  type: "filter",
  title: "Filter",
  description: "A stereo low-pass or high-pass filter. A signal on the cutoff input moves it by 2 octaves per unit.",
  params: filterParams(),
  jacks: {
    in: jack.audioIn({ label: "In" }),
    cutoff: jack.controlIn({ label: "Cutoff", moves: "cutoff", depth: { octaves: 2 } }),
    out: jack.audioOut({ label: "Out" }),
  },
  build: ({ context, params, signals, jacks }) => {
    const node = biquad(context, () => params.mode.value);
    signals.cutoff.connect(node.frequency);
    signals.reso.connect(node.Q);
    jacks.in.connect(node).connect(jacks.out);
    const stop = params.mode.subscribe((mode) => (node.type = mode as BiquadFilterType));
    return { dispose: stop };
  },
});

/** The same filter for a voices signal: one filter per voice (the cutoff is shared), for an instrument patch. */
export const Vcf = defineModule({
  type: "vcf",
  title: "VCF",
  description: "A low-pass or high-pass filter on every voice. A signal on the cutoff input moves it by 2 octaves per unit.",
  params: filterParams(),
  jacks: {
    in: jack.audioIn({ label: "In", voices: true }),
    cutoff: jack.controlIn({ label: "Cutoff", moves: "cutoff", depth: { octaves: 2 } }),
    out: jack.audioOut({ label: "Out", voices: true }),
  },
  build: ({ context, params, signals, jacks }) => {
    const node = biquad(context, () => params.mode.value);
    signals.cutoff.connect(node.frequency);
    signals.reso.connect(node.Q);
    jacks.in.connect(node).connect(jacks.out);
    const stop = params.mode.subscribe((mode) => (node.type = mode as BiquadFilterType));
    return { dispose: stop };
  },
});

/** Every module type the studio offers in a patch's "+ Module" menu, beside the ones every Workspace has. */
export const studioModules: readonly ModuleType[] = [Vco, Lfo, Env, Vca, Noise, Filter, Vcf] as unknown as ModuleType[];

/** A starting rack insert: Audio In, a filter an LFO sweeps, Audio Out. */
export const starterInsert = {
  patch: <Patch>{
    version: 1,
    modules: [
      { id: "in", type: "audio-in" },
      { id: "filter", type: "filter", params: { cutoff: 1400, reso: 6, mode: "lowpass" } },
      { id: "lfo", type: "lfo", params: { rate: 0.25, level: 0.5 } },
      { id: "out", type: "audio-out" },
    ],
    cables: [
      { from: "in.out", to: "filter.in" },
      { from: "filter.out", to: "out.in" },
      { from: "lfo.sin", to: "filter.cutoff" },
    ],
  },
  exposed: ["lfo.rate", "lfo.level", "filter.cutoff"],
};

/** A starting patch instrument: the track's notes into a saw voice, a filter and an envelope-shaped amp. */
export const starterInstrument = {
  patch: <Patch>{
    version: 1,
    modules: [
      { id: "keys", type: "midi-to-cv" },
      { id: "vco", type: "vco", params: { fm: 0 } },
      { id: "vcf", type: "vcf", params: { cutoff: 2600, reso: 4 } },
      { id: "env", type: "env", params: { attack: 0.01, decay: 0.25, sustain: 0.6, release: 0.3 } },
      { id: "amp", type: "vca", params: { level: 0, cv: 1 } },
      { id: "out", type: "audio-out", params: { level: 0.25 } },
    ],
    cables: [
      { from: "keys.pitch", to: "vco.voct" },
      { from: "keys.gate", to: "env.gate" },
      { from: "vco.saw", to: "vcf.in" },
      { from: "vcf.out", to: "amp.in" },
      { from: "env.env", to: "amp.cv" },
      { from: "amp.out", to: "out.voices" },
    ],
  },
  exposed: ["vcf.cutoff", "env.attack", "keys.glide"],
};
