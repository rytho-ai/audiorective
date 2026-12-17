import { AudioProcessor, type Param, type SchedulableParam } from "@audiorective/core";
import { Filter } from "@audiorective/effects";

/**
 * Delay of the worklet preamp: its 4x up-sampler and down-sampler are 97-tap linear-phase filters, 48 samples each at 4x, so
 * (48 + 48) / 4 = 24 samples at the context rate, whatever the rate. An offline impulse through the whole chain first rises above
 * 1e-4 at sample 25 (48 kHz) and 24 (44.1 kHz), and above -60 dB of its peak at 24 and 24. The amp alone crosses 1e-4 earlier
 * (21 and 19) because its precursor is louder before the master and the cab scale it down.
 */
export const AMP_LATENCY = 24;

type AmpParams = {
  gain: SchedulableParam;
  bass: Param<number>;
  middle: Param<number>;
  treble: Param<number>;
  master: SchedulableParam;
};

/** The preamp's per-stage linear gain for the GAIN knob: 0..10 is 0..56 dB of total gain, split over three stages. */
export const stageGain = (knob: number): number => Math.pow(10, (knob * 5.6) / 3 / 20);
const knobOfStageGain = (lin: number): number => (Math.log10(lin) * 20 * 3) / 5.6;

/** The MASTER knob 0..10 as a linear gain: a squared taper up to 0.5. */
export const masterGain = (knob: number): number => {
  const m = Math.max(0, Math.min(10, knob)) / 10;
  return 0.5 * m * m;
};
const knobOfMasterGain = (lin: number): number => 10 * Math.sqrt(Math.max(0, lin) / 0.5);

/**
 * A three-stage valve-style preamp as one worklet (gain, tanh, coupling high-pass, low-pass, three times, all 4x oversampled
 * inside), then bass / middle / treble (library `Filter`s) and a master level. Oversampling the whole preamp once keeps its delay
 * at {@link AMP_LATENCY} samples; the library `Distortion` with `oversample: "4x"` would be three separate stages at 19 samples
 * each, with the stage filters at the base rate in between (see the README).
 * Knobs are in the shell's units: gain 0..10, bass/middle/treble in dB, master 0..10. `gain` and `master` are bound to their
 * AudioParams through `map`/`unmap`, so they are `SchedulableParam`s in knob units.
 */
export class Amp extends AudioProcessor<AmpParams, Record<never, never>> {
  private readonly _input: GainNode;
  private readonly _output: GainNode;

  constructor(context: BaseAudioContext) {
    const input = new GainNode(context);
    const bass = new Filter(context, { type: "lowshelf", frequency: 120, gain: 0 });
    const mid = new Filter(context, { type: "peaking", frequency: 720, Q: 0.8, gain: 1 });
    const treble = new Filter(context, { type: "highshelf", frequency: 3400, gain: 1 });
    const master = new GainNode(context);
    const output = new GainNode(context);
    let preamp!: AudioWorkletNode;

    super(context, ({ param, worklet }) => {
      preamp = worklet("rig-preamp", { numberOfInputs: 1, numberOfOutputs: 1 });
      return {
        params: {
          gain: param({ default: 4.5, min: 0, max: 10, bind: { param: preamp.parameters.get("gain")!, map: stageGain, unmap: knobOfStageGain } }),
          bass: param({ default: 0 }),
          middle: param({ default: 1 }),
          treble: param({ default: 1 }),
          master: param({ default: 6, min: 0, max: 10, smoothing: 0.012, bind: { param: master.gain, map: masterGain, unmap: knobOfMasterGain } }),
        },
        latency: AMP_LATENCY,
      };
    });
    this._input = input;
    this._output = output;
    input.connect(preamp);

    // a worklet node is never an edge of a defineGraph (its latency is unknowable), so it joins the filters with a plain connect
    const toTone = new GainNode(context);
    preamp.connect(toTone);
    this.defineGraph(() => [
      [toTone, bass],
      [bass, mid],
      [mid, treble],
      [treble, master],
      [master, output],
    ]);

    this.effect(() => {
      bass.params.gain.value = this.params.bass.value;
      mid.params.gain.value = this.params.middle.value;
      treble.params.gain.value = this.params.treble.value;
    });
  }

  override get input(): GainNode {
    return this._input;
  }

  get output(): GainNode {
    return this._output;
  }
}
