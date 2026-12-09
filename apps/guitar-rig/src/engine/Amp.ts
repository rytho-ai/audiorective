import { AudioProcessor, type Param } from "@audiorective/core";
import { Filter } from "@audiorective/effects";
import { STAGE_DOMAIN, stageCurve } from "./dsp";
import { glide } from "./util";

/**
 * Samples of delay the oversampling adds to the whole amp (three oversampled WaveShaperNodes in a row), as `assertLatency` measures
 * it (first arrival of a unit impulse above 1e-4, identical at 44.1 and 48 kHz). The group delay of the same path is 3 samples
 * higher per shaper-pair (peak 587 minus the 11-sample peak of the un-oversampled amp = 576 for 4x): the library's first-arrival
 * rule sees the front of the linear-phase kernel's pre-ringing. The library's `Distortion` cannot declare this at all.
 */
export const AMP_LATENCY: Record<OverSampleType, number> = { none: 0, "2x": 368, "4x": 560 };

/**
 * Delay of the worklet preamp: its 4x up-sampler and down-sampler are 97-tap linear-phase filters, 48 samples each at 4x, so
 * (48 + 48) / 4 = 24 samples at the context rate, whatever the rate. An offline impulse through the whole chain first rises above
 * 1e-4 at sample 25 (48 kHz) and 24 (44.1 kHz), and above -60 dB of its peak at 24 and 24. The amp alone crosses 1e-4 earlier
 * (21 and 19) because its precursor is louder before the master and the cab scale it down.
 */
export const WORKLET_AMP_LATENCY = 24;

export interface AmpOptions {
  /** "worklet": one 4x-oversampled preamp worklet (default). "waveshaper": three WaveShaperNodes, kept for the comparison. */
  engine?: "worklet" | "waveshaper";
  /** WaveShaper oversampling for the three gain stages (waveshaper engine only). Default "4x". */
  oversample?: OverSampleType;
  /** Samples of delay the oversampling adds, declared to the graph. Measured offline by `measure.ts` (see LATENCY note). */
  latency?: number;
}

type AmpParams = { gain: Param<number>; bass: Param<number>; middle: Param<number>; treble: Param<number>; master: Param<number> };

/**
 * A three-stage valve-style preamp. Each stage is gain -> tanh waveshaper (oversampled) -> coupling high-pass -> low-pass, so
 * every shaper sees a band-limited, bounded input; that, plus the oversampling, keeps harmonics from folding back as aliasing.
 * Then bass / middle / treble (library `Filter`s) and a master level.
 * Knobs are in the shell's units: gain 0..10, bass/middle/treble in dB, master 0..10.
 */
export class Amp extends AudioProcessor<AmpParams, Record<never, never>> {
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  readonly oversample: OverSampleType;
  readonly engine: "worklet" | "waveshaper";

  constructor(context: BaseAudioContext, options: AmpOptions = {}) {
    const engine = options.engine ?? "worklet";
    const oversample = options.oversample ?? "4x";
    const input = new GainNode(context);
    const stageGains: GainNode[] = [];
    let preOut: AudioNode;
    let preGain: AudioParam | null = null;
    let preNode: AudioWorkletNode | null = null;
    if (engine === "waveshaper") {
      const chain: AudioNode[] = [input];
      const lowpass = [6500, 5200, 4400];
      const bias = [0.25, 0.1, 0.05];
      for (let i = 0; i < 3; i++) {
        if (i === 0) chain.push(new BiquadFilterNode(context, { type: "highpass", frequency: 110, Q: 0.707 }));
        const g = new GainNode(context, { gain: 1 / STAGE_DOMAIN });
        stageGains.push(g);
        chain.push(g);
        chain.push(new WaveShaperNode(context, { curve: stageCurve(bias[i]!), oversample }));
        chain.push(new BiquadFilterNode(context, { type: "highpass", frequency: i === 0 ? 40 : 30, Q: 0.5 }));
        chain.push(new BiquadFilterNode(context, { type: "lowpass", frequency: lowpass[i]!, Q: 0.6 }));
      }
      for (let i = 0; i < chain.length - 1; i++) chain[i]!.connect(chain[i + 1]!);
      preOut = chain[chain.length - 1]!;
    } else {
      preOut = input; // replaced by the worklet node inside the build callback below
    }
    const bass = new Filter(context, { type: "lowshelf", frequency: 120, gain: 0 });
    const mid = new Filter(context, { type: "peaking", frequency: 720, Q: 0.8, gain: 1 });
    const treble = new Filter(context, { type: "highshelf", frequency: 3400, gain: 1 });
    const master = new GainNode(context);
    const output = new GainNode(context);

    super(context, ({ param, worklet }) => {
      if (engine === "worklet") {
        preNode = worklet("rig-preamp", { numberOfInputs: 1, numberOfOutputs: 1 });
        preGain = preNode.parameters.get("gain")!;
        input.connect(preNode);
        preOut = preNode;
      }
      return {
        params: {
          gain: param({ default: 4.5 }),
          bass: param({ default: 0 }),
          middle: param({ default: 1 }),
          treble: param({ default: 1 }),
          master: param({ default: 6 }),
        },
        latency: options.latency ?? (engine === "worklet" ? WORKLET_AMP_LATENCY : AMP_LATENCY[oversample]),
      };
    });
    this._input = input;
    this._output = output;
    this.oversample = oversample;
    this.engine = engine;

    // a worklet node is never an edge of a defineGraph (its latency is unknowable), so it joins the filters with a plain connect
    const toTone = new GainNode(context);
    (preOut as AudioNode).connect(toTone);

    this.defineGraph(() => [
      [toTone, bass],
      [bass, mid],
      [mid, treble],
      [treble, master],
      [master, output],
    ]);

    let first = true;
    this.effect(() => {
      // 0..10 -> 0..56 dB of total preamp gain, split over three stages
      const stageLin = Math.pow(10, (this.params.gain.value * 5.6) / 3 / 20);
      for (const g of stageGains) glide(g.gain, context, stageLin / STAGE_DOMAIN, first);
      if (preGain) preGain.value = stageLin;
      bass.params.gain.value = this.params.bass.value;
      mid.params.gain.value = this.params.middle.value;
      treble.params.gain.value = this.params.treble.value;
      const m = Math.max(0, Math.min(10, this.params.master.value)) / 10;
      glide(master.gain, context, 0.5 * m * m, first);
      first = false;
    });
  }

  override get input(): GainNode {
    return this._input;
  }

  get output(): GainNode {
    return this._output;
  }
}
