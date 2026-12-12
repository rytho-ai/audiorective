import { AudioProcessor } from "@audiorective/core";
import { fanout } from "../internal/fanout";
import { Lfo } from "../internal/lfo";

export interface GranularShifterOptions {
  pitch?: number;
  windowSize?: number;
}

/**
 * Two delay lines swept by out-of-phase sawtooths and crossfaded, after Tone.js's PitchShift core.
 *
 * A delay that moves at `d'` seconds per second reads the input at speed `1 - d'`, so a shift ratio `r` needs `d' = 1 - r`
 * (negative for an upward shift, positive for a downward one). One signed rate drives both sweeps and the crossfade, so
 * a change of shift (including one that crosses 0) only changes the slope: the delays stay continuous and no grain jumps.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export class GranularShifter extends AudioProcessor<{}, {}> {
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  private readonly windowSize: number;
  private readonly lfoA: Lfo;
  private readonly lfoB: Lfo;
  private readonly fade: Lfo;
  private readonly rate: ConstantSourceNode;
  private readonly one: ConstantSourceNode;

  constructor(ctx: BaseAudioContext, opts: GranularShifterOptions = {}) {
    const windowSize = opts.windowSize ?? 0.1;
    const input = new GainNode(ctx),
      output = new GainNode(ctx);
    const delayA = new DelayNode(ctx, { maxDelayTime: 1 }),
      delayB = new DelayNode(ctx, { maxDelayTime: 1 });
    const gainA = new GainNode(ctx, { gain: 0 }),
      gainB = new GainNode(ctx, { gain: 0 });
    const one = new ConstantSourceNode(ctx, { offset: 1 });
    const invert = new GainNode(ctx, { gain: -1 });
    input.connect(delayA);
    input.connect(delayB);
    delayA.connect(gainA);
    delayB.connect(gainB);
    gainA.connect(output);
    gainB.connect(output);

    // Unnormalised: the ramp must span exactly the window, or the realised ratio is off by the Gibbs scale (about 15 percent of the sweep).
    const lfoA = new Lfo(ctx, { shape: "sawtooth", frequency: 0, min: 0, max: windowSize, normalize: false });
    const lfoB = new Lfo(ctx, { shape: "sawtooth", phaseDeg: 180, frequency: 0, min: 0, max: windowSize, normalize: false });
    const fade = new Lfo(ctx, { shape: "triangle", phaseDeg: 90, frequency: 0, min: 0, max: 1 });
    lfoA.connect(delayA.delayTime);
    lfoB.connect(delayB.delayTime);
    fade.connect(gainA.gain);
    // gainB = 1 − fade: the fade signal through a −1 gain, summed with a constant 1
    fade.connectNode(invert);
    invert.connect(gainB.gain);
    one.connect(gainB.gain);
    const rate = fanout(ctx, 0, [lfoA.frequency, lfoB.frequency, fade.frequency]);

    // The grains' delay sweeps 0..windowSize with the crossfade centred on it, so the
    // signal arrives half a window late on average, and exactly that at pitch 0.
    super(ctx, () => ({ params: {}, cells: {}, latency: Math.round((windowSize / 2) * ctx.sampleRate) }));
    this._input = input;
    this._output = output;
    this.windowSize = windowSize;
    this.lfoA = lfoA;
    this.lfoB = lfoB;
    this.fade = fade;
    this.rate = rate;
    this.one = one;
    one.start();
    lfoA.start();
    lfoB.start();
    fade.start();
    this.setPitch(opts.pitch ?? 0);
  }

  override get input(): GainNode {
    return this._input;
  }

  get output(): GainNode {
    return this._output;
  }

  setPitch(semitones: number): void {
    // Sweeps cycle at (1 - ratio) / window: a negative frequency runs the ramps backwards, which is the upward shift.
    this.rate.offset.value = (1 - 2 ** (semitones / 12)) / this.windowSize;
  }

  override dispose(): void {
    for (const l of [this.lfoA, this.lfoB, this.fade]) l.disconnect();
    this.rate.stop();
    this.rate.disconnect();
    this.one.stop();
    this.one.disconnect();
    super.dispose();
  }
}
